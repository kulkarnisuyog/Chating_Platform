# 3.3g · Group admission and recovery

Decisions A–G govern the isolated 3.3h rehearsal. Production messaging remains disabled. See the [authority contract](continuity-authority.md).

## Invariants

For an outgoing MLS Commit, reserve the device lineage and group parent **before** cryptographic execution. At most one candidate may be armed per group parent. A competitor receives a conflict before execution and must fetch, validate and apply the winner before reconsidering its intent. This supersedes the optimistic loser strategy in the [earlier ordering sketch](encryption-decision.md#ordering-mls-group-changes) wherever it would consume the same local parent twice.

Local sends and receives consume local revisions, not group admission slots. Bind every operation to the relevant group view. Pause new application sends during unresolved membership changes. Never release an old-view send after removal merely because it was authorized earlier. An already armed send that loses its authorization must be quarantined if safe reconciliation is impossible. Revocation cannot recall an issued grant or erase another machine. Reject stale results and withhold output. Bound incoming queues and process one transition per local revision. No rollback to a prior epoch to read late traffic.

For incoming Commits require the exact ordered envelope and referenced proposals, authenticated sender credentials, valid roster change and application authorization. Validate MLS results locally. An ordering receipt alone cannot authorize membership. A local rejection freezes that view. Never try a different winner from the same consumed parent. Release Welcome only for the ordered finalized candidate after matching delivery persistence. The recipient independently checks the invitation and roster before use.

## Joint transition table

N is a local revision. E is a group epoch. The group column applies to outgoing Commits. Incoming Commit processing advances a local view of an already ordered transition. Apply the local rules to send, receive and both Commit directions. Inspect current generation, fences, exact operation and bindings on every recovery.

| Local evidence at interruption | Authority and group | Only permitted recovery |
| --- | --- | --- |
| N before intent | READY, E free | Check current state and start a new intent. |
| Intent persisted, request uncertain | READY or RESERVED, E free or held | Inspect by ID. Clear only confirmed unused intent. A delayed request must still pass all fences. Reconcile a matching reservation before proceeding. |
| Reservation returned, no grant | RESERVED, E held | Original live writer may authorize once before expiry. Recovery may conditionally cancel. A cancellation race lost to authorization means ARMED rules apply. |
| Authorization response lost or writer suspended before execution | ARMED, E sealed | No execution by a recovering writer. Only the original live recipient of the unique grant may proceed once after current checks. No successor means quarantine if that writer is lost. |
| During send, decryption or Commit, or after execution before durable write | ARMED, E sealed | No output or replay. Even identical inbound bytes cannot be processed again. Recover an exact durable successor if found, otherwise retire. |
| Successor write interrupted, quota exceeded or transaction aborted | ARMED, E sealed | Inspect committed storage. Treat partial, damaged or missing evidence as absent. Never fall back to N. |
| N+1, encrypted output and signed proof staged | ARMED, E sealed, finalization absent | Check exact commitment, operation, membership and candidate. Persist identical pending delivery bytes if needed. Submit only saved finalization. No MLS rerun. |
| Authority committed but mirror missing or acknowledgement lost | Receipt for N+1, candidate ordered at E+1 | Reconcile only the exact receipt, signed proof and staged bytes. Freeze on any gap. Do not issue another order or publish early. |
| Matching mirror and receipt, local activation incomplete | READY N+1, E+1 accepted | Activate matching staged state once using a transactional local comparison. Never activate an older receipt over a newer head. |
| Activation complete, delivery acknowledgement uncertain | Exact accepted receipt and authorized pending delivery | Deduplicate by delivery ID. Redeliver identical persisted bytes only where still authorized. A claimed inbound output may be lost. No repeat decrypt. |
| Invalid incoming transition or conflicting evidence | BLOCKED, mismatched or retired | Stop. Preserve minimum diagnostic evidence, never publish or retry cryptography. Retire and request authenticated rejoin where possible. |
| Logout, switch, revocation or pending Forget at any point | Access absent or binding changed | Clear memory, stop release and isolate records. Only an eligible current session for the same binding may reconcile. Forget or revocation cannot free an armed parent. |
| Service partition, stale profile or restored database | Unknown, unavailable or inconsistent | Freeze advancement and publication. Follow the [restore procedure](continuity-authority.md#application-database-and-restore-protocol). Time alone cannot grant permission. |

## User experience and recovery

Online-only advancement is approved for development only. A disconnected browser can show authorized retained local content under the approved retention policy. No new encryption, decryption, Commit, release or automatic resend while authority checks are unavailable. Distinguish waiting for a connection, waiting for another tab, restoring state, delivery unknown and rejoin required. Never label a draft as sent or a transport acknowledgement as read.

Lost replies, process exit, competing tabs, quota, eviction, corruption, stale cloned profiles, revocation, interrupted deletion, missing proposals, disputed group order and backup restores can lead to different rows above. An outage alone does not establish permanent loss. Allow authenticated status checks on reconnect. Explain the consequence before destructive retirement.

If only a device lineage is lost, require the owner to confirm retirement, invalidate the old binding as appropriate and request fresh admission through a currently authorized member. Validate the current roster, remove the old leaf and use new credentials and fresh KeyPackage material. When the group parent itself is irrecoverably sealed, create a new independently authenticated group with a new identifier and explicitly approved roster. Never reopen the old parent. If approval is denied, all approvers are offline or no trusted approver survives, remain blocked. No support override.

## Owner decisions

**Already directed:** verification is optional for ordinary conversations with visible unverified status and key-change warnings. Sensitive modes require verification of every current device and block on trust changes. External assessment is mandatory before release. No spending approved. Preserve CSP and never repeat an ARMED operation.

A–G are approved for development only. H–K remain open. The broader [release register](production-readiness.md#decision-register) remains applicable.

| ID | Decision | Scope and consequence |
| --- | --- | --- |
| A | Online-only advancement and potential loss | Require live continuity checks. Outages stop new messages and decryptions. An ambiguous grant may permanently strand a device. Offline advancement would require a separate design. |
| B | Authority and development substitute | Approve the private PostgreSQL contract and separate single-host Docker rehearsal. Adds service latency and operational work. Does not authorize infrastructure purchases. |
| C | Group contention and expiry | Serialize before outbound Commit execution. Keep a 120-second unarmed window with conditional cancellation. No armed takeover. Competing changes wait and hostile grants can stall a group. |
| D | Loss and readmission | Require confirmation, permanent retirement and authorized fresh admission. Recreate an irrecoverably sealed group. Without an approver access may remain lost. |
| E | History and offline drafts | Phase 4 must store local history only encrypted, before the direct-chat interface. History transfer is off by default. Keep drafts in memory only and clear on logout, lock or exit. Show gaps. |
| F | Uncertain delivery | Keep only locally encrypted pending output, reconcile receipts before any exact retransmission and drop unauthorized output. Require user confirmation for an explicit new message after uncertainty. Duplicates or loss remain possible. |
| G | Ordinary trust changes and recovery UX | Require acknowledgement of changed keys before ordinary sending resumes. Show trust loss on every affected conversation. Sensitive use requires renewed independent verification. Adds friction. |
| H | Production failure domains and restore authority | Require separate operators, synchronous durability, dual approval for generation replacement and independent restore exercises. Budget and availability targets need sign-off. Reject unsafe promotion. |
| I | Total rollback risk | Require independent retained continuity evidence and freeze on known loss. Explicitly accept undetectable simultaneous rollback as residual risk or fund another external reference before release. |
| J | Retention, abuse and operating limits | Before production, approve measured request budgets, per-device admission limits, expiry for pending delivery and diagnostics, backup deletion schedules and minimum non-reuse evidence. Keep publication disabled until numeric limits and privacy impact are reviewed. Shorter retention can force rejoin. |
| K | Provider, reviewers and release | Continue synthetic TS and native Rust only. Approve a future provider, independent reviewer, budget, remediation and residual risk separately. No release while unresolved. |

## Phase 4 history boundary

No history implementation in 3.3h. Before Phase 4 the owner must approve the history key design and what logout actually protects, including key access by another user of the same browser profile. Do not promise cryptographic isolation on logout merely because the UI locks. Rejoining or retiring an MLS lineage must never by itself delete history. Scope history independently of the replaceable group state.

Encrypt the message and successor before opening the IndexedDB write transaction. Include the history store and journal in the same strict transaction, compare the original journal tag and atomically stage the encrypted record, successor, operation binding and signed finalization. Abort all writes on conflict or quota failure. Reconcile the exact receipt before activation and visibility, deduplicating by operation. A crash before commit leaves neither write. Never repeat an armed operation to fill a gap. Preserve previously accepted history during recovery.

## Acceptance matrix

See the [3.3h rehearsal and limits](continuity-authority.md#33h-development-and-test-rehearsal) for the coverage of this matrix. The remaining real group and delivery cases require later checkpoints. Use synthetic data and deterministic barriers. For every applicable table row assert execution count per operation at most one, no repeated observed message key or nonce, no premature output, no double activation and no stale head accepted. Include independent read-back of committed evidence.

| Rehearsal | Required result |
| --- | --- |
| Two tabs, suspended writer, stale clone, simultaneous cancellation and authorization | One winning compare-and-set. No second grant, including after expiry, logout or process restart. |
| Real page and process exits at each local boundary, both directions and both Commit types | Only exact staged successor or receipt recovery. Lost grant without successor blocks even for the same incoming digest. |
| Concurrent commits, late competitor, pending removal, wrong roster, missing proposal, delayed Welcome | One sealed parent and at most one accepted successor. No losing Welcome. Invalid ordered input stops the client. Use synthetic ordering fixtures until real delivery exists. |
| Lost responses at reserve, authorize, finalize, activation and publication | No regenerated bytes, no duplicate order, no read claim on lost output. Changed retry body rejected. |
| Replayed signed request, wrong owner, cross-origin request, generation replacement, revocation before release | No unauthorized signature use, state advance or release. |
| Independent service restart, database-only restore, empty authority, authority ahead, stale leader and simulated failover | Preserve committed fences or freeze. Never initialize from an ordinary restored request. Known total restore triggers incident mode. Record the undetectable case. |
| Offline, quota, eviction, corruption, Forget interruption, readmission and trust change | Correct visible state and isolation. No silent resend, old secrets or automatic history. Sensitive mode remains blocked until verified. |
| Fresh Docker project on Windows, macOS and Linux, three browser engines | No extra host tools, public test routes, persistent test secrets or changes to existing data. Record unsupported or untested combinations. |

**3.3g closes on documentation:** explicit assumptions, options, interface, interruption table, restore boundary, owner register, planned tests and independent review scope. No review execution is required here. A–G are settled for the rehearsal. The later rehearsal must demonstrate its invariants before proceeding. Actual distributed delivery, production failover, real account recovery, security assessment and release approval remain later gates.
