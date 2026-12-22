FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim AS base
WORKDIR /srv
ENV PATH="/srv/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev
COPY app app
COPY migrations migrations
COPY alembic.ini .
CMD ["python", "-m", "app.main"]

FROM base AS test
RUN uv sync --locked
COPY tests tests
CMD ["pytest", "-q"]

FROM base
USER 10001
