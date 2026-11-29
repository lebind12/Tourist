#!/usr/bin/env python3
import argparse
import json
import re
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

JOB_TEMPLATES = Path(__file__).resolve().parent / "jobs"
STAGES = ("support-migrate", "support-regulations")
POLL_SECONDS = 3
WAIT_SECONDS = 660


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


@contextmanager
def archive(path):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                     prefix=".archive-", delete=False) as output:
        temporary = Path(output.name)
        try:
            yield output
            output.flush()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def archive_failure(job, directory):
    name = job["metadata"]["name"]
    if archive_path(job, directory, "unstarted.json").is_file():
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


def archive_unstarted(job, directory):
    uid = job["metadata"]["uid"]
    pods = list_objects("pods", "-l", f"batch.kubernetes.io/controller-uid={uid}")
    events = list_objects("events", "--field-selector", f"involvedObject.uid={uid}")
    status = job["status"]
    uncounted = status.get("uncountedTerminatedPods") or {}
    pod_uids = {pod["metadata"]["uid"] for pod in pods}
    if (any(status.get(count) for count in ("active", "succeeded", "terminating"))
            or status.get("failed", 0) > len(pods) or uncounted.get("succeeded")
            or set(uncounted.get("failed", [])) - pod_uids):
        raise RuntimeError("Job status contains Pod history that does not establish a pre-start failure")
    if pods:
        for pod in pods:
            owned = any(owner.get("controller") and owner["kind"] == "Job" and owner["uid"] == uid
                        for owner in pod["metadata"].get("ownerReferences", []))
            if not owned or not support_never_started(pod):
                raise RuntimeError(f"Cannot verify that {pod['metadata']['name']} never started support")
            events.extend(list_objects("events", "--field-selector", f"involvedObject.uid={pod['metadata']['uid']}"))
    elif not any(event.get("reason") == "FailedCreate" and event["involvedObject"]["uid"] == uid
                 for event in events):
        raise RuntimeError("No retained Pod or Job event establishes that support never started")

    path = archive_path(job, directory, "unstarted.json")
    if not path.is_file():
        with archive(path) as output:
            json.dump({"job": job, "pods": pods, "events": events}, output, indent=2)
            output.write("\n")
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


def resume_unstarted(name, sha, image, directory):
    pattern = rf"({'|'.join(STAGES)})-{sha}-([1-9][0-9]?)"
    match = re.fullmatch(pattern, name)
    if not match:
        raise RuntimeError("Specify the exact failed Job name for this release")
    stage, attempt = match[1], int(match[2])
    if attempt == 99 or get_job(f"{stage}-{sha}-{attempt + 1}") is not None:
        raise RuntimeError(f"{name} has no unused next attempt")
    job = get_job(name)
    if job is None or job_state(job, image) != "Failed":
        raise RuntimeError(f"{name} is not a failed Job for {image}")
    if archive_path(job, directory, "log").is_file():
        raise RuntimeError(f"{name} has archived logs. Rerun the regular release command.")
    if stage == "support-regulations":
        ensure_stage("support-migrate", sha, image, directory, require_complete=True)
    archive_unstarted(job, directory)
    ensure_stage(stage, sha, image, directory, attempts=(attempt + 1,))


def main():
    parser = argparse.ArgumentParser(description="Run support migration and regulation jobs for one release.")
    parser.add_argument("sha")
    parser.add_argument("log_directory", type=Path)
    parser.add_argument("--resume-unstarted", metavar="JOB_NAME")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.sha):
        parser.error("Use an approved full Git SHA")
    args.log_directory.mkdir(mode=0o700, exist_ok=True, parents=True)
    image = f"ghcr.io/lebind12/tourist-support:{args.sha}"
    try:
        if args.resume_unstarted:
            resume_unstarted(args.resume_unstarted, args.sha, image, args.log_directory)
        else:
            for stage in STAGES:
                ensure_stage(stage, args.sha, image, args.log_directory)
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
