import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { DEMO } from '../api/client';
import { pageLevel, useAuth, type PageId } from '../auth/AuthProvider';
import { accountUrl, logout } from '../auth/keycloak';
import { OMARCHY_PALETTES, useTheme, type Look, type ThemeMode } from '../theme/ThemeProvider';
import { initials } from '../util/format';
import { ExpressiveShape, Icon } from './Icon';
import { NotificationBell, NotificationsProvider } from './Notifications';

interface NavEntry { to: string; label: string; icon: string; end?: boolean; all?: boolean; page?: PageId }

const NAV: NavEntry[] = [
  { to: '/', label: 'Start', icon: 'home', end: true, all: true },
  { to: '/aufgaben', label: 'Aufgaben', icon: 'list_check', page: 'aufgaben' },
  { to: '/uptime', label: 'Uptime', icon: 'activity', page: 'uptime' },
  { to: '/inventar', label: 'Server & IPs', icon: 'dns', page: 'server' },
  { to: '/tresor', label: 'Tresor', icon: 'lock' },
  { to: '/lager', label: 'Lager', icon: 'package', page: 'lager' },
  { to: '/werkzeuge', label: 'Werkzeuge', icon: 'apps', all: true },
  { to: '/links', label: 'Links', icon: 'bookmark', all: true },
  { to: '/protokoll', label: 'Protokoll', icon: 'history' },
  { to: '/einstellungen', label: 'Einstellungen', icon: 'settings' },
];

function NavItems() {
  const { me } = useAuth();
  return (
    <>
      {NAV.filter((i) => me.role === 'admin' || i.all || (i.page && pageLevel(me, i.page))).map((i) => (
        <NavLink key={i.to} to={i.to} end={i.end} className="nav-item">
          <span className="indicator"><Icon name={i.icon} /></span>
          <span>{i.label}</span>
        </NavLink>
      ))}
    </>
  );
}

const MODES: { value: ThemeMode; label: string; icon: string }[] = [
  { value: 'light', label: 'Hell', icon: 'light' },
  { value: 'dark', label: 'Dunkel', icon: 'dark' },
  { value: 'system', label: 'System', icon: 'auto' },
];
const LOOKS: { value: Look; label: string }[] = [
  { value: 'prism', label: 'Standard' },
  { value: 'omarchy', label: 'Omarchy' },
];

function ThemeToggle() {
  const { mode, setMode, resolved } = useTheme();
  const next: ThemeMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const current = MODES.find((m) => m.value === mode)!;
  return (
    <button className="icon-btn" onClick={() => setMode(next)}
      aria-label={`Farbmodus: ${current.label} (aktiv: ${resolved === 'dark' ? 'dunkel' : 'hell'}). Wechseln zu ${MODES.find((m) => m.value === next)!.label}`}
      title={`Farbmodus: ${current.label}`}>
      <Icon name={current.icon} />
    </button>
  );
}

function UserMenu() {
  const { me } = useAuth();
  const { mode, setMode, resolved, look, setLook, palette, setPalette } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, []);
  return (
    <div ref={ref} className="menu-anchor">
      <button className="avatar tone-tertiary icon-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        aria-label={`Benutzermenü für ${me.name}`}>
        {initials(me.name)}
      </button>
      {open ? (
        <div className="menu-pop" role="menu">
          <div className="menu-head">
            <div className="title-m">{me.name}</div>
            <div className="body-s muted">{me.email ?? me.username}</div>
            <div className="row menu-roles"><span className="chip tone-secondary">{me.role === 'admin' ? 'Administration' : me.role === 'uhd' ? 'User-Help-Desk' : 'Abteilungsleiter'}</span></div>
          </div>
          <hr />
          <div className="menu-section">
            <div className="label-m muted">Stil</div>
            <div className="segmented" role="group" aria-label="Stil">
              {LOOKS.map((l) => (
                <button key={l.value} type="button" aria-pressed={look === l.value} onClick={() => setLook(l.value)}>{l.label}</button>
              ))}
            </div>
            <div className="label-m muted">Darstellung</div>
            <div className="segmented" role="group" aria-label="Farbmodus">
              {MODES.map((m) => (
                <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={() => setMode(m.value)}>
                  <Icon name={m.icon} size={18} />{m.label}
                </button>
              ))}
            </div>
            {look === 'omarchy' ? (
              <>
                <div className="label-m muted">Omarchy-Theme</div>
                <div className="row" role="group" aria-label="Omarchy-Theme">
                  {OMARCHY_PALETTES.map((p) => (
                    <button key={p.id} type="button" className={`swatch swatch-omarchy-${p.id}`} aria-pressed={palette === p.id}
                      aria-label={resolved === 'dark' ? p.dark.label : p.light.label} title={`${p.dark.label} / ${p.light.label}`} onClick={() => setPalette(p.id)} />
                  ))}
                </div>
              </>
            ) : null}
          </div>
          <hr />
          {DEMO ? null : (
            <a className="menu-item" role="menuitem" href={accountUrl()} rel="noopener noreferrer">
              <Icon name="person" /> Konto & Sicherheit (Keycloak)
            </a>
          )}
          <button className="menu-item" role="menuitem" onClick={() => (DEMO ? window.location.assign(import.meta.env.VITE_HASH_ROUTER === '1' ? '#/' : '/') : logout())}>
            <Icon name="logout" /> Abmelden
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <NotificationsProvider>
      <div className="app-shell">
        <a className="skip-link" href="#main">Zum Inhalt springen</a>
        <nav className="nav-rail" aria-label="Hauptnavigation">
          <NavItems />
          <div className="nav-spacer" />
        </nav>
        <div className="main">
          <header className="top-bar">
            <Link to="/" className="brand" aria-label="Admin-Werkbank Startseite">
              <span className="brand-mark"><ExpressiveShape lobes={6} depth={0.09} /></span>
              <span>Admin-Werkbank</span>
            </Link>
            <span className="grow" />
            <NotificationBell />
            <ThemeToggle />
            <UserMenu />
          </header>
          <main id="main" ref={mainRef} tabIndex={-1} className="content">
            {children}
          </main>
        </div>
        <nav className="nav-bar" aria-label="Hauptnavigation (mobil)">
          <NavItems />
        </nav>
        {DEMO ? <span className="chip tone-warning demo-ribbon">Demo-Modus · Beispieldaten</span> : null}
      </div>
    </NotificationsProvider>
  );
}
