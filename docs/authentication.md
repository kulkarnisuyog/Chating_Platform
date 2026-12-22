# Authentication decisions

## Configuration

Revision `0002` adds the four tables and `0003` enforces one outstanding refresh token per session, as described in [database.md](database.md). The API and migration process both validate configuration. Local installation and upgrade commands are in the [README](../README.md).

- Set `APP_ENV` explicitly to `development` or `production`. An absent, empty or unrecognized value prevents startup.
- Only explicit development mode accepts `OTP_PROVIDER=mock`. The provider setting defaults to `disabled`. No SMS provider is implemented.
- `JWT_SIGNING_SECRET` and `OTP_SECRET` each require at least 32 characters. Setup generates independent 32-byte random values encoded as hex. Both must differ from each other and from the database password. Keep them out of source control and logs.
- `WEB_ORIGIN` defaults in Compose to the loopback HTTP origin for WEB_HOST_PORT. Set the exact public HTTPS origin in production. Cookies do not isolate ports. Do not run untrusted applications on the same host name. Keep production databases, Redis and secrets separate from development.
- Access tokens last 10 minutes, refresh inactivity expires after 30 days and absolute session age is capped at 90 days by default. A rotation never extends the absolute deadline.

## Development verification

Use the local [API documentation](http://127.0.0.1:3000/docs) with fictional phone numbers. No text messages are sent. Never expose the development provider publicly.

1. POST `/api/v1/auth/otp/request` with a JSON body containing `phone`, for example `+12025550123`. Use international format with a leading plus. The server validates the number and normalizes it to E.164.
2. HTTP 202 returns `challenge_id`, `expires_in`, `resend_after` and, only with the development mock, `development_otp`. Keep this six-digit string private. Responses are marked no-store.
3. POST `/api/v1/auth/otp/verify` with the same `phone`, the returned `challenge_id` and the six digits in `code`. Supply the browser headers below. An optional `installation_id` UUID identifies this browser installation. Persist the returned identifier for subsequent logins. Verification consumes the server-side Redis challenge before starting a PostgreSQL transaction. A failed transaction requires a new challenge. Extra client claims such as `verified` are rejected. A second use fails.

HTTP 200 returns `access_token`, `token_type`, `expires_in` (seconds), `session_id`, `installation_id` and `onboarding_required`. The latter stays true until the profile has a username and display name. Store the access token in memory. The refresh token travels only in a cookie.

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

Refresh cookies are host-only, HttpOnly and SameSite=Strict. Development uses `relay_refresh` scoped to `/api/v1/auth`. Production uses `__Host-relay_refresh` with Secure and path `/`. API responses use no-store. Send access credentials as `Authorization: Bearer <access_token>`.

| Endpoint under `/api/v1` | Authentication and effect |
| --- | --- |
| POST `/auth/refresh` | Cookie and browser headers. Returns a new grant and replaces the cookie. |
| POST `/auth/logout` | Cookie and browser headers. Revokes its session and clears the cookie even with expired access. Logout without a matching cookie clears the browser cookie only. |
| GET `/sessions` | Bearer. Lists the caller's active sessions and marks the current one. |
| DELETE `/sessions/{session_id}` | Bearer. Revokes one owned session. A missing or inaccessible session returns 404. |
| POST `/sessions/revoke-others` | Bearer. Keeps the current session. |
| POST `/auth/logout-all` | Bearer and browser headers. Revokes every session for this account and clears the browser cookie. |

Revocation operations return 204. After a current-session revocation, discard in-memory credentials. Separate devices remain signed in unless targeted. Login with an existing installation replaces its previous session. A revoked device remains immutable and receives a replacement row with a new installation ID upon the next successful login. An installation ID alone grants no access.

### Rotation and revocation timing

Each session is a token family. The server issues a random 256-bit refresh secret and stores only its SHA-256 digest. It locks the account row before reading token state, marks the previous token used and commits its successor in the same transaction. Retain used digests for the entire family lifetime. Reusing any spent token revokes the whole family including its newest replacement. Unrelated sessions remain active. See [RFC 9700 section 4.14.2](https://datatracker.ietf.org/doc/html/rfc9700#section-4.14.2).

**Serialize refresh across tabs.** Two requests with the same token produce one rotation and one replay rejection. The winner's grant is then invalid. If a rotation response is lost, sign in again. Never automatically retry an ambiguous refresh. There is no grace period.

Protected HTTP requests check signed JWT claims and PostgreSQL user, device and session state. Revocation takes effect for the next authorization check after the database commit, without waiting for JWT expiry. Previously authorized work may finish. Expiration is evaluated on access. Last activity tracks login and refresh, not every request.

WebSockets are outside this checkpoint. Future connections must check the same database state at handshake, deny new protected actions after revocation and disconnect existing sockets on a revocation notification. Recheck on a timer (proposed maximum 30 seconds) and at token expiry to cover lost events. No socket disconnect guarantee is implemented yet.

## Future native clients

The planned web flow keeps access tokens in memory and the refresh token in an HttpOnly cookie. A separate native exchange will return the opaque refresh token in the HTTPS response body after verification and rotation. The browser flow must never return that value to JavaScript. Native clients will replace their stored token on each rotation, keep access tokens in memory and remove credentials on logout or revocation. Never include tokens in URLs, logs, analytics or ordinary preferences.

Use [Keychain](https://developer.apple.com/documentation/security/keychain-services) on Apple platforms, encrypted app-private storage with a key protected by [Android Keystore](https://developer.android.com/privacy-and-security/keystore) on Android, and the operating system credential vault on desktop. Native exchange and storage are outside this checkpoint.
