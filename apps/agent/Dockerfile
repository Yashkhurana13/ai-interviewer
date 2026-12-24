FROM python:3.11-slim-bookworm
# The bundled speech-detection runtime must not send usage telemetry from an interview server.
ENV PYTHONDONTWRITEBYTECODE=1 BACKUP_DIR=/var/lib/interviewer/backup ORT_DISABLE_TELEMETRY=1
# ffmpeg joins the recording segments of an interview (jobs/handlers/stitch.py).
RUN apt-get update && apt-get install --yes --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /usr/local/bin/uv
# Same layout as the repository: the interviewer reads /app/contracts and /app/config.
WORKDIR /app/apps/agent
COPY apps/agent/pyproject.toml apps/agent/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
ENV PATH=/app/apps/agent/.venv/bin:$PATH
COPY apps/agent/jobs ./jobs
COPY apps/agent/interviewer ./interviewer
COPY apps/agent/assets ./assets
COPY contracts /app/contracts
COPY config /app/config
# The crash backup holds interview text: only the agent user may read it.
RUN useradd --system --uid 10001 worker \
    && install --directory --owner worker --mode 700 /var/lib/interviewer/backup
USER worker
CMD ["python", "-m", "jobs.runner"]
