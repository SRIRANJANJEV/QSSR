import { AlertTriangle, Check, Copy } from 'lucide-react';
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { STATUS_TEXT, type FeatureStatus } from '../features.js';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

const BUTTON = {
  primary: 'bg-cyan text-ink hover:bg-[#66e8ff] disabled:bg-raised disabled:text-dim',
  secondary: 'border border-line bg-panel text-fg hover:border-cyan/60 hover:bg-raised disabled:text-dim',
  danger: 'border border-danger/50 text-danger hover:bg-danger/10 disabled:opacity-50',
  quiet: 'text-dim hover:bg-raised hover:text-fg',
};
export function Button({ variant = 'primary', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTON }) {
  return <button type="button" {...p} className={cx(buttonClass(variant), className)} />;
}
export const buttonClass = (v: keyof typeof BUTTON = 'primary') =>
  cx('inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-[0.9375rem] font-medium transition-colors', BUTTON[v]);

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('rounded-lg border border-line bg-panel', className)}>{children}</section>;
}

export function Alert({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'demo' }) {
  return (
    <div role="alert" className={cx('flex items-start gap-3 rounded-md border p-3 text-[0.9375rem]', tone === 'danger' ? 'border-danger/50 bg-danger/10' : 'border-demo/40 bg-demo/10')}>
      <AlertTriangle aria-hidden className={cx('mt-0.5 size-4 shrink-0', tone === 'danger' ? 'text-danger' : 'text-demo')} />
      <div>{children}</div>
    </div>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not available over plain HTTP */ }
  const t = document.createElement('textarea');
  t.value = text;
  document.body.append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}
export function CopyButton({ text, label, variant = 'secondary' }: { text: string; label: string; variant?: keyof typeof BUTTON }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => { if (state === 'idle') return; const t = setTimeout(() => setState('idle'), 2000); return () => clearTimeout(t); }, [state]);
  return (
    <Button variant={variant} onClick={async () => setState((await copyText(text)) ? 'copied' : 'failed')}>
      {state === 'copied' ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed, select it instead' : label}</span>
    </Button>
  );
}

const STATUS_STYLE: Record<FeatureStatus, string> = {
  VERIFIED: 'text-live', UNREVIEWED: 'text-cyan', SIMULATED: 'text-demo', PLANNED: 'text-dim', 'NOT VERIFIED': 'text-danger',
};
export function StatusLabel({ status }: { status: FeatureStatus }) {
  return <span className={cx('text-sm font-medium', STATUS_STYLE[status])}>{STATUS_TEXT[status]}</span>;
}

export function useNow(intervalMs = 250) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return now;
}
export const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
