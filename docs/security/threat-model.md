# Frap-E threat model and browser release gates

The [3.3g failure model](continuity-authority.md#goal-and-trust-boundary) adds stale writers, incomplete mirror commits, unsafe replica promotion and shared restore boundaries. A malicious participant can intentionally strand a sealed group. Limit admissions, alert on stalled transitions and require explicit recovery. Never trade away irreversible authorization to restore availability. See the [independent release gate](production-readiness.md#independent-release-gate).

See the [3.3e decision register](production-readiness.md#decision-register) for production blockers, responsibilities and remaining assumptions.

Checkpoint 3.1 design, 23 December 2026. Read alongside the [protocol decision](encryption-decision.md) and [data and recovery policy](privacy-model.md). All messaging protections below are proposals. The running application supports accounts and sessions only.

## Assets and trust boundaries

Protect message and attachment contents, device signing keys, MLS state, verification decisions, account credentials and recovery approvals. Integrity includes who joined a group, which devices were removed and which device sent a message. Availability and metadata privacy are separate goals.

| Actor or failure | Intended defense | Residual exposure |
| --- | --- | --- |
| Observer on the network | HTTPS and WSS on every external hop, authenticated transport and encrypted content | Traffic timing, volume and network endpoints |
| Database, Redis or object-storage reader | No messaging private material on the server, opaque application and attachment payloads, least privilege and restricted backups | Directory data, routing and access patterns, public keys, account takeover risk if server secrets are compromised |
| Malicious delivery service | Validate protocol messages and application authorization locally. Track the last accepted state and reject contradictions | Censorship, delay, replay attempts, partitions and differences between views that have never been compared |
| Malicious key directory or account verifier | Check credential bindings, persist trust changes and verify independently before treating identities as trusted | A false first binding or hidden extra device can be accepted before independent verification |
| Stolen phone number, session or installation ID | Require separate device trust, protected recovery and session revocation | Account data and exposed metadata can be at risk even when historical keys are unavailable |
| Stolen unlocked browser, XSS, malicious extension or compromised OS | Device controls, restricted web execution, local data isolation, removal and fresh group state | A compromised endpoint can read displayed content and use keys, including non-exportable ones |
| Legitimate but malicious recipient | Minimize authorized recipients and warn about membership changes | Recipients can copy, forward or record anything already visible |
| Malicious web origin or release pipeline | Controlled deployments, independently reviewable artifacts and restricted dependencies | A server that can replace the entire application can also replace its security policy and verification UI |

Assume the honest clients run the reviewed build, their devices and randomness are trustworthy, and the selected protocol implementation meets its documented assumptions. Distinguish the account authentication service, the public-key directory, delivery and web distribution even when Frap-E operates all four. See [RFC 9750 §8.4](https://www.rfc-editor.org/rfc/rfc9750.html#section-8.4).

## When a server substitutes keys

Alice asks for Bob's devices. A dishonest directory returns a valid package for a device it controls labelled as Bob, or quietly includes that device next to Bob's real phone. The package can authenticate its own signing key without proving Bob authorized it. An honest client that accepts the false binding may encrypt directly to the attacker. The attacker can also present separate views to Alice and Bob. TLS, account OTP, a valid package signature and correct database ordering cannot independently authenticate that first binding.

Required policy for the prototype and later review:

1. Treat directory responses as claims. Validate the MLS credential, package lifetime, intended account and device binding, allowed role and roster changes with the library and client policy. An installation ID is never a trust anchor.
2. Save first-seen bindings locally as **unverified**. Flag changed or additional identities and freeze affected sends until explicitly reviewed. Never approve a device solely because the server lists it. Include the user's own other devices in this check.
3. At 3.7, compare a reviewed library-supported identity or roster verification representation with the other person over an independent authenticated channel or in person. Bind verification to the exact identities and devices checked. A server-hosted badge, an in-chat code sent through the same unverified conversation or an account name alone is insufficient.
4. Invalidate prior verification on replacement, unexpected membership change, reset or local trust loss. Do not silently inherit trust from a phone number. Compare independently authenticated group views where available. Investigate a reviewed transparency mechanism separately. No promise of automatic server fork detection.
5. If the web origin itself is hostile, it could serve a false comparison result or capture plaintext. Verification through the same compromised web code cannot establish safety. Disclose that limit even after 3.7.

### Permitted claims

| Stage | Honest statement |
| --- | --- |
| Today, checkpoint 3.1 | “Frap-E supports accounts and sessions. Encrypted messaging is under design.” |
| Before 3.7, only after the relevant tests pass | “In this test build, the clients encrypted synthetic content for the selected device keys. The observed relay received ciphertext. Device ownership has not been independently verified.” Limit the statement to the tested content and build. |
| After 3.7 | Describe only the identity comparison actually completed, its scope and how changes invalidate it. Do not imply all contacts, devices or groups are verified. |
| Before independent review of the complete integration | Do not market Frap-E as end-to-end encrypted, claim the operator can never read messages or claim protection against a compromised browser. Protocol and library assessments do not certify the product. |

### Required demonstrations

Use controlled fixtures to supply an unexpected first identity, a substituted known identity, an extra device, an omitted removal and conflicting group views. Demonstrate first-contact uncertainty, blocked sends on detected changes, invalidation of previous trust, and safe handling of unresolved state. Verify a device present in the directory does not receive historical content automatically. Test authenticated comparison across independent devices at 3.7.

## Mandatory before 3.3

**No persistent messaging keys or recoverable MLS secrets until these checks pass.** Checkpoint 3.2 is limited to ephemeral keys and synthetic data. If implementing these prerequisites needs separate work, request approval for a hardening checkpoint before 3.3. This document changes no policies on the running stack.

The [Next.js proxy](../../frontend/src/proxy.ts) and [Nginx configuration](../../infrastructure/nginx/nginx.conf) now enforce the [application policy](browser-hardening-plan.md#enforced-browser-policy-32a2) on the local HTTPS stack. Production TLS remains a separate deployment requirement. Existing origin checks, IndexedDB coordination and HttpOnly refresh cookies are useful starting points. They do not constitute isolation for messaging keys.

| Gate | Required protection | Evidence required |
| --- | --- | --- |
| Origin and transport | Dedicated trusted HTTPS origin, WSS when applicable, no mixed content, correct origin and host allowlists, Secure host-only cookies, HSTS on the HTTPS deployment after validating rollout. Keep loopback HTTP limited to disposable development tests. | Exercise a production-like HTTPS deployment, verify redirects, headers and cookie attributes. Reject wrong origins and insecure remote contexts. |
| Enforced CSP | Deny by default. Authorize scripts with fresh per-response nonces or reviewed hashes. No unrestricted inline scripts, inline event handlers, eval or wildcard sources. Restrict style, image, font, connection and worker destinations to actual requirements. Deny objects, base URL changes and framing. Restrict forms to the application origin. | Inspect final HTML responses and framework navigation in all three engines. Block unauthorized scripts, external connections, frames and form targets. Verify nonces are unique and HTML is never reused with a stale nonce. Report-only mode cannot pass. |
| Framework integration | Choose a compatible [Next.js nonce and dynamic rendering strategy](https://nextjs.org/docs/app/guides/content-security-policy). Keep API docs, test tools, user files and untrusted HTML off the key-bearing origin or disable them there. Do not relax the application policy to accommodate Swagger. | Demonstrate hydration and navigation under enforcement, isolate error pages and review worker policies. A WebAssembly exception requires separate justification and testing. |
| DOM and dependency safety | Render untrusted input as text. Forbid raw HTML, executable URLs and third-party analytics or scripts on key-bearing pages. Enforce a minimal reviewed Trusted Types policy where supported, with safe DOM APIs in every browser. Pin artifacts, review dependencies and build scripts, retain lockfiles and restrict release credentials. | Test stored markup in names, bios and future messages. Check dependency licences, advisories and reproducible release provenance. Verify no permissive policy bypass. |
| Browser boundaries | Set nosniff, no-referrer, explicit permissions restrictions and appropriate cross-origin isolation for resources. Deny credentialed cross-origin reads. Preserve existing CSRF and origin checks. Disallow unreviewed service workers and cache storage on this origin. | Verify headers at Nginx, cross-origin rejection, worker scope and cache behavior after logout, account switch and browser history restoration. |
| Local key lifecycle | Review provider key export needs. Prefer non-exportable keys where supported and reject persisted raw private state without an approved storage design. Partition by account, device and protocol version. Require transactional writes, one writer per state, crash recovery, rollback handling and explicit wipe rules. Never store private material in local storage or the authentication coordination record. | Test denied or full storage, two tabs, interrupted writes, sign-out, key loss and changed account. Fail closed without a plaintext or unlocked fallback. Document what remains readable on an unlocked device. |
| Logging and diagnostics | No plaintext, keys, OTPs, credentials, bodies, sensitive URLs or decrypted previews in logs, crash reports, traces, screenshots, telemetry, caches or backups. Keep CSP reports minimal and scrub URLs. | Canary tests across client, proxy, API, CI and object storage. Confirm protected responses use no-store and no user payload appears in collected diagnostics. |

Reference guidance: [OWASP CSP](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html), [HTTP security headers](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html), [browser storage and workers](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html), [Trusted Types enforcement](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/require-trusted-types-for) and [Web Crypto deployment considerations](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API).

Passing these checks reduces exposure to injection and accidental data loss. It does not establish trust in a malicious deployment server, extension or operating system.
