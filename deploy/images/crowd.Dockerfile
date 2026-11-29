# syntax=docker/dockerfile:1
FROM python:3.12-slim-bookworm AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev --no-install-project
COPY src ./src
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 \
    CROWD_PROFILE=production CROWD_STATE_FILE=/var/lib/tourist-crowd/state/run.json
COPY --from=build /app/.venv /app/.venv
COPY --from=build /app/src /app/src
RUN install -d -m 0700 -o 10001 -g 10001 /var/lib/tourist-crowd/state
USER 10001:10001
EXPOSE 18082
ENTRYPOINT ["python", "-m", "tourist_crowd"]
