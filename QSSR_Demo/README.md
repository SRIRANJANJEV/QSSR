# QSSR Demo

Working prototype of **Quantum Shield Secure Room** by team HELL FIRE: temporary rooms for up to 20 people, end-to-end encrypted messages, and a private server control center.

> Prototype. No independent security review has been done. Do not use it for real incidents.

## Run it

Needs Node.js 22.12 or newer.

**Demo mode** (no server, everything simulated):

```
npm install
npm run demo
```

Open http://localhost:5173. The control center is at http://localhost:5173/admin.html?mode=demo.

**Live mode** (real server, real encryption):

```
npm install
npm run admin:setup
npm run build
npm start
```

| Address | What |
|---|---|
| http://localhost:3001 | User application |
| http://localhost:3002 | Control center, reachable only from the same machine |

`admin:setup` asks for a username and password and writes `.env`. Only a salted scrypt hash is stored. Without it the control center refuses every sign-in; rooms still work.

The app starts in Live mode when a server answers and in Demo mode otherwise. A coloured banner on every page says which one is active.

## Team accounts

1. In the control center, open **Team accounts** and invite someone. You get a link that works once, within 24 hours.
2. They open it and create a passkey with their fingerprint, face or device PIN.
3. In rooms they appear as **Team member**, with the name and role you set. Everyone else appears as **Guest**.

Set `SIGN_IN=required` in `.env` to refuse guests. Passkeys need `https://` or `http://localhost`, and they are tied to that address: changing `PUBLIC_URL` to another domain means inviting everyone again. Invite people before an incident, not during one.

## Commands

| Command | Purpose |
|---|---|
| `npm run demo` | Demo mode only, no backend |
| `npm run dev` | Backend and client with reload (5173, proxied to 3001 and 3002) |
| `npm run build` | Typecheck and build client and server |
| `npm start` | Run the built server under a small supervisor (needed for "Restart backend") |
| `npm test` | 47 unit and integration tests, about 15 s |
| `npm run load` | 20 people sending encrypted messages for 40 s; add `-- --url https://...` for a real server |
| `npm run test:e2e` | Browser checks with Google Chrome, about 65 s; run `npm run build` first |

## Layout

```
shared/protocol.ts                 wire types and limits used by both sides
server/realtime.ts                 Socket.IO events, validation, membership, relay
server/rooms.ts                    in-memory rooms, deadlines, cleanup
server/admin.ts                    control center API (separate loopback listener)
src/services/room-service.ts       the interface the UI talks to
src/services/live-room-service.ts  real implementation
src/services/demo-room-service.ts  simulated implementation
server/accounts.ts, auth.ts        team accounts and passkey sign-in
src/services/crypto.ts             end-to-end encryption and key rotation
src/services/timeline.ts           hash-chained incident timeline, export and checking
src/features.ts                    what is implemented, simulated, planned
src/admin/                         control center UI
deploy/                            installer, Nginx and systemd files, installation checks
.github/workflows/ci.yml           (repository root) runs all checks, including a full installation, on Linux
```

## Put it on a Linux server

You need a Debian 12+ or Ubuntu 22.04+ server (64-bit), a domain name that points to it, and ports 80 and 443 reachable from the Internet. At home that means forwarding both ports on the router. If the provider uses CGNAT, inbound connections will not arrive: ask for a public IP address or rent a small server.

```
git clone https://github.com/SRIRANJANJEV/QSSR.git
cd QSSR/QSSR_Demo
sudo bash deploy/install.sh --domain rooms.example.org --email you@example.org
```

It installs Node.js, Nginx, a Let's Encrypt certificate that renews itself, the firewall rules and a service that starts with the machine. It asks you to choose the administrator login. Add `--members-only` to refuse guests.

- **Control center:** on your computer run `ssh -L 3002:127.0.0.1:3002 user@rooms.example.org`, then open http://localhost:3002. It is never reachable from the Internet.
- **Update:** `git pull`, then run the same command again. Settings and accounts stay. If the new version does not start, the previous one is put back. Updating closes open rooms.
- **Back up:** `/opt/qssr/data` and `/opt/qssr/.env`.
- **Load test:** `npm ci`, then `npm run load -- --url https://rooms.example.org`.

## Known limitations

- Guests choose their own names. The creator must accept each person and sees who is a guest.
- An account has one passkey. A lost device needs a new link from the administrator.
- Signed-in sessions last 8 hours and end when the server restarts.
- If the creator leaves, the host role passes on: first to a signed-in team member, otherwise to whoever has been in the room longest.
- The timeline is lost when the room closes unless someone exports it. It holds up to 200 entries.
- Roles are labels that people choose. They grant no permissions.
- 20 participants passed a load test on one development PC (6,118 of 6,118 deliveries, median delay 27 ms). The Pentium server has not been benchmarked.
- The installer was verified on a virtual Debian 12 server with 4 GB of memory: HTTPS, firewall, reboot, crash recovery, update and undoing a broken update. It used a test certificate; obtaining a real Let's Encrypt certificate and reaching the server from the Internet still need a real domain.
- Refreshing the page drops the private key, so you leave the room and must ask to join again. A creator who refreshes loses the creator role.
- Rooms do not survive a server restart. This is intended.
