# Authentication decisions

## Configuration

Revision `0002` adds the four tables and `0003` enforces one outstanding refresh token per session, as described in [database.md](database.md). The API and migration process both validate configuration. Local installation and upgrade commands are in the [README](../README.md).

- Set `APP_ENV` explicitly to `development` or `production`. An absent, empty or unrecognized value prevents startup.
- Only explicit development mode accepts `OTP_PROVIDER=mock`. The provider setting defaults to `disabled`. No SMS provider is implemented.
- `JWT_SIGNING_SECRET` and `OTP_SECRET` each require at least 32 characters. Setup generates independent 32-byte random values encoded as hex. Both must differ from each other and from the database password. Keep them out of source control and logs.
- `WEB_ORIGIN` defaults in Compose to the HTTPS localhost origin for WEB_HOST_PORT. Set the exact public HTTPS origin in production. Cookies do not isolate ports. Do not run untrusted applications on the same host name. Keep production databases, Redis and secrets separate from development.
- Access tokens last 10 minutes, refresh inactivity expires after 30 days and absolute session age is capped at 90 days by default. A rotation never extends the absolute deadline.

## Development verification

Use the local [API documentation](https://127.0.0.1:8443/docs) with fictional phone numbers. No text messages are sent. Never expose the development provider publicly.

1. POST `/api/v1/auth/otp/request` with a JSON body containing `phone`, for example `+12025550123`. Use international format with a leading plus. The server validates the number and normalizes it to E.164.
2. HTTP 202 returns `challenge_id`, `expires_in`, `resend_after` and, only with the development mock, `development_otp`. Keep this six-digit string private. Responses are marked no-store.
3. POST `/api/v1/auth/otp/verify` with the same `phone`, the returned `challenge_id` and the six digits in `code`. Supply the browser headers below. An optional `installation_id` UUID identifies this browser installation. Persist the returned identifier for subsequent logins. Verification consumes the server-side Redis challenge before starting a PostgreSQL transaction. A failed transaction requires a new challenge. Extra client claims such as `verified` are rejected. A second use fails.

HTTP 200 returns `access_token`, `token_type`, `expires_in` (seconds), `account_id`, `device_id`, `session_id`, `installation_id` and `onboarding_required`. The latter stays true until the profile has a username and display name. Complete [onboarding](profiles.md) with PATCH `/api/v1/users/me`. [Device management](devices.md) is available even before onboarding. Store the access token in memory. The refresh token travels only in a cookie.

**3.3c changes the earlier erase-on-logout default.** Normal logout, logout everywhere, expiry and refresh replay lock the [device identity](security/device-identities.md) and retain its encrypted record. The client never caches an unlocked signing key. The same account and unrevoked installation return to the same server device UUID. Choose **Forget this device** to erase the local identity and revoke this device. Use that option on a shared browser.

Invalid input returns 422 without echoing the body. Wrong, expired or superseded codes return 401. A limit returns 429 with Retry-After in seconds. Disabled verification and Redis failures return 503.

| Control | Default |
| --- | --- |
| Challenge expiration and resend cooldown | 300 and 60 seconds |
| Requests per phone | 3 per 15 minutes and 10 per 24 hours |
| Requests per IP | 10 per 15 minutes |
| Failed attempts per challenge | 5, then invalidate |
| Failed attempts per phone and per IP | 10 and 30 per 15 minutes, then block for 15 minutes |

See [.env.example](../.env.example) for settings. [Redis scripting](https://redis.io/docs/latest/develop/programmability/eval-intro/) serializes each issue or verification transition. Request limits use rolling windows. Resends replace the challenge without clearing failure counters. Unknown challenge IDs count against the caller's IP only. Redis holds keyed digests of numbers, addresses and challenge-bound codes, with short-lived counters. Losing Redis state loses pending challenges and quotas. Nginx suppresses access and request error logs to avoid storing sensitive URLs. API events retain route templates and request IDs.

## Ingress verification

Nginx sets X-Forwarded-For to its TCP peer and strips X-Real-IP and Forwarded. Uvicorn forwarding middleware is disabled. The IP resolver only reads a single valid address on the private Unix socket. A TCP peer always uses its own address. Docker Desktop may translate host connections to a single gateway before Nginx sees them. This local limitation also affects the shared quota. Do not enable trust for arbitrary forwarded headers to work around it.

Linux CI runs `sh infrastructure/verify-ingress.sh` on a separate project. It checks zero backend port bindings, independent client addresses, repeated forged headers, and the 11th request from one client versus the first from another. The test-only probe is absent from the runtime image.

## Production deployment check

**Block release until this passes on the final network path.** Local Docker results cannot establish how an external load balancer or NAT handles addresses.

1. Before go-live, restrict the candidate ingress to two controlled networks with independently known, distinct public egress addresses. Exercise the intended DNS, TLS, load balancer and Nginx path. Disable the mock provider. Use the test probe only on an isolated preflight deployment with no production data.
2. From each source, request `/api/v1/ingress-probe` normally and again with repeated, deliberately incorrect X-Forwarded-For, X-Real-IP and Forwarded values. Require `ip` and the sole `xff` entry to equal that source's expected address on every request. Both other arrays must be empty. Repeat for every supported IP family.
3. Confirm direct access to Next.js and FastAPI is blocked. If both clients appear as one gateway, or supplied values survive, stop deployment. Correct source preservation at the edge or design a verified trusted-proxy chain and rerun the checks.
4. Restore the runtime image without the overlay. Require a 404 from the probe URL and healthy web and API routes. Record the deployment revision, tested network paths and pass/fail results without secrets. A real SMS provider and later production controls remain mandatory.

## Browser sessions

For verification, refresh, logout and logout-all the browser sends the exact configured Origin. The client must also supply `X-Relay-CSRF: 1`. Missing, duplicated or untrusted values fail with 403. The fixed custom header relies on same-origin browser enforcement and the absence of credentialed cross-origin CORS. Never allow arbitrary origins. See [OWASP CSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

Refresh cookies are host-only, HttpOnly and SameSite=Strict. Backend HTTP unit tests use `relay_refresh` scoped to `/api/v1/auth`. HTTPS development and production use `__Host-relay_refresh` with Secure and path `/`. API responses use no-store. Send access credentials as `Authorization: Bearer <access_token>`.

| Endpoint under `/api/v1` | Authentication and effect |
| --- | --- |
| POST `/auth/refresh` | Cookie and browser headers. Returns a new grant and replaces the cookie. |
| POST `/auth/logout` | Cookie and browser headers. Revokes its session and clears the cookie even with expired access. Logout without a matching cookie clears the browser cookie only. |
| GET `/sessions` | Bearer. Lists the caller's active sessions and marks the current one. |
| DELETE `/sessions/{session_id}` | Bearer. Revokes one owned session. A missing or inaccessible session returns 404. |
| POST `/sessions/revoke-others` | Bearer. Keeps the current session. |
| POST `/auth/logout-all` | Bearer and browser headers. Revokes every session for this account and clears the browser cookie. |

Revocation operations return 204. Logout, session termination and device revocation depend on PostgreSQL and remain available during Redis outages. After a current-session revocation, discard in-memory credentials. Separate devices remain signed in unless targeted. Login with an existing installation replaces its previous session. A revoked device remains immutable and receives a replacement row with a new installation ID upon the next successful login. An installation ID alone grants no access.

### Rotation and revocation timing

Each session is a token family. The server issues a random 256-bit refresh secret and stores only its SHA-256 digest. It locks the account row before reading token state, marks the previous token used and commits its successor in the same transaction. Retain used digests for the entire family lifetime. Reusing any spent token revokes the whole family including its newest replacement. Unrelated sessions remain active. See [RFC 9700 section 4.14.2](https://datatracker.ietf.org/doc/html/rfc9700#section-4.14.2).

**Serialize refresh across tabs.** Two requests with the same token produce one rotation and one replay rejection. The winner's grant is then invalid. If a rotation response is lost, sign in again. Never automatically retry an ambiguous refresh. There is no grace period.

Protected HTTP requests check signed JWT claims and PostgreSQL user, device and session state. Revocation takes effect for the next authorization check after the database commit, without waiting for JWT expiry. Previously authorized work may finish. Expiration is evaluated on access. Last activity tracks login and refresh, not every request.

WebSockets are outside this checkpoint. Future connections must check the same database state at handshake, deny new protected actions after revocation and disconnect existing sockets on a revocation notification. Recheck on a timer (proposed maximum 30 seconds) and at token expiry to cover lost events. No socket disconnect guarantee is implemented yet.

## Browser sessions and account screens

The [account shell](../frontend/src/features/auth/AccountShell.tsx) shares one coordinator across account routes in a tab. It waits for initial restoration and fetches `/api/v1/users/me` before rendering account content. Signed-out users go to `/login`. Incomplete profiles go to `/onboarding`. The root opens `/profile` for returning users. These routing checks complement the API's authorization checks. `/status` remains public.

OTP requests and entry happen outside the lock. The form uses server-provided resend and expiry times. Only development challenges include a code. The challenge, code and phone input remain in component memory. Search sends the username prefix and cursor as encoded API parameters. Public profile links use UUIDs.

### IndexedDB coordination

The [session panel](../frontend/src/features/auth/SessionPanel.tsx) exercises the [browser coordinator](../frontend/src/shared/auth/session.ts). IndexedDB stores the authoritative coordination metadata (generation, mode and pending operation). Local storage holds the installation ID and a copy of the metadata for storage events and migration from older clients. Neither store holds credentials. Reload all open tabs when upgrading to this version. No BroadcastChannel payloads are needed. The server's strict replay detection stays in effect, with no grace period.

On entry and resume, the coordinator reads `relay.auth.state` from IndexedDB. Only if there is no record does it consult the older local storage copy. Storage events trigger a new read instead of supplying the state directly. If storage access fails at startup, the shell disables sign-in and restoration before accepting any credentials. Access tokens stay in memory. The client refreshes on demand shortly before expiry and only repeats a protected GET once after a 401. It never repeats a mutation automatically. Definitive sign-out and new login replace the generation, invalidating queued requests and stale results.

### One lock for all cookie changes

Use one exclusive [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) named `relay-auth` across all tabs on the configured origin. Login (OTP verification), refresh, logout and logout-all must acquire this same lock before sending a request. Revoking the current device takes the same lock and sends a bearer-authenticated DELETE. On success it commits a signed-out generation across tabs. The next login stores the replacement installation ID from the server. Never hold the lock while waiting for the user to enter an OTP. Combine simultaneous refresh requests within one tab into a single pending operation.

WebKit can grant a lock before the previous tab's final local storage write is visible in the new tab. A stale pending marker would then look like a lost response. Wait for the IndexedDB transaction to commit before dispatch and before releasing the lock. Never keep an IndexedDB transaction open across a network request.

1. After acquiring the lock, read the committed IndexedDB state again. Cancel queued work if logout, a different login or a requirement to sign in again invalidated it. Never replay a pending request under a different account.
2. Each waiting tab that still needs an access token sends its own refresh in turn. Start the request inside the lock so the browser attaches the latest HttpOnly cookie. For example, tab A rotates the cookie, then tab B uses A's replacement to obtain its own access token.
3. Hold the lock until the response has arrived, the browser has processed any cookie change, and the tab has handled the response and updated shared state. Keep access tokens in that tab's memory. Never broadcast or persist tokens, cookies or response bodies. Cross-tab notifications may carry only non-secret state changes, such as logout or a changed login generation.

### Timeouts and interruptions

- **Offline before dispatch.** Check `navigator.onLine` before queuing and again inside the lock. Keep credentials and shared state intact. Recheck on reconnect. A disconnect after dispatch can still mean a lost response.
- **Confirmed refusal.** Only a 429 or 503 carrying `X-Auth-Outcome: unchanged` confirms that issuance or rotation did not begin. Preserve the session, display any Retry-After delay and allow explicit retry. OTP verification can refuse requests due to limits or Redis availability. Refresh does not use Redis or impose its own 429 limit. The API marks failures during pre-rotation database reads, never failures in grant creation, commit or delivery. An unmarked 503 from a proxy is ambiguous. An invalid refresh cookie returns 401 and requires sign-in.
- **Timeouts.** The queue limit is 15 seconds. The request limit is 10 seconds including response body handling. An explicit successful OTP login replaces any unresolved marker with a new active generation.

- **Waiting for the lock.** On timeout, cancel the queued acquisition and offer retry. No request was sent. Never steal the lock or bypass it.
- **After dispatch.** Mark the operation pending in shared, non-secret state before sending it. If the response times out, abort and await settlement before releasing the lock. The server may already have committed. Clear in-memory credentials, mark sign-in required across tabs and cancel queued refreshes before releasing the lock. Never automatically retry the uncertain rotation. If logout was interrupted, report that server revocation is unconfirmed.
- **Tab closed during a request.** If the next lock holder finds an unresolved pending marker, treat it as a lost response. Require explicit sign-in before refreshing again. Check this state on startup and resume so missed notifications cannot restart an old session.

### When Web Locks or storage are unavailable

Check the secure context, Web Locks, local storage and IndexedDB before starting browser authentication. If any is unavailable, keep the status page accessible, disable automatic session restoration and cookie-changing authentication requests, and explain how to reopen Frap-E in a supported browser. Do not assume a single tab, use an unlocked retry or claim server logout succeeded.

Plain HTTP on a LAN address such as `http://192.168.1.20` normally lacks a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts). Use trusted HTTPS for LAN access. For local development on the same machine, use the configured loopback origin. Keep `WEB_ORIGIN` aligned with the browser URL.

**Browser acceptance tests.** The regular test scripts run [coordination tests](../frontend/e2e/session.spec.ts) and [account flows](../frontend/e2e/account.spec.ts) with Playwright in Chromium, Firefox and WebKit through Nginx. The browser shares the test gateway's network namespace and uses certificate-verified HTTPS with the same Secure cookie settings as the local app. Only the insecure-context rejection test uses HTTP. That listener exposes the session page and its static resources with no API routes. See the [browser policy and proof](security/browser-hardening-plan.md#enforced-browser-policy-32a2). PostgreSQL and Redis are temporary. All workers share the same Redis quotas. Each worker uses distinct test phone numbers so restarting a failed worker cannot trigger the previous worker's resend cooldown. The isolated browser API shortens the resend cooldown to two seconds for multi-device and resend tests. The normal and production settings are unchanged. The test-only WebKit network monitor allows offline simulation on a network without a default route. Test images include the browsers, so the first download may be large. Traces, screenshots and video are disabled to keep credentials out of artifacts.

## Future native clients

The web flow keeps access tokens in memory and the refresh token in an HttpOnly cookie. A separate native exchange will return the opaque refresh token in the HTTPS response body after verification and rotation. The browser flow must never return that value to JavaScript. Native clients will replace their stored token on each rotation, keep access tokens in memory and remove credentials on logout or revocation. Never include tokens in URLs, logs, analytics or ordinary preferences.

Use [Keychain](https://developer.apple.com/documentation/security/keychain-services) on Apple platforms, encrypted app-private storage with a key protected by [Android Keystore](https://developer.android.com/privacy-and-security/keystore) on Android, and the operating system credential vault on desktop. Native exchange and storage are outside this checkpoint.
