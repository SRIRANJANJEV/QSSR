import { startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser';
import type { MemberSession, Role } from '../../shared/protocol.js';

async function post<T>(path: string, body: object = {}): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-QSSR': '1' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) }); }
  catch { throw new Error('Could not reach the server. Check your connection and try again.'); }
  const json = await r.json().catch(() => null);
  if (!r.ok || !json) throw new Error(json?.error ?? 'The server could not complete the request.');
  return json as T;
}
/** The browser's own messages are technical; these say what to do. */
function explain(e: unknown): Error {
  if (!(e instanceof WebAuthnError) && !(e instanceof DOMException)) return e as Error;
  if (e.name === 'NotAllowedError' || e.name === 'AbortError') return new Error('The passkey prompt was closed or timed out. Try again.');
  if (e.name === 'InvalidStateError') return new Error('This device already has a passkey for this account.');
  return new Error('This device or browser could not use a passkey. Try another browser or device.');
}

/** Passkeys exist only on HTTPS pages and on localhost. */
export const passkeysAvailable = () => window.isSecureContext && 'PublicKeyCredential' in window && location.hostname !== '127.0.0.1';

export async function fetchSession(): Promise<MemberSession> {
  try {
    const r = await fetch('/api/auth/session', { signal: AbortSignal.timeout(4000) });
    if (r.ok) return await r.json() as MemberSession;
  } catch { /* treated as signed out */ }
  return { account: null, required: false };
}
export async function signIn() {
  const { flowId, options } = await post<{ flowId: string; options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('login/options');
  let response;
  try { response = await startAuthentication({ optionsJSON: options }); } catch (e) { throw explain(e); }
  await post('login/verify', { flowId, response });
}
export type Enrollment = { flowId: string; options: Parameters<typeof startRegistration>[0]['optionsJSON']; name: string; role: Role };
export const beginEnrollment = (code: string) => post<Enrollment>('enroll/options', { code });
export async function finishEnrollment({ flowId, options }: Enrollment) {
  let response;
  try { response = await startRegistration({ optionsJSON: options }); } catch (e) { throw explain(e); }
  await post('enroll/verify', { flowId, response });
}
export const signOut = () => post('logout');
