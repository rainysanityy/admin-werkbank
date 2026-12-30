/** Fenster rund um ein SSH-Terminal. Farben kommen aus dem gewählten Farbschema (React setzt sie per CSSOM, passend zur CSP). */
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { schemeById, useTermPrefs } from '../pages/sshThemes';
import { termChrome } from '../pages/termChrome';

/** busy: verbindet, live: verbunden, off: beendet, error: Fehler */
export type TermWindowState = 'busy' | 'live' | 'off' | 'error';

export function TermWindow({ state, className = '', label, children }: { state: TermWindowState; className?: string; label?: string; children: ReactNode }) {
  const [prefs] = useTermPrefs();
  const scheme = schemeById(prefs.scheme);
  const style = useMemo(() => termChrome(scheme) as CSSProperties, [scheme]);
  return (
    <section className={`term-win ${scheme.dark ? 'dark' : 'light'} ${className}`} data-state={state} style={style} aria-label={label}>
      {children}
    </section>
  );
}
