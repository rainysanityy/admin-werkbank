/**
 * Dienststelle, an der die Person gerade arbeitet. Sie gilt für die ganze Werkbank: Jede Seite zeigt nur deren Einträge, Neues wird
 * dort gespeichert. Vorgabe ist die eigene. Wer mehrere sieht, wechselt unter Einstellungen (SiteSwitch), Personen ohne diese Seite im
 * Benutzermenü. Die Wahl gilt in diesem Browser-Tab bis zum Abmelden. Hinweise der Glocke auf Einträge einer anderen Dienststelle
 * zeigen vorübergehend alle (util/ownSite.ts). Was jemand wirklich sehen und ändern darf, prüft das Backend.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { pageLevel, useAuth, type PageId, type Site } from '../auth/AuthProvider';
import { ALL_SITES, jumpsToEntry, ownSite, storedSite, storeSite } from '../util/ownSite';
import { Icon } from './Icon';
import { EmptyState, useSnackbar } from './ui';

/** picked: null = nichts gewählt (eigene Dienststelle); jump = Sprung zu einem Eintrag einer anderen, zeigt vorübergehend alle */
const PickCtx = createContext<{ picked: string | null; jump: boolean; setSite: (id: string) => void; endJump: () => void } | null>(null);

export function SitePickProvider({ person, children }: { person: string; children: ReactNode }) {
  const [picked, setPicked] = useState<string | null>(() => storedSite(person));
  const loc = useLocation();
  const [at, setAt] = useState(() => ({ loc, jump: jumpsToEntry(loc, null, false) }));
  // Während des Renderns, damit die Zielseite nicht erst mit der falschen Dienststelle lädt
  if (at.loc !== loc) setAt({ loc, jump: jumpsToEntry(loc, at.loc, at.jump) });
  const { jump } = at;
  const value = useMemo(() => {
    const endJump = () => setAt((x) => ({ ...x, jump: false }));
    return { picked, jump, endJump, setSite: (id: string) => { storeSite(person, id); setPicked(id); endJump(); } };
  }, [picked, jump, person]);
  return <PickCtx.Provider value={value}>{children}</PickCtx.Provider>;
}

function usePick() {
  const ctx = useContext(PickCtx);
  if (!ctx) throw new Error('SitePickProvider fehlt');
  return ctx;
}

export interface ActiveSite { sites: Site[]; cur: Site | undefined; own: Site | undefined; setSite: (id: string) => void }

/** Die Dienststelle, an der gerade gearbeitet wird, und die eigene */
export function useOneSite(): ActiveSite {
  const { picked, setSite } = usePick();
  const { me } = useAuth();
  return useMemo(() => {
    const sites = me.sites ?? [];
    const own = ownSite(sites);
    return { sites, own, cur: sites.find((s) => s.id === picked) ?? own, setSite };
  }, [me.sites, picked, setSite]);
}

/** Anzeige in der Kopfzeile, sobald mehrere Dienststellen möglich sind */
export function SiteBadge() {
  const { sites, cur, own } = useOneSite();
  const { me } = useAuth();
  if (!cur || sites.length < 2) return null;
  const away = cur.id !== own?.id;
  const cls = `chip site-badge ${away ? 'tone-warning' : 'tone-neutral'}`;
  const inner = <><Icon name="map_pin" size={16} /> <span className="site-badge-name">{cur.name}</span></>;
  return me.role === 'admin'
    ? <Link to="/einstellungen" className={cls} title="Dienststelle wechseln" aria-label={`Dienststelle ${cur.name}, wechseln`}>{inner}</Link>
    : <span className={cls} title="Wechseln im Benutzermenü">{inner}</span>;
}

/** Hinweis auf jeder Seite, solange an einer anderen als der eigenen Dienststelle gearbeitet wird */
export function AwayBanner() {
  const { cur, own, setSite } = useOneSite();
  const { pathname } = useLocation();
  // Laufende Sitzungen brauchen den Platz; die Kopfzeile zeigt die Dienststelle weiterhin
  if (!cur || !own || cur.id === own.id || ['/ssh/terminal', '/ssh/mehrere', '/rdp/sitzung'].includes(pathname)) return null;
  return (
    <div className="banner tone-warning away-banner" role="status">
      <Icon name="map_pin" />
      <div className="grow">Sie arbeiten gerade an der Dienststelle <strong>{cur.name}</strong>{cur.write ? '. Neues wird dort gespeichert.' : ' und können dort nur ansehen.'}</div>
      <button type="button" className="btn text" onClick={() => setSite(own.id)}><Icon name="undo" size={18} /> Zurück zu {own.name}</button>
    </div>
  );
}

function SiteChoice() {
  const { sites, cur, own, setSite } = useOneSite();
  const snack = useSnackbar();
  return (
    <div className="site-choice" role="group" aria-label="Dienststelle wechseln">
      {sites.map((s) => (
        <button key={s.id} type="button" className={`site-choice-item${s.id === cur?.id ? ' active' : ''}`} aria-pressed={s.id === cur?.id}
          onClick={() => { if (s.id !== cur?.id) { setSite(s.id); snack(`Die Werkbank zeigt jetzt ${s.name}`); } }}>
          <Icon name={s.id === cur?.id ? 'check' : 'map_pin'} size={20} />
          <span><strong>{s.name}</strong>{[s.id === own?.id ? 'eigene' : '', s.active ? '' : 'inaktiv', s.write ? '' : 'nur ansehen'].filter(Boolean).map((t) => <span key={t} className="body-s muted"> · {t}</span>)}</span>
        </button>
      ))}
    </div>
  );
}

/** Umschalter für die ganze Werkbank (Einstellungen); ohne zweite Dienststelle gibt es nichts zu wechseln */
export function SiteSwitch() {
  const { sites } = useOneSite();
  if (sites.length < 2) return null;
  return (
    <section className="card outlined site-switch" aria-label="Dienststelle wechseln">
      <div><h2 className="title-m mt-0 mb-0">Dienststelle wechseln</h2>
        <p className="body-m muted mt-0 mb-0">Stellt die ganze Werkbank um: Alle Seiten zeigen dann diese Dienststelle, Neues wird dort gespeichert. Gilt bis zum Abmelden.</p></div>
      <SiteChoice />
    </section>
  );
}

/** Derselbe Umschalter im Benutzermenü, für Personen ohne Einstellungen */
export function SiteMenu() {
  const { sites } = useOneSite();
  const { me } = useAuth();
  if (me.role === 'admin' || sites.length < 2) return null;
  return <><hr /><div className="menu-section"><div className="label-m muted">Dienststelle</div><SiteChoice /></div></>;
}

export interface SiteCtx {
  sites: Site[];
  /** Dienststelle, an der gerade gearbeitet wird; leer nur bei einem Sprung zu einem Eintrag oder wenn es nur eine gibt */
  site: string;
  /** Vorgabe für Neues, auch während eines Sprungs */
  active: string;
  /** für api.get: { site } oder {} (alle sichtbaren) */
  query: Record<string, string>;
  /** Dienststelle an jeder Zeile zeigen: mehrere sichtbar und keine gewählt */
  showSite: boolean;
  canEdit: (siteId: string | undefined) => boolean;
  /** Dienststellen, an denen die Person Neues anlegen darf */
  targets: Site[];
  /** „Anlegen“ zeigen: an der gewählten Dienststelle erlaubt */
  canCreate: boolean;
  /** `state` für Links auf eine gefilterte Liste: gehört der Eintrag zu einer anderen Dienststelle, zeigt das Ziel alle; unknownToo: auch ohne bekannte Dienststelle */
  linkState: (siteId: string | undefined, unknownToo?: boolean) => typeof ALL_SITES | undefined;
}

/** page = null: Werkzeug ohne Lese-/Schreibstufe (Whiteboard), dort zählt nur die Zuordnung */
export function useSites(page: PageId | null): SiteCtx {
  const { jump } = usePick();
  const { sites, cur } = useOneSite();
  const { me } = useAuth();
  const level = page === null || pageLevel(me, page) === 'write';
  return useMemo(() => {
    const active = cur?.id ?? '';
    const site = jump || sites.length < 2 ? '' : active;
    const targets = level ? sites.filter((s) => s.write && s.active) : [];
    return { sites, site, active, query: site ? { site } : {} as Record<string, string>, showSite: !site && sites.length > 1,
      canEdit: (id: string | undefined) => level && sites.some((s) => s.id === id && s.write),
      targets, canCreate: targets.some((s) => s.id === active), linkState: (id: string | undefined, unknownToo = false) => ((id ? id !== active : unknownToo) ? ALL_SITES : undefined) };
  }, [sites, cur, jump, level]);
}

/** Inhalt nur für zugeordnete Personen; alle anderen lesen, wer sie einträgt. */
export function SiteRequired({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  if (me.sites?.length) return <>{children}</>;
  return <EmptyState icon="map_pin" title="Noch keiner Dienststelle zugeordnet">Eine Admin-Person trägt Sie unter Einstellungen → Dienststellen ein. Danach sehen Sie hier die Einträge Ihrer Dienststelle.</EmptyState>;
}

/** Über Listen: nur sichtbar, wenn ein Sprung aus der Glocke gerade alle Dienststellen zeigt */
export function SiteJumpNote() {
  const { jump, endJump } = usePick();
  const { sites, cur } = useOneSite();
  if (!jump || !cur || sites.length < 2) return null;
  return (
    <div className="banner tone-info" role="status"><Icon name="info" />
      <div className="grow">Sie sind einem Hinweis gefolgt. Diese Liste zeigt deshalb vorübergehend alle Dienststellen.</div>
      <button type="button" className="btn text" onClick={endJump}>Nur {cur.name}</button></div>
  );
}

/** Dienststelle eines vorhandenen Eintrags ändern. Nur sichtbar, wenn es etwas zu wählen gibt; Neues fragt nie danach. */
export function SiteSelect({ page, id, value, onChange }: { page: PageId | null; id: string; value: string; onChange: (id: string) => void }) {
  const { targets } = useSites(page);
  if (targets.length < 2) return null;
  return (
    <div className="field"><label htmlFor={id}>Dienststelle <span className="req">*</span></label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
  );
}

/** Beim Anlegen: Hinweis, wenn Neues woanders landet als an der Dienststelle, an der gerade gearbeitet wird (z. B. Aufgabe zu einem fremden Server) */
export function SiteNote({ value }: { value: string | undefined }) {
  const { sites, cur } = useOneSite();
  const s = sites.find((x) => x.id === value);
  if (!s || s.id === cur?.id) return null;
  return <p className="body-m mt-0 mb-0 span-2"><Icon name="map_pin" size={18} /> Wird bei <strong>{s.name}</strong> gespeichert.</p>;
}

/** Dienststelle für Neues: die, an der gerade gearbeitet wird; darf die Person dort nichts anlegen, die eigene */
export const defaultTarget = (c: SiteCtx): string => (c.targets.find((s) => s.id === c.active) ?? ownSite(c.targets))?.id ?? '';
