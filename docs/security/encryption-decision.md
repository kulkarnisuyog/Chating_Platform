# Frap-E encryption decision for checkpoint 3.1

See the [3.3e production review](production-readiness.md) for updated library evidence and the unresolved conflict between competing Commits and irreversible authorization.

Research snapshot, 23 December 2026. Proposed for review. No protocol is implemented or approved for production. See the [threat model and release gates](threat-model.md) and [privacy and recovery policy](privacy-model.md).

## Recommendation

Use [MLS, RFC 9420](https://www.rfc-editor.org/rfc/rfc9420.html) for a **disposable browser experiment** in 3.2. Try **ts-mls** first on synthetic data with ephemeral keys. It offers the shortest route to testing the web requirement, but explicitly lacks a formal audit. Treat **OpenMLS** as the alternative and intended interoperability reference. Defer a production library decision until the selected implementation, provider, storage and client integration have review evidence. If the risks remain unresolved, stop before real conversations.

Represent each authorized installation as a separate MLS client, including the sender's other devices. A direct chat has two accounts but potentially many devices. Give each device its own credentials and protocol state. A server login, a device UUID and an encryption credential serve different purposes. Never use a session token or OTP as key material.

## Protocol fit

| Decision factor | MLS | Signal Protocol family |
| --- | --- | --- |
| Direct and small-group chats | One group model, including two clients. Membership changes advance a shared epoch. | [PQXDH](https://signal.org/docs/specifications/pqxdh/) and the [Double Ratchet](https://signal.org/docs/specifications/doubleratchet/) describe asynchronous pairwise setup and message evolution. Group delivery, membership and associated key distribution require additional integration choices. |
| Multiple devices | Each device occupies a leaf. Adding or removing one requires an authorized change to each affected group. | [Sesame](https://signal.org/docs/specifications/sesame/) describes device lists, pairwise sessions and handling asynchronous changes. Pairwise delivery can require separate work per recipient device. |
| Compromise recovery | Future protection depends on fresh secret input, removal of compromised members, honest clients and deletion of old state. | Ratcheting also depends on fresh secret input and endpoint recovery. Neither design repairs continued endpoint control or erases copies already read. |
| Operational cost | Competing group changes require consistent ordering and clients capable of catching up. | Pairwise sessions avoid a shared direct-chat epoch but introduce session selection, device fan-out and group design work. |
| Web and native | Browser-native TypeScript candidate plus a Rust implementation for potential future native clients. Verify actual interoperability. | Official native bindings exist. The TypeScript bindings depend on Node, which does not provide a supported web-page implementation. |

MLS best fits a shared direct and group design for Frap-E. The trade-off is more complex state management even in direct chats. Neither protocol authenticates a human merely because the directory returns a correctly signed key package. No custom cryptography, protocol hybrids or home-grown browser ports.

## Library evidence

Release examples demonstrate upstream activity. They are **not dependency pins**. Repeat the version, advisory, maintenance and licence checks against the exact artifact before any installation. Review all bundled dependencies and notices separately.

### ts-mls

- [Upstream README and MIT licence](https://github.com/LukaJCB/ts-mls) describe browser support. The [release history](https://github.com/LukaJCB/ts-mls/releases) lists v1.6.2 as stable and v2.0.0-rc.10 as a prerelease in the snapshot reviewed. Do not assume examples on the main branch match the stable API. Check for an actively maintained stable line before adopting it.
- **Audit status — explicitly unaudited.** The maintainer's [security disclaimer](https://github.com/LukaJCB/ts-mls/blob/main/README.md) reports no formal security audit. Tests and cross-implementation compatibility do not replace one. No independent report covering the proposed browser build was identified.
- Check a standards-defined common suite supported by both implementations, actual browser primitives, optional dependencies, state serialization and upgrade compatibility. Reject a build that needs unsafe script execution or server handling of private keys.

### OpenMLS

- [OpenMLS](https://github.com/openmls/openmls) uses Rust and the MIT licence. [Releases](https://github.com/openmls/openmls/releases) include v0.9.0. Upstream builds the wasm32-unknown-unknown target in CI but lists it as unsupported. A browser build needs a tested WebAssembly integration, randomness, provider, persistence and lifecycle strategy. A successful compile alone is insufficient.
- **Audit status — independent assessment, limited scope.** [SRLabs report v1.2, 11 March 2026, section 3](https://blog.openmls.tech/SRL-OpenMLS_security_assurance_assessment.pdf) covers openmls, traits and basic_credential. It excludes crypto and storage providers. It gives no assurance for Frap-E's browser bindings, identity directory or delivery service.
- [Phoenix R&D's May 2026 disclosure](https://blog.phoenixrd.com/openmls-independent-security-audit/) reported eight findings, seven addressed at publication and one low-severity item still being handled then. Do not infer its present status or extend the report to a later release. Map all findings to the selected revision and verify remediation before considering that build.

### Signal libsignal

- [Official libsignal](https://github.com/signalapp/libsignal) is AGPL-3.0, provides Java, Swift and Node-based TypeScript bindings, and disclaims support for outside use. [Releases](https://github.com/signalapp/libsignal/releases) include v0.110.0. The [older browser JavaScript library](https://github.com/signalapp/libsignal-protocol-javascript) was archived in 2021 and is excluded. Obtain licence review before considering distribution or network deployment involving AGPL code.
- **Audit status — scoped formal verification found, no comprehensive independent audit of the candidate integration verified.** [Formally Verifying Signal’s Security at the Machine-Code Level, December 2026](https://deepmind.google/documents/36/Formal_Verification_of_Signal_6_1.pdf) studies compiled one-to-one session code in a particular AArch64 harness. That is evidence for specified properties in scope. It does not certify arbitrary versions, groups, a browser port or Frap-E. Other, unpublished assessments may exist.

## Ordering MLS group changes

Use the strongly consistent delivery model in [RFC 9750 §5.2.1](https://www.rfc-editor.org/rfc/rfc9750.html#section-5.2.1) and the client processing rules in [RFC 9420 §12.4](https://www.rfc-editor.org/rfc/rfc9420.html#section-12.4). This is an ordering contract only. It defines no production message tables.

1. **Stage locally.** A client syncs to the last validated group state, checks the permitted membership change and stages an MLS Commit against epoch E. Keep the current state usable until the ordering result is known. Publish any proposals referenced by the Commit first. Keep associated Welcome messages tied to that candidate.
2. **Serialize per group.** FastAPI authenticates the session and device, checks the service's membership and role policy and bounds the envelope. In a PostgreSQL transaction, serialize access to that group's current head. Check an idempotency identifier scoped to the group and submitting device first. The same identifier and identical submission return the prior result. Reject reuse with changed contents.
3. **Choose one successor.** Only accept a submission referencing the current epoch and head. Atomically record the ordered envelope, advance the service head once, record the receipt and queue the corresponding deliveries. Acknowledge only after persistence. Redis is a wake-up signal. If the authoritative database is unavailable, do not accept a competing history.
4. **Validate on each client.** An ordering receipt establishes a delivery position, not cryptographic validity. Process the exact winning Commit with the library against the local parent. Verify credential bindings, authorization, referenced proposals and the resulting membership against application policy. Merge staged state only for the exact accepted candidate. Release Welcome deliveries only for the winner. New members must independently validate the invitation and expected roster before sending.
5. **Resolve contention.** If two devices propose different successors to E, only one wins. The other discards its tentative successor, retrieves the winner and missing proposals, validates them, then re-evaluates its intent against E+1. If still appropriate and authorized, generate a fresh proposal or Commit. Never merge competing states or replay losing bytes into the next epoch.
6. **Handle uncertainty.** On a lost acknowledgement, look up the original receipt and ordered envelope before deciding whether to merge or abandon a candidate. Resync missing history from durable storage on reconnect. Deduplicate deliveries. Bound buffering of future epochs and pause application sends during unresolved changes. Group epoch numbers are separate from application message ordering.
7. **Fail closed.** An opaque Commit can pass server checks yet fail client validation. Never automatically accept the next epoch, roll back to an old secret or silently switch branches. Quarantine inconsistent state, suspend sending and invitation acceptance, surface a warning and require authenticated resynchronization or a newly verified group. A dishonest server can still partition members. Server ordering is not proof of global consistency.

Example — Alice removes a stolen device while Bob adds a laptop at the same epoch. If the add wins, Alice must validate the new roster and submit removal again. Display removal as pending until the affected clients have a valid successor excluding the stolen device. Block sensitive sends while removal is outstanding.

## Review gates for later checkpoints

- **3.2, separately approved.** Record the exact candidate release, integrity, dependency licences and advisories. Use only ephemeral synthetic test data. Verify two-client join and exchange in Chromium, Firefox and WebKit, including invalid input rejection, wrong recipients, standard test vectors and interoperability with an independent implementation where available. Document missing coverage and performance. Stop if no defensible browser build exists.
- **3.2 results.** See the [browser prototype report](browser-prototype.md) for the pinned package, tests and limitations.
- **3.2b, before 3.2a.** Require [live OpenMLS interoperability](openmls-interop.md) with both group creators and both delivery directions before depending on ts-mls in 3.3. Repeat the matrix on library upgrades.
- **3.2a, browser hardening, separate approval required before 3.3.** Demonstrate every [web prerequisite](threat-model.md#mandatory-before-33) in a production-like build. Deliver [cross-platform HTTPS setup](browser-prototype.md#32a-https-acceptance-criteria) and verify it from clean clones. Review local state export requirements before persisting a single messaging key.
- **3.4–3.6.** Test two simultaneous changes, duplicate submission, lost receipt, missing proposals, delayed Welcome, offline members, revoked devices, invalid ordered Commit and contradictory histories. Assert one durable successor per parent under an honest service. A client with a detected mismatch must stop sending.
- **3.7–3.9.** Validate independent identity checks, recovery, encrypted file handling and the metadata inventory. A separate security review must cover the pinned implementation and complete Frap-E integration before any product claim.

No library installation, account changes, migrations, key generation or messaging work is authorized by this document.
