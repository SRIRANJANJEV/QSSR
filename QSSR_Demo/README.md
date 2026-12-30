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
| `npm test` | 46 unit and integration tests, about 8 s |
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
deploy/                            Nginx and systemd templates (not yet run on the target server)
```

## Put it on the Linux server

1. Install Node.js 22.12+, Nginx and ufw. Create a user `qssr` and copy this folder to `/opt/qssr`.
2. As that user: `mkdir data`, `npm ci`, `npm run build`, `npm run admin:setup`.
3. In `.env` set `HOST=127.0.0.1`, `TRUST_PROXY=true` and `PUBLIC_URL=https://your-domain`.
4. Install `deploy/qssr.service` and `deploy/nginx-qssr.conf`, and obtain a TLS certificate.
5. Allow only SSH, 80 and 443 in ufw. Forward 80 and 443 on the router. If the provider uses CGNAT, inbound connections will not arrive; ask for a public IP address or use a small relay server.
6. Open the control center through SSH: `ssh -L 3002:127.0.0.1:3002 user@server`, then http://localhost:3002.

## Known limitations

- Guests choose their own names. The creator must accept each person and sees who is a guest.
- An account has one passkey. A lost device needs a new link from the administrator.
- Signed-in sessions last 8 hours and end when the server restarts.
- If the creator leaves for good, nobody new can join that room and no new timeline entries can be recorded. Everyone can still export.
- The timeline is lost when the room closes unless someone exports it. It holds up to 200 entries.
- Roles are labels that people choose. They grant no permissions.
- 20 participants were tested functionally with clients on one development PC. The Pentium server has not been benchmarked.
- HTTPS, Nginx, systemd and the firewall check have not been run on the target server.
- Refreshing the page drops the private key, so you leave the room and must ask to join again. A creator who refreshes loses the creator role.
- Rooms do not survive a server restart. This is intended.
