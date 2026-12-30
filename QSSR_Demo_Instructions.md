# QSSR Demo Instructions

## Before the presentation

1. In `QSSR_Demo`, run `npm install` once while you have Internet. Afterwards the demo works offline.
2. For live mode, run `npm run admin:setup` and `npm run build` once.
3. Rehearse with the projector. Close other tabs and notifications.
4. Keep the PDF of the slides as a backup.

## Option A: demo mode, about 4 minutes

Run `npm run demo` and open http://localhost:5173. **Say out loud that this mode is simulated.** The orange banner says so too.

| Step | Do | Say |
|---|---|---|
| 1 | Show the landing page | "Create, collaborate, expire, clear. That is the whole idea." |
| 2 | Create a room: incident "INC-1042 Ransomware triage", severity Critical, name "Security Manager 1", role Security manager, lifetime **1 minute (quick demo)** | "The countdown starts now and nobody can extend it." |
| 3 | Copy the invitation, enter the room | "18 people from the incident-response team are joining. They are simulated." |
| 3b | Press **Accept** when External Specialist 2 asks to join | "The creator decides about each person. The demo accepts the others for us; in a real room we accept everyone ourselves." |
| 4 | Send a message | "It is labelled as simulated. We never call this encrypted." |
| 4b | Open **Timeline**, record a decision | "Chat disappears. Decisions that belong in the report are recorded here, each one chained to the last." |
| 5 | Wait for the red warning, then expiry | "The room closes for everyone at the same moment." |
| 6 | Read "What this does not cover" | "Screenshots survive. We are honest about that." |
| 7 | Join page: click the sample IDs | Shows expired, full, connection failed and invalid |
| 8 | Control center | "Operations only. No message contents, no names, masked room IDs." |

## Option B: live mode, about 5 minutes (stronger for technical judges)

Run `npm start` and open http://localhost:3001 in two windows, one of them private.

1. Create a room in window 1. Copy the invitation, open it in window 2 and ask to join. Window 2 waits until you press **Accept** in window 1.
2. Chat in both directions.
3. Click **What the server saw** on a message. "This is what the server relayed. It has no key for it."
   - Open **Timeline** in both windows and record an entry in each. The fingerprints match. Copy the fingerprint and press **Export**.
   - Open **Check timeline**, choose the file and paste the fingerprint: "Unchanged". Then change one word in the file with Notepad and check it again: the check fails. "We can't stop someone editing a file, but we can prove that it was edited."
4. Click the other participant in both windows. The safety numbers match. "This is how people detect a swapped key."
   - Optional: before the demo, invite yourself under **Team accounts** in the control center and create a passkey. In the room, one person then shows as "Team member" and the other as "Guest".
   - After a minute, the People panel shows that the encryption keys were renewed.
5. Open http://localhost:3002 and sign in. The room is there; its content is not.
6. End the room from the control center, or let it expire. Try to join again: "Room expired".

**Phones on the same Wi-Fi** can open `http://<your-PC-address>:3001` if Windows Firewall allows Node.js. This uses plain HTTP, so present it as a local test only.

## If something goes wrong

| Problem | Fix |
|---|---|
| "Live" is greyed out | The server is not running. Run `npm start`, then click "Check for server" |
| Control center says access is not configured | Run `npm run admin:setup`, then restart the server |
| Sign-in locked | Five wrong passwords lock it for 15 minutes; restarting the server clears it |
| Port already in use | Change `PORT` or `ADMIN_PORT` in `.env` |
| Anything else | Switch to demo mode |

## Presenting the slides

14 slides take about 20 minutes at 90 seconds each. Each slide has speaker notes with explanations and likely questions. For a 10-minute slot use slides 1, 2, 3, 6, 7, 10, 13 and 14 and run the demo after slide 7.

**Suggested split:** Sriranjan 1 to 3 and 14, Saran S U 4 to 7, Rithik CR 8 to 10, Taranya P 11 to 13.

## Do not say

"Tamper-proof" or "unalterable" (say "tamper-evident"), "unhackable", "100% secure", "quantum-proof", "anonymous", "perfectly deleted", "production-ready", or "supports 20 users on our server" (not measured yet).
