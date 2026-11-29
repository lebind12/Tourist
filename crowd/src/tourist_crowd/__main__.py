import argparse
import fcntl
import logging
import os
import stat
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path

import uvicorn

from .access import ProductionAccess
from .api import RunManager, create_app
from .config import load
from .generator import Crowd, Limits, QueueClient, queue_origin, queue_port


def state_file_for(port: str) -> Path:
    return Path("/var/tmp") / f"tourist-crowd-{int(port)}" / "run.json"


@contextmanager
def own_state_file(path: Path):
    parent = path.parent
    try:
        parent.mkdir(mode=0o700, parents=True)
    except FileExistsError:
        pass
    else:
        os.chmod(parent, 0o700, follow_symlinks=False)
    directory = parent.lstat()
    if (not stat.S_ISDIR(directory.st_mode) or directory.st_uid != os.getuid()
            or (directory.st_mode & 0o777) != 0o700):
        raise ValueError(f"Traffic state directory must be owned by the current user with mode 0700: {parent}")
    lock_path = path.with_name(f"{path.name}.lock")
    with lock_path.open("a", encoding="utf-8") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError(f"Traffic state file is already in use: {path}") from error
        yield


def main() -> None:
    parser = argparse.ArgumentParser(description="Tourist holiday traffic generator")
    parser.add_argument("--port", type=int, default=18082)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")

    try:
        config = load()
        production = config.production
        if production is not None:
            origin = production.queue_origin
            state_file = production.state_file
            legacy_file = None
        else:
            port = queue_port(config.queue_internal_url)
            origin = queue_origin(port)
            state_file = state_file_for(port)
            legacy_file = Path(os.environ.get("CROWD_STATE_FILE", ".tourist-crowd/run.json")).resolve()
        queue_token = os.environ.get("TOURIST_QUEUE_CROWD_TOKEN", "")
        admin_token = os.environ.get("CROWD_ADMIN_TOKEN", "")
        public_token = os.environ.get("CROWD_PUBLIC_TOKEN", "")
        if not queue_token.strip() or (production is None and queue_token in (admin_token, public_token)):
            raise ValueError("Set a separate queue-app internal bearer token")

        async def generate(limits: Limits) -> None:
            async with QueueClient.connect(origin, queue_token) as client:
                crowd = Crowd(QueueClient(client), limits)
                try:
                    await crowd.run()
                finally:
                    logging.getLogger("uvicorn.error").info("Traffic metrics %s", asdict(crowd.metrics))

        with own_state_file(state_file):
            manager = RunManager(generate, state_file=state_file, legacy_state_file=legacy_file,
                                 max_waiting=config.max_waiting)
            access = ProductionAccess(production.jwks_url) if production is not None else None
            app = create_app(manager, admin_token=admin_token, public_token=public_token, production=access)
            uvicorn.run(app, host=config.bind_host, port=args.port, workers=1, proxy_headers=False)
    except (ValueError, OSError) as error:
        parser.error(str(error))

if __name__ == "__main__":
    main()
