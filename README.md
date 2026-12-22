# Relay · Phase 1

A local foundation for the messenger in [PROJECT.md](PROJECT.md). Only the status page and health API are implemented.

## Run with Docker Desktop and PowerShell 7

Use Linux containers. From a fresh checkout, replace the example directory with your actual path. Keep the generated password with the local database volume.

```powershell
Set-Location 'C:\Users\INTEL\Desktop\Coding\Chating_Platform'
if (!(Test-Path .env)) {
    (Get-Content .env.example).Replace('POSTGRES_PASSWORD=', "POSTGRES_PASSWORD=$([guid]::NewGuid().ToString('N'))") | Set-Content .env
}
docker compose up -d --build --wait
docker compose ps -a
Invoke-RestMethod -NoProxy http://127.0.0.1:8000/health/live
Invoke-RestMethod -NoProxy http://127.0.0.1:3000/health/ready
```

Open [Relay](http://127.0.0.1:3000/). The page checks once on load. Use **Check again** to refresh it. A successful migration container exits with code 0.

## Test while the stack is running

```powershell
docker compose -f compose.yaml -f compose.test.yaml build -q api web
docker compose -f compose.yaml -f compose.test.yaml run --rm --no-deps api
docker compose -f compose.yaml -f compose.test.yaml run --rm --no-deps web sh -c 'npm test && npm run typecheck'
.\verify.ps1
```

The final script briefly stops this project's Redis, checks both direct and proxied readiness for 503, restarts Redis in a finally block and checks for 200. Liveness should stay at 200. Run only on the local development stack.

```powershell
docker compose logs --tail 30 api migrate
docker compose stop
```

See [architecture and local development](docs/foundation.md) for configuration, migrations and troubleshooting.
