import { useState } from 'react';
import { api } from '../api/client';
import type { AuditEntry } from '../api/types';
import { ErrorBanner, ListSkeleton, PageHead, Pagination, useApi } from '../components/ui';
import { fmtDateTime } from '../util/format';

export const ACTION_LABEL: Record<string, string> = {
  'monitor.create': 'Monitor angelegt', 'monitor.update': 'Monitor geändert', 'monitor.delete': 'Monitor gelöscht',
  'host.create': 'Server angelegt', 'host.update': 'Server geändert', 'host.delete': 'Server gelöscht', 'host.export': 'Server-Liste exportiert',
  'subnet.create': 'Netz angelegt', 'subnet.update': 'Netz geändert', 'subnet.delete': 'Netz gelöscht',
  'vault.create': 'Tresor-Eintrag angelegt', 'vault.reveal': 'Geheimnis angezeigt', 'vault.update': 'Tresor-Eintrag geändert',
  'vault.delete': 'Tresor-Eintrag gelöscht', 'vault.download': 'Zertifikat heruntergeladen',
  'tool.csv.export': 'CSV erstellt', 'tool.csv.import': 'Adressliste importiert', 'tool.csv.settings': 'CSV-Felder geändert',
  'user.access': 'Werkbank-Zugang geändert', 'user.password_reset': 'Kennwort zurückgesetzt', 'user.otp_reset': '2FA zurückgesetzt',
  'user.enable': 'Konto entsperrt', 'user.disable': 'Konto gesperrt', 'user.logout': 'Sitzungen beendet',
  'share.create': 'Zertifikat bereitgestellt', 'share.revoke': 'Freigabe zurückgezogen', 'share.open': 'Freigabe abgerufen',
  'admin.tls.install': 'TLS-Zertifikat hochgeladen', 'admin.tls.remove': 'Hochgeladenes TLS-Zertifikat entfernt',
  'task.create': 'Aufgabe angelegt', 'task.update': 'Aufgabe geändert', 'task.move': 'Aufgabe verschoben', 'task.delete': 'Aufgabe gelöscht',
  'task.comment': 'Aufgabe kommentiert', 'task.checklist.add': 'Checkliste ergänzt', 'task.checklist.update': 'Checkliste abgehakt', 'task.checklist.delete': 'Checklistenpunkt entfernt',
  'stock.article.create': 'Lagerartikel angelegt', 'stock.article.update': 'Lagerartikel geändert', 'stock.article.delete': 'Lagerartikel gelöscht',
  'stock.device.create': 'Gerät erfasst', 'stock.device.update': 'Gerät geändert', 'stock.integration.out': 'Ausgabe per Ticket (Portal)',
  'stock.book.in': 'Lager: Eingang', 'stock.book.out': 'Lager: Ausgabe', 'stock.book.correct': 'Lager: Korrektur',
  'stock.device.out': 'Gerät ausgegeben', 'stock.device.return': 'Gerät zurückgenommen', 'stock.device.repair': 'Gerät in Reparatur', 'stock.device.retire': 'Gerät ausgesondert',
  'cert.deploy.assign': 'Zertifikat zum Ausrollen gewählt', 'cert.deploy.unassign': 'Ausrollen beendet', 'cert.deploy.fetch': 'Zertifikat abgeholt (Portal)',
  'vault.lock': 'Tresor gesperrt', 'vault.totp.reset': 'Tresor-TOTP zurückgesetzt',
  'auth.denied': 'Zugriff verweigert', 'system.retention': 'Aufbewahrung angewendet',
};

const AREAS = [
  { value: '', label: 'Alle Bereiche' }, { value: 'monitor', label: 'Uptime' }, { value: 'host', label: 'Server' }, { value: 'subnet', label: 'Netze' },
  { value: 'vault', label: 'Tresor' }, { value: 'tool', label: 'Werkzeuge' }, { value: 'stock', label: 'Lager' }, { value: 'user', label: 'Nutzer & Anmeldung' },
];

export default function AuditLog() {
  const [page, setPage] = useState(1);
  const [area, setArea] = useState('');
  const { data, error, loading } = useApi(() => api.get<{ items: AuditEntry[]; total: number }>('/api/audit', { page, pageSize: 50, entity: area }), [page, area]);
  return (
    <>
      <PageHead title="Protokoll" sub="Wer hat wann was geändert oder eingesehen. Einträge sind unveränderlich und hash-verkettet." />
      <div className="row">
        <select className="select" value={area} onChange={(e) => { setArea(e.target.value); setPage(1); }} aria-label="Bereich">
          {AREAS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Zeit</th><th>Person</th><th>Aktion</th><th>Objekt</th><th>Details</th></tr></thead>
            <tbody>
              {data.items.map((e) => (
                <tr key={e.id}>
                  <td className="mono">{fmtDateTime(e.ts)}</td>
                  <td>{e.actor_name ?? 'System'}</td>
                  <td><span className={`chip ${e.outcome === 'success' ? (e.action === 'vault.reveal' ? 'tone-warning' : 'tone-neutral') : 'tone-error'}`}>{ACTION_LABEL[e.action] ?? e.action}</span></td>
                  <td className="mono body-s">{String(e.details['name'] ?? e.details['hostname'] ?? (e.details['number'] !== undefined ? `#${String(e.details['number'])}` : undefined) ?? e.details['cidr'] ?? e.entity_id ?? '–')}</td>
                  <td className="body-s muted">{Object.entries(e.details).filter(([k]) => !['name', 'hostname'].includes(k)).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {data ? <Pagination page={page} pageSize={50} total={data.total} onPage={setPage} /> : null}
    </>
  );
}
