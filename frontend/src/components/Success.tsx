import { useLayoutEffect, useRef } from 'react';
import { Leaving } from '../motion';

/**
 * Erfolgsanimation in der Bildmitte für Momente, in denen etwas geschafft ist.
 * Ausgelöst über snack(text, { title … }) bzw. save(…, { title … }) aus components/ui; ohne Animationen erscheint dort die gewohnte Meldung mit `text`.
 * Sie hält niemanden auf: Klicks gehen hindurch, die erste Berührung blendet sie aus.
 */
export interface Win {
  title: string;
  sub?: string;
  /** Statt des Hakens ein Schloss, das aufspringt */
  unlock?: boolean;
  /** Mit Konfetti und etwas länger: nur für seltene Abschlüsse (Onboarding fertig, Vault eingerichtet) */
  big?: boolean;
}

const COLORS = ['#4f46e5', '#0ea5e9', '#22c55e', '#f59e0b', '#ec4899', '#a855f7'];

export function Success({ win, onDone }: { win: Win; onDone: () => void }) {
  const bits = useRef<HTMLSpanElement>(null);
  const host = useRef<HTMLDivElement>(null);
  // Oberste Ebene: sonst läge die Animation hinter einem noch offenen Fenster
  useLayoutEffect(() => { try { host.current?.showPopover(); } catch { /* älterer Browser: liegt dann über der Seite */ } }, []);
  useLayoutEffect(() => {
    // Konfetti: jedes Teil fliegt hinaus, wird langsamer, sinkt und verschwindet
    [...(bits.current?.children ?? [])].forEach((el, i, all) => {
      const angle = (i / all.length) * 2 * Math.PI + Math.random() * 0.4, far = 90 + Math.random() * 90;
      const x = Math.cos(angle) * far, y = Math.sin(angle) * far - 30, turn = (Math.random() - 0.5) * 900;
      (el as HTMLElement).style.background = COLORS[i % COLORS.length]!;
      el.animate([
        { transform: 'translate3d(0, 0, 0) scale(.2)', opacity: 0, easing: 'cubic-bezier(.1, .8, .3, 1)' },
        { opacity: 1, offset: 0.06 },
        { transform: `translate3d(${x}px, ${y}px, 0) rotate(${turn * 0.6}deg) scale(1)`, opacity: 1, offset: 0.42, easing: 'cubic-bezier(.5, 0, .8, .5)' },
        { transform: `translate3d(${x * 1.12}px, ${y + 110}px, 0) rotate(${turn}deg) scale(.7)`, opacity: 0 },
      ], { duration: 1250 + Math.random() * 450, delay: 460, fill: 'both' });
    });
  }, []);
  useLayoutEffect(() => {
    const t0 = performance.now();
    const early = () => { if (performance.now() - t0 > 350) onDone(); };
    document.addEventListener('pointerdown', early);
    document.addEventListener('keydown', early);
    const t = window.setTimeout(onDone, win.big ? 2500 : 1700);
    return () => { window.clearTimeout(t); document.removeEventListener('pointerdown', early); document.removeEventListener('keydown', early); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={host} {...{ popover: 'manual' }} className="success-host no-print">
      <Leaving className={`success${win.big ? '' : ' quick'}`} to="scale(.88)" top>
        <span className="success-art" aria-hidden="true">
          <span className="success-wave" />
          {win.big ? <span ref={bits} className="success-bits">{Array.from({ length: 28 }, (_, i) => <i key={i} />)}</span> : null}
          <svg viewBox="0 0 96 96">
            <circle cx="48" cy="48" r="44" className="success-disc" />
            <circle cx="48" cy="48" r="44" className="success-ring" pathLength={1} transform="rotate(-90 48 48)" />
            {win.unlock ? <g className="success-lock"><path d="M37 46 V37 a11 11 0 0 1 22 0 V46" /><rect x="31" y="45" width="34" height="25" rx="6" /></g>
              : <path d="M29 50 L43 63 L68 35" className="success-check" pathLength={1} />}
          </svg>
        </span>
        <strong className="success-title">{win.title}</strong>
        {win.sub ? <span className="success-sub">{win.sub}</span> : null}
      </Leaving>
    </div>
  );
}
