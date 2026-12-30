# QSSR Project Architecture

Quantum Shield Secure Room, team HELL FIRE. This describes the code in `QSSR_Demo/`.

## Overview

```mermaid
flowchart LR
  A["User A browser<br/>React, encrypts"] <-->|"HTTP and WebSocket<br/>(HTTPS and WSS when deployed)"| S
  B["User B browser<br/>React, decrypts"] <--> S
  subgraph S["QSSR backend, one Node.js process"]
    P["Public listener :3001<br/>Express, Socket.IO"] --> R["Room manager<br/>memory only"]
    M["Admin listener 127.0.0.1:3002"] --> R
  end
  C["Control center"] -->|"same machine or SSH tunnel"| M
```

| Layer | Technology | Job |
|---|---|---|
| Client | React, TypeScript, Vite, Tailwind CSS, Lucide | Screens, countdown, encryption and decryption |
| Transport | Socket.IO over WebSocket, long polling as fallback | Live events in both directions |
| Backend | Node.js, Express, Socket.IO, Zod | Validates, enforces limits, relays ciphertext |
| State | JavaScript maps in memory | Rooms, members, deadlines. No database |
| Team accounts | One JSON file, SimpleWebAuthn library | Name, role, public passkey. The only data written to disk |
| Control center | Separate page and separate loopback port | Operational metadata and administrative actions |
| Edge (planned deployment) | Nginx, TLS, ufw | HTTPS and WSS on 443 |

## One interface, two implementations

The UI only calls `RoomService`. `LiveRoomService` uses the server and real cryptography; `DemoRoomService` simulates everything in the browser tab. The control center follows the same pattern with `LiveAdminService` and `DemoAdminService`. A fixed banner always shows which one is active.

## Room lifecycle

1. **Create.** The server generates an 80-bit random ID and a deadline. The creator joins at once.
2. **Join.** Client sends name, role, room ID and a fresh public key, then waits. The server holds the request outside the room and asks the creator, who accepts or declines. Capacity check and insertion are one synchronous step at acceptance, so the limit cannot be exceeded. If the creator leaves for good, the server passes the host role to a signed-in team member, or else to whoever has been there longest.
3. **Collaborate.** Each message is encrypted once, and its key is wrapped for each recipient. The server passes on each recipient's part and keeps nothing.
4. **Expire.** A timer closes the room, and every access also checks the deadline. Clients count down using the server's clock.
5. **Clear.** The room object, members and token hashes are dropped. Clients drop messages and overwrite the private key where JavaScript allows.

For 10 minutes afterwards the server keeps a SHA-256 hash of the room ID, a masked reference, timing and size. This is how it can answer "expired" instead of "invalid".

A lost connection can resume within 20 seconds using a random session token. Messages sent meanwhile are not stored and are lost.

## Incident rooms and timeline

- **Incident name and severity** are optional. The creator's client sends them to each accepted person inside an encrypted message. The server never receives them. Names and roles are visible to the server.
- **Timeline entries** are decisions, actions or findings that people choose to record. Chat is not recorded.
- An author sends the entry, encrypted, to everyone. The host's client (the creator, or their successor) gives it a number, a time and the hash of the previous entry, then sends the result to everyone. Each client checks the chain and compares the entry with what its author sent.
- Newcomers receive the timeline so far, but no earlier chat. A member who was offline asks the creator's client for what is missing.
- Any participant can export the timeline as a JSON file. `/verify` checks a file on the device without uploading it.
- There is no file sharing.

## Socket events

| Client to server | Purpose |
|---|---|
| `room:create`, `room:join`, `room:resume` | Enter a room |
| `join:decide` | Accept or decline a waiting person (creator only) |
| `room:leave`, `room:end` | Leave; end for everyone (creator only) |
| `msg:send` | Encrypted envelope: chat, timeline entry or catch-up request. The server cannot tell which |
| `typing` | Typing indicator |

Server to client: `join:request` and `join:withdrawn` (creator only), `join:result` (the waiting person), `participant:joined`, `participant:left`, `participant:presence`, `typing`, `msg:new`, `room:host`, `room:closed`.

## Sign-in and message keys

- **Passkey sign-in:** `/api/auth/enroll/*`, `/api/auth/login/*`, `/api/auth/session`, `/api/auth/logout`. The server sets a cookie, and Socket.IO reads it when someone creates or joins a room. Members always get the name and role from their account.
- **Removing an account** ends its sessions and removes the person from open rooms at once.
- **Message keys:** each device announces a message key, encrypted and authenticated with its identity key. It replaces the key every 60 seconds or 25 messages, tells everyone, waits 15 seconds for messages on their way, then erases the old private key.

## Admin API (loopback listener only)

`POST /api/admin/login`, `POST /logout`, `GET /snapshot`, `GET /logs`, `GET /accounts`, `POST /action` (`account_invite`, `account_link`, `account_revoke`, `end_room`, `restart`, `stop`, `reload`). Actions need the password again. "Reload" changes only non-secret limits.

## Server sizing

Target: Intel Pentium, 4 GB RAM, 500 GB HDD, 15 to 20 people per room. Encryption runs on the clients, so the server mainly forwards small text messages. This makes modest hardware plausible. In a load test with 20 encrypted clients and the server on one development PC, all 6,118 deliveries arrived with a median delay of 27 ms. **It has not been benchmarked on that machine** and no capacity is guaranteed.

## Status

| Item | Status |
|---|---|
| User application, control center, demo mode | Implemented and verified |
| Rooms, limits, expiry, admin API | Implemented and verified |
| Creator approves each person | Implemented and verified |
| Encrypted incident name, tamper-evident timeline | Implemented but not independently reviewed |
| End-to-end encryption, safety numbers | Implemented but not independently reviewed |
| Participants and server figures in demo mode | Simulated in demo |
| Installation on Linux with Nginx, HTTPS, firewall | Implemented and verified on a virtual Debian 12 server with a test certificate |
| Real domain with a Let's Encrypt certificate | Not verified |
| Capacity on the target hardware | Not verified |
| Team accounts with passkeys | Implemented and verified (with a virtual authenticator in Chrome) |
| Key rotation inside a room | Implemented but not independently reviewed |
| Company SSO, post-quantum key exchange | Planned |

"Verified" means covered by this repository's own automated tests.
