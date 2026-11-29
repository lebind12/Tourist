#!/usr/bin/env python3
import argparse
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path

JOB_TEMPLATES = Path(__file__).resolve().parent / "jobs"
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


def archive_failure(job, directory):
    name = job["metadata"]["name"]
    path = directory / f"{name}-{job['metadata']['uid']}.log"
    if not path.is_file():
        with tempfile.NamedTemporaryFile(mode="wb", dir=directory, prefix=".archive-", delete=False) as log:
            temporary = Path(log.name)
            try:
                kubectl("logs", f"job/{name}", "--all-containers=true", stdout=log)
                log.flush()
                temporary.replace(path)
            finally:
                temporary.unlink(missing_ok=True)
    print(f"Archived failed Job {name} in {path}", flush=True)


def ensure_stage(stage, sha, image, directory):
    for attempt in range(1, 100):
        name = f"{stage}-{sha}-{attempt}"
        job = get_job(name)
        if job is not None and job_state(job, image) == "Failed":
            archive_failure(job, directory)
            continue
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
    raise RuntimeError(f"All 99 attempts for {stage} and {sha} were used")


def main():
    parser = argparse.ArgumentParser(description="Run support migration and regulation jobs for one release.")
    parser.add_argument("sha")
    parser.add_argument("log_directory", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.sha):
        parser.error("Use an approved full Git SHA")
    args.log_directory.mkdir(mode=0o700, exist_ok=True, parents=True)
    image = f"ghcr.io/lebind12/tourist-support:{args.sha}"
    try:
        for stage in ("support-migrate", "support-regulations"):
            ensure_stage(stage, args.sha, image, args.log_directory)
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
