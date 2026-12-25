/**
 * Bereiche je Dienststelle (Lager, Server, Uptime, Zertifikate): welche Dienststellen die Person sieht, welche gerade gewählt ist
 * und wo sie etwas ändern darf. Vorgabe ist immer die eigene Dienststelle. Eine andere Auswahl oder „Alle“ gilt für alle diese Bereiche,
 * bis die Werkbank neu geladen wird. Hinweise der Glocke, Suchtreffer und Direktlinks auf einen Eintrag zeigen alle (util/ownSite.ts).
 * Was jemand wirklich sehen und ändern darf, prüft das Backend.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { pageLevel, useAuth, type PageId, type Site } from '../auth/AuthProvider';
import { jumpsToEntry, ownSite } from '../util/ownSite';
import { Icon } from './Icon';
import { EmptyState } from './ui';

/** picked: null = nichts gewählt (eigene Dienststelle), '' = alle; jump = Sprung zu einem Eintrag, zeigt vorübergehend alle */
const PickCtx = createContext<{ picked: string | null; jump: boolean; setSite: (id: string) => void } | null>(null);

export function SitePickProvider({ children }: { children: ReactNode }) {
  const [picked, setPicked] = useState<string | null>(null);
  const loc = useLocation();
  const [at, setAt] = useState(() => ({ loc, jump: jumpsToEntry(loc, null, false) }));
  // Während des Renderns, damit die Zielseite nicht erst mit der falschen Dienststelle lädt
  if (at.loc !== loc) setAt({ loc, jump: jumpsToEntry(loc, at.loc, at.jump) });
  const { jump } = at;
  const value = useMemo(() => ({ picked, jump, setSite: (id: string) => {
    setPicked(id);
    setAt((x) => ({ ...x, jump: false }));
  } }), [picked, jump]);
  return <PickCtx.Provider value={value}>{children}</PickCtx.Provider>;
}

/** Für Seiten, die immer genau eine Dienststelle zeigen (Abteilungs-Links, Anwesenheit, Vorlagen, CSV-Ersteller): die gewählte, sonst die eigene */
export function useOneSite(): { sites: Site[]; cur: Site | undefined; setSite: (id: string) => void } {
  const ctx = useContext(PickCtx);
  if (!ctx) throw new Error('SitePickProvider fehlt');
  const sites = useAuth().me.sites ?? [];
  return { sites, setSite: ctx.setSite, cur: sites.find((s) => s.id === ctx.picked) ?? ownSite(sites) };
}

/** Sind Dienststellen eingeschaltet (Backend: sitesSwitch.ts)? */
export const useSitesOn = (): boolean => useAuth().me.sitesOn === true;

export function OneSitePicker() {
  const { sites, cur, setSite } = useOneSite();
  if (!cur || sites.length < 2) return null;
  return (
    <div className="row wrap site-pick">
      <Icon name="map_pin" size={20} />
      <select className="select" aria-label="Dienststelle" value={cur.id} onChange={(e) => setSite(e.target.value)}>
        {sites.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : ' (inaktiv)'}</option>)}
      </select>
      {!cur.write ? <span className="chip tone-neutral"><Icon name="eye" size={16} /> nur ansehen</span> : null}
    </div>
  );
}

export interface SiteCtx {
  sites: Site[]; site: string; setSite: (id: string) => void;
  /** für api.get: { site } oder {} (alle sichtbaren) */
  query: Record<string, string>;
  /** Dienststelle an jeder Zeile zeigen: mehrere sichtbar und keine gewählt */
  showSite: boolean;
  canEdit: (siteId: string | undefined) => boolean;
  /** Dienststellen, an denen die Person Neues anlegen darf */
  targets: Site[];
  /** „Anlegen“ zeigen: an der gewählten bzw. mindestens einer Dienststelle erlaubt */
  canCreate: boolean;
}

/** page = null: Werkzeug ohne Lese-/Schreibstufe (Whiteboard), dort zählt nur die Zuordnung */
export function useSites(page: PageId | null): SiteCtx {
  const ctx = useContext(PickCtx);
  if (!ctx) throw new Error('SitePickProvider fehlt');
  const { me } = useAuth();
  const level = page === null || pageLevel(me, page) === 'write';
  const { picked, jump, setSite } = ctx;
  return useMemo(() => {
    const sites = me.sites ?? [];
    // Bei nur einer sichtbaren gibt es nichts einzugrenzen
    const site = jump || picked === '' || sites.length < 2 ? '' : (sites.find((s) => s.id === picked) ?? ownSite(sites))?.id ?? '';
    const targets = level ? sites.filter((s) => s.write && s.active) : [];
    return { sites, site, setSite, query: site ? { site } : {} as Record<string, string>, showSite: !site && sites.length > 1,
      canEdit: (id: string | undefined) => level && sites.some((s) => s.id === id && s.write),
      targets, canCreate: site ? targets.some((s) => s.id === site) : targets.length > 0 };
  }, [me.sites, picked, jump, setSite, level]);
}

/** Inhalt nur für zugeordnete Personen; alle anderen lesen, wer sie einträgt. */
export function SiteRequired({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  if (me.sites?.length) return <>{children}</>;
  return <EmptyState icon="map_pin" title="Noch keiner Dienststelle zugeordnet">Eine Admin-Person trägt Sie unter Einstellungen → Dienststellen ein. Danach sehen Sie hier die Einträge Ihrer Dienststelle.</EmptyState>;
}

/** Auswahl über dem Inhalt; bei nur einer Dienststelle steht dort ihr Name. */
export function SitePicker({ page }: { page: PageId | null }) {
  const { sites, site, setSite } = useSites(page);
  const on = useSitesOn();
  if (!on) return null;
  const cur = sites.find((s) => s.id === (site || (sites.length === 1 ? sites[0]!.id : '')));
  return (
    <div className="row wrap site-pick">
      <Icon name="map_pin" size={20} />
      {sites.length > 1 ? (
        <select className="select" aria-label="Dienststelle" value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">Alle Dienststellen</option>
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : ' (inaktiv)'}</option>)}
        </select>
      ) : <strong>{cur?.name}</strong>}
      {cur && !cur.write ? <span className="chip tone-neutral"><Icon name="eye" size={16} /> nur ansehen</span> : null}
    </div>
  );
}

/** Dienststelle im Formular. Nur sichtbar, wenn es etwas zu wählen gibt. */
export function SiteSelect({ page, id, value, onChange }: { page: PageId | null; id: string; value: string; onChange: (id: string) => void }) {
  const { targets } = useSites(page);
  if (targets.length < 2) return null;
  return (
    <div className="field"><label htmlFor={id}>Dienststelle <span className="req">*</span></label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
  );
}

/** Vorauswahl beim Anlegen: gewählte Dienststelle, sonst die eigene */
export const defaultTarget = (c: SiteCtx): string => (c.targets.find((s) => s.id === c.site) ?? ownSite(c.targets))?.id ?? '';
