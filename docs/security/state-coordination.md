# Frap-E checkpoint coordination (3.3d.1)

## Decision before implementation

**Lost authorization response.** Even if one tab knows it never ran cryptography, it cannot establish that a suspended tab or cloned profile lacks the successful reply. The server cannot distinguish a lost reply from a crash after use. ARMED is irreversible. Never grant execution again, including to the same operation UUID. A status response is never permission. If a matching successor was durably staged, finalize that exact commitment without executing again. Otherwise quarantine the lineage, then retire it if the successor cannot be recovered. A timeout, logout, new session or possession of the signing key cannot establish non-use. Only a still RESERVED operation can be abandoned and its parent reserved again.

**Crash while receiving.** A digest binds the exact incoming envelope. It cannot establish whether decryption, skipped-key consumption, Commit processing or plaintext release occurred. Repeating authenticated decryption of identical input is different from encrypting different plaintexts under one nonce, but it would still repeat a key/nonce operation and could repeat protocol effects. Do not reprocess from N. Reconcile the durable successor or block. An authenticated rejection after authorization also cannot prove to the server that state was untouched. Record it as BLOCKED without reopening N. Reject malformed traffic before reservation where possible. This conservative choice can strand a group on invalid input. Any less restrictive rejection or recovery policy needs separate approval.

## Interruption contract

| Local evidence | Authority and database | Permitted next action |
| --- | --- | --- |
| Active N, no dispatch | Ready N | Reserve |
| Reserve reply lost or local marker interrupted | Reserved N | Recover the reservation by ID or cancel it |
| Marker saved, authorization uncertain | Reserved N | Authorize once if live, otherwise cancel |
| Missing reply, execution interrupted, or successor transaction aborted | Armed N | No execution or output. Recover exact staged successor or retire |
| Durable N+1 and pending output, finalization missing | Armed N | Submit saved signed finalization, including the same operation and reservation |
| Finalization reply lost or activation interrupted | Matching receipt for N+1 | Reconcile by receipt, activate staged successor once |
| Active N+1, output delivery uncertain | Matching receipt | Future delivery layer may deduplicate the identical saved output. Never regenerate |
| Stale, missing or conflicting state | Inconsistent evidence | Stop. Never restore a consumed parent |
| Authority unavailable or database behind its fence | Unknown | Freeze. No fallback to database-only checks |

These rules apply to send, receive and Commit transitions. Receipts attest to checkpoint acceptance only. Group ordering and MLS validation are separate. No production messaging, client coordination or simultaneous server/client rollback protection is provided here.

## Test deployment and protocol

Migration `0007` creates empty tables. Only the isolated [pytest application](../../backend/tests/checkpoints/test_protocol.py) mounts the [router](../../backend/tests/checkpoints/protocol.py). Neither the development app nor the production image can enable it with configuration. The test suite requires disposable PostgreSQL and Redis hosts. It reuses the account transaction lock, active session and device checks, registered Ed25519 public key, exact Origin and CSRF checks. The checkpoint protocol does not call Redis.

Routes below are relative to `/api/v1/state-checkpoints`. All mutations are signed POSTs. All responses are non-cacheable.

| Route | Effect |
| --- | --- |
| GET /generation | Read the test witness generation |
| /initialize | Claim a unique opaque state UUID at revision zero for the authenticated identity |
| GET /{state} | Inspect the head and any outstanding operation |
| /{state}/reserve | Bind operation UUID, kind and input digest to the current revision and commitment. Return a fresh reservation UUID valid for 120 seconds |
| /{state}/authorize | Consume a live reservation. Only this successful response carries execute_once. Never cache it for retry |
| /{state}/cancel | Abandon an unarmed reservation, including after expiry. Expiry alone never grants another writer access |
| /{state}/finalize | Accept the signed successor at N+1. Persist a receipt and advance the head together. An exact retry returns the immutable receipt even after later operations |
| GET /{state}/operations/{operation} | Look up the operation and any receipt without an execution grant |
| /{state}/reject | Quarantine a rejected receive or incoming Commit. Never reopen N |
| /{state}/retire | Permanently close this lineage, including any outstanding operation |

### Signed bytes

Sign the compact UTF-8 JSON array in `statement` with the enrolled 3.3c key. In order, the fields are the label `Frap-E checkpoint`, version 1, configured origin, action, account UUID, device UUID, identity UUID, witness generation, state UUID, parent revision, parent commitment, operation UUID, reservation UUID, kind, input digest, successor revision and successor commitment. Optional unused fields are JSON null. UUIDs use lowercase hyphenated form. Digests use 32 bytes in lowercase hex. Revisions are nonnegative safe integers. The signature is 64 bytes in lowercase hex.

The server derives the owner from the current session, verifies the signature and matches all operation fields against the stored reservation. A fresh authenticated session on the same device may reconcile saved evidence. The server stores the accepted device signature with the receipt. It does not issue a separate server signature. The reservation UUID is the server challenge for execution. A duplicate reserve cannot authorize execution. Duplicating a finalize cannot advance twice.

Use opaque commitments to the complete encrypted record including authenticated metadata, IV and ciphertext. For incoming operations the digest identifies the exact envelope. Outgoing intent identifiers must be opaque and high entropy to avoid disclosing guessable plaintext. The test server uses synthetic digests and checks equality and signatures. It cannot prove that a device computed a valid MLS transition or that a claimed rejection was side-effect free. It learns operation timing, device association, kind, revision and digest equality. Never submit plaintext, keys or serialized state.

### Continuity boundary

An [in-memory test witness](../../backend/tests/checkpoints/authority.py) holds a generation and, for each state, a sequence and random token. Every mutation including authorization changes the fence, even when the MLS revision stays constant. The database mirror is checked on reads, and every write compares and advances the witness before database commit. The account lock serializes normal requests. A failed database commit after the witness advances leaves the old database behind and freezes the lineage. There is intentionally no automatic reset or lease takeover.

The tests simulate a database rollback by restoring the affected rows and their earlier fence, and also remove an entire lineage while preserving the witness. This is a model of whole-snapshot rollback under an honest service. It cannot detect arbitrary database edits that preserve the current fence. The witness is disposable, single-process and lacks production durability. Losing both histories or restoring them together is outside the guarantee. A real deployment requires independent durable continuity and recovery procedures before live use.

Run the normal project test script for migration, signature, ownership, races, expiry, receipt, rejection, revocation, outage and rollback cases. Browser locks, real inbound MLS processing, client crash injection and output release remain deferred to separately approved 3.3d.2.
