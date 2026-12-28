# Identity schema

Alembic revision `0002` follows the unmodified `0001` baseline. PostgreSQL owns account and session state. All IDs are UUIDs and all timestamps are timezone-aware. The schema contains no message data or private device keys.

| Table | Purpose and constraints |
| --- | --- |
| users | A unique normalized phone identifies the account at verification. A new account can await onboarding with both username and display name absent. Completing onboarding requires both fields. A unique lowercase username uses 5 to 32 ASCII letters, digits or underscores. The service validates phone numbers before storage. |
| devices | The unique pair of user and installation IDs also supports lookup by user. A trigger prevents changes to revoked rows. The unique pair stays reserved after revocation. A new installation ID and row are required. |
| sessions | A foreign key links each session to its device. A partial unique index on device ID where revoked_at is null permits only one open session per device. Closed sessions remain available as history. |
| refresh_tokens | Each token has a unique digest, a session reference, expiry and optional consumption, revocation and successor fields. The session links the rotation chain for replay detection. Migration `0003` adds a partial unique index on session ID for unused, unrevoked rows. It preserves existing records and volumes. A conflicting pre-existing chain will stop the migration for investigation. |

Session expiry is evaluated at request time. The index deliberately includes expired rows until explicitly closed. The login transaction inserts the normalized phone on conflict do nothing, then locks the account row. This serializes sign-ups, device selection, refresh rotation and revocation for that user. It closes a previous open session before inserting its replacement. Indexes on expiry timestamps will support cleanup.

## Device identity migration

Revision `0006` adds [device identities](security/device-identities.md) without rewriting existing accounts, devices or sessions. The unique public key and fingerprint survive revocation. A partial unique index allows one unrevoked binding per device including a pending registration. A trigger prevents rebinding and reactivation. A second partial unique index allows one unconsumed challenge per device. The device foreign key determines the account. No server table stores a private signing key or wrapping key.

## Synthetic checkpoints

Revision `0007` adds `state_checkpoints`, `state_operations`, `state_receipts` and `continuity_metadata`. One outstanding operation per state and one finalized successor per revision are enforced by unique indexes. A trigger prevents update or deletion of receipts. The [isolated test protocol](security/state-coordination.md) owns these tables. No production messaging path writes them.

## Testing

The test scripts use a standalone Compose file with a random project name, internal network, no published ports and temporary PostgreSQL and Redis storage. A session fixture checks the test hostnames and runs Alembic from an empty database. Tests compare mapped metadata with the database, downgrade the disposable schema to the baseline and reapply the migration. Never run a downgrade against a development database containing account data. Test cleanup uses Compose down only on the generated test project, without volume removal.

## Username assignment

Revision `0004` adds a PostgreSQL trigger on insert and username updates. It rejects [reserved names](profiles.md) on assignment and prevents changing or clearing an assigned username even through SQL. Existing rows are preserved. The unique constraint decides concurrent claims across accounts. The account lock serializes changes from multiple sessions of the same user. Downgrading this revision removes the trigger and its function without changing data.

Revision `0005` reserves `frape` and `frap_e` on new assignments. It leaves existing accounts unchanged.
