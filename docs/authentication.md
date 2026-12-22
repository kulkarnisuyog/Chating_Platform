# Authentication decisions

## Configuration

Revision `0002` adds the four tables described in [database.md](database.md). The API and migration process both validate configuration. Local installation and upgrade commands are in the [README](../README.md).

- Set `APP_ENV` explicitly to `development` or `production`. An absent, empty or unrecognized value prevents startup.
- Only explicit development mode accepts `OTP_PROVIDER=mock`. The provider setting defaults to `disabled`. No SMS provider is implemented.
- `JWT_SIGNING_SECRET` and `OTP_SECRET` each require at least 32 characters. Setup generates independent 32-byte random values encoded as hex. Both must differ from each other and from the database password. Keep them out of source control and logs.
- Token lifetimes are reserved for checkpoint 2.3. Successful OTP verification currently creates no user, device, session or token.

## Development verification

Use the local [API documentation](http://127.0.0.1:3000/docs) with fictional phone numbers. No text messages are sent. Never expose the development provider publicly.

1. POST `/api/v1/auth/otp/request` with a JSON body containing `phone`, for example `+12025550123`. Use international format with a leading plus. The server validates the number and normalizes it to E.164.
2. HTTP 202 returns `challenge_id`, `expires_in`, `resend_after` and, only with the development mock, `development_otp`. Keep this six-digit string private. Responses are marked no-store.
3. POST `/api/v1/auth/otp/verify` with the same `phone`, the returned `challenge_id` and the six digits in `code`. HTTP 200 returns only `{"verified":true}`. Discard the code. A second use fails.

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

## Planned session behavior in 2.3 and 2.4

A revoked installation must obtain a fresh random installation ID and a new device row after phone verification. An installation ID alone grants no access. Revoke sessions with the device and check both revocation timestamps on protected requests.

Rotate refresh tokens transactionally and retain consumed digests for replay detection. If the server commits a rotation but the response is lost, the client has only a spent token. **Sign in again.** Do not automatically retry an ambiguous refresh or add a grace window. Replaying a spent token revokes the affected session, including the replacement. Test a lost response, concurrent refreshes across tabs and continued access on unrelated devices in checkpoint 2.3. See [RFC 9700 section 4.14.2](https://datatracker.ietf.org/doc/html/rfc9700#section-4.14.2).

## Future native clients

The planned web flow keeps access tokens in memory and the refresh token in an HttpOnly cookie. A separate native exchange will return the opaque refresh token in the HTTPS response body after verification and rotation. The browser flow must never return that value to JavaScript. Native clients will replace their stored token on each rotation, keep access tokens in memory and remove credentials on logout or revocation. Never include tokens in URLs, logs, analytics or ordinary preferences.

Use [Keychain](https://developer.apple.com/documentation/security/keychain-services) on Apple platforms, encrypted app-private storage with a key protected by [Android Keystore](https://developer.android.com/privacy-and-security/keystore) on Android, and the operating system credential vault on desktop. Native exchange and storage are outside this checkpoint.
