# syntax=docker/dockerfile:1
FROM python:3.12-slim-bookworm AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev --no-install-project
COPY src/ src/
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev && \
    uv pip install --python .venv/bin/python \
      opentelemetry-distro==0.66b2 \
      opentelemetry-exporter-otlp-proto-http==1.45.2 \
      opentelemetry-instrumentation-logging==0.66b2 \
      opentelemetry-instrumentation-system-metrics==0.66b2 \
      opentelemetry-instrumentation-psycopg==0.66b2

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 \
    OTEL_PYTHON_LOG_AUTO_INSTRUMENTATION=true OTEL_PROPAGATORS=tracecontext \
    OTEL_TRACES_SAMPLER=always_on OTEL_TRACES_EXPORTER=otlp \
    OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/.venv /app/.venv
COPY src/ src/
COPY config/ config/
COPY sample/ sample/
RUN install -d -o 10001 -g 10001 /app/data
USER 10001:10001
ENTRYPOINT ["opentelemetry-instrument", "tourist-collector"]
CMD ["--help"]
