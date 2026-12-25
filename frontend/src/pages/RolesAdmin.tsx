/**
 * Einstellungen → Rollen: Seiten und Werkzeuge je Rolle freigeben (UHD, Abteilungsleiter, Extern).
 * Seiten: Aus / Lesen / Bearbeiten. Vault, Protokoll, Einstellungen, Sicherheit, SSH und Remote Desktop bleiben fest bei Admins.
 * Infrastruktur (vCenter, ISP, ISP Plus, Proxy …): Freigabe je Rolle wird im Backend zur Mitgliedschaft in der Keycloak-Gruppe,
 * die der vCenter-Bastion prüft; Admins bekommen Oberflächen nur einzeln (niemand schaltet sich selbst frei).
 * Das Backend prüft jede Anfrage selbst (Default-Deny) – diese Seite verwaltet nur die Freigaben.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Link } from 'react-router-dom';
import type { HomeRole, InfrastructureSaved, RoleHomeLayout, RolePage, RolesAdmin, ToolPermissions } from '../api/types';
import { fmtRelative } from '../util/format';
import { HOME_ROLE_LABEL } from './homeLabels';
import { Icon } from '../components/Icon';
import { ErrorBanner, ListSkeleton, useApi, useSaver } from '../components/ui';
import { ROLE_LABEL } from './Tools';
import { useSitesOn } from '../components/sites';

type Level = 'none' | 'read' | 'write';
const LEVELS: { v: Level; label: string }[] = [{ v: 'none', label: 'Aus' }, { v: 'read', label: 'Lesen' }, { v: 'write', label: 'Bearbeiten' }];
const PAGE_HINT: Record<RolePage, string> = {
  aufgaben: 'Lesen: Board und Liste ansehen. Bearbeiten: anlegen, ändern, kommentieren, übernehmen (Löschen bleibt Admin).',
  uptime: 'Lesen: Dienste, Verfügbarkeit, Ereignisse. Bearbeiten: Monitore anlegen, ändern, prüfen (Statusseite bleibt Admin).',
  server: 'Lesen: Server, Netze, freie Adressen, Export, Patch-Stand im Steckbrief. Bearbeiten: anlegen und ändern (Vault-Bezüge bleiben unsichtbar).',
  lager: 'Lesen: Bestand, Geräte, Journal. Bearbeiten: Artikel und Geräte anlegen, ausgeben, zurücknehmen.',
  doku: 'Lesen: Seiten ansehen und herunterladen. Bearbeiten: Seiten anlegen und ändern.',
  zertifikate: 'Lesen: Ablaufdaten aller Zertifikate (Name, Aussteller, Server – keine Schlüssel oder Kennwörter). Es gibt nichts zu bearbeiten.',
  onboarding: 'Lesen: Onboardings und Vorlagen ansehen. Bearbeiten: starten, Schritte abhaken und ändern, Vorlagen pflegen (Löschen bleibt Admin).',
  besprechungen: 'Lesen: Besprechungen, Anwesenheitslisten und Ergebnisse ansehen und drucken. Bearbeiten: anlegen, mitschreiben, abschließen; eigene wieder öffnen und löschen. Ins Kanban übernehmen nur mit „Aufgaben: Bearbeiten“.',
  anwesenheit: 'Lesen: wer ist da, Vertretungen, Rufbereitschaft mit Erreichbarkeit. Bearbeiten: Einträge für alle Personen anlegen, ändern, löschen.',
  offboarding: 'Lesen: Offboardings, was die Person noch hat, Vorlage. Bearbeiten: starten, abhaken, abschließen, Vorlage pflegen. Übertragen an die Nachfolge nur mit „Aufgaben“ bzw. „Dokumentation: Bearbeiten“; Vault-Namen und Konto sperren nur Admins.',
};
/** Hinweis auf personenbezogene oder sicherheitskritische Daten – wird in der Tabelle hervorgehoben */
const PAGE_RISK: Partial<Record<RolePage, string>> = {
  onboarding: 'Personenbezogen (Namen, Startdatum, Notizen neuer Kolleginnen und Kollegen).',
  besprechungen: 'Personenbezogen (Teilnahme je Person, Notizen).',
  anwesenheit: 'Personenbezogen (Abwesenheiten, Erreichbarkeit in der Rufbereitschaft).',
  offboarding: 'Personenbezogen (Austritt, letzter Tag, Geräte und Aufgaben der Person).',
};

export function RolesAdminView() {
  const sitesOn = useSitesOn();
  const roles = useApi(() => api.get<RolesAdmin>('/api/admin/roles'), []);
  const tools = useApi(() => api.get<ToolPermissions>('/api/tools/permissions'), []);
  const [levels, setLevels] = useState<Record<string, Level>>({});
  const [toolSel, setToolSel] = useState<Set<string>>(new Set());
  const [infraSel, setInfraSel] = useState<Set<string>>(new Set());
  const [infraDirty, setInfraDirty] = useState(false);
  const [infraLate, setInfraLate] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { busy, error, save } = useSaver();

  useEffect(() => {
    if (!roles.data) return;
    setLevels(Object.fromEntries(roles.data.grants.map((g) => [`${g.page}|${g.role}`, g.level])));
    setInfraSel(new Set((roles.data.infrastructure?.grants ?? []).map((g) => `${g.app}|${g.role}`)));
    setInfraDirty(false);
  }, [roles.data]);
  useEffect(() => { if (tools.data) setToolSel(new Set(tools.data.grants.map((g) => `${g.tool}|${g.role}`))); }, [tools.data]);

  if (!roles.data || !tools.data) return <><ErrorBanner error={roles.error ?? tools.error} />{roles.loading || tools.loading ? <ListSkeleton rows={5} /> : null}</>;
  const R = roles.data;
  const T = tools.data;

  const setLevel = (k: string, v: Level) => { setLevels((s) => ({ ...s, [k]: v })); setDirty(true); };
  const toggleTool = (k: string) => { setToolSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; }); setDirty(true); };
  const toggleInfra = (k: string) => { setInfraSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; }); setInfraDirty(true); setDirty(true); };
  const submit = async () => {
    const grants = Object.entries(levels).filter(([, v]) => v !== 'none').map(([k, level]) => { const [page, role] = k.split('|'); return { page, role, level }; });
    const toolGrants = [...toolSel].map((k) => { const [tool, role] = k.split('|'); return { tool, role }; });
    const ok = await save(async () => {
      await api.put('/api/admin/roles', { grants });
      await api.put('/api/tools/permissions', { grants: toolGrants });
      if (infraDirty) {
        const r = await api.put<InfrastructureSaved>('/api/admin/roles/infrastruktur', { grants: [...infraSel].map((k) => { const [app, role] = k.split('|'); return { app, role }; }) });
        setInfraLate(r.pending);
      }
    }, 'Rollen gespeichert');
    if (ok) { setDirty(false); roles.reload(); tools.reload(); }
  };

  return (
    <div className="stack">
      <p className="body-m muted mt-0">
        Legen Sie fest, welche Seiten und Werkzeuge der User-Help-Desk, die Abteilungsleiter und <strong>Externe</strong> (Dienstleister, Partner) nutzen dürfen. Standard ist <strong>Aus</strong>; Externe sehen nie Vault, Protokoll, Einstellungen und Abteilungs-Links.
        Admins dürfen immer alles. Das Backend prüft jede Anfrage selbst; Änderungen wirken nach spätestens 15 Sekunden und stehen im Protokoll.
        Betroffene sehen neue Menüpunkte nach dem Neuladen der Seite.
      </p>
      <ErrorBanner error={error} />
      {infraLate ? <div className="banner tone-warning" role="alert"><Icon name="warning" />Gespeichert, aber Keycloak hat noch nicht alle Infrastruktur-Rechte übernommen. Die Werkbank versucht es alle fünf Minuten erneut; bitte danach unter Einstellungen → Nutzer prüfen.</div> : null}

      <div className="card outlined stack">
        <h2 className="title-m mt-0 mb-0">Seiten</h2>
        <div className="table-wrap">
          <table className="data perm-table role-table">
            <thead><tr><th>Seite</th><th>Admin</th>{R.roles.map((r) => <th key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody>
              <tr>
                <td><div className="body-m">Start, Meine Links, Glocke</div><div className="body-s muted">Startseite zeigt nur, was freigegeben ist</div></td>
                <td><span className="chip tone-neutral">immer</span></td>
                {R.roles.map((r) => <td key={r}><span className="chip tone-neutral">immer</span></td>)}
              </tr>
              {R.pages.map((p) => (
                <tr key={p.id}>
                  <td><div className="body-m">{p.name}</div><div className="body-s muted">{PAGE_HINT[p.id]}</div>
                    {PAGE_RISK[p.id] ? <div className="body-s role-risk"><Icon name="warning" size={16} /><span>{PAGE_RISK[p.id]}</span></div> : null}</td>
                  <td><span className="chip tone-neutral">{p.readOnly ? 'Lesen' : 'Bearbeiten'}</span></td>
                  {R.roles.map((r) => {
                    const k = `${p.id}|${r}`;
                    const cur = levels[k] ?? 'none';
                    return (
                      <td key={r}>
                        <div className="segmented small" role="group" aria-label={`${p.name}: ${ROLE_LABEL[r]}`}>
                          {LEVELS.filter((l) => !(p.readOnly && l.v === 'write')).map((l) => <button key={l.v} type="button" aria-pressed={cur === l.v} onClick={() => setLevel(k, l.v)}>{l.label}</button>)}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
              {R.locked.map((p) => (
                <tr key={p.id} className="locked">
                  <td><div className="body-m"><Icon name="lock" size={16} /> {p.name}</div><div className="body-s muted">{p.reason}</div></td>
                  <td><span className="chip tone-neutral">Bearbeiten</span></td>
                  {R.roles.map((r) => <td key={r}><span className="chip tone-neutral">nur Admin</span></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card outlined stack">
        <div><h2 className="title-m mt-0 mb-0">Infrastruktur</h2>
          <p className="body-s muted mb-0">Oberflächen am vCenter-Bastion. Eine Freigabe gilt sofort für alle Personen der Rolle{sitesOn ? ' in der Haupt-Dienststelle' : ''}, auch für später hinzukommende; beim Abschalten enden ihre Sitzungen. Einzeln vergebene Rechte (<Link to="/einstellungen">Nutzer</Link>) bleiben unberührt.
            Admins bekommen Oberflächen nur einzeln durch eine andere Admin-Person, damit sich niemand selbst freischaltet.</p></div>
        {R.infrastructure ? (
          <div className="table-wrap">
            <table className="data perm-table">
              <thead><tr><th>Oberfläche</th><th>Admin</th>{R.roles.map((r) => <th key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
              <tbody>
                {R.infrastructure.apps.map((a) => (
                  <tr key={a.name}>
                    <td><div className="body-m">{a.title}</div></td>
                    <td><span className="chip tone-neutral">je Person</span></td>
                    {R.roles.map((r) => {
                      const k = `${a.name}|${r}`;
                      return <td key={r}><input type="checkbox" className="switch" aria-label={`${a.title}: ${ROLE_LABEL[r]}`} checked={infraSel.has(k)} onChange={() => toggleInfra(k)} /></td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="body-m muted mt-0 mb-0">Noch nicht eingerichtet: In der <code>.env</code> der Werkbank fehlt <code>BASTION_URL</code> oder die Nutzerverwaltung über Keycloak.</p>}
      </div>

      <div className="card outlined stack">
        <h2 className="title-m mt-0 mb-0">Werkzeuge</h2>
        <div className="table-wrap">
          <table className="data perm-table">
            <thead><tr><th>Werkzeug</th><th>Admin</th>{T.roles.map((r) => <th key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody>
              {T.tools.map((t) => (
                <tr key={t.id}>
                  <td><div className="body-m">{t.name}</div><div className="body-s muted">{t.server ? 'mit Server-Daten – Backend prüft die Freigabe' : 'läuft nur im Browser'}</div></td>
                  <td><span className="chip tone-neutral">immer</span></td>
                  {T.roles.map((r) => {
                    const k = `${t.id}|${r}`;
                    return <td key={r}><input type="checkbox" className="switch" aria-label={`${t.name}: ${ROLE_LABEL[r]}`} checked={toolSel.has(k)} onChange={() => toggleTool(k)} /></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <RoleHomes />

      <div className={`row end ${dirty ? "sticky-actions" : ""}`}>
        {dirty ? <span className="body-s muted">Ungespeicherte Änderungen</span> : null}
        <button className="btn filled" disabled={busy || !dirty} onClick={() => void submit()}><Icon name="check" size={20} /> Speichern</button>
      </div>
    </div>
  );
}

/** Startseite je Rolle: Vorgabe gestalten (Personen passen danach selbst weiter an) */
const HOME_ROLES: HomeRole[] = ['lead', 'uhd', 'extern', 'admin'];
const HOME_ROLE_HINT: Record<HomeRole, string> = {
  lead: 'Werkbank-Standard: Team heute, Aufgaben im Team, Besprechungen, Doku-Überprüfungen',
  uhd: 'Werkbank-Standard: Lager knapp, letzte Buchungen, eigene Aufgaben, Team heute',
  extern: 'Werkbank-Standard: Benachrichtigungen, Aufgaben, Werkzeuge, Links',
  admin: 'Werkbank-Standard: Störungen, Zertifikate, Lager, Bestand, Aktivität',
};
function RoleHomes() {
  const { data, error } = useApi(() => api.get<RoleHomeLayout[]>('/api/home/rollen'), []);
  return (
    <div className="card outlined stack">
      <div><h2 className="title-m mt-0 mb-0">Startseite je Rolle</h2>
        <p className="body-s muted mb-0">Welche Karten eine Rolle beim ersten Öffnen sieht und in welcher Reihenfolge. Karten zu Seiten, die nicht freigegeben sind, erscheinen nie. Jede Person kann ihre Startseite danach selbst anpassen.</p></div>
      <ErrorBanner error={error} />
      <div className="home-roles">
        {HOME_ROLES.map((r) => {
          const row = data?.find((x) => x.role === r);
          return (
            <div key={r} className="card outlined home-role-card">
              <div className="title-s">{HOME_ROLE_LABEL[r]}</div>
              <div className="body-s">{row?.layout ? <span className="chip tone-primary">eigene Vorgabe</span> : <span className="chip tone-neutral">Werkbank-Standard</span>}</div>
              <div className="body-s muted">{row?.layout ? `geändert ${fmtRelative(row.updated_at)} von ${row.updated_by}` : HOME_ROLE_HINT[r]}</div>
              {row?.personal ? <div className="body-s muted">{row.personal} Person{row.personal === 1 ? ' hat' : 'en haben'} die Startseite selbst angepasst</div> : null}
              <div><Link to={`/startseite/rolle/${r}`} className="btn tonal"><Icon name="edit" size={18} /> Gestalten</Link></div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
