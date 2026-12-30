# Frap-E · Browser security

Nginx serves the status page, health checks and web authentication API on one origin. See the [identity schema](docs/database.md), [authentication contract](docs/authentication.md), [profiles and search](docs/profiles.md) and [devices](docs/devices.md).

Open Frap-E on the exact origin printed by setup. For local development, use a fictional international phone number such as `+12025550123` and enter the six-digit code shown by the development provider. No SMS is sent. New accounts must choose a permanent username and a display name. Returning accounts open their profile. Sign-in requires Web Locks, IndexedDB and local storage on loopback or trusted HTTPS.

## Upgrading a Phase 1 development checkout

For an existing local `.env`, run **`.\setup.ps1 -InitializeDevelopment`** or **`./setup.sh --initialize-development`** once. This explicitly selects development defaults for absent settings, writes missing settings and independent secrets to a Git-ignored `.env.development` sidecar, preserves `.env` and applies migrations through 0005. Existing empty or invalid entries must be corrected separately. Do not use this option for production.

When the sidecar exists, setup and verification load it first, then `.env`. For manual Compose commands in such checkouts, use `docker compose --env-file .env.development --env-file .env` in place of `docker compose` below.

Regular setup leaves an existing `.env` unchanged. An absent or unknown APP_ENV prevents startup. A production configuration must disable the mock provider.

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

On first use, choose a strong passphrase for the local issuing CA. Review the root fingerprint and trust scope. Type `TRUST` only if you approve, then confirm the OS prompt if shown. Declining stops setup before service changes. See [development HTTPS](docs/development-https.md) for trust stores, removal, renewal, Linux prerequisites and browser-specific checks. Never bypass a certificate warning.

Setup creates a local, Git-ignored `.env` from [.env.example](.env.example) with an independent database password and two authentication secrets only when absent. It builds the images, applies migrations and waits for healthy services. The migration container should exit with code 0. Rerun setup after code changes. Existing settings and database volumes are preserved.

Open [Frap-E](https://localhost:3000/) using the default port, or use the web port printed by setup. Open [System status](https://localhost:3000/status) to check service health without signing in.

### Optional hot reload

After HTTPS setup, use this command from the repository root with `APP_ENV=development`. If you have a `.env.development` sidecar, include the two `--env-file` options described above.

```sh
docker compose -f compose.yaml -f compose.hmr.yaml up -d --build --wait
```

Open the same HTTPS URL and edit a component under `frontend/src`. For example, change the heading in [Status.tsx](frontend/src/features/status/Status.tsx) while viewing `/status`. The container reads the source through a read-only bind mount. Rebuild for dependency or configuration changes. This mode exposes development tooling and [relaxes the browser policy](docs/security/browser-hardening-plan.md#development-hot-reload). Use only fictional accounts on a trusted local machine.

Rerun `.\setup.ps1` or `./setup.sh` to return to the production build and strict policy. Reload open tabs after switching modes.

### Local URLs through Nginx

| Route | Default URL |
| --- | --- |
| Account entry | [Frap-E](https://localhost:3000/) |
| Sign-in and setup | `/login`, `/onboarding` |
| Profiles and discovery | `/profile`, `/search`, `/users/{id}` |
| Account security | `/settings/devices`, `/settings/sessions` |
| System status | [Service health](https://localhost:3000/status) |
| Session diagnostics | [Browser session panel](https://localhost:3000/session) |
| Interactive API | [Swagger UI](https://127.0.0.1:8443/docs) |
| Liveness and readiness | [Live](https://localhost:3000/health/live) · [Ready](https://localhost:3000/health/ready) |
| Request an OTP | POST `https://localhost:3000/api/v1/auth/otp/request` |
| Verify it once | POST `https://localhost:3000/api/v1/auth/otp/verify` |

Use the exact application origin printed by setup. Remove any old HTTP `WEB_ORIGIN` override or set it to the exact HTTPS localhost origin. Sign in again after moving from HTTP. Swagger runs on a separate host for development reference. Use the app for authenticated requests. Use only fictional numbers in development.

The former direct API port 8000 is closed. Existing API_HOST_PORT entries have no effect. Docker Desktop can map all host traffic to one gateway address, so local browsers may share an IP quota. Follow the [production deployment check](docs/authentication.md#production-deployment-check) before exposing any service.

## Tests and verification

The test scripts build an isolated stack with temporary PostgreSQL and Redis storage. They also recreate a [private continuity authority](docs/security/continuity-authority.md) and its separate database, then remove only the disposable test project's volumes on exit. Account and session flows run over certificate-verified HTTPS in Chromium, Firefox and WebKit. Only the insecure-context rejection case uses HTTP. The [browser security tests](docs/security/browser-hardening-plan.md#enforced-browser-policy-32a2) exercise the enforced CSP and response headers. All test trust stores are disposable. They can run without the development stack. Verification briefly interrupts the running development Redis service and requires setup first.

| Task | PowerShell | macOS and Linux |
| --- | --- | --- |
| Backend, database integration, frontend, TypeScript and browser checks | `.\test.ps1` | `./test.sh` |
| Isolated hot reload in all three browsers | `.\test.ps1 -HotReload` | `./test.sh --hmr` |
| Simulate a Redis outage | `.\verify.ps1` | `./verify.sh` |
| Stop services, keeping data | `docker compose stop` | `docker compose stop` |

Verification runs certificate-verified HTTPS checks from the API container. It checks the web page and request IDs and expects readiness through Nginx to go from 200 to 503 and back to 200 while liveness stays at 200. On a failed check it exits nonzero and attempts to restore Redis. If Docker was interrupted, rerun setup.

The [3.2a.3 security checks](docs/security/browser-hardening-plan.md#security-tests-32a3) run with the regular test suite. They cover authenticated navigation, stored markup, logout and account changes, browser storage, service workers, certificate rejection and log privacy.

## Ports and separate checkouts

Edit these settings in `.env` and rerun setup. Ports bind to localhost. Redis stays private to Compose.

| Setting | Default |
| --- | --- |
| `WEB_HOST_PORT` | 3000 |
| `DOCS_HOST_PORT` | 8443 |
| `POSTGRES_HOST_PORT` | 5433 |

For a second checkout, set a unique `COMPOSE_PROJECT_NAME` and unused ports **before** first setup to isolate the database and services. Keep these values for subsequent commands. For example, in PowerShell set the following in the same terminal.

```powershell
$env:COMPOSE_PROJECT_NAME = 'relay-alt'
$env:WEB_HOST_PORT = '13000'
$env:DOCS_HOST_PORT = '18443'
$env:POSTGRES_HOST_PORT = '15433'
```

In a POSIX shell use `export COMPOSE_PROJECT_NAME=relay-alt WEB_HOST_PORT=13000 DOCS_HOST_PORT=18443 POSTGRES_HOST_PORT=15433`. Shell variables override `.env`. To persist these choices, put the same settings in the generated `.env`. The default project name is `relay-foundation`.

## Troubleshooting

- **Missing `run-setup-first.env`.** Run `.\setup.ps1` or `./setup.sh` before direct Compose commands, including hot reload. Existing valid certificate installations need setup once to prepare the [TLS mounts](docs/development-https.md#startup-checks). Never create the marker files by hand.
- **`root.crt` is a directory or a TLS file is missing.** Stop and inspect the configured TLS directory. Preserve existing files and trust records. Setup does not delete or replace a malformed hierarchy.

- **Docker not running.** Start Docker Desktop or the Docker Engine service. Wait until `docker info` shows a server and `docker compose version` succeeds. Update Compose if it lacks `--wait` or `--wait-timeout`, then retry setup.
- **Port already in use.** Check `docker ps` for existing bindings. Change the affected host port in `.env` to a free port, check for shell overrides and rerun setup. Use the new port in the browser.
- **Unhealthy services or migration errors.** Check `docker compose ps -a` and `docker compose logs --tail 30 migrate api web`. Preserve the original database password. Changing it in `.env` alone cannot update an initialized volume.

See [architecture and local development](docs/foundation.md) for more details.
