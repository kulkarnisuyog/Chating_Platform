# Managing devices

After onboarding, open **Devices → Set up identity** over HTTPS. This registers the current browser's public signing key. **Log out** retains the encrypted identity. **Forget this device** permanently removes it and signs out. If interrupted, reopen Frap-E and reconnect. If the session has expired, sign back into the same account to finish revocation. A replacement device requires explicit setup and gets no previous history. See [device identities](security/device-identities.md).

Open `/settings/devices` to rename or permanently revoke a device. Open `/settings/sessions` to end one session, end the others or log out everywhere. The current session uses cookie logout to invalidate its refresh family and clear the cookie. Ending sessions on other devices uses their session IDs.

Use an [access token](authentication.md) even before onboarding. Only the caller's unrevoked devices are accessible. An unknown, revoked or other account's device returns 404.

| Route under `/api/v1/devices` | Behavior |
| --- | --- |
| GET collection | Lists id, device_name, platform, created_at, last_seen_at, current and has_active_session. Last activity reflects sign-in and refresh. Signed-out devices stay registered. |
| PATCH `/{device_id}` | Send device_name with 1–100 characters of [visible text](profiles.md). Returns the updated device. |
| DELETE `/{device_id}` | Returns 204 after permanently revoking the device, its pending or registered identity, outstanding challenges, sessions and refresh tokens in one PostgreSQL transaction. |

Revoking the current device is allowed. Discard its local credentials. The bearer endpoint invalidates the refresh cookie server-side. On the next login, persist the new installation ID returned by the server. A revoked record can never become active again.

Session termination and logout leave a device registered. They and device revocation work without Redis. Revocation applies at the next authorization check after commit. A concurrent refresh cannot leave a valid session on a revoked device.
