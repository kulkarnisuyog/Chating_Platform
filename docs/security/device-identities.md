# Frap-E device enrollment (3.3c)

On HTTPS, finish onboarding and choose **Devices → Set up identity**. Enrollment is opt-in. It proves possession of a signing key during an authenticated session. It does not verify another person's keys or prevent a malicious directory from substituting keys. This checkpoint creates no MLS KeyPackages, groups, ratchets, messages or history. The synthetic prototype stays in the test image. Rollback and concurrent messaging writers remain unresolved and no messaging state may advance before 3.3d.

## Local custody

Each browser origin partitions IndexedDB records by account and server device UUID. The installation UUID only helps select an existing device at login. Neither it nor a phone number grants authority. A different origin, including another port, has separate storage.

The browser generates an Ed25519 key pair and a non-exportable AES-256-GCM wrapping key. Web Crypto requires the newly generated signing key to be extractable for wrapping. The browser immediately wraps it as PKCS#8 with a random 96-bit IV. The application handles only wrapped bytes. The authenticated data binds the purpose, format version, account, device, identity, algorithm and public key. Activation changes only local bookkeeping. It never re-encrypts with an old IV.

A strict IndexedDB transaction stores the pending record before the first challenge request. Read back, unwrap as a non-exportable signing handle and verify a local, purpose-separated signature against the saved public key. The browser repeats this check on the Devices screen after matching the server record. It never retains an unlocked key between operations. There is no serialized MLS state to decode here. Web Crypto unwraps directly into a handle.

The authentication Web Lock serializes enrollment, refresh, login, logout and forgetting across tabs. The client checks the current authenticated generation, account, session and device and refuses expired access. A session rejection locks access when detected. JavaScript cannot guarantee physical erasure. Same-origin malicious code could use the wrapping handle to decrypt or replace material, inspect data or sign as the user. Do not treat browser storage as hardware protection.

## Registration

All three routes require an active, onboarded account. Both writes require the configured exact Origin, `X-Relay-CSRF: 1`, bearer authentication and a request body of at most 4096 bytes. Responses use `Cache-Control: no-store`.

| Method and path under `/api/v1/devices/current/identity` | Contract |
| --- | --- |
| GET | Return the authenticated account, device, session, identity UUID, status and public key. A new device receives a candidate UUID. A retry uses the saved pending UUID even if the original request never arrived. |
| POST `/challenge` | Send `identity` and `public_key`. Reserve the UUID and public key for this device. Return that binding, challenge UUID, random 32-byte nonce and Unix expiry in seconds. |
| POST | Send `challenge_id`, `nonce` and `signature`. The server reconstructs the signed data using its own session, origin and stored binding. Successful registration and challenge consumption commit together. |

The [registration vectors](../../backend/tests/registration.json) are shared between the two test suites. They contain only public inputs, signatures and expected encodings. The exact encoding is compact UTF-8 JSON arrays, with lowercase hyphenated UUIDs and lowercase hex for binary fields. The application credential contains the label `Frap-E device`, version 1, account UUID, device UUID and identity UUID, in that order. The signing statement contains these ordered fields.

1. `Frap-E device enrollment`, version 1 and origin.
2. Account, device, session and identity UUIDs.
3. `Ed25519`, public key and hex-encoded credential.
4. Challenge UUID, nonce and integer expiry.

The database retains only the nonce digest. A fresh challenge supersedes the previous one. A pending UUID and key remain bound across challenge expiry, failed writes and login sessions. Different owners, different keys, already registered identities and revoked bindings cannot take that reservation. PostgreSQL serializes operations with account revocation and refresh. Invalid proofs never activate the binding.

| Configuration | Default |
| --- | ---: |
| IDENTITY_CHALLENGE_SECONDS | 120 |
| IDENTITY_CHALLENGES_PER_10M per device | 5 |
| IDENTITY_CHALLENGES_PER_HOUR per account | 20 |
| IDENTITY_ATTEMPTS_PER_10M per device | 5 |

Challenge issuance opportunistically deletes challenges more than 24 hours past expiry. Redis failure blocks enrollment writes. Device revocation and logout remain available without Redis.

## Recovery and removal

- If local creation fails, send no challenge. If a challenge or response is lost, check status again. Retry the original pending binding with a fresh challenge. When registration already succeeded, confirm the identical key and UUID locally without reposting. A missing, corrupt or conflicting record blocks enrollment on that binding.
- Normal logout **retains the encrypted identity**, replacing the earlier erase-on-logout default. Expiry, refresh replay and session termination also retain it. Account switching isolates the records. The same account and unrevoked installation resolve to the same device.
- **Forget this device** and current-device revocation commit a pending removal marker and erase the local record atomically before network dispatch. A failed transaction leaves the previous record intact and sends nothing. While pending, identity operations are blocked. On launch the next successful refresh or login retries removal for the matching account before enabling identity use. Offline clients need connectivity. If the session is invalid, sign in again to finish. No bearer is saved to complete removal. When an earlier deletion already succeeded, a later login on a replacement device can confirm the old device is absent.
- Revoking another device cannot erase a remote browser immediately. On subsequent login to the same account with a new device ID, the browser removes old records confirmed absent from the authenticated device list. Clearing all site data can also remove local pending markers. Use another session to check and revoke the old device in that case.
- Replacement requires explicit removal, fresh login and a new enrollment. The revoked row stays revoked. There is no automatic recovery of trust or history.

## Dependencies

The browser uses built-in Web Crypto and existing IndexedDB support. The API verifies Ed25519 with PyNaCl 1.6.2 (Apache-2.0), backed by libsodium. The lockfile adds cffi 2.1.1 (MIT-0) and pycparser 3.12 (BSD-3-Clause). PyPI's version metadata listed no advisories for these three packages at review time. This check is limited to that advisory feed.
