import { ArrowRight, Clock3, DatabaseZap, LockKeyhole, LogIn, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { buttonClass } from '../components/ui.js';

const STAGES = [
  ['Create', 'Pick a lifetime and a participant limit. You get a room ID to share.'],
  ['Collaborate', 'Up to 20 people exchange messages encrypted on their own devices.'],
  ['Expire', 'The server closes the room at its deadline. Nobody can extend it.'],
  ['Clear', 'Room state is dropped from server memory and from each open page.'],
];
const FEATURES = [
  { icon: LockKeyhole, title: 'End-to-end encryption', text: 'In live mode, messages are encrypted with AES-256-GCM before they leave your device, using keys agreed with X25519. The server relays data it cannot read.' },
  { icon: Clock3, title: 'Temporary collaboration rooms', text: 'Every room has a deadline from the moment it is created. When time is up the room is gone, along with its member list.' },
  { icon: DatabaseZap, title: 'Minimal server-side retention', text: 'There is no message database. Room state is held in memory while the room is open, and message contents are never logged.' },
];

/** Illustration of a room running down: people present inside, time draining around them. */
function LifecycleDial() {
  const dots = Array.from({ length: 18 }, (_, i) => {
    const ring = i < 6 ? { r: 34, n: 6, k: i } : { r: 66, n: 12, k: i - 6 };
    const a = (ring.k / ring.n) * Math.PI * 2 - Math.PI / 2;
    return { x: 150 + ring.r * Math.cos(a), y: 150 + ring.r * Math.sin(a) };
  });
  return (
    <figure className="mx-auto w-full max-w-sm">
      <svg viewBox="0 0 300 300" role="img" aria-label="Illustration: 18 people in a room while its remaining time runs out">
        <circle cx="150" cy="150" r="118" fill="#0d1829" stroke="#22334d" strokeWidth="10" />
        <circle className="lifecycle-ring" cx="150" cy="150" r="118" fill="none" stroke="#38c6e0" strokeWidth="10" pathLength="100" strokeDasharray="100" transform="rotate(-90 150 150)" />
        <g className="lifecycle-dots">
          {dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r="9" fill={i === 0 ? '#38c6e0' : '#2f74e0'} />)}
        </g>
      </svg>
      <figcaption className="mt-4 text-center text-sm text-dim">Eighteen people, one deadline. When the ring empties, the room is gone.</figcaption>
    </figure>
  );
}

export function Landing() {
  return (
    <div className="mx-auto max-w-6xl px-4">
      <section className="grid items-center gap-12 py-14 md:grid-cols-[1.25fr_1fr] md:py-20">
        <div>
          <h1 className="text-5xl leading-[1.02] font-semibold tracking-tight sm:text-6xl lg:text-7xl">QUANTUM SHIELD<span className="block text-cyan">SECURE ROOM</span></h1>
          <p className="mt-6 max-w-lg text-xl text-dim">Temporary encrypted collaboration for sensitive teams.</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link to="/create" className={buttonClass('primary')}><Plus aria-hidden className="size-4" />CREATE SECURE ROOM</Link>
            <Link to="/join" className={buttonClass('secondary')}><LogIn aria-hidden className="size-4" />JOIN SECURE ROOM</Link>
          </div>
        </div>
        <LifecycleDial />
      </section>

      <section aria-labelledby="flow" className="border-t border-line py-12">
        <h2 id="flow" className="text-2xl font-semibold">The life of a room</h2>
        <ol className="mt-7 grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {STAGES.map(([title, text], i) => (
            <li key={title}>
              <p className="flex items-center gap-3 text-lg font-semibold text-cyan uppercase">{title}{i < 3 && <ArrowRight aria-hidden className="size-5 text-dim" />}</p>
              <p className="mt-2 text-dim">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="Features" className="grid gap-x-10 gap-y-10 border-t border-line py-12 md:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title}>
            <Icon aria-hidden className="size-6 text-cyan" />
            <h3 className="mt-4 text-lg font-semibold">{title}</h3>
            <p className="mt-2 text-dim">{text}</p>
          </div>
        ))}
      </section>

      <p className="border-t border-line py-8 text-dim">
        Prototype by team HELL FIRE. It has not had an independent security review, so do not use it for real incidents yet.{' '}
        <Link to="/security" className="text-cyan underline underline-offset-4">See what is implemented</Link>
      </p>
    </div>
  );
}
