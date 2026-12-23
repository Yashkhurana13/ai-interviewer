FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1
RUN useradd --system --uid 10001 worker
WORKDIR /app
COPY apps/agent/jobs ./jobs
USER worker
CMD ["python", "-m", "jobs.runner"]
