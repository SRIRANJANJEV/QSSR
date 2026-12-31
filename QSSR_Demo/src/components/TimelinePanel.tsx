import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ServiceError } from '../services/room-service.js';
import { useRoom, useSession } from '../services/session.js';
import { ENTRY_KINDS, MAX_ENTRY_CHARS, shortFingerprint, type EntryKind, type TimelineEntry } from '../services/timeline.js';
import { inputClass } from './form.js';
import { Alert, Button, clock, cx } from './ui.js';

const KIND: Record<EntryKind, string> = { Decision: 'text-cyan', Action: 'text-live', Finding: 'text-demo' };

export function EntryList({ entries, brokenAt }: { entries: TimelineEntry[]; brokenAt?: number }) {
  return (
    <ol className="divide-y divide-line">
      {entries.map((e, i) => (
        <li key={i} className={cx('py-3', brokenAt !== undefined && i >= brokenAt && 'border-l-2 border-l-danger pl-3')}>
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-dim">
            <span className="font-mono">{i + 1}</span><span className={cx('font-medium', KIND[e.kind])}>{e.kind}</span><time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
          </p>
          <p className="mt-0.5 whitespace-pre-wrap wrap-anywhere">{e.text}</p>
          <p className="mt-0.5 text-sm text-dim">{e.author}, {e.role}</p>
        </li>
      ))}
    </ol>
  );
}

export function TimelinePanel() {
  const { service, state } = useRoom();
  const { mode } = useSession();
  const [kind, setKind] = useState<EntryKind>('Decision');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fingerprint = service.fingerprint();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [state.timeline.length]);

  const save = () => {
    const json = service.exportTimeline();
    if (!json) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = `qssr-timeline-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  return (
    <>
      <div ref={list} tabIndex={0} role="region" aria-label="Recorded entries" className="min-h-0 flex-1 overflow-y-auto px-4 short:flex-none short:overflow-visible">
        {state.timelineAlert && <div className="mt-3"><Alert><strong>Timeline problem.</strong> {state.timelineAlert} Ask the room creator about it.</Alert></div>}
        {state.timeline.length
          ? <EntryList entries={state.timeline} />
          : <p className="py-4 text-dim">Nothing recorded yet. Add the decisions, actions and findings that belong in the incident report. Chat messages are not recorded.</p>}
      </div>
      <form className="space-y-2 border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try { await service.record(kind, text.trim()); setText(''); }
        catch (err) { setError(err instanceof ServiceError ? err.message : 'The entry was not recorded.'); }
        finally { setBusy(false); }
      }}>
        <div role="group" aria-label="Entry type" className="flex gap-1">
          {ENTRY_KINDS.map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cx('min-h-10 flex-1 rounded text-sm', kind === k ? 'bg-cyan font-medium text-ink' : 'bg-raised text-dim hover:text-fg')}>{k}</button>
          ))}
        </div>
        <textarea aria-label="Timeline entry" rows={2} required maxLength={MAX_ENTRY_CHARS} value={text} onChange={(e) => setText(e.target.value)} placeholder="What was decided, done or found?" className={cx(inputClass, '!mt-0 resize-none py-2')} />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || !text.trim()} className="flex-1">{busy ? 'Recording' : 'Record entry'}</Button>
          <Button variant="secondary" disabled={!state.timeline.length} onClick={save}><Download aria-hidden className="size-4" />Export</Button>
        </div>
        <p className="text-sm text-dim">Entries cannot be edited later.{mode === 'demo' && <span className="text-demo"> Simulated in this demo.</span>}</p>
        {fingerprint && state.timeline.length > 0 && (
          <p className="text-sm text-dim">Fingerprint, the same for everyone. Note it with your export:<span data-testid="fingerprint" className="mt-0.5 block font-mono text-[0.9375rem] text-fg">{shortFingerprint(fingerprint)}</span></p>
        )}
      </form>
    </>
  );
}
