/** Dienststellen einer Person und was sie von den anderen sieht (Einstellungen → Nutzer). */
import { useState } from 'react';
import { api } from '../api/client';
import type { SiteAdminData } from '../api/types';
import { Icon } from './Icon';
import { Dialog, ErrorBanner, useSaver } from './ui';

export interface SitePersonRef { sub: string; name: string; admin: boolean }
/** all = sieht alle anderen Dienststellen, sonst nur picked; zählt nur bei Personen der Haupt-Dienststelle. null = Vorgabe: Admins alle, alle anderen nur die eigene */
export interface SiteAccessValue { ids: string[]; all: boolean | null; picked: string[] }

export const sitesOf = (p: SitePersonRef, data: SiteAdminData) => data.sites.filter((s) => (p.admin ? s.admins : s.members).some((x) => x.sub === p.sub));
const isMain = (v: SiteAccessValue, data: SiteAdminData) => data.sites.some((s) => s.is_main && v.ids.includes(s.id));

/** Stand einer Person; ohne Person (neues Konto) leer. Gibt es nur eine Dienststelle, ist sie schon gewählt. */
export function siteAccessOf(p: SitePersonRef | null, data: SiteAdminData): SiteAccessValue {
  // Nach einem Rollenwechsel gilt wieder die Vorgabe der neuen Rolle
  const view = p ? data.views.find((v) => v.sub === p.sub && v.admin === p.admin) : undefined;
  const ids = p ? sitesOf(p, data).map((s) => s.id) : [];
  return { ids: ids.length || data.sites.length !== 1 ? ids : [data.sites[0]!.id], all: view ? !view.own : null, picked: view?.own ?? view?.sees ?? [] };
}

export const saveSiteAccess = (sub: string, v: SiteAccessValue, data: SiteAdminData, admin: boolean) => {
  const all = v.all ?? admin;
  return api.put(`/api/sites/people/${encodeURIComponent(sub)}`, { sites: v.ids, ...(isMain(v, data) && sub !== data.me ? { view: { all, sites: all ? [] : v.picked } } : {}) });
};

/** Häkchen für die eigenen Dienststellen und, bei der Haupt-Dienststelle, was die Person darüber hinaus sieht */
export function SiteAccessFields({ p, data, value, onChange }: { p: SitePersonRef; data: SiteAdminData; value: SiteAccessValue; onChange: (v: SiteAccessValue) => void }) {
  const self = p.sub === data.me;
  const portal = data.views.find((v) => v.sub === p.sub)?.portal ?? null;
  const { ids, picked } = value;
  const all = value.all ?? p.admin;
  const others = data.sites.filter((s) => !s.is_main && !ids.includes(s.id));
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  return (
    <>
      <fieldset className="stack gap-xs site-fields"><legend>Gehört zu Dienststelle</legend>
        {data.sites.map((s) => {
          const on = ids.includes(s.id);
          // Niemand trägt sich selbst ein, außer die Dienststelle hat noch keinen Admin
          const locked = self && !on && s.admins.length > 0 && !s.admins.some((a) => a.sub === p.sub);
          return <label key={s.id} className="radio-row"><input type="checkbox" checked={on} disabled={locked} onChange={(e) => onChange({ ...value, ids: toggle(ids, s.id, e.target.checked) })} />
            <span>{s.name}{s.is_main ? <span className="body-s muted"> – Haupt-Dienststelle</span> : !s.active ? <span className="body-s muted"> – inaktiv</span> : null}</span></label>;
        })}
        {!ids.length ? <span className="body-s muted">Ohne Dienststelle sieht die Person keine Daten.</span> : null}
        {self ? <span className="body-s muted">Sich selbst können Sie nur austragen. Eintragen muss Sie eine andere Admin-Person.</span> : null}
      </fieldset>
      {isMain(value, data) && others.length ? (
        <fieldset className="stack gap-xs site-fields"><legend>Sieht außerdem</legend>
          {portal ? <div className="banner tone-info"><Icon name="info" /><div>Im Service-Portal eingeschränkt. Mehr lässt sich nur dort freigeben. Dienststellen ohne Ticketsystem haken Sie hier an.</div></div> : null}
          <label className="radio-row"><input type="radio" name="view" checked={all} disabled={self} onChange={() => onChange({ ...value, all: true })} />
            <span>{portal ? 'Wie im Portal eingestellt' : 'Alle Dienststellen, auch neue'}</span></label>
          <label className="radio-row"><input type="radio" name="view" checked={!all} disabled={self} onChange={() => onChange({ ...value, all: false })} /><span>Nur die eigene und ausgewählte</span></label>
          {!all ? <div className="stack gap-xs view-sites">{others.map((s) => {
            const closed = s.portal && !!portal && !portal.includes(s.id);
            return <label key={s.id} className="radio-row"><input type="checkbox" aria-label={`${s.name} sehen`} disabled={self || closed} checked={!closed && picked.includes(s.id)}
              onChange={(e) => onChange({ ...value, picked: toggle(picked, s.id, e.target.checked) })} />
              <span>{s.name}{closed ? <span className="body-s muted"> – im Portal gesperrt</span> : null}</span></label>;
          })}</div> : null}
          {self ? <span className="body-s muted">Ihre eigene Sicht ändert eine andere Admin-Person.</span>
            : p.admin && !all ? <span className="body-s muted">Nutzer, Rollen und Härtung betreffen alle Dienststellen. Mit eingeschränkter Sicht sind diese Seiten gesperrt.</span> : null}
        </fieldset>
      ) : null}
    </>
  );
}

export function SiteAccessDialog({ p, data, onClose }: { p: SitePersonRef; data: SiteAdminData; onClose: (changed: boolean) => void }) {
  const [value, setValue] = useState(() => siteAccessOf(p, data));
  const { busy, error, save } = useSaver();
  return (
    <Dialog open title={`Dienststellen von ${p.name}`} onClose={() => onClose(false)}
      actions={<><button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy} onClick={() => void save(() => saveSiteAccess(p.sub, value, data, p.admin), 'Dienststellen gespeichert', () => onClose(true))}><Icon name="check" size={20} /> Speichern</button></>}>
      <ErrorBanner error={error} />
      <SiteAccessFields p={p} data={data} value={value} onChange={setValue} />
      <p className="body-s muted mb-0">Gilt sofort. Geändert werden dürfen nur Daten der eigenen Dienststellen.{p.admin ? ' In den Vault sehen nur deren Admins.' : ''}</p>
    </Dialog>
  );
}

/** Zugehörigkeit unter dem Zugang, beim Hauptstandort auch die Sicht auf die anderen; für alle Konten mit Werkbank-Zugang */
export function SiteAccessCell({ p, data, onEdit }: { p: SitePersonRef; data: SiteAdminData; onEdit: () => void }) {
  const own = sitesOf(p, data);
  const view = data.views.find((v) => v.sub === p.sub);
  const others = data.sites.filter((s) => !own.includes(s));
  const more = others.filter((s) => view?.sees.includes(s.id));
  return (
    <div className="site-cell body-s">
      <span>{own.length ? own.map((s) => s.name).join(', ') : <span className="chip tone-warning">keine Dienststelle</span>}
        {view && others.length ? <span className="muted"> · {!view.own && !view.portal ? 'sieht alle' : more.length ? `sieht auch ${more.map((s) => s.name).join(', ')}` : 'sieht keine anderen'}{view.portal ? ' (Portal)' : ''}</span> : null}</span>
      <button type="button" className="btn tonal small" aria-label={`Dienststellen von ${p.name} ändern`} onClick={onEdit}>Ändern</button>
    </div>
  );
}
