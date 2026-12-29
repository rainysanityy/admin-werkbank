/** Nur Demo: Knopf unten rechts, der die Werkbank mit einem anderen Beispielkonto zeigt (ohne Neuladen, läuft auch in der Dateivorschau). */
import { useEffect, useRef, useState } from 'react';
import { DEMO_ACCOUNTS, type DemoAccountId } from '../api/demoAccounts';
import { useAuth } from '../auth/AuthProvider';
import { Leaving } from '../motion';
import { Icon } from './Icon';

export function DemoAccounts() {
  const { me, refresh } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const current = DEMO_ACCOUNTS.find((a) => a.sub === me.sub) ?? DEMO_ACCOUNTS[0]!;

  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); button.current?.focus(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const choose = async (id: DemoAccountId) => {
    setOpen(false);
    if (id === current.id) return;
    const { setDemoAccount } = await import('../api/demo');
    setDemoAccount(id);
    refresh();
  };

  return (
    <div ref={ref} className="demo-accounts">
      {open ? (
        <Leaving className="menu-pop" role="menu" aria-label="Ansicht eines anderen Kontos" to="scale(.92)">
          <div className="menu-head">
            <div className="title-m">Ansicht wechseln</div>
            <div className="body-s muted">Demo mit Beispieldaten. Eingaben gelten bis zum Neuladen, auch nach dem Wechsel.</div>
          </div>
          <hr />
          {DEMO_ACCOUNTS.map((a) => (
            <button key={a.id} type="button" className="menu-item" role="menuitemradio" aria-checked={a.id === current.id} onClick={() => void choose(a.id)}>
              <Icon name={a.id === current.id ? 'check' : 'person'} />
              <span><span className="title-s">{a.name}</span><span className="body-s">{a.role}</span><span className="body-s muted">{a.hint}</span></span>
            </button>
          ))}
        </Leaving>
      ) : null}
      <button ref={button} type="button" className="chip tone-warning demo-ribbon" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="person" size={18} /> Demo · Ansicht: {current.role}
      </button>
    </div>
  );
}
