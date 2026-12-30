# Frap-E privacy and recovery policy

The [3.3g recovery proposal](group-admission.md#user-experience-and-recovery) covers drafts, interrupted delivery, lost history and fresh admission. Online-only advancement and the proposed retention choices require owner approval. Ordinary verification is optional with visible trust state and key-change warnings. Sensitive use requires independent verification.

The [3.3e review](production-readiness.md#identity-privacy-and-operations) distinguishes mandatory privacy decisions from optional features that remain disabled.

Checkpoint 3.1 proposal, 23 December 2026. No messaging data exists in the current product. See the [protocol decision](encryption-decision.md), [threat model](threat-model.md) and [existing authentication contract](../authentication.md).

## What will be protected

The target is content confidentiality between authorized devices running trusted clients. This is not anonymity. TLS protects a connection to Frap-E. Storage encryption protects disks and backups. Neither alone prevents an operator from reading data processed by the backend.

| Data | Proposed treatment | Remaining exposure |
| --- | --- | --- |
| Direct and group text, replies, quoted text, edits, reactions and message previews | Encrypt on the sending device. Decrypt, render, search and generate previews locally. No server plaintext indexing or preview generation. | Authorized endpoints and copies recipients make. A routing event can still reveal timing or that something changed. |
| Group title, description and avatar | Encrypt as group application data or encrypted attachment. Keep sensitive names out of protocol extensions and identifiers. | Group ID, routing roster and membership change timing remain visible in this design. |
| Attachments, thumbnails, filenames, MIME descriptions, captions and decryption information | Encrypt file bytes before upload with an approved file-encryption implementation. Deliver the key and protected manifest inside the encrypted application payload. Use opaque object names and generic storage content types. | Object sizes, access times, storage identifiers and upload or download addresses. Signed URLs grant transport access and must stay out of logs. |
| Typing, reactions and read receipts | Default to encrypted application events if implemented. Make read receipts optional. Omit features that cannot meet the policy pending review. | Traffic patterns and recipients. Transport delivery acknowledgements remain visible and must not imply a human read the message. |
| Presence and push | Disable presence by default. For future push use a generic wake-up without message, sender name or preview. | The server sees connection state. Push providers can observe tokens and timing. |
| Device private keys, MLS epoch secrets, local trust decisions and decrypted history | Keep private state on authorized clients under the [storage gate](threat-model.md#mandatory-before-33). Do not upload private keys, reusable group state or plaintext backups. | XSS, malicious updates, browser profile access and endpoint compromise remain risks. |

For attachments, use a reviewed format with authenticated integrity and bounded memory. Verify integrity before opening files. Server-side thumbnail generation, content scanning and rich link previews cannot assume plaintext access. An edit, deletion, expiry or revocation cannot recall an earlier copy from another device.

## What Frap-E can see

- **Accounts.** Phone numbers, account IDs, public usernames, display names, bios and the search terms needed for directory queries. A phone number is private from other users through API policy, not encrypted from the service. The development OTP provider currently exposes a code to the requesting development client. Never deploy it publicly.
- **Authentication and devices.** Device and installation IDs, device labels, platforms, sign-in and last-use times, revocation status, session identifiers and refresh-token digests. The authentication service receives presented credentials in transit over its protected connection. No plaintext refresh token should be retained server-side.
- **Key directory.** Public credentials and packages, their account and device bindings, distribution requests, expirations and revocations. Public keys still reveal associations. Do not embed phone numbers or usernames in credentials where opaque identifiers suffice.
- **Delivery.** Conversation and group identifiers, intended devices, routing membership, sender and recipient relationships, ordering positions, epochs, delivery acknowledgements, retry and synchronization activity, ciphertext lengths and timestamps. Protocol control data can reveal more depending on wire format. Encrypt application data separately from necessary routing metadata.
- **Infrastructure.** IP addresses, connection timing, packet sizes and request paths. Observers can infer activity and social relationships from correlated events. Redis can expose transient activity even when counters use opaque identifiers.

Server visibility does not authorize indefinite retention. Keep replay receipts and routing history only as long as the approved synchronization policy requires. Expire unused key packages and transient counters. Restrict backups, administrative access and exports. Do not retain raw search terms, message bodies or token-bearing URLs in logs. Define retention and deletion periods for account events, offline queues, revoked credentials, objects and backups before enabling production storage. Verify deletion in restore drills.

## Two distinct recovery decisions

**Default — a new device receives no history without an explicit transfer from a trusted device.** Proving control of a phone number restores neither a messaging identity nor old message access. A successful login creates an account session. Admission to encrypted conversations is a separate client-authorized step. This is a future design, not a capability of the current OTP flow.

### Account access

| Situation | Proposed response |
| --- | --- |
| Existing trusted device and new browser | Authenticate the new account session. Generate fresh local keys. Require approval on the trusted device after an independently authenticated comparison of the exact new device binding. Notify other trusted devices. Grant future access only after authorized group changes. |
| Phone lost, trusted device retained | Require recent authentication plus a separately enrolled recovery factor, verify the new number and notify old and active channels. Apply a risk-based hold for suspicious changes. Revoke old sessions and untrusted devices. A phone change must not silently replace a verified identity. |
| No trusted device remains | Require an independent pre-enrolled account recovery method and verification of the replacement sign-in method. Rate-limit attempts, use generic responses, notify prior channels, allow cancellation during a review hold and record minimal security events. Revoke old sessions and outstanding packages. Generate a new identity, mark it unverified to contacts and require explicit readmission. No historical decryption. |
| No acceptable recovery evidence | Deny automatic takeover and history recovery. Support staff may handle account disputes under a reviewed policy, but cannot decrypt content, assign trust or silently transfer an old account to a recycled phone number. |

Recommend an enrolled passkey or offline single-use recovery codes for account access. Keep only the required public verification data or protected code verifiers. Consume codes atomically, invalidate used or replaced codes and notify the owner. Restoration of an account must not provide a private messaging key. Final enrollment, evidence thresholds, hold duration and support procedures remain production decisions. See [NIST SP 800-63B-4, account recovery and authenticator management](https://pages.nist.gov/800-63-4/sp800-63b.html).

### Key loss, membership and optional history transfer

1. **Recognize loss.** Cleared browser data, lost keys, corruption or an unsafe rollback require a new local identity. Never regenerate old secrets from an OTP, refresh cookie, installation ID or phone number. A previously revoked device record remains revoked.
2. **Contain access.** Immediately revoke affected account sessions and stop routing new packages to the removed device. Queue client-authorized removal from every affected group. Pause sending where exclusion is unresolved. Server logout or a database flag cannot erase existing decryption material.
3. **Re-establish trust.** Verify the new device through an already trusted device, or perform an explicit identity reset and independent re-verification with contacts if none remains. In a multi-user group, require the authorized group membership policy. Show a visible trust change. A server assertion alone cannot grant trusted status.
4. **Admit for future traffic.** Use a fresh device credential and an authorized MLS addition. Only after validation of the ordered change may the new device participate. Adding a device must not distribute old epoch secrets. Removal protects future messages only once the relevant group has transitioned to a valid state excluding the device. See [RFC 9420, adding members](https://www.rfc-editor.org/rfc/rfc9420.html#section-12.4.3) and the [ordering contract](encryption-decision.md#ordering-mls-group-changes).
5. **Transfer only on explicit consent.** Keep history transfer disabled until a separately reviewed mechanism exists. A trusted source device must independently verify the destination, show exactly which conversations and dates are selected, and require explicit approval. Transfer only selected retained history over a reviewed authenticated encrypted device-to-device channel. Never clone live MLS state, identity private keys or old epoch secrets. A relay may handle only opaque, expiring transfer data. Require replay protection, cancellation, expiry, destination confirmation and cleanup.
6. **Accept irreversible loss.** If no trusted source with the requested history remains, that history is unavailable. There is no support override, server master key or default cloud escrow. A newly admitted device may receive an old excerpt if an authorized user deliberately quotes or resends it. Transfer creates another readable copy and expands endpoint exposure.

### Required recovery tests before enabling these paths

- A valid OTP or stolen account session alone cannot silently add a trusted device, retrieve historical plaintext or approve its own transfer.
- New and reinstalled browsers start without old history. The default transfer selection is empty. A revoked device and a substituted recipient are rejected.
- A client that loses all keys cannot restore history via support, a replacement phone, a recovery code or server backups. A reset invalidates previous verification.
- Reject expired, replayed and concurrently used recovery codes. Verify notices, cancellation, session invalidation and recovery throttling.
- During concurrent removals and additions, prove removed devices cannot read post-removal traffic. Distinguish messages encrypted before removal and content already retained.
- A future approved transfer must deliver only selected content to the verified target. Interrupted, cancelled, tampered and expired transfers must fail safely. Inspect storage and logs for private material.

## Decisions still open

Before production, settle real authentication factors and SMS delivery, phone-number recycling, data retention, device approval UX, notification channels, approved local storage and file formats, recovery holds, independent review and incident response. See [the limits on product claims](threat-model.md#permitted-claims).
