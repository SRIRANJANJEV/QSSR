import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { ServerLimits } from '../../shared/protocol.js';
import { DemoRoomService } from './demo-room-service.js';
import { LiveRoomService } from './live-room-service.js';
import type { Mode, RoomService } from './room-service.js';

export type ServerState = 'checking' | 'reachable' | 'unreachable';

export async function probeServer(): Promise<ServerLimits | null> {
  try {
    const r = await fetch('/api/health', { signal: AbortSignal.timeout(4000) });
    const body = await r.json();
    return body.service === 'qssr' ? body.limits : null;
  } catch { return null; }
}

interface SessionValue { mode: Mode; setMode: (m: Mode) => void; server: ServerState; recheck: () => void; service: RoomService }
const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const services = useMemo(() => ({ demo: new DemoRoomService(), live: new LiveRoomService() }), []);
  const [server, setServer] = useState<ServerState>('checking');
  const [chosen, setChosen] = useState<Mode | null>(() => (new URLSearchParams(location.search).get('mode') === 'demo' ? 'demo' : null));
  const recheck = () => { setServer('checking'); void probeServer().then((l) => setServer(l ? 'reachable' : 'unreachable')); };
  useEffect(recheck, []);
  // Live is the default whenever a real server answers. The current mode is always shown in the header.
  const mode: Mode = chosen ?? (server === 'reachable' ? 'live' : 'demo');
  return <Ctx.Provider value={{ mode, setMode: setChosen, server, recheck, service: services[mode] }}>{children}</Ctx.Provider>;
}

export function useSession() { return useContext(Ctx)!; }
export function useRoom() {
  const { service } = useSession();
  return { service, state: useSyncExternalStore(service.subscribe, service.getState) };
}
