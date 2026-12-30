# QSSR Security Overview

Status labels: **IMPLEMENTED AND VERIFIED** (by our own tests), **IMPLEMENTED BUT NOT INDEPENDENTLY REVIEWED**, **SIMULATED IN DEMO**, **PLANNED**, **NOT VERIFIED**.

QSSR has had no independent audit or penetration test. It is not production-ready.

## Five separate concepts

| Concept | How | Status |
|---|---|---|
| 1. Message encryption | AES-256-GCM, new random key and nonce per message | IMPLEMENTED BUT NOT INDEPENDENTLY REVIEWED |
| 2. Key agreement | X25519 with a new key pair per room session, then HKDF-SHA256 | IMPLEMENTED BUT NOT INDEPENDENTLY REVIEWED |
| 3. Identity authentication | Manual comparison of safety numbers. No accounts | Safety numbers: IMPLEMENTED BUT NOT INDEPENDENTLY REVIEWED. Accounts, SSO, MFA: PLANNED |
| 4. Transport encryption | HTTPS and WSS through Nginx | NOT VERIFIED (configuration only) |
| 5. Server-side retention | Memory only, removed at expiry, no message store | IMPLEMENTED AND VERIFIED |

Demo mode performs no encryption: its messaging is SIMULATED IN DEMO.

## Message encryption in detail

Primitives come from the `@noble/ciphers`, `@noble/curves` and `@noble/hashes` libraries. Their maintainers publish third-party audits of specific earlier versions; the exact versions installed here may include later changes. We wrote no algorithm ourselves. We did design how they are combined (`src/services/crypto.ts`), and that is what most needs outside review.

1. The body is encrypted once with a random 256-bit key.
2. That key is encrypted separately for each recipient, under a key derived from X25519 between sender and recipient, the room ID and both public keys.
3. Room, sender, recipient, sequence number, timestamp and a hash of the ciphertext are authenticated. Changing any of them makes decryption fail.
4. There is no fallback algorithm. If encryption fails, nothing is sent.

**X25519 alone does not prevent a man-in-the-middle attack.** A malicious server could hand out its own public keys. Two people detect this by comparing the 30-digit safety number over the phone or in person. People who skip this step are not protected against it.

## What the server holds

| While a room is open | Never |
|---|---|
| Room ID, timing, capacity | Plaintext messages |
| Display names, roles, public keys, connection state, including people waiting to join | Private keys |
| Hash of each session token | Derived encryption keys |
| Ciphertext, only while relaying it | |

After expiry a hash of the room ID and basic timing stay for 10 minutes. Logs hold the last 500 operational entries in memory (they also go to the console or system journal), with masked IP addresses and room references. Memory-only storage reduces persistent data. It does not rule out traces in RAM, swap, backups of the machine or on participants' devices.

## Incident timeline: tamper-evident, not tamper-proof

Status: IMPLEMENTED BUT NOT INDEPENDENTLY REVIEWED. Our tests cover edits, removals, insertions, re-ordering and a dishonest creator.

Each entry includes the SHA-256 hash of the previous one. The last hash is the **fingerprint**, and it is the same on every participant's screen.

| Situation | Result |
|---|---|
| Someone edits, removes or re-orders entries in an exported file | The check fails |
| Someone changes a file and recalculates every hash | The file is consistent, but its fingerprint differs from the one people noted |
| The creator records something other than what the author sent | Members who received the original are warned |
| The creator refuses to record an entry | The author sees that it was not confirmed. Others are not warned |
| Nobody noted the fingerprint or kept another export | A rebuilt file cannot be told apart from the original |

Times come from the creator's device, adjusted to the server's clock; they are not certified timestamps. Exporting creates a lasting copy on purpose: protect that file like any incident report. Whether this log meets a particular legal or regulatory duty has not been assessed.

## Controls

| Control | Detail | Status |
|---|---|---|
| Participant limit | Server-side, 20 maximum, tested with 24 simultaneous requests for 19 places | IMPLEMENTED AND VERIFIED |
| Creator approval | Enforced by the server. A waiting person receives no names, messages or keys; members and the person themselves cannot approve; at most 40 can wait | IMPLEMENTED AND VERIFIED |
| Expiry | Timer plus check on each access | IMPLEMENTED AND VERIFIED |
| Replay protection | Rising sequence number, 30-second time window, second check by the recipient | IMPLEMENTED AND VERIFIED |
| Input validation | Strict schemas; unknown fields and events refused | IMPLEMENTED AND VERIFIED |
| Size limits | 32 KB per message, 64 KB transport cap | IMPLEMENTED AND VERIFIED |
| Rate limits | Room creation and joins per IP, messages per person | IMPLEMENTED AND VERIFIED |
| Connection limit | 60 per IP by default | IMPLEMENTED AND VERIFIED |
| Room membership | Taken from server state, never from the client's claim | IMPLEMENTED AND VERIFIED |
| Origin check, no CORS by default | Also applied to WebSockets | IMPLEMENTED AND VERIFIED |
| Security headers | Content Security Policy, no framing, no referrer | IMPLEMENTED AND VERIFIED |
| Safe logging | Fixed fields only; tests search logs for message text, names and IDs | IMPLEMENTED AND VERIFIED |
| Admin access | Loopback port, scrypt hash, HttpOnly SameSite cookie, 30-minute sessions, lockout after 5 failures, password again for actions | IMPLEMENTED AND VERIFIED |
| Forward secrecy within a session, key rotation | A stolen session key exposes that session's messages | PLANNED |

## Threat model

| Threat | Mitigation | What remains |
|---|---|---|
| Network interception | End-to-end encryption; HTTPS/WSS on deployment | Metadata such as timing and size. HTTPS not yet verified. Over plain HTTP an attacker could alter the page itself |
| Unauthorized room access | 80-bit random ID, creator approval, capacity limit, join rate limit | Names are self-chosen, so a stranger with a leaked ID could pose as a colleague and be accepted. No accounts yet |
| Replay attacks | Sequence and timestamp checks on both sides | The server can still drop or delay messages |
| Event flooding | Rate and connection limits | Large distributed attacks need protection in front of the server |
| Oversized payloads | Two size limits | Many valid small messages still use resources |
| Room enumeration | No room list, masked IDs, limited join attempts | Guessing is impractical, not impossible |
| Server compromise | Server has no message keys and stores little | Attacker sees metadata, can serve altered code or swap keys |
| MITM during key exchange | Safety numbers | Works only if people compare them |
| Compromised endpoint | Short room lifetime limits what is on screen | Attacker reads what the user reads. QSSR cannot prevent this |
| Log leakage | Redacted fields | Event timing and masked addresses remain |

No single technology gives complete protection.

## Post-quantum direction (PLANNED)

QSSR is **not** quantum-proof.

- A sufficiently capable quantum computer running Shor's algorithm would break X25519, RSA and other elliptic-curve methods. Traffic recorded today could then be decrypted ("harvest now, decrypt later").
- AES-256 is affected far less: Grover's algorithm reduces its theoretical strength but leaves a large margin.
- NIST standardized ML-KEM (FIPS 203) for post-quantum key establishment in 2024.
- Our intended step is a **hybrid** exchange: combine X25519 with ML-KEM so that an attacker must break both. It needs a reviewed library and protocol, larger key messages, and expert review.
- Key rotation and forward secrecy should come first, because they help against today's attackers.

## Before real use

1. Deploy and verify HTTPS.
2. Independent review of `crypto.ts` and the protocol.
3. Penetration test of the backend and control center.
4. Authenticated identities.
5. Load test on the target hardware.
