import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { api, DEMO } from '../api/client';
import type { Access, AdminUser, AdminUserList, CreatedUser, RegistrationCheck, HardeningData, NoticeLevel, PublicStatus, SiteAdminData, StatusPageAdmin, StatusPageMonitor, StatusPageSettings } from '../api/types';
import { StatusView } from './PublicStatus';
import { CertificateAdmin } from './AdminCertificate';
import { SitesAdmin } from './AdminSites';
import { RolesAdminView } from './RolesAdmin';
import AuditLog from './AuditLog';
import { SiteAccessCell, SiteAccessDialog, SiteAccessFields, saveSiteAccess, siteAccessOf, sitesOf, type SiteAccessValue, type SitePersonRef } from '../components/SiteAccess';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { SiteSwitch } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, StatusDot, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDateTime, fmtRelative } from '../util/format';
import { HardeningExport } from './hardening/HardeningExport';
import { CHECK_FILTERS, CheckTable, type CheckFilter } from './hardening/CheckTable';
import { HeapPanel } from './hardening/HeapHardening';

const ACCESS_LABEL: Record<Access, string> = { admin: 'Admin', uhd: 'User-Help-Desk', lead: 'Abteilungsleiter', extern: 'Extern', none: 'Kein Zugang' };

type BastionApp = { name: string; title: string; group: string };
/** Beim Rollenwechsel: Dienststellen bleiben, die Sicht beginnt mit der Vorgabe der neuen Rolle */
const accessFor = (p: SitePersonRef, admin: boolean, data: SiteAdminData): SiteAccessValue =>
  ({ ...siteAccessOf(p, data), ...(p.admin === admin ? {} : { all: null, picked: [] }) });
type Pending = { user: AdminUser; action: 'password' | 'otp' | 'disable' | 'enable' | 'logout' | 'access' | 'bastion'; access?: Access; app?: BastionApp; enabled?: boolean; /** Dienststellen, beim Vergeben eines Zugangs gleich mit abgefragt */ sites?: SiteAccessValue };

const CONFIRM: Record<Pending['action'], (p: Pending) => { title: string; text: string; button: string }> = {
  password: (p) => ({ title: 'Kennwort zurücksetzen?', text: `${p.user.name} erhält ein temporäres Kennwort und muss bei der nächsten Anmeldung ein eigenes vergeben. Alle Sitzungen werden beendet.`, button: 'Zurücksetzen' }),
  otp: (p) => ({ title: 'Zweiten Faktor zurücksetzen?', text: `Die Authenticator-App von ${p.user.name} wird entfernt (z. B. Handy verloren). Bei der nächsten Anmeldung richtet ${p.user.name.split(' ')[0]} sie neu ein. Alle Sitzungen werden beendet.`, button: '2FA zurücksetzen' }),
  disable: (p) => ({ title: 'Konto sperren?', text: `${p.user.name} kann sich danach nirgends mehr anmelden (auch nicht im Service-Portal), bis das Konto wieder entsperrt wird. Laufende Sitzungen werden beendet.`, button: 'Sperren' }),
  enable: (p) => ({ title: 'Konto entsperren?', text: `${p.user.name} kann sich wieder anmelden.`, button: 'Entsperren' }),
  logout: (p) => ({ title: 'Alle Sitzungen beenden?', text: `${p.user.name} wird überall abgemeldet.`, button: 'Abmelden' }),
  access: (p) => ({ title: p.access === 'none' ? 'Werkbank-Zugang entziehen?' : `Zugang „${ACCESS_LABEL[p.access!]}“ vergeben?`,
    text: p.access === 'none' ? `${p.user.name} verliert den Zugang zur Werkbank sofort (Sitzungen werden beendet)${p.user.bastion?.length ? ', auch zu allen Oberflächen am vCenter-Bastion' : ''}. Das Konto selbst bleibt bestehen.`
      : `${p.user.name} erhält den Zugang „${ACCESS_LABEL[p.access!]}“. Ohne eingerichteten zweiten Faktor wird die Einrichtung bei der nächsten Anmeldung verlangt.`,
    button: p.access === 'none' ? 'Entziehen' : 'Vergeben' }),
  bastion: (p) => ({ title: p.enabled ? `Zugang zu „${p.app!.title}“ vergeben?` : `Zugang zu „${p.app!.title}“ entziehen?`,
    text: p.enabled ? `${p.user.name} kann „${p.app!.title}“ danach über den vCenter-Bastion öffnen (Anmeldung dort immer mit Kennwort und zweitem Faktor). Ohne eingerichteten zweiten Faktor wird die Einrichtung bei der nächsten Anmeldung verlangt.`
      : `${p.user.name} verliert den Zugang zu „${p.app!.title}“. Alle Sitzungen werden beendet; eine offene Sitzung am vCenter-Bastion endet spätestens nach wenigen Minuten. Andere Oberflächen bleiben freigegeben.`,
    button: p.enabled ? 'Vergeben' : 'Entziehen' }),
};

const siteRef = (u: AdminUser): SitePersonRef => ({ sub: u.id, name: u.name, admin: u.access === 'admin' });

function UserRow({ u, self, apps, sites, onSites, onAction, onDelete }: { u: AdminUser; self: boolean; apps: BastionApp[]; sites: SiteAdminData | null; onSites: (u: AdminUser) => void; onAction: (p: Pending) => void; onDelete: (u: AdminUser) => void }) {
  const member = u.access !== 'none';
  return (
    <tr className={u.enabled ? '' : 'row-muted'}>
      <td>
        <div className="body-m"><strong>{u.name}</strong>{self ? <span className="chip tone-neutral chip-inline">Sie</span> : null}</div>
        <div className="body-s muted">{u.username}{u.email ? ` · ${u.email}` : ''}</div>
      </td>
      <td>
        <select className="select select-compact" aria-label={`Zugang für ${u.name}`} value={u.access} disabled={self}
          onChange={(e) => onAction({ user: u, action: 'access', access: e.target.value as Access })}>
          {(['admin', 'uhd', 'lead', 'extern', 'none'] as Access[]).map((a) => <option key={a} value={a}>{ACCESS_LABEL[a]}</option>)}
        </select>
        {sites && member ? <SiteAccessCell p={siteRef(u)} data={sites} onEdit={() => onSites(u)} /> : null}
      </td>
      {apps.map((a) => {
        const on = !!u.bastion?.includes(a.name);
        const viaRole = !!u.bastionRole?.includes(a.name);
        return (
          <td key={a.name}>
            <input type="checkbox" checked={on} disabled={self || viaRole || (!member && !on)}
              title={self ? 'Am eigenen Konto nicht möglich – das übernimmt eine andere Admin-Person' : viaRole ? 'Über die Rolle freigegeben. Ändern unter Einstellungen → Rollen' : member ? undefined : 'Nur für Konten mit Werkbank-Zugang'}
              aria-label={`Zugang zu ${a.title} für ${u.name}`} onChange={(e) => onAction({ user: u, action: 'bastion', app: a, enabled: e.target.checked })} />
            {viaRole ? <div className="body-s muted">{on ? 'über Rolle' : 'folgt in Kürze'}</div> : null}
          </td>
        );
      })}
      <td>{!member ? <span className="muted">–</span> : u.otp ? <span className="chip status tone-success">eingerichtet</span>
        : u.otpPending ? <span className="chip status tone-warning">bei nächster Anmeldung</span> : <span className="chip status tone-error">fehlt</span>}</td>
      <td>{u.enabled ? <span className="chip status tone-success">aktiv</span> : <span className="chip status tone-error">gesperrt</span>}</td>
      <td className="actions">
        {member && !self ? (
          <>
            <button className="icon-btn" title="Kennwort zurücksetzen" aria-label={`Kennwort zurücksetzen: ${u.name}`} onClick={() => onAction({ user: u, action: 'password' })}><Icon name="key" /></button>
            <button className="icon-btn" title="Zweiten Faktor zurücksetzen" aria-label={`2FA zurücksetzen: ${u.name}`} disabled={!u.otp} onClick={() => onAction({ user: u, action: 'otp' })}><Icon name="device_mobile_off" /></button>
            <button className="icon-btn" title="Alle Sitzungen beenden" aria-label={`Abmelden: ${u.name}`} onClick={() => onAction({ user: u, action: 'logout' })}><Icon name="logout" /></button>
            {u.enabled
              ? <button className="icon-btn danger-text" title="Konto sperren" aria-label={`Sperren: ${u.name}`} onClick={() => onAction({ user: u, action: 'disable' })}><Icon name="user_off" /></button>
              : <button className="icon-btn" title="Konto entsperren" aria-label={`Entsperren: ${u.name}`} onClick={() => onAction({ user: u, action: 'enable' })}><Icon name="user_check" /></button>}
          </>
        ) : null}
        {u.deletable && !self ? <button className="icon-btn danger-text" title="Konto löschen" aria-label={`Konto löschen: ${u.name}`} onClick={() => onDelete(u)}><Icon name="delete" /></button> : null}
      </td>
    </tr>
  );
}

const EMPTY_NEW = { username: '', firstName: '', lastName: '', email: '', access: 'none' as Access };

/** Konto anlegen: ohne Werkbank-Zugang (Standard) oder direkt mit Admin/UHD; temporäres Kennwort wird einmal angezeigt. */
function NewUserDialog({ open, sites, onClose, onCreated }: { open: boolean; sites: SiteAdminData | null; onClose: () => void; onCreated: (u: CreatedUser, name: string, siteError: string | null) => void }) {
  const [f, setF] = useState(EMPTY_NEW);
  const [site, setSite] = useState<SiteAccessValue>({ ids: [], all: null, picked: [] });
  const askSites = f.access !== 'none' ? sites : null;
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (open) { setF(EMPTY_NEW); setError(null); if (sites) setSite(siteAccessOf(null, sites)); } }, [open, setError]);
  const set = (k: keyof typeof EMPTY_NEW) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const suggest = () => {
    if (f.username || !f.firstName || !f.lastName) return;
    const norm = (v: string) => v.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
    setF((x) => ({ ...x, username: `${norm(x.firstName)}.${norm(x.lastName)}`.slice(0, 60) }));
  };
  const submit = async () => {
    let created: CreatedUser | null = null;
    const ok = await save(async () => { created = await api.post<CreatedUser>('/api/admin/users', f); }, 'Konto angelegt');
    if (!ok || !created) return;
    // Das Konto gibt es schon: Schlägt die Zuordnung fehl, trotzdem das Kennwort zeigen und darauf hinweisen
    const done: CreatedUser = created;
    const siteError = askSites ? await saveSiteAccess(done.id, site, askSites, f.access === 'admin').then(() => null, (e: unknown) => (e as Error).message) : null;
    onCreated(done, `${f.firstName} ${f.lastName}`.trim(), siteError);
  };
  const valid = f.firstName.trim() && f.lastName.trim() && /^[a-z0-9][a-z0-9._-]{1,59}$/.test(f.username.trim().toLowerCase()) && (!askSites || site.ids.length > 0);
  return (
    <Dialog open={open} title="Nutzer anlegen" onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !valid} onClick={() => void submit()}><Icon name="user_plus" size={20} /> Anlegen</button>
      </>}>
      <ErrorBanner error={error} />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (valid) void submit(); }}>
        <div className="form-grid two">
          <div className="field"><label htmlFor="nu-first">Vorname</label><input id="nu-first" className="input" maxLength={80} value={f.firstName} onChange={set('firstName')} onBlur={suggest} autoFocus /></div>
          <div className="field"><label htmlFor="nu-last">Nachname</label><input id="nu-last" className="input" maxLength={80} value={f.lastName} onChange={set('lastName')} onBlur={suggest} /></div>
        </div>
        <div className="field"><label htmlFor="nu-user">Anmeldename</label><input id="nu-user" className="input mono" maxLength={60} autoComplete="off" spellCheck={false} value={f.username} onChange={set('username')} placeholder="vorname.nachname" />
          <span className="supporting">a–z, 0–9, Punkt, Binde- und Unterstrich</span></div>
        <div className="field"><label htmlFor="nu-mail">E-Mail (optional)</label><input id="nu-mail" className="input" type="email" maxLength={254} value={f.email} onChange={set('email')} /></div>
        <div className="field"><label htmlFor="nu-access">Werkbank-Zugang</label>
          <select id="nu-access" className="select" value={f.access} onChange={set('access')}>
            {(['none', 'extern', 'lead', 'uhd', 'admin'] as Access[]).map((a) => <option key={a} value={a}>{ACCESS_LABEL[a]}</option>)}
          </select>
          <span className="supporting">{f.access === 'none' ? 'Das Konto kann sich im Service-Portal anmelden, in der Werkbank aber nichts sehen.' : f.access === 'extern' ? 'Für Dienstleister und Partner: sieht nur die Seiten und Werkzeuge, die unter Einstellungen → Rollen für Externe freigegeben sind – nie Vault, Protokoll, Einstellungen oder Abteilungs-Links. TOTP-Einrichtung beim ersten Login.' : f.access === 'lead' ? 'Sieht nur die Werkzeuge, die unter Werkzeuge → Berechtigungen für Abteilungsleiter freigegeben sind. TOTP-Einrichtung beim ersten Login.' : 'Bei der ersten Anmeldung muss zusätzlich die Authenticator-App eingerichtet werden.'}</span></div>
        {askSites ? <SiteAccessFields p={{ sub: '', name: 'die Person', admin: f.access === 'admin' }} data={askSites} value={site} onChange={setSite} /> : null}
      </form>
      <p className="body-s muted mb-0">Keycloak verlangt bei der ersten Anmeldung ein eigenes Kennwort. Das temporäre Kennwort wird nur einmal angezeigt und nicht protokolliert.</p>
    </Dialog>
  );
}

/** Konto endgültig löschen – Bestätigung durch Eingabe des Anmeldenamens. */
function DeleteUserDialog({ user, onClose, onDeleted }: { user: AdminUser | null; onClose: () => void; onDeleted: (r: { tasks?: number }) => void }) {
  const [confirm, setConfirm] = useState('');
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { setConfirm(''); setError(null); }, [user, setError]);
  if (!user) return null;
  const ok = confirm.trim().toLowerCase() === user.username.toLowerCase();
  const submit = async () => {
    let res: { tasks?: number } = {};
    const done = await save(async () => { res = await api.del<{ tasks?: number }>(`/api/admin/users/${user.id}`, { confirm: confirm.trim() }); }, 'Konto gelöscht');
    if (done) onDeleted(res);
  };
  return (
    <Dialog open title="Konto endgültig löschen?" onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn danger" disabled={busy || !ok} onClick={() => void submit()}><Icon name="delete" size={20} /> Endgültig löschen</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="banner tone-error"><Icon name="warning" /><span>Das Konto <strong>{user.name}</strong> wird in Keycloak gelöscht und kann sich danach <strong>nirgends</strong> mehr anmelden – auch nicht im Service-Portal. Das lässt sich nicht rückgängig machen.</span></div>
      <ul className="body-m del-list">
        <li>Entfernt werden: Werkbank-Zugang, Sitzungen, persönliche Links, Vault-TOTP{user.access === 'admin' ? ' (Admin)' : ''}.</li>
        <li>Offene Aufgaben der Person werden frei (ohne Zuständige).</li>
        <li>Bleiben als Nachweis: Protokoll, Aufgabenverlauf und Kommentare, Lagerjournal, Transponder-Verlauf.</li>
      </ul>
      <p className="body-s muted">Nur vorübergehend abwesend? Dann besser <strong>sperren</strong> statt löschen.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (ok) void submit(); }}>
        <div className="field"><label htmlFor="del-confirm">Zur Bestätigung den Anmeldenamen <code>{user.username}</code> eingeben</label>
          <input id="del-confirm" className="input mono" autoComplete="off" spellCheck={false} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus /></div>
      </form>
    </Dialog>
  );
}

/** Zeigt, ob neue/selbst registrierte Konten automatisch etwas in der Werkbank bekommen (sollen sie nicht). */
function RegistrationInfo() {
  const r = useApi(() => api.get<RegistrationCheck>('/api/admin/users/registration'), []);
  if (!r.data) return null;
  const d = r.data;
  if (!d.checked) return <div className="banner tone-neutral"><Icon name="info" />Standardrollen des Realms nicht prüfbar (Recht view-realm fehlt). Neue Konten werden beim Anlegen geprüft; <code>keycloak-client.mjs</code> entfernt Werkbank-Rollen aus den Standardrollen.</div>;
  if (d.leaks.length) return <div className="banner tone-error" role="alert"><Icon name="warning" />Achtung: Neue Konten bekommen automatisch Werkbank-Zugang ({d.leaks.join(', ')}). Bitte <code>WERKBANK_USER_ADMIN=1 node scripts/keycloak-client.mjs</code> erneut ausführen.</div>;
  return (
    <div className="banner tone-success"><Icon name="shield_check" />
      <span>Neue Konten haben keinen Werkbank-Zugang, bis Sie ihn hier vergeben.{d.registrationAllowed ? ' Die Selbstregistrierung im Service-Portal ist an – solche Konten erscheinen bei der Suche mit „Kein Zugang“.' : ' Selbstregistrierung ist aus.'}</span>
    </div>
  );
}

function Users() {
  const { me, refresh } = useAuth();
  const snack = useSnackbar();
  const siteData = useApi(() => api.get<SiteAdminData>('/api/sites'), []);
  const [params, setParams] = useSearchParams();
  const siteFilter = params.get('dienststelle') ?? '';
  const [siteEdit, setSiteEdit] = useState<AdminUser | null>(null);
  const [late, setLate] = useState(false);
  const status = useApi(() => api.get<{ enabled: boolean; bastion?: { url: string; group: string; apps: BastionApp[] } | null }>('/api/admin/users/status'), []);
  const apps = status.data?.bastion?.apps ?? [];
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const list = useApi(() => (status.data?.enabled ? api.get<AdminUserList>('/api/admin/users', { q: term }) : Promise.resolve(null)), [status.data?.enabled, term]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tempPw, setTempPw] = useState<{ name: string; pw: string; created?: boolean; warn?: string[]; username?: string; access?: Access; siteError?: string | null } | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  const { busy, error, save, setError } = useSaver();

  if (status.data && !status.data.enabled) {
    return (
      <EmptyState icon="users_group" title="Nutzerverwaltung ist noch nicht eingerichtet">
        <p className="muted">Dafür braucht die Werkbank einen eigenen Keycloak-Client mit minimalen Rechten. Einrichten mit <code>WERKBANK_USER_ADMIN=1 node scripts/keycloak-client.mjs</code> – siehe Installationsanleitung, Abschnitt „Nutzerverwaltung“. Wer zu welcher Dienststelle gehört, legen Sie bis dahin unter <Link to="/einstellungen/standorte">Dienststellen</Link> fest.</p>
      </EmptyState>
    );
  }

  const run = async () => {
    if (!pending) return;
    const { user: u, action } = pending;
    const base = `/api/admin/users/${u.id}`;
    const ok = await save(async () => {
      if (action === 'password') {
        const r = await api.post<{ temporaryPassword: string }>(`${base}/password-reset`);
        setTempPw({ name: u.name, pw: r.temporaryPassword });
      } else if (action === 'otp') await api.post(`${base}/otp-reset`);
      else if (action === 'logout') await api.post(`${base}/logout`);
      else if (action === 'disable' || action === 'enable') await api.put(`${base}/enabled`, { enabled: action === 'enable' });
      else if (action === 'bastion') await api.put(`${base}/bastion/${encodeURIComponent(pending.app!.name)}`, { enabled: !!pending.enabled });
      else {
        const r = await api.put<{ bastionPending?: boolean }>(`${base}/access`, { access: pending.access });
        setLate(!!r.bastionPending);
        if (sites && pending.sites) await saveSiteAccess(u.id, pending.sites, sites, pending.access === 'admin');
      }
    }, { password: 'Kennwort zurückgesetzt', otp: 'Zweiter Faktor zurückgesetzt', logout: 'Sitzungen beendet', disable: 'Konto gesperrt', enable: 'Konto entsperrt', access: 'Zugang geändert',
      bastion: `Zugang zu „${pending.app?.title ?? ''}“ ${pending.enabled ? 'vergeben' : 'entzogen'}` }[action]);
    if (ok) { setPending(null); list.reload(); if (action === 'access') siteData.reload(); }
  };
  const c = pending ? CONFIRM[pending.action](pending) : null;
  const sites = siteData.data?.userAdmin ? siteData.data : null;
  const all = list.data?.users ?? [];
  const users = !sites || !siteFilter || term ? all : all.filter((u) => {
    const own = sitesOf(siteRef(u), sites);
    return siteFilter === 'ohne' ? !own.length : own.some((s) => s.id === siteFilter);
  });

  return (
    <>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">Konten kommen aus dem Keycloak des Service-Portals. Hier vergeben Sie den Werkbank-Zugang und helfen bei Kennwort und zweitem Faktor.
          {list.data ? ` ${list.data.adminCount} Admin${list.data.adminCount === 1 ? '' : 's'}, ${list.data.uhdCount} UHD, ${list.data.leadCount ?? 0} Abteilungsleiter, ${list.data.externCount ?? 0} Extern${apps.map((a) => `, ${list.data!.bastionCounts?.[a.name] ?? 0} mit ${a.title}`).join('')}.` : ''}</p>
        <form className="row wrap user-search" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); }}>
          <input className="input search-input" type="search" placeholder="Konto suchen (Name, Anmeldename, E-Mail)" aria-label="Konto suchen" value={q}
            onChange={(e) => { setQ(e.target.value); if (!e.target.value) setTerm(''); }} />
          <button className="btn tonal" type="submit"><Icon name="search" size={20} /> Suchen</button>
          <button className="btn filled" type="button" onClick={() => setCreating(true)}><Icon name="user_plus" size={20} /> Nutzer anlegen</button>
        </form>
      </div>
      <RegistrationInfo />
      {sites && !term ? (
        <div className="row wrap">
          <select className="select site-pick" aria-label="Nach Dienststelle filtern" value={siteFilter} onChange={(e) => setParams(e.target.value ? { dienststelle: e.target.value } : {}, { replace: true })}>
            <option value="">Alle Dienststellen</option>
            {sites.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            <option value="ohne">Ohne Dienststelle</option>
          </select>
          {sites.portalViews ? <span className="body-s muted">Was Sie <a href={sites.portalViews} target="_blank" rel="noopener noreferrer">im Service-Portal</a> an der Sicht einschränken, gilt auch hier.</span> : null}
        </div>
      ) : null}
      <ErrorBanner error={list.error ?? status.error ?? siteData.error} />
      {late ? <div className="banner tone-warning" role="alert"><Icon name="warning" />Keycloak hat nicht alle Infrastruktur-Rechte der Rolle übernommen. Die Werkbank versucht es alle fünf Minuten erneut; bitte danach hier prüfen.</div> : null}
      {term ? <p className="body-s muted">Suchergebnis für „{term}“ – auch Konten ohne Werkbank-Zugang. <button className="btn text small" onClick={() => { setQ(''); setTerm(''); }}>Zurück zu den Mitgliedern</button></p> : null}
      {list.loading && !list.data ? <ListSkeleton rows={4} /> : null}
      {list.data && users.length === 0 ? <EmptyState icon="search" title="Keine Konten gefunden" /> : null}
      {users.length ? (
        <div className="table-wrap">
          <table className="data users-table">
            <thead><tr><th>Konto</th><th>{sites ? 'Zugang und Dienststellen' : 'Werkbank-Zugang'}</th>{apps.map((a) => <th key={a.name} title={`Zugang über den vCenter-Bastion (Gruppe ${a.group})`}>{a.title}</th>)}<th>Zweiter Faktor</th><th>Status</th><th><span className="sr-only">Aktionen</span></th></tr></thead>
            <tbody>{users.map((u) => <UserRow key={u.id} u={u} self={u.id === me.sub} apps={apps} sites={sites} onSites={setSiteEdit} onAction={(p) => { setError(null); setPending(sites && p.action === 'access' && p.access !== 'none' ? { ...p, sites: accessFor(siteRef(p.user), p.access === 'admin', sites) } : p); }} onDelete={setDeleting} />)}</tbody>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">Kennwort, 2FA und Sperre nur für Konten mit Werkbank-Zugang; alle anderen verwaltet das Service-Portal. Löschen geht für Konten mit Werkbank-Zugang und für hier angelegte Konten. Das eigene Konto und der letzte Admin sind geschützt. Jede Änderung steht im Protokoll.</p>
      {siteEdit && sites ? <SiteAccessDialog p={siteRef(siteEdit)} data={sites} onClose={(c) => { setSiteEdit(null); if (c) { siteData.reload(); refresh(); } }} /> : null}
      <DeleteUserDialog user={deleting} onClose={() => setDeleting(null)}
        onDeleted={(r) => { setDeleting(null); if (r.tasks) snack(`${r.tasks} offene Aufgabe${r.tasks === 1 ? '' : 'n'} ohne Zuständige`); list.reload(); }} />

      <Dialog open={!!pending} title={c?.title ?? ''} onClose={() => setPending(null)}
        actions={<>
          <button className="btn text" onClick={() => setPending(null)}>Abbrechen</button>
          <button className={`btn ${pending?.action === 'disable' || pending?.access === 'none' || (pending?.action === 'bastion' && !pending.enabled) ? 'danger' : 'filled'}`} disabled={busy || (!!pending?.sites && !pending.sites.ids.length)} onClick={() => void run()}>{c?.button}</button>
        </>}>
        <ErrorBanner error={error} />
        <p className="body-m mt-0">{c?.text}</p>
        {pending?.sites && sites ? <SiteAccessFields p={{ ...siteRef(pending.user), admin: pending.access === 'admin' }} data={sites} value={pending.sites} onChange={(v) => setPending({ ...pending, sites: v })} /> : null}
      </Dialog>
      <NewUserDialog open={creating} sites={sites} onClose={() => setCreating(false)}
        onCreated={(u, name, siteError) => { setCreating(false); siteData.reload(); setTempPw({ siteError, name, pw: u.temporaryPassword, created: true, warn: u.unexpected, username: u.username, access: u.access }); setQ(u.username); setTerm(u.username); }} />
      <Dialog open={!!tempPw} title={tempPw?.created ? 'Konto angelegt' : 'Temporäres Kennwort'} onClose={() => setTempPw(null)}
        actions={<>
          {tempPw?.created ? <Link className="btn tonal" to={`/werkzeuge/onboarding?neu=${encodeURIComponent(tempPw.username ?? '')}&name=${encodeURIComponent(tempPw.name)}&role=${tempPw.access === 'none' || tempPw.access === 'extern' ? 'uhd' : tempPw.access ?? 'uhd'}`}><Icon name="rocket" size={20} /> Onboarding starten</Link> : null}
          <button className="btn filled" onClick={() => setTempPw(null)}>Fertig</button></>}>
        {tempPw?.warn?.length ? <div className="banner tone-error" role="alert"><Icon name="warning" />Das Konto hat mehr Rechte als vergeben ({tempPw.warn.join(', ')}) – Standardrollen des Realms prüfen.</div> : null}
        {tempPw?.siteError ? <div className="banner tone-warning" role="alert"><Icon name="warning" />Die Dienststelle wurde nicht gespeichert: {tempPw.siteError} Bitte in der Liste über „Ändern“ nachholen.</div> : null}
        <p className="body-m mt-0">{tempPw?.created ? 'Temporäres Kennwort für ' : 'Für '}<strong>{tempPw?.name}</strong>. Es wird nur jetzt angezeigt – bitte persönlich oder telefonisch weitergeben, nicht per E-Mail.</p>
        <div className="row secret-row">
          <code className="secret mono">{tempPw?.pw}</code>
          <button className="icon-btn" aria-label="Kennwort kopieren" title="Kopieren" onClick={async () => { await navigator.clipboard.writeText(tempPw!.pw); snack('Kennwort kopiert'); }}><Icon name="copy" /></button>
        </div>
      </Dialog>
    </>
  );
}

function Hardening() {
  const { me } = useAuth();
  const { data, error, loading, reload } = useApi(() => api.get<HardeningData>('/api/admin/hardening'), []);
  const [filter, setFilter] = useState<CheckFilter>('all');
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={5} /> : null}</>;
  const s = data.summary;
  return (
    <>
      <div className="kpi-row">
        <div className={`kpi ${s.fail ? 'tone-error' : s.warn ? 'tone-warning' : 'tone-success'}`}><Icon name={s.fail ? 'shield_x' : 'shield_check'} size={28} />
          <div><div className="value">{s.score === null ? '–' : `${s.score} %`}</div><div className="label">Prüfungen erfüllt</div></div></div>
        <div className="kpi tone-success"><Icon name="check" size={28} /><div><div className="value">{s.pass}</div><div className="label">erfüllt</div></div></div>
        <div className="kpi tone-error"><Icon name="close" size={28} /><div><div className="value">{s.fail}</div><div className="label">Abweichungen</div></div></div>
        <div className="kpi tone-warning"><Icon name="warning" size={28} /><div><div className="value">{s.warn}</div><div className="label">Hinweise</div></div></div>
        <button type="button" className="kpi tone-tertiary kpi-btn" onClick={() => setFilter('skip')} aria-label={`${s.skip} Maßnahmen nicht umgesetzt – anzeigen`}>
          <Icon name="info" size={28} /><div><div className="value">{s.skip}</div><div className="label">nicht umgesetzt</div></div></button>
      </div>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">
          {data.host ? <>Server <strong className="mono">{data.host.hostname}</strong> · Bericht vom {fmtDateTime(data.host.generatedAt)} ({fmtRelative(data.host.generatedAt)})</> : 'Noch kein Bericht vom Server.'}
          {data.host?.stale ? <span className="chip tone-warning chip-inline">veraltet</span> : null}
        </p>
        <div className="row gap-sm wrap">
          <HardeningExport data={data} exportedBy={me.name ? `${me.name} (${me.username})` : me.username} />
          <button className="btn tonal" onClick={reload}><Icon name="refresh" size={20} /> Neu laden</button>
        </div>
      </div>
      {!data.host ? (
        <div className="card outlined stack">
          <p className="body-m mt-0">Der Bericht entsteht stündlich auf dem Server (root-Timer, nur lesend eingebunden). Einrichten mit:</p>
          <pre className="code-out">sudo fedora-hardening/scripts/install-security-report.sh</pre>
          <p className="body-s muted mb-0">harden.sh richtet ihn automatisch ein. In der .env muss SECURITY_REPORT_DIR auf /var/lib/werkbank-security zeigen.</p>
        </div>
      ) : null}
      <div className="row between wrap hard-filter">
        <div className="segmented small" role="group" aria-label="Prüfungen filtern">
          {CHECK_FILTERS.map((f) => <button key={f.v} type="button" aria-pressed={filter === f.v} onClick={() => setFilter(f.v)}>{f.label}</button>)}
        </div>
        {filter === 'skip' ? <p className="body-s muted mt-0 mb-0">Bewusst nicht umgesetzte Maßnahmen mit Begründung und Kompensation – zählen nicht als Abweichung.</p> : null}
      </div>
      <HeapPanel checks={[...data.checks, ...data.app]} />
      <h2 className="title-l">Server (BSI IT-Grundschutz SYS.1.1/SYS.1.3, CIS)</h2>
      {data.checks.length ? <CheckTable checks={data.checks} filter={filter} /> : <p className="muted body-m">–</p>}
      <h2 className="title-l">Anwendung</h2>
      <CheckTable checks={data.app} filter={filter} />
    </>
  );
}

const NOTICE_LEVELS: { v: NoticeLevel; label: string }[] = [
  { v: 'info', label: 'Information' }, { v: 'maintenance', label: 'Wartung' }, { v: 'warning', label: 'Warnung' }, { v: 'error', label: 'Störung' },
];

/** Editor der öffentlichen Statusseite mit Live-Vorschau (Entwurf wird erst mit „Speichern“ öffentlich). */
function StatusPageEditor() {
  const { data, error, loading, reload } = useApi(() => api.get<StatusPageAdmin>('/api/admin/status-page'), []);
  const [settings, setSettings] = useState<StatusPageSettings | null>(null);
  const [mons, setMons] = useState<StatusPageMonitor[]>([]);
  const [preview, setPreview] = useState<PublicStatus | null>(null);
  const [previewErr, setPreviewErr] = useState<unknown>(null);
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop');
  const [onlyPublic, setOnlyPublic] = useState(false);
  const { busy, error: saveErr, save } = useSaver();

  useEffect(() => {
    if (!data) return;
    setSettings(data.settings);
    setMons([...data.monitors].sort(byPublicOrder));
  }, [data]);

  const draft = useMemo(() => settings ? {
    settings,
    monitors: mons.map((m, i) => ({ id: m.id, public_name: m.public_name, public_group: m.public_group, public_order: m.public_name !== null ? (i + 1) * 10 : 0 })),
  } : null, [settings, mons]);

  useEffect(() => {
    if (!draft) return;
    let alive = true;
    const t = window.setTimeout(() => {
      api.post<PublicStatus>('/api/admin/status-page/preview', draft)
        .then((d) => { if (alive) { setPreview(d); setPreviewErr(null); } })
        .catch((e) => { if (alive) setPreviewErr(e); });
    }, 400);
    return () => { alive = false; window.clearTimeout(t); };
  }, [draft]);

  const dirty = !!data && !!draft && JSON.stringify(draft.settings) !== JSON.stringify(data.settings)
    || !!data && JSON.stringify(mons.map(pubKey)) !== JSON.stringify([...data.monitors].sort(byPublicOrder).map(pubKey));
  const set = <K extends keyof StatusPageSettings>(k: K, v: StatusPageSettings[K]) => setSettings((x) => (x ? { ...x, [k]: v } : x));
  const setMon = (id: string, patch: Partial<StatusPageMonitor>) => setMons((xs) => xs.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  const move = (id: string, dir: -1 | 1) => setMons((xs) => {
    const pub = xs.filter((m) => m.public_name !== null);
    const i = pub.findIndex((m) => m.id === id); const j = i + dir;
    if (i < 0 || j < 0 || j >= pub.length) return xs;
    [pub[i], pub[j]] = [pub[j]!, pub[i]!];
    return [...pub, ...xs.filter((m) => m.public_name === null)];
  });
  const togglePublic = (m: StatusPageMonitor, on: boolean) => setMons((xs) => {
    const rest = xs.filter((x) => x.id !== m.id);
    const pub = rest.filter((x) => x.public_name !== null);
    const priv = rest.filter((x) => x.public_name === null);
    return on ? [...pub, { ...m, public_name: m.name }, ...priv] : [...pub, ...priv, { ...m, public_name: null }];
  });
  const invalid = mons.some((m) => m.public_name !== null && !m.public_name.trim());
  const href = DEMO && import.meta.env.VITE_HASH_ROUTER === '1' ? '#/status' : '/status';
  const pubCount = mons.filter((m) => m.public_name !== null).length;
  const shown = onlyPublic ? mons.filter((m) => m.public_name !== null) : mons;
  const pubIndex = new Map(mons.filter((m) => m.public_name !== null).map((m, i) => [m.id, i]));

  if (loading && !data) return <ListSkeleton rows={4} />;
  if (!settings || !data) return <ErrorBanner error={error} />;
  return (
    <>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">Hier legst du fest, was Nutzerinnen und Nutzer ohne Anmeldung sehen. Rechts siehst du sofort, wie die Seite aussieht. Öffentlich wird es erst mit <strong>Speichern</strong>.</p>
        <a className="btn tonal" href={href} target="_blank" rel="noopener noreferrer"><Icon name="external" size={20} /> Statusseite öffnen</a>
      </div>
      {!data.enabled ? <div className="banner tone-warning"><Icon name="warning" size={20} /><span>Die Statusseite ist auf dem Server ausgeschaltet (PUBLIC_STATUS_ENABLED=0). Du kannst sie trotzdem vorbereiten.</span></div> : null}
      <ErrorBanner error={saveErr} />
      <div className="sp-layout">
        <div className="sp-editor">
          <section className="card outlined sp-section" aria-labelledby="sp-h-text">
            <h2 id="sp-h-text" className="title-m mt-0 mb-0">Texte</h2>
            <div className="field"><label htmlFor="sp-title">Überschrift</label>
              <input id="sp-title" className="input" maxLength={80} value={settings.title} placeholder={data.defaultTitle} onChange={(e) => set('title', e.target.value)} /></div>
            <div className="field"><label htmlFor="sp-intro">Einleitung</label>
              <textarea id="sp-intro" className="textarea" maxLength={500} rows={2} value={settings.intro} placeholder="z. B. Hier sehen Sie, ob unsere IT-Dienste erreichbar sind." onChange={(e) => set('intro', e.target.value)} />
              <span className="body-s muted sp-count">{settings.intro.length}/500</span></div>
            <div className="field"><label htmlFor="sp-contact">Kontakt in der Fußzeile</label>
              <input id="sp-contact" className="input" maxLength={200} value={settings.contact} placeholder="z. B. IT-Service, Tel. 1234" onChange={(e) => set('contact', e.target.value)} /></div>
          </section>

          <section className="card outlined sp-section" aria-labelledby="sp-h-notice">
            <h2 id="sp-h-notice" className="title-m mt-0 mb-0">Hinweis-Banner</h2>
            <p className="body-s muted mt-0 mb-0">Erscheint oben auf der Seite, z. B. für geplante Wartungen. Leer lassen, um ihn auszublenden.</p>
            <div className="field"><label htmlFor="sp-notice">Hinweistext</label>
              <textarea id="sp-notice" className="textarea" maxLength={300} rows={2} value={settings.notice} placeholder="z. B. Am Samstag, 8–12 Uhr, ist das Service-Portal wegen Wartung nicht erreichbar." onChange={(e) => set('notice', e.target.value)} />
              <span className="body-s muted sp-count">{settings.notice.length}/300</span></div>
            <div className="row wrap sp-levels" role="group" aria-label="Art des Hinweises">
              {NOTICE_LEVELS.map((l) => (
                <button key={l.v} type="button" aria-pressed={settings.notice_level === l.v}
                  className="chip filter" onClick={() => set('notice_level', l.v)}>{l.label}</button>
              ))}
            </div>
            {settings.notice ? <button type="button" className="btn text sp-clear" onClick={() => set('notice', '')}><Icon name="close" size={18} /> Hinweis entfernen</button> : null}
          </section>

          <section className="card outlined sp-section" aria-labelledby="sp-h-view">
            <h2 id="sp-h-view" className="title-m mt-0 mb-0">Anzeige</h2>
            <label className="checkbox"><input type="checkbox" className="switch" checked={settings.show_bars} onChange={(e) => set('show_bars', e.target.checked)} /> Verlauf der letzten 30 Tage als Balken</label>
            <label className="checkbox"><input type="checkbox" className="switch" checked={settings.show_percent} onChange={(e) => set('show_percent', e.target.checked)} /> Verfügbarkeit in Prozent</label>
          </section>

          <section className="card outlined sp-section" aria-labelledby="sp-h-mon">
            <div className="row between wrap">
              <h2 id="sp-h-mon" className="title-m mt-0 mb-0">Dienste <span className="muted body-m">({pubCount} öffentlich)</span></h2>
              <label className="checkbox body-s"><input type="checkbox" className="switch" checked={onlyPublic} onChange={(e) => setOnlyPublic(e.target.checked)} /> Nur öffentliche</label>
            </div>
            <p className="body-s muted mt-0 mb-0">Öffentlich erscheinen nur Name, Gruppe, Status und Verfügbarkeit – nie Ziel, IP, Port oder Meldungen. Mit den Pfeilen legst du die Reihenfolge fest.</p>
            {mons.length === 0 ? <EmptyState icon="world" title="Noch keine Monitore"><p className="muted">Lege zuerst unter Uptime Monitore an.</p></EmptyState> : null}
            <ul className="sp-mons">
              {shown.map((m) => {
                const on = m.public_name !== null; const idx = pubIndex.get(m.id) ?? -1;
                return (
                  <li key={m.id} className={`sp-mon${on ? ' on' : ''}`}>
                    <div className="row between nowrap">
                      <label className="checkbox sp-mon-name">
                        <input type="checkbox" className="switch" checked={on} onChange={(e) => togglePublic(m, e.target.checked)} aria-label={`${m.name} öffentlich zeigen`} />
                        <span><StatusDot status={m.status} /> <Link to={`/monitore/${m.id}`}>{m.name}</Link> <span className="muted body-s">{m.group_name}</span></span>
                      </label>
                      {on ? (
                        <span className="row nowrap sp-order">
                          <button type="button" className="icon-btn" disabled={idx <= 0} onClick={() => move(m.id, -1)} aria-label={`${m.public_name || m.name} nach oben`} title="Nach oben"><Icon name="arrow_up" size={20} /></button>
                          <button type="button" className="icon-btn" disabled={idx >= pubCount - 1} onClick={() => move(m.id, 1)} aria-label={`${m.public_name || m.name} nach unten`} title="Nach unten"><Icon name="arrow_down" size={20} /></button>
                        </span>
                      ) : null}
                    </div>
                    {on ? (
                      <div className="form-grid two">
                        <div className="field"><label htmlFor={`sp-n-${m.id}`}>Öffentlicher Name <span className="req">*</span></label>
                          <input id={`sp-n-${m.id}`} className="input" maxLength={80} value={m.public_name ?? ''} aria-invalid={!m.public_name?.trim()} onChange={(e) => setMon(m.id, { public_name: e.target.value })} /></div>
                        <div className="field"><label htmlFor={`sp-g-${m.id}`}>Öffentliche Gruppe</label>
                          <input id={`sp-g-${m.id}`} className="input" maxLength={60} value={m.public_group} placeholder="z. B. Arbeitsplatz" list="sp-groups" onChange={(e) => setMon(m.id, { public_group: e.target.value })} /></div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <datalist id="sp-groups">{[...new Set(mons.map((m) => m.public_group).filter(Boolean))].map((g) => <option key={g} value={g} />)}</datalist>
          </section>

          <div className="sp-actions">
            {invalid ? <span className="body-s error-text">Jeder öffentliche Dienst braucht einen Namen.</span> : dirty ? <span className="body-s muted">Ungespeicherte Änderungen</span> : <span className="body-s muted">Alles gespeichert</span>}
            <button type="button" className="btn text" disabled={!dirty || busy} onClick={() => { setSettings(data.settings); setMons([...data.monitors].sort(byPublicOrder)); }}><Icon name="undo" size={20} /> Verwerfen</button>
            <button type="button" className="btn filled" disabled={!dirty || busy || invalid}
              onClick={() => draft && save(() => api.put('/api/admin/status-page', draft), 'Statusseite gespeichert', reload)}><Icon name="check" size={20} /> Speichern</button>
          </div>
        </div>

        <aside className="sp-preview" aria-label="Vorschau">
          <div className="row between wrap">
            <h2 className="title-s mt-0 mb-0"><Icon name="visibility" size={18} /> So sieht es für Nutzer aus</h2>
            <div className="segmented small" role="group" aria-label="Breite der Vorschau">
              <button type="button" aria-pressed={width === 'desktop'} onClick={() => setWidth('desktop')}><Icon name="desktop" size={18} /> Desktop</button>
              <button type="button" aria-pressed={width === 'mobile'} onClick={() => setWidth('mobile')}><Icon name="phone" size={18} /> Handy</button>
            </div>
          </div>
          <div className={`sp-frame ${width}`}>
            <div className="sp-frame-bar" aria-hidden="true"><span /><span /><span /><em>{'/status'}</em></div>
            <div className="sp-frame-body" tabIndex={0} role="region" aria-label="Vorschau der Statusseite">
              <ErrorBanner error={previewErr} />
              {preview ? <div className="ps ps-embed"><StatusView data={preview} embedded /></div> : <p className="muted body-m">Vorschau wird erstellt …</p>}
            </div>
          </div>
          {dirty ? <p className="body-s muted mt-0">Vorschau zeigt den Entwurf – noch nicht öffentlich.</p> : null}
        </aside>
      </div>
    </>
  );
}

function byPublicOrder(a: StatusPageMonitor, b: StatusPageMonitor) {
  const pa = a.public_name !== null, pb = b.public_name !== null;
  if (pa !== pb) return pa ? -1 : 1;
  return pa ? a.public_order - b.public_order || a.public_group.localeCompare(b.public_group) || (a.public_name ?? '').localeCompare(b.public_name ?? '') : a.name.localeCompare(b.name);
}
function pubKey(m: StatusPageMonitor) { return [m.id, m.public_name, m.public_group]; }

export default function Settings({ tab = 'users' }: { tab?: 'users' | 'roles' | 'sites' | 'hardening' | 'status' | 'certificate' | 'audit' }) {
  const { me } = useAuth();
  if (!me.main) {
    return (
      <>
        <PageHead title="Einstellungen" sub="Ihre Dienststelle und ihr Protokoll" />
        <SiteSwitch />
        <nav className="tabs" aria-label="Bereiche">
          <NavLink to="/einstellungen/standorte" className="tab"><Icon name="map_pin" size={20} /> Dienststellen</NavLink>
          <NavLink to="/einstellungen/protokoll" className="tab"><Icon name="history" size={20} /> Protokoll</NavLink>
        </nav>
        {tab === 'audit' ? <AuditLog embedded /> : <SitesAdmin />}
      </>
    );
  }
  return (
    <>
      <PageHead title="Einstellungen" sub="Nutzer, Rollen, Dienststellen, Protokoll, Server-Härtung, öffentliche Statusseite und TLS-Zertifikat" />
      <SiteSwitch />
      <nav className="tabs" aria-label="Bereiche">
        <NavLink to="/einstellungen" end className="tab"><Icon name="users_group" size={20} /> Nutzer</NavLink>
        <NavLink to="/einstellungen/rollen" className="tab"><Icon name="shield_lock" size={20} /> Rollen</NavLink>
        <NavLink to="/einstellungen/standorte" className="tab"><Icon name="map_pin" size={20} /> Dienststellen</NavLink>
        <NavLink to="/einstellungen/protokoll" className="tab"><Icon name="history" size={20} /> Protokoll</NavLink>
        <NavLink to="/einstellungen/haertung" className="tab"><Icon name="shield_check" size={20} /> Härtung</NavLink>
        <NavLink to="/einstellungen/statusseite" className="tab"><Icon name="world" size={20} /> Statusseite</NavLink>
        <NavLink to="/einstellungen/zertifikat" className="tab"><Icon name="certificate" size={20} /> Zertifikat</NavLink>
      </nav>
      {tab === 'users' ? <Users /> : tab === 'roles' ? <RolesAdminView /> : tab === 'sites' ? <SitesAdmin /> : tab === 'audit' ? <AuditLog embedded /> : tab === 'hardening' ? <Hardening /> : tab === 'certificate' ? <CertificateAdmin /> : <StatusPageEditor />}
    </>
  );
}
