# 3.3f isolated browser qualification

Read the [criteria](../../docs/security/provider-criteria.md) and [results](../../docs/security/provider-qualification.md). This opt-in experiment uses disposable test services only. It has no production routes, persistent keys or host trust changes. The unmodified security policy is expected to block the Wasm qualification and return a failing status. Do not add this experiment to the passing application suite.

## Build from the repository root

**Build-tool warning.** The [CLI audit](../../docs/security/provider-qualification.md#openmls) failed. Reproduction is limited to isolated analysis of the pinned synthetic inputs. Do not use this toolchain on third-party artifacts or for releases.

Use Linux containers in Docker with Compose and the default Docker builder so later stages can resolve the local image tags. No host Rust, Node or browser installation is needed. Reserve these local tags for this experiment. Stop on any failed build.

```sh
docker build --target rust_peer -t frape-33f-rust -f frontend/Dockerfile.browser frontend
docker build --target mls -t frape-33f-mls -f frontend/Dockerfile.browser frontend
docker build -t frape-33f-browsers -f frontend/Dockerfile.browser frontend
docker build -t frape-33f-wasm-web -f experiments/provider-qualification/Dockerfile.wasm experiments/provider-qualification
docker build --progress plain --no-cache -t frape-33f-lab -f experiments/provider-qualification/Dockerfile.lab experiments/provider-qualification
```

The Wasm image enables the pinned crate's js feature in a private copy of the native peer manifest. The additive lock patch pins web-time 1.1.0 and enables dependencies already locked for wasm-bindgen and getrandom. A native lock change requires reviewing the patch. The last build checks for the exported function and prints raw and gzip level 9 byte lengths. The Wasm probe exposes only a synthetic KeyPackage length. It is not an OpenMLS application adapter.

## Run

Use a fresh shell to scope the temporary variables. In PowerShell use:

```powershell
$env:RELAY_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:RELAY_AUTHORITY_PASSWORD = [guid]::NewGuid().ToString('N')
$env:COMPOSE_PROJECT_NAME = "frape-lab-" + [guid]::NewGuid().ToString('N')
```

In a POSIX shell use:

```sh
export RELAY_TEST_PASSWORD="$(od -An -N16 -tx1 /dev/urandom | tr -d '[:space:]')"
export RELAY_AUTHORITY_PASSWORD="$(od -An -N16 -tx1 /dev/urandom | tr -d '[:space:]')"
export COMPOSE_PROJECT_NAME="frape-lab-$(od -An -N16 -tx1 /dev/urandom | tr -d '[:space:]')"
```

Run these commands individually from that shell. Use the final cleanup command even after a failed case. The ordinary three browser spec files use the original test image. Only the last run selects the additional image. Keep its Compose override off build commands.

```sh
docker compose -f compose.test.yaml build browser-api browser-web gateway gateway-tls browsers authority
docker compose -f compose.test.yaml up -d --wait test-db test-cache authority-db
docker compose -f compose.test.yaml run -T --rm --no-deps authority python -m checkpoints.durable provision
docker compose -f compose.test.yaml up -d --wait browser-web
docker compose -f compose.test.yaml run -T --rm --no-deps browsers sh /tool/test/accounts.sh mls.spec.ts checkpoint.spec.ts security.spec.ts --reporter=list
docker compose -f compose.test.yaml -f experiments/provider-qualification/compose.yaml run -T --rm --no-deps browsers sh /tool/test/accounts.sh qualification.spec.ts --reporter=list
docker compose -f compose.test.yaml down -v
```

To reproduce the report's separation of workloads, use a new project for each run, repeating setup and cleanup. The isolated runner installs the public test CA in the disposable container only. The qualification spec inserts nonce-authorized scripts in an intercepted status document. Browser code performs all provider operations under the server's original headers. Each engine reports measurements or a failed assertion. A missing CSP event does not establish that the module ran.
