/**
 * Lager je Dienststelle: welche Dienststellen die Person sieht, welche gerade gewählt ist und wo sie buchen darf.
 * Die Auswahl gilt für alle Reiter des Lagers und bleibt bis zum Schließen des Browser-Tabs erhalten.
 */
import { createContext, useContext, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { StockMeta, StockSite } from '../api/types';
import { useCanEdit } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, useApi, useSaver } from '../components/ui';

interface Ctx {
  sites: StockSite[]; site: string; setSite: (id: string) => void;
  /** für api.get: { site } oder {} (alle sichtbaren) */
  query: Record<string, string>;
  /** Dienststelle an jeder Zeile zeigen: mehrere sichtbar und keine gewählt */
  showSite: boolean;
  canEdit: (siteId: string) => boolean;
  /** Dienststellen, an denen die Person Neues anlegen darf */
  targets: StockSite[];
  /** „Anlegen“ zeigen: an der gewählten bzw. mindestens einer Dienststelle erlaubt */
  canCreate: boolean;
}
const StockSiteCtx = createContext<Ctx | null>(null);
export function useStockSite(): Ctx {
  const c = useContext(StockSiteCtx);
  if (!c) throw new Error('StockSiteProvider fehlt');
  return c;
}

const KEY = 'werkbank.lager.dienststelle';
const stored = () => { try { return sessionStorage.getItem(KEY) ?? ''; } catch { return ''; } };

/** Lager gleich mit dieser Dienststelle öffnen (Link von der Übersicht) */
export const preselectStockSite = (id: string) => { try { sessionStorage.setItem(KEY, id); } catch { /* dann mit der letzten Auswahl */ } };

export function StockSiteProvider({ children }: { children: ReactNode }) {
  const level = useCanEdit('lager');
  const { data, error } = useApi(() => api.get<StockMeta>('/api/stock/meta'), []);
  const [picked, setPicked] = useState(stored);
  if (error) return <ErrorBanner error={error} />;
  if (!data) return <ListSkeleton />;
  const sites = data.sites;
  if (!sites.length) {
    return <EmptyState icon="map_pin" title="Noch keiner Dienststelle zugeordnet">Eine Admin-Person trägt Sie unter Einstellungen → Dienststellen ein. Danach sehen Sie hier das Lager Ihrer Dienststelle.</EmptyState>;
  }
  const site = sites.some((s) => s.id === picked) ? picked : '';
  const setSite = (id: string) => { setPicked(id); preselectStockSite(id); };
  const canEdit = (id: string) => level && sites.some((s) => s.id === id && s.write);
  const targets = level ? sites.filter((s) => s.write && s.active) : [];
  const value: Ctx = { sites, site, setSite, query: site ? { site } : {}, showSite: !site && sites.length > 1, canEdit,
    targets, canCreate: site ? targets.some((s) => s.id === site) : targets.length > 0 };
  return <StockSiteCtx.Provider value={value}>{children}</StockSiteCtx.Provider>;
}

/** Auswahl über den Reitern; bei nur einer Dienststelle steht dort ihr Name. */
export function StockSitePicker() {
  const { sites, site, setSite } = useStockSite();
  const cur = sites.find((s) => s.id === (site || (sites.length === 1 ? sites[0]!.id : '')));
  return (
    <div className="row wrap stock-site">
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

/** Auswahl beim Anlegen; nur sichtbar, wenn es etwas zu wählen gibt. */
export function SiteSelect({ id, value, onChange }: { id: string; value: string; onChange: (id: string) => void }) {
  const { targets } = useStockSite();
  if (targets.length < 2) return null;
  return (
    <div className="field"><label htmlFor={id}>Dienststelle <span className="req">*</span></label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
  );
}
/** Vorauswahl beim Anlegen: gewählte Dienststelle, sonst die erste eigene */
export const defaultTarget = (c: Ctx): string => (c.targets.find((s) => s.id === c.site) ?? c.targets[0])?.id ?? '';

/** Gerät oder Menge an eine andere eigene Dienststelle umlagern */
export function RelocateDialog({ what, url, from, max, onClose, onSaved }: {
  what: string; url: string; from: { id: string; name: string }; max?: number; onClose: () => void; onSaved: () => void;
}) {
  const { targets } = useStockSite();
  const to = targets.filter((s) => s.id !== from.id);
  const [pick, setPick] = useState(to[0]?.id ?? '');
  const [qty, setQty] = useState(1);
  const { busy, error, save } = useSaver();
  return (
    <Dialog open title={`Umlagern: ${what}`} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !pick || (max !== undefined && (qty < 1 || qty > max))}
          onClick={() => void save(() => api.post(url, { site_id: pick, ...(max === undefined ? {} : { quantity: qty }) }), 'Umgelagert', onSaved)}>Umlagern</button></>}>
      <ErrorBanner error={error} />
      <p className="body-m mt-0">Liegt jetzt an der Dienststelle <strong>{from.name}</strong>{max !== undefined ? ` (Bestand ${max})` : ''}. Im Journal beider Dienststellen steht eine Buchung.</p>
      <div className="form-grid two">
        <div className="field"><label htmlFor="rl-site">Neue Dienststelle</label>
          <select id="rl-site" className="select" value={pick} onChange={(e) => setPick(e.target.value)}>{to.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        {max !== undefined ? <div className="field"><label htmlFor="rl-qty">Menge</label>
          <input id="rl-qty" className="input" type="number" min={1} max={max} value={qty} onChange={(e) => setQty(Math.trunc(Number(e.target.value) || 0))} /></div> : null}
      </div>
    </Dialog>
  );
}
