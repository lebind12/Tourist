"""Run the crowd image under the same setgid and UID conditions as the AKS PVC."""

import os
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path


def check_in_container() -> None:
    volume = Path("/tmp/crowd-pvc")
    volume.mkdir(exist_ok=True)
    os.chown(volume, 0, 10001)
    os.chmod(volume, 0o2775)
    os.setgroups([10001])
    os.setgid(10001)
    os.setuid(10001)

    state = volume / "state"
    env = os.environ | {
        "CROWD_PROFILE": "production",
        "CROWD_BIND_HOST": "127.0.0.1",
        "CROWD_STATE_FILE": str(state / "run.json"),
        "CROWD_JWKS_URL": "http://booking-app:8080/member/.well-known/jwks.json",
        "TOURIST_QUEUE_CROWD_TOKEN": "pvc-smoke-test",
    }
    print(f"volume={oct(stat.S_IMODE(volume.stat().st_mode))} uid={os.getuid()} gid={os.getgid()}", flush=True)
    for attempt in ("new-directory", "existing-setgid-directory"):
        expected_mode = 0o700
        if state.exists():
            os.chmod(state, 0o2700)
            expected_mode = 0o2700
        with subprocess.Popen([sys.executable, "-m", "tourist_crowd"], env=env) as child:
            try:
                for _ in range(100):
                    if child.poll() is not None:
                        mode = oct(stat.S_IMODE(state.stat().st_mode)) if state.exists() else "absent"
                        raise AssertionError(f"crowd exited at {attempt}. state mode={mode}")
                    try:
                        with urllib.request.urlopen("http://127.0.0.1:18082/ready", timeout=1) as response:
                            assert response.status == 200
                        break
                    except urllib.error.URLError:
                        time.sleep(0.1)
                else:
                    raise AssertionError(f"crowd never became ready at {attempt}")
                mode = stat.S_IMODE(state.stat().st_mode)
                assert mode == expected_mode, (attempt, oct(mode))
                print(f"{attempt}: ready=200, state mode={oct(mode)}", flush=True)
            finally:
                if child.poll() is None:
                    child.terminate()
                    child.wait(timeout=10)


if __name__ == "__main__":
    if sys.argv[1] == "--inside":
        check_in_container()
    else:
        subprocess.run(
            ["docker", "run", "--rm", "-i", "--pull=never", "--network", "none", "--user", "0:0",
             "--tmpfs", "/tmp/crowd-pvc:rw",
             "--entrypoint", "python", sys.argv[1], "-", "--inside"],
            input=Path(__file__).read_bytes(), check=True,
        )
