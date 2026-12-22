FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim@sha256:531f855bda2c73cd6ef67d56b733b357cea384185b3022bd09f05e002cd144ca AS base
WORKDIR /srv
RUN mkdir -p /run/relay && chown 10001 /run/relay
ENV PATH="/srv/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev
COPY app app
COPY check_health.py .
COPY migrations migrations
COPY alembic.ini .
CMD ["python", "-m", "app.main"]

FROM base AS test
RUN uv sync --locked
COPY tests tests
CMD ["pytest", "-q"]

FROM base
USER 10001
