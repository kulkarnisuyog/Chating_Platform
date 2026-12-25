# Frap-E synthetic MLS storage experiment (3.3b)

**Rollback and concurrent tabs are unprotected.** An older valid record can authenticate. Two writers can load the same state before either retires it. Either case could reuse a message key. This probe requires one sequential writer, a disposable profile, a single synthetic group and an OpenMLS test peer. Never use it with real accounts or messages.

Run the [browser experiment](browser-prototype.md#run-the-experiment) or the normal test script. The application build excludes `frontend/prototype`. Only the browser test image bundles the [stored peer](../../frontend/prototype/storedPeer.ts) and [vault](../../frontend/prototype/vault.ts). No additional packages or changes to the server are required.

## Record and memory

- At join, generate a non-exportable AES-256-GCM wrapping key in Web Crypto. Store the CryptoKey in IndexedDB and encrypt the complete ts-mls 2.0.1 client state directly with it. The MLS signing key remains part of the encrypted state. It is accessible as bytes to the running client.
- Each state encryption samples a new random 96-bit IV. The authenticated data is a JSON array containing a domain label, format version, synthetic account, installation, MLS group ID and increasing record version. The test driver retains the public group ID from join independently of the record. Restore also checks the decoded group ID. The version, IV, ciphertext length, key handle and pending status are visible locally.
- Load the stored key on each operation. Never regenerate it on a failed restore. Authenticate before decoding, use `structuredClone` on the unchanged decoded graph, check that no byte view shares the plaintext buffer, then clear that buffer in a finally block. Clear the owned backing stores after the operation. JavaScript cannot guarantee complete erasure.

## Transition and interruption tests

1. Authenticate and restore. Before using a message key, replace the usable record with a pending marker in a separate IndexedDB transaction. Request strict durability and wait for transaction completion.
2. Run the MLS transition. Encrypt and save the advanced state. Wait for the second transaction to complete before returning an application frame, Commit or received payload.
3. Discard the in-memory state. Each next operation starts from IndexedDB.

| Interruption | Expected behavior |
| --- | --- |
| Before reservation | No encryption occurred. The original state is usable. |
| After reservation, after encryption, during an aborted final write or simulated quota failure | Release nothing. The pending marker blocks further operations, even after reload. |
| After the final commit but before release | Lose that frame. The next send uses advanced state. OpenMLS accepts the gap in the tested application stream. |

This deliberately sacrifices availability. A failure after reservation, including an invalid inbound frame, can strand the group. There is no recovery or retransmission protocol here. A lost MLS Commit can leave peers on different epochs.

## Evidence and limits

The local Windows PowerShell 5.1 test script with Linux Docker containers passed 94 API tests, six frontend unit tests, type checking, TLS trust checks, 207 browser tests and the service-log privacy check. The browser total includes 15 storage cases in each of Chromium, Firefox and WebKit. A separate production image scan found no prototype directory, synthetic database name, stored-peer entry point, OpenMLS test executable name or ts-mls module path.

The [Playwright cases](../../frontend/prototype/browser.spec.ts) reload the page, close the persistent browser context, then launch a new process with the same temporary profile. The OpenMLS peer remains alive. After each restoration both peers exchange text and binary payloads, the browser issues a Commit and both exchange again. Other tests navigate away during suspended sends on both sides of the write, abort a real transaction after request success, inject a quota exception and deny IndexedDB access. They also delete key or state, attempt key export, alter IV, ciphertext or version, and supply another account, device or group.

The test-only observer records SHA-256 fingerprints of outbound AEAD keys and nonces plus state IVs in a separate IndexedDB store. It checks for duplicate keys and duplicate nonces independently across operations and restarts. It never decides whether a send may proceed. The restart case checks 24 content and sender-data encryptions, two additional GroupInfo encryptions and 23 state encryptions. No raw key or fingerprint goes to the test runner. These observations reveal operation counts and equality within the disposable profile. Keep this instrumentation out of the product.

Coverage is limited to the tested sequences in Linux Playwright browsers. A clean browser restart and forced navigations do not simulate OS power loss, real disk exhaustion or every crash point. Native browser installations and physical device storage remain untested.

Same-origin injected script can read the key handle, invoke decryption, inspect MLS secrets and plaintext in memory, send messages, or replace and delete records. Non-exportability prevents raw Web Crypto key export. It does not isolate the client from malicious code running in the same origin. Account lifecycle, device revocation, rollback protection, concurrent writers and production integration remain open.
