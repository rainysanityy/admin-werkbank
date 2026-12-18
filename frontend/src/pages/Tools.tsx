import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { ToolPermissions } from '../api/types';
import { pageLevel, useAuth, type PageId } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, PageLoader, useApi, useSaver } from '../components/ui';

export const ROLE_LABEL = { uhd: 'User-Help-Desk', lead: 'Abteilungsleiter', extern: 'Extern' } as const;

export const TOOLS = [
  { id: 'csv-ersteller', name: 'CSV-Ersteller (PKI-Karten)', icon: 'certificate', tone: 'tone-primary',
    desc: 'Postfächer auswählen und die CSV für das Card-Management-Tool erzeugen. Ersetzt das PowerShell-Skript.', comp: lazy(() => import('./tools/CsvCreator')) },
  { id: 'whiteboard', name: 'Whiteboard', icon: 'chalkboard', tone: 'tone-tertiary',
    desc: 'Gemeinsam skizzieren: Netzpläne, Abläufe, Notizzettel. Alle sehen Änderungen sofort, Export als PNG oder SVG.', comp: lazy(() => import('./tools/Whiteboard')) },
  { id: 'zertifikat', name: 'Zertifikat auslesen', icon: 'verified', tone: 'tone-tertiary',
    desc: 'PEM-Zertifikat einfügen: Betreff, Aussteller, Laufzeit, Fingerabdruck.', comp: lazy(() => import('./tools/CertDecoder')) },
  { id: 'firewall-antrag', name: 'Firewall-Antrag', icon: 'firewall', tone: 'tone-primary',
    desc: 'Regelwerksantrag nH-Secure Sicherheits-Gateway (ZSAN) per Formular ausfüllen und als Original-Excelvorlage herunterladen. Nur im Browser.', comp: lazy(() => import('./tools/NhSecureRequest')) },
];

/** Werkzeuge mit eigener Seite (Leitungsebene): Freigabe über Einstellungen → Rollen (Seiten-Freigabe), nicht über die Werkzeug-Berechtigungen */
export const PAGE_TOOLS: { page: PageId; to: string; name: string; icon: string; tone: string; desc: string }[] = [
  { page: 'doku', to: '/werkzeuge/doku', name: 'Dokumentation', icon: 'book', tone: 'tone-secondary',
    desc: 'Betriebs- und Notfalldoku, Konzepte und Benutzerhandbuch der Werkbank. Mit Versionen, Einstufung und Wiedervorlage.' },
  { page: 'onboarding', to: '/werkzeuge/onboarding', name: 'Onboarding intern', icon: 'rocket', tone: 'tone-secondary',
    desc: 'Einarbeitung neuer Kolleginnen und Kollegen: Checklisten je Rolle, Mentor, Fortschritt und Vorlagen.' },
  { page: 'besprechungen', to: '/werkzeuge/besprechungen', name: 'Besprechungen', icon: 'presentation', tone: 'tone-primary',
    desc: 'Mitschreiben mit Anwesenheitsliste, Beschlüssen und Aufgaben. Aufgaben gehen per Knopf ins Kanban, Protokoll als PDF.' },
  { page: 'anwesenheit', to: '/werkzeuge/anwesenheit', name: 'Anwesenheit & Vertretung', icon: 'calendar_user', tone: 'tone-tertiary',
    desc: 'Wer ist heute da, wer vertritt wen, wer hat Rufbereitschaft. Monatsübersicht je Person.' },
];

/** Admins: je Werkzeug festlegen, welche Rollen es nutzen dürfen (Admins dürfen immer alles). */
function PermissionsDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const p = useApi(() => (open ? api.get<ToolPermissions>('/api/tools/permissions') : Promise.resolve(null)), [open]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const { busy, error, save } = useSaver();
  useEffect(() => { if (p.data) setSel(new Set(p.data.grants.map((g) => `${g.tool}|${g.role}`))); }, [p.data]);
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const submit = async () => {
    const grants = [...sel].map((k) => { const [tool, role] = k.split('|'); return { tool, role }; });
    if (await save(() => api.put('/api/tools/permissions', { grants }), 'Berechtigungen gespeichert')) onSaved();
  };
  return (
    <Dialog open={open} wide title="Wer darf welche Werkzeuge nutzen?" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={busy || !p.data} onClick={() => void submit()}>Speichern</button></>}>
      <ErrorBanner error={error ?? p.error} />
      {!p.data ? <ListSkeleton rows={4} /> : (
        <div className="table-wrap">
          <table className="data perm-table">
            <thead><tr><th>Werkzeug</th><th>Admin</th>{p.data.roles.map((r) => <th key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody>
              {p.data.tools.map((t) => (
                <tr key={t.id}>
                  <td><div className="body-m">{t.name}</div><div className="body-s muted">{t.server ? 'mit Server-Daten – Backend prüft die Freigabe' : 'läuft nur im Browser'}</div></td>
                  <td><span className="chip tone-neutral" title="Admins dürfen immer alle Werkzeuge">immer</span></td>
                  {p.data!.roles.map((r) => {
                    const k = `${t.id}|${r}`;
                    return <td key={r}><input type="checkbox" className="switch" aria-label={`${t.name}: ${ROLE_LABEL[r]}`} checked={sel.has(k)} onChange={() => toggle(k)} /></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="body-s muted mb-0">Standard ist „nicht freigegeben“. Beim CSV-Ersteller sehen andere Rollen die festen Felder nicht und können sie nicht ändern – sie können nur Dateien erzeugen. Jede Änderung steht im Protokoll. <em>Besprechungen</em> und <em>Anwesenheit &amp; Vertretung</em> werden unter Einstellungen → Rollen freigegeben (Lesen oder Bearbeiten).</p>
    </Dialog>
  );
}

export default function Tools() {
  const { tool } = useParams();
  const { me } = useAuth();
  const access = useApi(() => api.get<{ role: string; tools: string[] }>('/api/tools/access'), []);
  const [perm, setPerm] = useState(false);
  if (!access.data) return <><PageHead title="Werkzeuge" /><ErrorBanner error={access.error} />{access.loading ? <ListSkeleton rows={3} /> : null}</>;
  const allowed = TOOLS.filter((x) => access.data!.tools.includes(x.id));
  const pageTools = PAGE_TOOLS.filter((x) => pageLevel(me, x.page));
  const t = allowed.find((x) => x.id === tool);
  if (tool && !t) return <EmptyState icon="search" title="Werkzeug nicht gefunden oder nicht freigegeben"><Link className="btn tonal" to="/werkzeuge">Alle Werkzeuge</Link></EmptyState>;
  if (t) {
    const C = t.comp;
    return (
      <>
        <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / {t.name}</nav>
        <PageHead title={t.name} />
        <Suspense fallback={<PageLoader />}><C /></Suspense>
      </>
    );
  }
  return (
    <>
      <PageHead title="Werkzeuge" sub={me.role === 'admin' ? 'Helfer für den Admin-Alltag' : 'Für Ihre Rolle freigegebene Werkzeuge'}>
        {me.role === 'admin' ? <button className="btn tonal" onClick={() => setPerm(true)}><Icon name="shield_lock" size={20} /> Berechtigungen</button> : null}
      </PageHead>
      {allowed.length === 0 && pageTools.length === 0 ? <EmptyState icon="apps" title="Noch keine Werkzeuge freigegeben"><p className="muted">Eine Admin-Person kann unter Werkzeuge → Berechtigungen Werkzeuge für Ihre Rolle freigeben.</p></EmptyState> : null}
      <div className="grid cols-3">
        {pageTools.map((x) => (
          <Link key={x.page} to={x.to} className="card outlined interactive category-tile tool-tile">
            <span className={`tile-icon ${x.tone}`}><Icon name={x.icon} size={28} /></span>
            <div className="stack gap-xs">
              <span className="title-l">{x.name}</span>
              <p className="body-m muted">{x.desc}</p>
            </div>
          </Link>
        ))}
        {allowed.map((x) => (
          <Link key={x.id} to={`/werkzeuge/${x.id}`} className="card outlined interactive category-tile tool-tile">
            <span className={`tile-icon ${x.tone}`}><Icon name={x.icon} size={28} /></span>
            <div className="stack gap-xs">
              <span className="title-l">{x.name}</span>
              <p className="body-m muted">{x.desc}</p>
            </div>
          </Link>
        ))}
      </div>
      {me.role === 'admin' ? <PermissionsDialog open={perm} onClose={() => setPerm(false)} onSaved={() => { setPerm(false); access.reload(); }} /> : null}
    </>
  );
}
