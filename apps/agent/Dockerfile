FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1
# ffmpeg joins the recording segments of an interview (jobs/handlers/stitch.py).
RUN apt-get update && apt-get install --yes --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 worker
WORKDIR /app
COPY apps/agent/jobs ./jobs
USER worker
CMD ["python", "-m", "jobs.runner"]
