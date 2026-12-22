# Relay · Phase 1

A local status page and health API for the messenger described in [PROJECT.md](PROJECT.md).

## Quick start

Install Git and Docker with the Compose plugin (Docker Desktop or Docker Engine with Compose). Start Docker in Linux container mode. Clone the repository and open a terminal in the checkout. All language runtimes, tests and data services run in containers.

**Windows PowerShell 5.1 or PowerShell 7**

```powershell
.\setup.ps1
```

If Windows blocks local scripts, run the trusted checkout with a process-only policy, for example `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\setup.ps1`. Substitute the other script names as needed.

**macOS or Linux**

```sh
./setup.sh
```

Setup creates a local, Git-ignored `.env` from [.env.example](.env.example) with a random database password only when absent. It builds the images, applies migrations and waits for healthy services. The migration container should exit with code 0. Rerun setup after code changes. Existing settings and database volumes are preserved.

Open [Relay](http://127.0.0.1:3000/) using the default port, or use the web port printed by setup. Select **Check again** to refresh the status.

## Tests and verification

Run these after setup on a local stack only. Run tests before verification because verification briefly interrupts Redis.

| Task | PowerShell | macOS and Linux |
| --- | --- | --- |
| Backend, database integration, frontend and TypeScript checks | `.\test.ps1` | `./test.sh` |
| Simulate a Redis outage | `.\verify.ps1` | `./verify.sh` |
| Stop services, keeping data | `docker compose stop` | `docker compose stop` |

Verification runs HTTP checks from the API container. It checks request IDs and expects direct and Next.js readiness to go from 200 to 503 and back to 200 while liveness stays at 200. On a failed check it exits nonzero and attempts to restore Redis. If Docker was interrupted, rerun setup.

## Ports and separate checkouts

Edit these settings in `.env` and rerun setup. Ports bind to localhost. Redis stays private to Compose.

| Setting | Default |
| --- | --- |
| `WEB_HOST_PORT` | 3000 |
| `API_HOST_PORT` | 8000 |
| `POSTGRES_HOST_PORT` | 5433 |

For a second checkout, set a unique `COMPOSE_PROJECT_NAME` and unused ports **before** first setup to isolate the database and services. Keep these values for subsequent commands. For example, in PowerShell set the following in the same terminal.

```powershell
$env:COMPOSE_PROJECT_NAME = 'relay-alt'
$env:WEB_HOST_PORT = '13000'
$env:API_HOST_PORT = '18000'
$env:POSTGRES_HOST_PORT = '15433'
```

In a POSIX shell use `export COMPOSE_PROJECT_NAME=relay-alt WEB_HOST_PORT=13000 API_HOST_PORT=18000 POSTGRES_HOST_PORT=15433`. Shell variables override `.env`. To persist these choices, put the same settings in the generated `.env`. The default project name is `relay-foundation`.

## Troubleshooting

- **Docker not running.** Start Docker Desktop or the Docker Engine service. Wait until `docker info` shows a server and `docker compose version` succeeds. Update Compose if it lacks `--wait` or `--wait-timeout`, then retry setup.
- **Port already in use.** Check `docker ps` for existing bindings. Change the affected host port in `.env` to a free port, check for shell overrides and rerun setup. Use the new port in the browser.
- **Unhealthy services or migration errors.** Check `docker compose ps -a` and `docker compose logs --tail 30 migrate api web`. Preserve the original database password. Changing it in `.env` alone cannot update an initialized volume.

See [architecture and local development](docs/foundation.md) for more details.
