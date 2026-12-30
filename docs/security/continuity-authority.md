# 3.3g · Continuity authority specification

A–G in the [owner decisions](group-admission.md#owner-decisions) are approved for development. H–K remain open. Production messaging stays disabled. The external assessment remains a release gate.

## Goal and trust boundary

Prevent an honest client from consuming the same local MLS state twice after a crash, competing writer or restoration of the application database. The authority remembers which transitions have consumed a parent independently of that database. It also serializes admission to a group parent. A local revision counts device operations. A group epoch counts accepted membership or key changes. They are not interchangeable.

Assume authenticated clients follow the protocol, the service enforces identity and membership, and the authority retains its latest acknowledged records. Authority compromise, hostile client code, copied secrets used outside this service, false membership assertions by a compromised service and undetected simultaneous restoration of every trusted record remain outside the guarantee. A receipt cannot prove MLS validity. Do not advertise universal rollback protection.

## Options

| Option | Benefit | Cost and limitation |
| --- | --- | --- |
| Another schema or append-only table in the application database | Simple single transaction | Shared restore and administrator boundary. Cannot detect restoration of both copies. Reject as independent authority. |
| Dedicated PostgreSQL cluster behind a small private service | Existing SQL expertise, transactionally check multiple rows, portable local substitute | Requires independent operations, fencing, synchronous durability and restore discipline. Extra commit latency and service dependency. |
| Separate etcd quorum behind the same service | [Linearizable reads and transactional comparisons](https://etcd.io/docs/v3.6/learning/api_guarantees/) | Adds quorum operations, compaction, retention and disaster recovery expertise. Never rely on stale reads, watches or leases as proof of permission. |

**Recommend the dedicated PostgreSQL service.** Use a private cluster with separate credentials, administrators, backup controls and failure domain. Require one writable leader, acknowledged writes durable across supported failures, synchronous replication and promotion only of a proven current replica after fencing the old writer. Reject failover when freshness cannot be established. [PostgreSQL standby behavior](https://www.postgresql.org/docs/17/warm-standby.html) and [row locks](https://www.postgresql.org/docs/17/explicit-locking.html) supply building blocks. These guarantees require deployment evidence. A default asynchronous replica is insufficient.

## Required contract

Only the authenticated backend calls the authority over a mutually authenticated private channel. No browser or public access. Separate read, transition and incident roles. Enforce one active service generation per namespace. Provision it explicitly outside application backups. Missing generation is an incident, never first-run initialization by an ordinary request.

- Each opaque lineage has an immutable owner binding, generation, monotonically increasing fence, revision, encrypted-state commitment, phase and current operation. Every mutation advances the fence even if the revision stays constant. Reject counter overflow. A group has its own head digest, epoch, fence and admission. Keep record identifiers random and domain separated.
- Reads return the latest committed values or fail. Writes compare the expected generation, owner, fences, parent commitments and phases in one transaction. Lock group before lineage, then sort like keys by stable ID. No permission from a cache or local clock. Never hold a transaction across browser execution.
- The backend checks session, device, registration, pending deletion, Origin, CSRF, membership and current revocation before a transition or release. Use the account serialization boundary for revocation races. The typed device signature binds the [existing fields](state-coordination.md#signed-bytes). For group changes require a new reviewed statement version also binding group, parent epoch and head, admission, policy version and, at finalization, candidate and delivery digests. Reject unknown fields, version confusion and cross-purpose signatures. The service authenticates its requests and the authority checks their bindings. Independent key-directory trust remains a separate problem.
- Store only opaque IDs, bindings, digests, phase, sequencing metadata, deadlines and evidence needed for reconciliation. No phone numbers, credentials, messages, keys or MLS state. An outbound intent uses unpredictable randomness, never a guessable plaintext hash. The authority can correlate timing and operations. Retain non-reuse evidence for every reachable parent. Compaction must never make a retired ID or consumed operation reusable.

### Proposed private operations

These names describe semantics, not deployed endpoints. Every mutation carries a unique request ID, operation ID and canonical request digest. Reject changed arguments for any reused ID. An exact retry returns recorded status or receipt, **never a second execution grant**. Retain the original outcome even when a later head exists.

| Operation | Precondition and durable result |
| --- | --- |
| Inspect / lookup | Return generation, current head, fence, phase and exact operation receipt if present. Never grant execution. Absence cannot authorize recreation. |
| Initialize | Require fresh authenticated provisioning, unused ID and revision zero. Record READY. Restored clients cannot initialize from existing group secrets. |
| Reserve / admit | Compare READY parent and current permissions. Atomically reserve the lineage and, for outgoing Commits, the free group parent. Return a random challenge and authority deadline. Recommend the existing 120 seconds. |
| Cancel | Compare exact RESERVED challenge and fences. Release both reservations atomically. Expiry prevents authorization and permits conditional cancellation only. |
| Authorize | Verify signed live challenge. Atomically mark ARMED and seal any associated admission. Only the original successful call can carry one execution grant after durable commit. Disable transparent request replay. No timeout takeover. |
| Finalize | Match ARMED and the signed exact successor at N+1. Atomically store immutable receipt, advance the lineage and, when applicable, order the one group successor. Return recorded evidence on an identical retry. |
| Reject / retire | Reject invalid armed inbound processing into BLOCKED. Permanently tombstone an unrecoverable lineage on authorized retirement. Never free an armed group parent for another candidate by retiring a device. |

Return distinct results for stale or conflicting state, unauthorized or revoked caller, expired reservation, retired lineage, unavailable authority and unknown outcome. Expose minimal authenticated status. Use bounded calls and backoff for observation only. Ambiguous writes require inspection, never a new operation guessed from a timeout.

## Application database and restore protocol

The authority decides consumption and ordering. PostgreSQL application rows are a mirror plus encrypted delivery storage. There is no distributed atomic commit. Stage encrypted candidate bytes and pending deliveries without publication before ordering. Bind their digests to the authority request. After authority commit, compare and persist matching evidence and outbox state in the application database. Return a grant only after the first authorization and successful mirror commit. If either response is uncertain, no second grant. Release only after matching durable receipt, current permissions and client activation. See the [joint table](group-admission.md#joint-transition-table).

1. Fence writers and pause synchronization, grants and outbound publication before restore or promotion. Verify operator authorization, generation and newest trusted authority records independently. Reconcile session revocations and membership from trustworthy evidence before re-enabling access. Stale authentication backups must not revive old access.
2. Compare affected database mirrors, including missing rows, with the authority. Rebuild a missing mirror only from exact authenticated evidence and matching staged bytes. Never fabricate payloads, reconstruct an execution response or advance from a matching revision alone. Missing evidence, conflicting bytes, database ahead or unknown ownership freeze the affected lineage and dependent group. Freeze the namespace if the affected set is unknown.
3. If the authority is unavailable, keep writes and release paused. If restored or replaced without proof of the latest state, fence the former generation independently, revoke old access and require new credentials and fresh group lineages. No import of old secrets. Require explicit operator reconciliation and review before reopening. Restoring both systems from matching old backups without a surviving reference can be undetectable.

## 3.3h development and test rehearsal

The [disposable stack](../../compose.test.yaml) runs the [authority](../../backend/tests/checkpoints/durable.py) in the backend test image. Its own pinned PostgreSQL container uses a separate internal network, a random password and a project volume. Only the two isolated API runners share its Unix socket. There are no host ports, browser controls, new dependencies, application migrations or changes to production images. Socket access is the local trust boundary. A compromised test API can make assertions as the trusted backend. This is not production mutual authentication or role separation.

Run `./test.sh` or `.\test.ps1` with Git and Docker. Each script explicitly provisions a new generation once. The service never creates missing tables or a generation on startup. The [operator drill](../../backend/tests/checkpoints/drill.py) saves an acknowledged ARMED snapshot on a separate test volume and recreates both containers. It checks the exact result against the saved evidence, rejects a stale writer, freezes the namespace, simulates a pre-grant restore with a matching old client, refuses an unproven or stale leader and checks a missing generation. Only the exact original evidence allows the runner to reopen the seeded namespace. This is a one-lineage incident simulation. An operator must signal the incident before restoring anything. Losing or rolling back all independent evidence together can go undetected. Cleanup removes that random test project's volumes.

The authority serializes requests under a single namespace row lock, including absent parents. This trades throughput for simple atomicity. Within that transaction it compares generation, sequence, random fence token and phase. It records each accepted snapshot with a new fence, checks the independent database clock for the 120-second maximum and rejects reused operation IDs or challenges. The API validates the device signature and exact reservation under the account lock. Cancellation and authorization compete for the same fence. A replacement at the same revision has a different challenge and fence. A lost response never yields another grant.

[Protocol tests](../../backend/tests/checkpoints/test_protocol.py) and the [browser harness](../../frontend/e2e/checkpoint.spec.ts) use the durable service. On an interrupted application commit or old database snapshot, reads and writes fail closed with 503. Matching mirrors can return the saved receipt. Automatic repair of a missing mirror is intentionally absent. The private socket returns a generic failure on uncertain or conflicting evidence. It does not implement the full production error taxonomy.

[Group fixtures](../../backend/tests/checkpoints/test_admission.py) exercise atomic reservation, cancellation, sealing, retirement and ordering for an opaque synthetic parent. Recipient policy inputs are fixtures. The real browser protocol remains version 1 and proves device continuity only. No claim of end-to-end group ordering, authenticated roster distribution, real Welcome delivery, trust UI or rejoin is made. The signed group statement needs review before 3.5. Delivery, verification and account recovery remain later work.

**Limits.** One Docker host shares a kernel, disk, operator and failure domain. This substitute cannot establish independent administration, synchronous cross-host durability, safe real failover, resistance to host compromise, physical power-loss behavior or simultaneous rollback detection. Native macOS operation remains unverified.
