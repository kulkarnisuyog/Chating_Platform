# Foundation

The Next.js App Router serves the root page. The status component requests the same-origin /health/ready endpoint. Next rewrites that exact path to the internal API service at build time. No public Redis port or browser CORS configuration is needed.

FastAPI owns one SQLAlchemy async engine and Redis client per process. Each readiness probe opens its own database session for SELECT 1 and runs Redis PING concurrently. Each operation has a two-second budget. The process-only liveness endpoint lets the API stay running through dependency outages. The page allows five seconds before treating the API as unreachable.

PostgreSQL is the durable store. Compose waits for it before running Alembic once, then gates API startup on successful migration and Redis health. Revision 0001 creates only Alembic's version bookkeeping. Application schema decisions belong to later phases. Redis is disposable. The current Compose configuration is for a trusted local machine.

## Development

- Rebuild with `docker compose up -d --build --wait` after editing source. Test images have separate tags so test tools stay outside the runtime environments.
- Use the relay database and role at 127.0.0.1 port 5433 with the password in .env. Changing .env alone does not rotate an initialized database password. If startup fails check the migration exit status, original password and port availability. Preserve the pgdata volume.
- Inspect schema with `docker compose exec db psql -U relay -d relay -c '\dt'`. Add revisions in backend/migrations/versions and review before applying. Import future model metadata in migrations/env.py before generating migrations.
- Set LOG_LEVEL in .env. INFO includes lifecycle and HTTP events. APP_ENV=production selects JSON formatting only. Request logs use generated UUIDs and route templates. Tracebacks keep frame locations and exception class only. Never put sensitive data in route templates or event names.
- For host-side development use Python 3.12+ and uv in backend, export POSTGRES_PASSWORD and POSTGRES_PORT=5433, and provide a separate local Redis on localhost:6379. Use Node 24 and npm ci in frontend. npm run dev defaults to the local API on port 8000. The Compose workflow needs no host language tools.
