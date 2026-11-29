import argparse
import logging
import os
from dataclasses import asdict
from pathlib import Path

import uvicorn

from .api import RunManager, create_app
from .config import load
from .generator import Crowd, Limits, QueueClient, queue_port


def main() -> None:
    parser = argparse.ArgumentParser(description="Tourist local holiday traffic generator")
    parser.add_argument("--port", type=int, default=18082)
    args = parser.parse_args()

    try:
        config = load()
        port = queue_port(config.queue_internal_url)
        state_file = Path(os.environ.get("CROWD_STATE_FILE", ".tourist-crowd/run.json"))
        queue_token = os.environ.get("TOURIST_QUEUE_CROWD_TOKEN", "")
        admin_token = os.environ.get("CROWD_ADMIN_TOKEN", "")
        public_token = os.environ.get("CROWD_PUBLIC_TOKEN", "")
        if not queue_token.strip() or queue_token in (admin_token, public_token):
            raise ValueError("Set a separate queue-app internal bearer token")

        async def generate(limits: Limits) -> None:
            async with QueueClient.open(port, queue_token) as client:
                crowd = Crowd(QueueClient(client), limits)
                try:
                    await crowd.run()
                finally:
                    logging.getLogger("uvicorn.error").info("Traffic metrics %s", asdict(crowd.metrics))

        manager = RunManager(generate, state_file=state_file, max_waiting=config.max_waiting)
        app = create_app(manager, admin_token=admin_token, public_token=public_token)
    except (ValueError, OSError) as error:
        parser.error(str(error))

    uvicorn.run(app, host="127.0.0.1", port=args.port, workers=1, proxy_headers=False)


if __name__ == "__main__":
    main()
