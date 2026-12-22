# Authentication decisions

## Implemented in checkpoint 2.1

Revision `0002` adds the four tables described in [database.md](database.md). No login, OTP, token or account endpoints exist yet. The API and migration process both validate configuration. Local installation and upgrade commands are in the [README](../README.md).

- Set `APP_ENV` explicitly to `development` or `production`. An absent, empty or unrecognized value prevents startup.
- Only explicit development mode accepts `OTP_PROVIDER=mock`. The provider setting defaults to `disabled`. No SMS provider is implemented.
- `JWT_SIGNING_SECRET` and `OTP_SECRET` each require at least 32 characters. Setup generates independent 32-byte random values encoded as hex. Both must differ from each other and from the database password. Keep them out of source control and logs.
- The initial configuration sets access lifetime to 10 minutes, refresh inactivity to 30 days, absolute session duration to 90 days, OTP lifetime to 300 seconds, resend cooldown to 60 seconds and attempt cap to five. These settings have no enforcement path until the relevant features are implemented.

## Before IP limits in 2.2

Only readiness currently goes through the Next.js rewrite. A trustworthy client address has not been established. FastAPI may see a shared proxy address, and client-supplied forwarding headers cannot establish identity.

Trace requests through the actual browser-facing route, Docker networking and FastAPI from two independently addressed clients. Test direct API bypass, injected and repeated Forwarded and X-Forwarded-For headers, IPv4 and IPv6, and verify that one client's quota cannot consume the other's. Do not enable IP limits until these checks pass. If the proxy or host network hides the source, present options for approval first, including a trusted ingress that strips inbound forwarding headers and sets the address, or enforcement at an edge that sees the real peer. Keep per-phone and challenge controls independent.

## Planned session behavior in 2.3 and 2.4

A revoked installation must obtain a fresh random installation ID and a new device row after phone verification. An installation ID alone grants no access. Revoke sessions with the device and check both revocation timestamps on protected requests.

Rotate refresh tokens transactionally and retain consumed digests for replay detection. If the server commits a rotation but the response is lost, the client has only a spent token. **Sign in again.** Do not automatically retry an ambiguous refresh or add a grace window. Replaying a spent token revokes the affected session, including the replacement. Test a lost response, concurrent refreshes across tabs and continued access on unrelated devices in checkpoint 2.3. See [RFC 9700 section 4.14.2](https://datatracker.ietf.org/doc/html/rfc9700#section-4.14.2).

## Future native clients

The planned web flow keeps access tokens in memory and the refresh token in an HttpOnly cookie. A separate native exchange will return the opaque refresh token in the HTTPS response body after verification and rotation. The browser flow must never return that value to JavaScript. Native clients will replace their stored token on each rotation, keep access tokens in memory and remove credentials on logout or revocation. Never include tokens in URLs, logs, analytics or ordinary preferences.

Use [Keychain](https://developer.apple.com/documentation/security/keychain-services) on Apple platforms, encrypted app-private storage with a key protected by [Android Keystore](https://developer.android.com/privacy-and-security/keystore) on Android, and the operating system credential vault on desktop. Native exchange and storage are outside this checkpoint.
