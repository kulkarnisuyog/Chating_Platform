# Foundation

Nginx publishes one HTTPS application origin and a separate loopback HTTPS documentation origin. It proxies the status page to Next.js on loopback in their shared network namespace. It forwards health, API and documentation requests to FastAPI on a private Unix socket. Only the API and Nginx mount the project socket volume. FastAPI has no TCP listener. The Nginx health check exercises both upstreams. See [ingress and OTP checks](authentication.md) for the trust boundary.

FastAPI owns one SQLAlchemy async engine and Redis client per process. Each readiness probe opens its own database session for SELECT 1 and runs Redis PING concurrently. Each operation has a two-second budget. Compose uses readiness for startup and health reporting. The process-only liveness endpoint remains available during dependency outages. The page allows five seconds before treating the API as unreachable.

PostgreSQL is the durable store. Compose waits for it before running Alembic once, then gates API startup on successful migration and Redis health. Revision 0001 creates only Alembic's version bookkeeping. Application schema decisions belong to later phases. Redis is disposable. The current Compose configuration is for a trusted local machine.

## Development

- Rebuild with `docker compose up -d --build --wait` after editing source. Test images have separate tags so test tools stay outside the runtime environments.
- Use the relay database and role at 127.0.0.1 on the configured POSTGRES_HOST_PORT (default 5433) with the password in .env. Changing .env alone does not rotate an initialized database password. If startup fails check the migration exit status, original password and port availability. Preserve the pgdata volume.
- Inspect schema with `docker compose exec db psql -U relay -d relay -c '\dt'`. See the [current identity schema](database.md) for revision 0002. Add revisions in backend/migrations/versions and review before applying. Register models in backend/app/db/models.py before generating migrations.
- Set LOG_LEVEL in .env. INFO includes lifecycle and HTTP events. APP_ENV=production selects JSON formatting and disables development-only authentication options. Request logs use generated UUIDs and route templates. Tracebacks keep frame locations and exception class only. Never put sensitive data in route templates or event names.
