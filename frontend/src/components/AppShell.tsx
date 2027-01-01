import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigationType } from 'react-router-dom';
import { api, DEMO } from '../api/client';
import { DemoAccounts } from './DemoAccounts';
import { pageLevel, useAuth, type PageId } from '../auth/AuthProvider';
import { accountUrl, logout } from '../auth/keycloak';
import { Leaving, PageMotion } from '../motion';
import { startMotion } from '../motion/motion';
import { useTheme, type ThemeMode } from '../theme/ThemeProvider';
import { initials } from '../util/format';
import { sectionTitle, setTitle } from '../util/pageTitle';
import { ExpressiveShape, Icon } from './Icon';
import { NotificationBell, NotificationsProvider } from './Notifications';
import { isRemoteAccess, remoteAccessLink } from './RemoteAccess';
import { SearchButton } from './SearchPalette';

/** page: nötige Freigabe; alsoPage: alternativ diese; notAdmin: nur für andere Rollen (Admins erreichen die Seite anders);
 *  bastion: für jede Rolle, aber nur mit mindestens einer freigegebenen Oberfläche am vCenter-Bastion;
 *  remote: SSH und RDP zusammen, führt zur zuletzt genutzten Seite */
interface NavEntry { to: string; label: string; icon: string; end?: boolean; all?: boolean; page?: PageId; alsoPage?: PageId; notAdmin?: boolean; bastion?: boolean; remote?: boolean; site?: boolean }

/** site: für Admins auch ohne Haupt-Dienststelle (Bereich ist je Dienststelle getrennt) */
const NAV: NavEntry[] = [
  { to: '/', label: 'Start', icon: 'home', end: true, all: true },
  { to: '/aufgaben', label: 'Aufgaben', icon: 'list_check', page: 'aufgaben' },
  { to: '/uptime', label: 'Uptime', icon: 'activity', page: 'uptime' },
  { to: '/inventar', label: 'Server & IPs', icon: 'dns', page: 'server' },
  { to: '/ssh', label: 'Remote Access', icon: 'terminal', remote: true, site: true },
  { to: '/vault', label: 'Vault', icon: 'lock', site: true },
  { to: '/infrastruktur', label: 'Bastion', icon: 'server2', bastion: true },
  { to: '/sicherheit', label: 'Sicherheit', icon: 'shield_check', site: true },
  { to: '/zertifikate', label: 'Zertifikate', icon: 'certificate', page: 'zertifikate', notAdmin: true },
  { to: '/lager', label: 'Lager', icon: 'package', page: 'lager' },
  { to: '/werkzeuge', label: 'Werkzeuge', icon: 'apps', all: true },
  { to: '/links', label: 'Links', icon: 'bookmark', all: true },
  { to: '/einstellungen', label: 'Einstellungen', icon: 'settings', site: true },
];

function NavItems() {
  const { me } = useAuth();
  const { pathname } = useLocation();
  return (
    <>
      {NAV.filter((i) => (i.bastion ? !!me.bastion?.apps.length : me.role === 'admin' && me.main ? !i.notAdmin : i.all || (me.role === 'admin' && i.site) || (i.page && pageLevel(me, i.page)) || (i.alsoPage && pageLevel(me, i.alsoPage)))).map((i) => (i.remote ? (
        <Link key={i.to} to={remoteAccessLink()} className="nav-item" aria-current={isRemoteAccess(pathname) ? 'page' : undefined}>
          <span className="indicator"><Icon name={i.icon} /></span>
          <span>{i.label}</span>
        </Link>
      ) : (
        <NavLink key={i.to} to={i.to} end={i.end} className="nav-item">
          <span className="indicator"><Icon name={i.icon} /></span>
          <span>{i.label}</span>
        </NavLink>
      )))}
    </>
  );
}

/** Untere Leiste am Handy: scrollt waagerecht, holt den aktiven Punkt ins Bild und blendet Ränder mit weiteren Punkten aus. */
function MobileNav({ path }: { path: string }) {
  const ref = useRef<HTMLElement>(null);
  const [more, setMore] = useState<'none' | 'left' | 'right' | 'both'>('none');
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore(left && right ? 'both' : left ? 'left' : right ? 'right' : 'none');
  }, []);
  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && active) el.scrollLeft = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
    measure();
  }, [path, measure]);
  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);
  return (
    <nav ref={ref} className="nav-bar" data-more={more} onScroll={measure} aria-label="Hauptnavigation (mobil)">
      <NavItems />
    </nav>
  );
}

const MODES: { value: ThemeMode; label: string; icon: string }[] = [
  { value: 'system', label: 'Automatisch', icon: 'auto' },
  { value: 'light', label: 'Hell', icon: 'light' },
  { value: 'dark', label: 'Dunkel', icon: 'dark' },
];

/** Ein Klick wechselt zum jeweils anderen Bild, der nächste zurück zu „Automatisch“ (folgt dem Betriebssystem). */
function ThemeToggle() {
  const { mode, setMode, resolved } = useTheme();
  const next: ThemeMode = mode !== 'system' ? 'system' : resolved === 'dark' ? 'light' : 'dark';
  const current = MODES.find((m) => m.value === mode)!;
  return (
    <button className="icon-btn" onClick={() => setMode(next)}
      aria-label={`Farbmodus: ${current.label} (aktiv: ${resolved === 'dark' ? 'dunkel' : 'hell'}). Wechseln zu ${MODES.find((m) => m.value === next)!.label}`}
      title={`Farbmodus: ${current.label}`}>
      <Icon key={mode} name={current.icon} />
    </button>
  );
}

function EffectSwitch({ label, on, set, disabled }: { label: string; on: boolean; set: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className="row between effect-switch" title={disabled ? 'Braucht den Blur-Effekt' : undefined}>
      <span className="body-m">{label}</span>
      <input type="checkbox" role="switch" className="switch" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
    </label>
  );
}

function UserMenu() {
  const { me } = useAuth();
  const { mode, setMode, blur, setBlur, acrylic, setAcrylic, grain, setGrain } = useTheme();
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
        <Leaving className="menu-pop" role="menu" to="scale(.92)">
          <div className="menu-head">
            <div className="title-m">{me.name}</div>
            <div className="body-s muted">{me.email ?? me.username}</div>
            <div className="row menu-roles"><span className="chip tone-secondary">{me.role === 'admin' ? 'Administration' : me.role === 'uhd' ? 'User-Help-Desk' : me.role === 'extern' ? 'Extern' : 'Abteilungsleiter'}</span></div>
          </div>
          <hr />
          <div className="menu-section">
            <div className="label-m muted">Darstellung</div>
            <div className="segmented" role="group" aria-label="Farbmodus">
              {MODES.map((m) => (
                <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={() => setMode(m.value)}>
                  <Icon name={m.icon} size={18} />{m.label}
                </button>
              ))}
            </div>
            <div>
              <EffectSwitch label="Blur-Effekt" on={blur} set={setBlur} />
              <EffectSwitch label="Acryl-Effekt" on={acrylic} set={setAcrylic} disabled={!blur} />
              <EffectSwitch label="Körnung" on={grain} set={setGrain} />
            </div>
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
        </Leaving>
      ) : null}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const back = useNavigationType() === 'POP';
  const mainRef = useRef<HTMLElement>(null);
  useEffect(startMotion, []);
  useLayoutEffect(() => { setTitle(sectionTitle(location.pathname)); }, [location.pathname]);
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
            <SearchButton />
            <NotificationBell />
            <ThemeToggle />
            <UserMenu />
          </header>
          <main id="main" ref={mainRef} tabIndex={-1} className="content">
            <SealedBanner />
            <PageMotion path={location.pathname} back={back}>{children}</PageMotion>
          </main>
        </div>
        <MobileNav path={location.pathname} />
        {DEMO ? <DemoAccounts /> : null}
      </div>
    </NotificationsProvider>
  );
}

/**
 * Hinweis für Admins auf allen Seiten, solange OpenBao versiegelt ist (Abfrage jede Minute und bei Seitenwechsel).
 * Auf der Vault-Seite selbst nicht nötig, dort steht die Karte zum Entsperren.
 */
function SealedBanner() {
  const { me } = useAuth();
  const location = useLocation();
  const [sealed, setSealed] = useState(false);
  const admin = me.role === 'admin';
  useEffect(() => {
    if (!admin) return;
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      api.get<{ sealed?: boolean }>('/api/vault/status').then((s) => { if (alive) setSealed(!!s.sealed); }).catch(() => undefined);
    };
    load();
    const t = window.setInterval(load, 60_000);
    return () => { alive = false; window.clearInterval(t); };
  }, [admin, location.pathname]);
  if (!admin || !sealed || location.pathname.startsWith('/vault')) return null;
  return (
    <div className="banner tone-error app-sealed-banner" role="alert">
      <Icon name="lock" />
      <div className="body-m"><strong>Vault versiegelt.</strong> Vault, SSH/RDP mit Vault-Zugangsdaten, Freigaben und Zertifikats-Ausrollen stehen still. <Link to="/vault">Zum Entsperren</Link></div>
    </div>
  );
}
