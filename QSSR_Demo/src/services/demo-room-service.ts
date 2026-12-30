import { formatRoomId, type PublicParticipant, type Role } from '../../shared/protocol.js';
import { append, makeHeader, type EntryKind } from './timeline.js';
import { RoomService, ServiceError, type CreateOptions, type JoinOptions } from './room-service.js';

/**
 * SIMULATED. Everything here runs inside one browser tab: no server, no encryption, no other people.
 * It exists so the workflow can be shown before a server is available.
 */
export const DEMO_IDS = {
  valid: 'QS-DEM0-SAFE-R00M-0001',
  expired: 'QS-DEM0-EXP1-RED0-0002',
  full: 'QS-DEM0-MAXX-R00M-0020',
  offline: 'QS-DEM0-NETW-FA1T-0003',
};

/** The incident-response scenario: 18 people, with the presenter as one of the two security managers. */
const TEAM = [
  'SOC Analyst 1', 'Incident Responder 1', 'Forensics 1', 'Tech Lead 1', 'SOC Analyst 2', 'External Specialist 1',
  'Incident Responder 2', 'SOC Analyst 3', 'Security Manager 2', 'Forensics 2', 'SOC Analyst 4', 'Incident Responder 3',
  'Tech Lead 2', 'SOC Analyst 5', 'Forensics 3', 'Incident Responder 4', 'External Specialist 2',
];
const SCRIPT: [speaker: number, text: string][] = [
  [0, 'Unusual sign-ins on the finance file server since 09:40. Three accounts, one source network.'],
  [1, 'Confirmed. I have isolated that server from the network.'],
  [2, 'Capturing a memory image before anyone reboots it. About ten minutes.'],
  [3, 'Service owners are informed. The payroll job is paused, no customer impact so far.'],
  [4, 'Same source tried the VPN gateway. All attempts blocked.'],
  [5, 'The pattern matches a password-reuse attack. I suggest resetting those three accounts first.'],
  [1, 'Resets done, sessions revoked. Watching for new sign-ins.'],
  [2, 'Memory image complete, hash recorded in the case file.'],
];
const roleOf = (name: string): Role => name.startsWith('Forensics') ? 'Forensic investigator' : name.startsWith('Tech Lead') ? 'Technical lead'
  : ((['SOC analyst', 'Incident responder', 'Security manager', 'External specialist'] as const).find((r) => name.toLowerCase().startsWith(r.toLowerCase())) ?? 'Other');
/** Recorded right after the script line with the same number. */
const LOG: Record<number, [EntryKind, string]> = {
  1: ['Action', 'Finance file server isolated from the network.'], 4: ['Finding', 'Same source tried the VPN gateway. All attempts blocked.'], 6: ['Action', 'Three accounts reset and their sessions revoked.'],
};
const REPLIES = ['Understood, on it.', 'Noted. I will update the case file.', 'Agreed, that is the right order.', 'Thanks, confirming with the team now.'];

export class DemoRoomService extends RoomService {
  readonly mode = 'demo' as const;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private replies = 0;
  private stopWaiting: ((e: ServiceError) => void) | null = null;

  async create(o: CreateOptions) {
    await this.pause(350);
    this.open(formatRoomId(crypto.getRandomValues(new Uint8Array(16))), o.name, o.lifetimeSec, o.maxParticipants, true, 0, o.role, o.title, o.severity);
  }
  async join(o: JoinOptions) {
    await this.pause(500);
    if (o.roomId === DEMO_IDS.expired) throw new ServiceError('ROOM_EXPIRED', 'This room has expired.');
    if (o.roomId === DEMO_IDS.full) throw new ServiceError('ROOM_FULL', 'This room is full.');
    if (o.roomId === DEMO_IDS.offline) throw new ServiceError('CONNECTION_FAILED', 'Could not reach the server. Check your connection and try again.');
    if (o.roomId !== DEMO_IDS.valid) throw new ServiceError('INVALID_ROOM', 'No active room has this ID.');
    this.patch({ phase: 'waiting', closeReason: null });
    try { await new Promise<void>((ok, fail) => { this.stopWaiting = fail; this.after(2500, ok); }); }
    catch (e) { this.stop(); this.reset(); throw e; }
    finally { this.stopWaiting = null; }
    this.open(o.roomId, o.name, 300, 20, false, 6, o.role, 'INC-1042 Ransomware triage', 'Critical');
  }
  cancelJoin() { this.stopWaiting?.(new ServiceError('CANCELLED', 'You stopped waiting.')); }
  async decide(id: string, accept: boolean) {
    const r = this.state.requests.find((x) => x.id === id);
    this.patch({ requests: this.state.requests.filter((x) => x.id !== id) });
    if (r && accept) this.arrive({ id, name: r.name, role: r.role, publicKey: '', isHost: false, member: r.member, connected: true });
  }
  async send(text: string) {
    const me = this.state.participants.find((p) => p.id === this.state.selfId);
    this.addMessage({ kind: 'message', from: me?.id, name: me?.name, at: Date.now(), text });
    const speakers = this.state.participants.filter((p) => p.id !== me?.id);
    if (speakers.length) this.say(speakers[this.replies % speakers.length], REPLIES[this.replies++ % REPLIES.length], 1200);
  }
  async record(kind: EntryKind, text: string) {
    const me = this.state.participants.find((p) => p.id === this.state.selfId);
    if (me) this.log(me, kind, text);
  }
  private log(p: PublicParticipant, kind: EntryKind, text: string) {
    const { incident, timeline } = this.state;
    if (incident) this.patch({ timeline: [...timeline, append(incident, timeline, { proposalId: `sim-${timeline.length}`, at: Date.now(), kind, author: p.name, role: p.role, text })] });
  }
  setTyping() {}
  leave() { this.stop(); this.clear('left'); }
  async end() { this.stop(); this.clear('ended_by_host'); }
  safetyNumber() { return null; }

  private open(id: string, name: string, lifetimeSec: number, max: number, isHost: boolean, present: number, role: Role, title: string, severity: string) {
    this.stop();
    const now = Date.now();
    const person = (n: string, pid: string, host = false): PublicParticipant => ({ id: pid, name: n, role: pid === 'self' ? role : roleOf(n), publicKey: '', isHost: host, member: pid !== 'self' && !n.startsWith('External'), connected: true });
    const team = TEAM.slice(0, max - 1).map((n, i) => person(n, `sim-${i}`, !isHost && i === 0));
    this.reset();
    this.patch({
      phase: 'active', selfId: 'self', participants: [person(name, 'self', isHost), ...team.slice(0, present)],
      room: { id, createdAt: now, expiresAt: now + lifetimeSec * 1000, maxParticipants: max },
      incident: makeHeader(id, title, severity, now, true),
    });
    this.system('Demo room opened. People and messages here are simulated and are not encrypted.');
    this.after(lifetimeSec * 1000, () => { this.stop(); this.clear('expired'); });

    // Short rooms play the story faster so that it still finishes before expiry.
    const step = Math.min(1, lifetimeSec / 120);
    const arriving = team.slice(present);
    // The presenter decides about one person. Accepting all 17 by hand would use up a one-minute demo.
    const asks = isHost ? arriving.pop() : undefined;
    if (asks) {
      this.system('This demo accepts the simulated team for you, except one person. In a real room you accept everyone yourself.');
      this.after(4000 * step, () => this.patch({ requests: [{ id: asks.id, name: asks.name, role: asks.role, member: asks.member }] }));
    }
    arriving.forEach((p, i) => this.after(1500 + i * 1100 * step, () => this.arrive(p)));
    SCRIPT.forEach(([who, text], i) => { if (team[who]) this.after((7000 + i * 9000) * step, () => this.say(team[who], text, 1800, LOG[i])); });
  }

  private arrive(p: PublicParticipant) {
    this.patch({ participants: [...this.state.participants, p] });
    this.system(`${p.name} joined the room`);
  }
  private say(p: PublicParticipant, text: string, typingMs: number, entry?: [EntryKind, string]) {
    this.patch({ typing: [...this.state.typing.filter((t) => t !== p.id), p.id] });
    this.after(typingMs, () => {
      this.patch({ typing: this.state.typing.filter((t) => t !== p.id) });
      this.addMessage({ kind: 'message', from: p.id, name: p.name, at: Date.now(), text });
      if (entry) this.log(p, ...entry);
    });
  }
  private after(ms: number, fn: () => void) {
    const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms);
    this.timers.add(t);
  }
  private stop() { this.timers.forEach(clearTimeout); this.timers.clear(); }
  private pause(ms: number) { return new Promise((r) => setTimeout(r, ms)); }
}
