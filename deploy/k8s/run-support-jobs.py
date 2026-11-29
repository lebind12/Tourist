#!/usr/bin/env python3
import argparse
import json
import os
import re
import subprocess
import tempfile
import time
from contextlib import contextmanager
from fnmatch import fnmatchcase
from pathlib import Path
from uuid import uuid4

JOB_TEMPLATES = Path(__file__).resolve().parent / "jobs"
STAGES = ("support-migrate", "support-regulations")
POLL_SECONDS = 3
WAIT_SECONDS = 660


class UnstartedConflict(RuntimeError):
    pass


class MissingUnstartedEvidence(RuntimeError):
    pass


def kubectl(*args, **kwargs):
    return subprocess.run(
        ["kubectl", "-n", "tourist", "--request-timeout=30s", *args],
        check=True, text=True, **kwargs,
    )


def get_job(name):
    response = kubectl("get", "job", name, "--ignore-not-found", "-o", "json", stdout=subprocess.PIPE)
    return json.loads(response.stdout) if response.stdout.strip() else None


def job_state(job, image):
    containers = job["spec"]["template"]["spec"]["containers"]
    actual = [container["image"] for container in containers if container["name"] == "support"]
    if actual != [image]:
        raise RuntimeError(f"{job['metadata']['name']} does not use {image}")
    conditions = {
        condition["type"] for condition in job.get("status", {}).get("conditions", [])
        if condition["status"] == "True"
    }
    if "Failed" in conditions:
        return "Failed"
    if "Complete" in conditions:
        return "Complete"
    return "Active"


def archive_path(job, directory, suffix):
    metadata = job["metadata"]
    return directory / f"{metadata['name']}-{metadata['uid']}.{suffix}"


def sync_directory(path):
    directory = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


@contextmanager
def archive(path, *, prefix=".archive-", preserve_on_failure=False):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                     prefix=prefix, delete=False) as output:
        temporary = Path(output.name)
        try:
            yield output
            output.flush()
            os.fsync(output.fileno())
            if preserve_on_failure:
                sync_directory(path.parent)
            temporary.replace(path)
            sync_directory(path.parent)
        finally:
            if not preserve_on_failure:
                temporary.unlink(missing_ok=True)


def archive_failure(job, directory):
    name = job["metadata"]["name"]
    evidence = archive_path(job, directory, "unstarted.json")
    if any(evidence.with_suffix(suffix).is_file()
           for suffix in (".json", ".conflict.json", ".pending", ".observing")):
        archive_unstarted(job, evidence)
        return
    path = archive_path(job, directory, "log")
    if not path.is_file():
        with archive(path) as output:
            kubectl("logs", f"job/{name}", "--all-containers=true", stdout=output)
    print(f"Archived failed Job {name} in {path}", flush=True)


def list_objects(kind, *selector):
    result = kubectl("get", kind, *selector, "-o", "json", stdout=subprocess.PIPE)
    return json.loads(result.stdout)["items"]


def support_never_started(pod):
    status = pod.get("status", {})
    if status.get("phase") not in {"Pending", "Failed"}:
        return False
    containers = [entry for entry in status.get("containerStatuses", []) if entry["name"] == "support"]
    if containers:
        if len(containers) != 1:
            return False
        container = containers[0]
        state = container.get("state", {})
        return (container.get("restartCount") == 0 and not container.get("containerID")
                and not container.get("started") and not container.get("lastState")
                and set(state) == {"waiting"} and bool(state["waiting"].get("reason")))
    return not status.get("startTime") and any(
        condition["type"] == "PodScheduled" and condition["status"] == "False"
        and condition.get("reason") == "Unschedulable"
        for condition in status.get("conditions", [])
    )


def owned_by_job(pod, uid):
    return any(owner.get("controller") and owner["kind"] == "Job" and owner["uid"] == uid
               for owner in pod["metadata"].get("ownerReferences", []))


def record_owned_pod_uids(path, job_uid, pods):
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        saved = []
    except ValueError as error:
        raise RuntimeError(f"Invalid Pod UID history in {path}") from error
    if not isinstance(saved, list) or any(not isinstance(uid, str) or not uid for uid in saved):
        raise RuntimeError(f"Invalid Pod UID history in {path}")

    recorded = set(saved)
    observed = {pod["metadata"]["uid"] for pod in pods if owned_by_job(pod, job_uid)}
    if observed - recorded:
        recorded.update(observed)
        with archive(path) as output:
            json.dump(sorted(recorded), output, indent=2)
            output.write("\n")
    return recorded


def check_unstarted(job, pods, events, *, known_pod_uids=(), require_evidence=True):
    uid = job["metadata"]["uid"]
    status = job["status"]
    uncounted = status.get("uncountedTerminatedPods") or {}
    pod_uids = {pod["metadata"]["uid"] for pod in pods}
    if (any(status.get(count) for count in ("active", "succeeded", "terminating"))
            or status.get("failed", 0) > len(pods) or uncounted.get("succeeded")
            or set(uncounted.get("failed", [])) - pod_uids):
        raise UnstartedConflict("Job status contains Pod history that does not establish a pre-start failure")
    for pod in pods:
        if not owned_by_job(pod, uid) or not support_never_started(pod):
            raise UnstartedConflict(f"Cannot verify that {pod['metadata']['name']} never started support")

    retained_names = {pod["metadata"]["name"] for pod in pods}
    pod_uids.update(known_pod_uids)
    failed_create = False
    for event in events:
        subject = event.get("involvedObject", {})
        reason = event.get("reason")
        if subject.get("uid") == uid and reason == "SuccessfulCreate":
            message = event.get("message") or ""
            prefix, _, pod_name = message.partition(": ")
            if (prefix != "Created pod" or pod_name not in retained_names
                    or (event.get("count") or 0) > 1 or (event.get("series") or {}).get("count", 0) > 1):
                raise UnstartedConflict(f"Job {uid} has unexplained SuccessfulCreate history: {message!r}")
            retained_names.remove(pod_name)
        elif subject.get("uid") == uid and reason == "FailedCreate":
            failed_create = True
        elif subject.get("uid") in pod_uids and reason == "Started":
            field = subject.get("fieldPath") or ""
            container = re.fullmatch(r"spec\.(?:containers|initContainers|ephemeralContainers)\{([^{}]+)\}", field)
            if not container or container[1] == "support" or event.get("message") == "Started container support":
                raise UnstartedConflict(f"Pod {subject['uid']} has a Started event that may be for support")
    if require_evidence and not pods and not failed_create:
        raise MissingUnstartedEvidence("No retained Pod or Job event establishes that support never started")


def check_archived_unstarted(job, path):
    try:
        evidence = json.loads(path.read_text(encoding="utf-8"))
        identity = ("name", "uid")
        archived_job = evidence["job"]
        if any(archived_job["metadata"][key] != job["metadata"][key] for key in identity):
            raise RuntimeError("Archived Job identity does not match the failed Job")
        pods, events = evidence["pods"], evidence["events"]
        if not isinstance(pods, list) or not isinstance(events, list):
            raise RuntimeError("Archived Pods and events must be lists")
        check_unstarted(archived_job, pods, events)
        return pods
    except (RuntimeError, ValueError, KeyError, TypeError, AttributeError) as error:
        raise RuntimeError(f"Cannot use archived pre-start evidence in {path}: {error}") from error


def clear_observation(pending):
    pending.unlink()
    sync_directory(pending.parent)


def interrupted_observation(marker):
    guidance = ("Earlier observations may not have been recorded. See the deployment guide."
                if marker.suffix == ".observing" else
                "See the deployment guide for --resolve-interrupted-observation.")
    return RuntimeError(f"Interrupted pre-start observation in {marker}. {guidance}")


def archive_unstarted(job, path, *, recovery=None):
    conflict = path.with_suffix(".conflict.json")
    conflict_prefix = f".archive-{conflict.name}-"
    pending = path.with_suffix(".pending")
    observing = path.with_suffix(".observing")
    if conflict.is_file():
        raise RuntimeError(f"Pre-start approval revoked by conflict recorded in {conflict}")
    entries = set(path.parent.iterdir())
    draft = next((entry for entry in entries if entry.name.startswith(conflict_prefix)), None)
    if draft is not None:
        raise RuntimeError("Interrupted pre-start observation. "
                           f"Pre-start approval revoked by interrupted conflict recording in {draft}")
    approved = path.is_file()
    archived_pods = check_archived_unstarted(job, path) if approved else []

    uid = job["metadata"]["uid"]
    uncertain = observing in entries
    interrupted = pending in entries
    if not interrupted:
        with archive(pending) as output:
            json.dump(job, output, indent=2)
            output.write("\n")
    if uncertain:
        # An earlier rename can be visible even if its directory sync failed.
        sync_directory(path.parent)
    else:
        # Evidence writes may fail after Kubernetes has already returned a conflict.
        with archive(observing):
            pass
    try:
        pods = list_objects("pods", "-l", f"batch.kubernetes.io/controller-uid={uid}")
    except (OSError, subprocess.CalledProcessError):
        if not uncertain:
            clear_observation(observing)
        if not interrupted:
            clear_observation(pending)
        raise
    pod_uids = record_owned_pod_uids(path.with_suffix(".pods.json"), uid, pods)
    pod_uids.update(pod["metadata"]["uid"] for pod in archived_pods)
    events = []
    lookup_error = None
    for object_uid in (uid, *sorted(pod_uids)):
        try:
            events.extend(list_objects("events", "--field-selector", f"involvedObject.uid={object_uid}"))
        except (OSError, subprocess.CalledProcessError) as error:
            if lookup_error is None:
                lookup_error = error

    evidence = {"job": job, "pods": pods, "events": events}
    try:
        check_unstarted(job, pods, events, known_pod_uids=pod_uids,
                        require_evidence=not (approved or interrupted or uncertain) and lookup_error is None)
    except UnstartedConflict as error:
        with archive(conflict, prefix=conflict_prefix, preserve_on_failure=True) as output:
            json.dump({**evidence, "reason": str(error)}, output, indent=2)
            output.write("\n")
        raise RuntimeError(f"{error}. Pre-start approval revoked in {conflict}") from error
    except MissingUnstartedEvidence:
        clear_observation(observing)
        clear_observation(pending)
        raise

    if not uncertain:
        clear_observation(observing)
    if lookup_error is not None:
        if not interrupted:
            clear_observation(pending)
        raise lookup_error
    if uncertain:
        raise interrupted_observation(observing)
    if interrupted:
        if recovery is None:
            raise interrupted_observation(pending)
        receipt = path.with_suffix(f".recovery-{uuid4().hex}.json")
        with archive(receipt) as output:
            json.dump({"interrupted_job": json.loads(pending.read_text(encoding="utf-8")),
                       "evidence": recovery}, output, indent=2)
            output.write("\n")
        clear_observation(pending)
        print(f"Resolved interrupted observation in {receipt}", flush=True)
        return
    if not approved:
        with archive(path) as output:
            json.dump(evidence, output, indent=2)
            output.write("\n")
    clear_observation(pending)
    print(f"Archived pre-start failure in {path}", flush=True)


def ensure_stage(stage, sha, image, directory, *, attempts=range(1, 100), require_complete=False):
    for attempt in attempts:
        name = f"{stage}-{sha}-{attempt}"
        job = get_job(name)
        if job is not None:
            state = job_state(job, image)
            if state == "Complete":
                print(f"{name} Complete", flush=True)
                return
            if state == "Failed":
                if not require_complete:
                    archive_failure(job, directory)
                continue
        if require_complete:
            raise RuntimeError(f"Complete {stage} for {sha} before resuming regulations")
        if job is None:
            pattern = f"support-*-{sha}-*.unstarted"
            pending = next((entry for entry in directory.iterdir()
                            if entry.suffix in {".pending", ".observing"} and fnmatchcase(entry.stem, pattern)),
                           None)
            if pending is not None:
                raise interrupted_observation(pending)
            rendered = kubectl("set", "image", "--local", "-f", str(JOB_TEMPLATES / f"{stage}.yaml"),
                               f"support={image}", "-o", "json", stdout=subprocess.PIPE)
            manifest = json.loads(rendered.stdout)
            manifest["metadata"]["name"] = name
            kubectl("create", "-f", "-", input=json.dumps(manifest))
        deadline = time.monotonic() + WAIT_SECONDS
        while True:
            job = get_job(name)
            if job is None:
                raise RuntimeError(f"{name} disappeared before completion")
            state = job_state(job, image)
            if state == "Complete":
                print(f"{name} Complete", flush=True)
                return
            if state == "Failed":
                archive_failure(job, directory)
                raise RuntimeError(f"{name} Failed. Fix the cause and rerun this release.")
            if time.monotonic() >= deadline:
                raise RuntimeError(f"{name} is still active. Check its status and rerun this release.")
            time.sleep(POLL_SECONDS)
    raise RuntimeError(f"No available attempt for {stage} and {sha}")


def unstarted_attempt(name, sha):
    pattern = rf"({'|'.join(STAGES)})-{sha}-([1-9][0-9]?)"
    match = re.fullmatch(pattern, name)
    if not match:
        raise RuntimeError("Specify the exact failed Job name for this release")
    return match[1], int(match[2])


def failed_job_for_image(name, image):
    job = get_job(name)
    if job is None or job_state(job, image) != "Failed":
        raise RuntimeError(f"{name} is not a failed Job for {image}")
    return job


def resume_unstarted(name, sha, image, directory):
    stage, attempt = unstarted_attempt(name, sha)
    if attempt == 99 or get_job(f"{stage}-{sha}-{attempt + 1}") is not None:
        raise RuntimeError(f"{name} has no unused next attempt")
    job = failed_job_for_image(name, image)
    if archive_path(job, directory, "log").is_file():
        raise RuntimeError(f"{name} has archived logs. Rerun the regular release command.")
    if stage == "support-regulations":
        ensure_stage("support-migrate", sha, image, directory, require_complete=True)
    archive_unstarted(job, archive_path(job, directory, "unstarted.json"))
    ensure_stage(stage, sha, image, directory, attempts=(attempt + 1,))


def resolve_interrupted_observation(name, sha, image, directory, evidence_path):
    unstarted_attempt(name, sha)
    job = failed_job_for_image(name, image)
    path = archive_path(job, directory, "unstarted.json")
    if not path.with_suffix(".pending").is_file():
        raise RuntimeError(f"No interrupted pre-start observation for {name}")
    recovery = evidence_path.read_text(encoding="utf-8")
    header, _, details = recovery.partition("\n")
    uid = job["metadata"]["uid"]
    if header != f"Job UID: {uid}" or not details.strip():
        raise RuntimeError(f"Recovery evidence must start with 'Job UID: {uid}' and explain how execution was ruled out")
    archive_unstarted(job, path, recovery=recovery)


def main():
    parser = argparse.ArgumentParser(description="Run support migration and regulation jobs for one release.")
    parser.add_argument("sha")
    parser.add_argument("log_directory", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--resume-unstarted", metavar="JOB_NAME")
    mode.add_argument("--resolve-interrupted-observation", metavar="JOB_NAME")
    parser.add_argument("--recovery-evidence", type=Path, metavar="FILE")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.sha):
        parser.error("Use an approved full Git SHA")
    if bool(args.resolve_interrupted_observation) != bool(args.recovery_evidence):
        parser.error("--resolve-interrupted-observation and --recovery-evidence must be used together")
    args.log_directory.mkdir(mode=0o700, exist_ok=True, parents=True)
    image = f"ghcr.io/lebind12/tourist-support:{args.sha}"
    try:
        if args.resume_unstarted:
            resume_unstarted(args.resume_unstarted, args.sha, image, args.log_directory)
        elif args.resolve_interrupted_observation:
            resolve_interrupted_observation(args.resolve_interrupted_observation, args.sha, image,
                                            args.log_directory, args.recovery_evidence)
        else:
            for stage in STAGES:
                ensure_stage(stage, args.sha, image, args.log_directory)
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
