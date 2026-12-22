# Foundation

The Next.js App Router serves the root page. The status component requests the same-origin /health/ready endpoint. Next rewrites that exact path to the internal API service at build time. No public Redis port or browser CORS configuration is needed.

FastAPI owns one SQLAlchemy async engine and Redis client per process. Each readiness probe opens its own database session for SELECT 1 and runs Redis PING concurrently. Each operation has a two-second budget. Compose uses readiness for startup and health reporting. The process-only liveness endpoint remains available during dependency outages. The page allows five seconds before treating the API as unreachable.

PostgreSQL is the durable store. Compose waits for it before running Alembic once, then gates API startup on successful migration and Redis health. Revision 0001 creates only Alembic's version bookkeeping. Application schema decisions belong to later phases. Redis is disposable. The current Compose configuration is for a trusted local machine.

## Development

- Rebuild with `docker compose up -d --build --wait` after editing source. Test images have separate tags so test tools stay outside the runtime environments.
- Use the relay database and role at 127.0.0.1 on the configured POSTGRES_HOST_PORT (default 5433) with the password in .env. Changing .env alone does not rotate an initialized database password. If startup fails check the migration exit status, original password and port availability. Preserve the pgdata volume.
- Inspect schema with `docker compose exec db psql -U relay -d relay -c '\dt'`. See the [current identity schema](database.md) for revision 0002. Add revisions in backend/migrations/versions and review before applying. Register models in backend/app/db/models.py before generating migrations.
- Set LOG_LEVEL in .env. INFO includes lifecycle and HTTP events. APP_ENV=production selects JSON formatting only. Request logs use generated UUIDs and route templates. Tracebacks keep frame locations and exception class only. Never put sensitive data in route templates or event names.
