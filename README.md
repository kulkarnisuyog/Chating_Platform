# Relay · Phase 1

A local foundation for the messenger in [PROJECT.md](PROJECT.md). Only the status page and health API are implemented.

## Run with Docker Desktop and Windows PowerShell 5.1 or PowerShell 7

Use Linux containers. From a fresh checkout, replace the example directory with your actual path. Keep the generated password with the local database volume.

```powershell
Set-Location 'C:\Users\INTEL\Desktop\Coding\Chating_Platform'
if (!(Test-Path .env)) {
    (Get-Content .env.example).Replace('POSTGRES_PASSWORD=', "POSTGRES_PASSWORD=$([guid]::NewGuid().ToString('N'))") | Set-Content .env
}
docker compose up -d --build --wait
docker compose ps -a
curl.exe --noproxy '*' http://127.0.0.1:8000/health/live
curl.exe --noproxy '*' http://127.0.0.1:3000/health/ready
```

Open [Relay](http://127.0.0.1:3000/). The page checks once on load. Use **Check again** to refresh it. A successful migration container exits with code 0.

## Test while the stack is running

```powershell
docker compose -f compose.yaml -f compose.test.yaml build -q api web
docker compose -f compose.yaml -f compose.test.yaml run --rm --no-deps api
docker compose -f compose.yaml -f compose.test.yaml run --rm --no-deps web sh -c 'npm test && npm run typecheck'
.\verify.ps1
```

Run `verify.ps1` only on the local development stack. It uses Windows `curl.exe` to check request IDs and HTTP status codes. It briefly stops Redis and expects direct and proxied readiness to change from 200 to 503 and back to 200. Liveness must stay at 200. The script attempts to start Redis and waits for it to become healthy even if a check fails. Check `$LASTEXITCODE` for 0 on success or 1 on failure.

If Windows PowerShell 5.1 disables local scripts by default, run the trusted checkout with a process-only execution policy. This leaves the system policy unchanged.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\verify.ps1
```

```powershell
docker compose logs --tail 30 api migrate
docker compose stop
```

See [architecture and local development](docs/foundation.md) for configuration, migrations and troubleshooting.
