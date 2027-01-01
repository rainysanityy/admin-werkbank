import { useState } from 'react';
import { api } from '../api/client';
import type { AuditEntry, ChainCheck } from '../api/types';
import { Icon } from '../components/Icon';
import { ErrorBanner, ListSkeleton, PageHead, Pagination, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDateTime, fmtRelative } from '../util/format';
import { useSitesOn } from '../components/sites';

export const ACTION_LABEL: Record<string, string> = {
  'monitor.create': 'Monitor angelegt', 'monitor.update': 'Monitor geändert', 'monitor.delete': 'Monitor gelöscht',
  'host.create': 'Server angelegt', 'host.update': 'Server geändert', 'host.delete': 'Server gelöscht', 'host.export': 'Server-Liste exportiert',
  'subnet.create': 'Netz angelegt', 'subnet.update': 'Netz geändert', 'subnet.delete': 'Netz gelöscht',
  'vault.create': 'Vault-Eintrag angelegt', 'vault.reveal': 'Geheimnis angezeigt', 'vault.update': 'Vault-Eintrag geändert',
  'vault.delete': 'Vault-Eintrag gelöscht', 'vault.download': 'Zertifikat heruntergeladen',
  'vault.transfer.create': 'An Dienststelle übergeben', 'vault.transfer.accept': 'Übergabe angenommen', 'vault.transfer.decline': 'Übergabe abgelehnt',
  'vault.transfer.revoke': 'Übergabe zurückgezogen', 'vault.transfer.expire': 'Übergabe abgelaufen',
  'site.create': 'Dienststelle angelegt', 'site.update': 'Dienststelle geändert', 'site.sync': 'Dienststellen aus dem Portal übernommen', 'site.view': 'Sicht auf andere Dienststellen geändert', 'site.view.sync': 'Sicht auf Dienststellen aus dem Portal übernommen',
  'site.admin.add': 'Admin einer Dienststelle zugeordnet', 'site.admin.remove': 'Admin von einer Dienststelle entfernt', 'site.admin.first': 'Dienststellen erstmals zugeordnet',
  'site.person': 'Dienststellen einer Person geändert', 'site.member.add': 'Person einer Dienststelle zugeordnet', 'site.member.remove': 'Person von einer Dienststelle entfernt', 'stock.relocate': 'Lager: an andere Dienststelle umgelagert',
  'tool.csv.export': 'CSV erstellt', 'tool.csv.import': 'Adressliste importiert', 'tool.csv.settings': 'CSV-Felder geändert',
  'role.infrastructure': 'Bastion-Rechte je Rolle geändert', 'user.access': 'Werkbank-Zugang geändert', 'user.bastion_grant': 'Zugang über vCenter-Bastion vergeben', 'user.bastion_revoke': 'Zugang über vCenter-Bastion entzogen', 'user.password_reset': 'Kennwort zurückgesetzt', 'user.otp_reset': '2FA zurückgesetzt',
  'user.enable': 'Konto entsperrt', 'user.disable': 'Konto gesperrt', 'user.logout': 'Sitzungen beendet',
  'share.create': 'Zertifikat bereitgestellt', 'share.revoke': 'Freigabe zurückgezogen', 'share.open': 'Freigabe abgerufen',
  'admin.tls.install': 'TLS-Zertifikat hochgeladen', 'admin.tls.remove': 'Hochgeladenes TLS-Zertifikat entfernt',
  'task.recurrence.create': 'Wiederkehrende Aufgabe angelegt', 'task.recurrence.update': 'Wiederkehrende Aufgabe geändert', 'task.recurrence.delete': 'Wiederkehrende Aufgabe gelöscht',
  'task.recurrence.run': 'Aufgabe aus Wiederholung angelegt', 'task.recurrence.skip': 'Wiederholung übersprungen (Aufgabe noch offen)',
  'doc.review': 'Doku-Überprüfung bestätigt', 'home.role_layout': 'Startseite einer Rolle festgelegt',
  'task.create': 'Aufgabe angelegt', 'task.update': 'Aufgabe geändert', 'task.move': 'Aufgabe verschoben', 'task.delete': 'Aufgabe gelöscht',
  'task.comment': 'Aufgabe kommentiert', 'task.checklist.add': 'Checkliste ergänzt', 'task.checklist.update': 'Checkliste abgehakt', 'task.checklist.delete': 'Checklistenpunkt entfernt',
  'stock.article.create': 'Lagerartikel angelegt', 'stock.article.update': 'Lagerartikel geändert', 'stock.article.delete': 'Lagerartikel gelöscht',
  'stock.device.create': 'Gerät erfasst', 'stock.device.update': 'Gerät geändert', 'stock.integration.out': 'Ausgabe per Ticket (Portal)',
  'stock.handover.view': 'Übernahmeprotokoll angesehen', 'stock.book.in': 'Lager: Eingang', 'stock.book.out': 'Lager: Ausgabe', 'stock.book.correct': 'Lager: Korrektur',
  'stock.device.out': 'Gerät ausgegeben', 'stock.device.return': 'Gerät zurückgenommen', 'stock.device.repair': 'Gerät in Reparatur', 'stock.device.retire': 'Gerät ausgesondert',
  'cert.deploy.assign': 'Zertifikat zum Ausrollen gewählt', 'cert.deploy.unassign': 'Ausrollen beendet', 'cert.deploy.fetch': 'Zertifikat abgeholt (Portal)',
  'vault.lock': 'Vault gesperrt', 'vault.totp.reset': 'Vault-TOTP zurückgesetzt',
  'vault.unseal.share': 'Vault: Schlüsselteil eingegeben', 'vault.unseal': 'Vault nach Neustart entsperrt', 'vault.unseal.reset': 'Vault: Entsperrvorgang verworfen', 'vault.seal': 'Vault versiegelt (OpenBao)', 'vault.totp.confirm': 'Vault-Code zur Bestätigung', 'vault.sealright.start': 'Recht zum Versiegeln: Einrichtung begonnen', 'vault.sealright.share': 'Recht zum Versiegeln: Schlüsselteil eingegeben', 'vault.sealright.cancel': 'Recht zum Versiegeln: Vorgang verworfen', 'vault.sealright.granted': 'Recht zum Versiegeln eingerichtet',
  'user.create': 'Konto angelegt', 'user.delete': 'Konto gelöscht', 'offboarding.create': 'Offboarding gestartet', 'offboarding.update': 'Offboarding geändert', 'offboarding.transfer': 'Offboarding: an Nachfolge übertragen', 'offboarding.close': 'Offboarding abgeschlossen', 'offboarding.cancel': 'Offboarding abgebrochen', 'offboarding.reopen': 'Offboarding wieder geöffnet', 'offboarding.delete': 'Offboarding gelöscht', 'offboarding.template': 'Offboarding-Vorlage geändert', 'onboarding.create': 'Onboarding gestartet', 'onboarding.update': 'Onboarding geändert', 'onboarding.delete': 'Onboarding gelöscht', 'onboarding.template': 'Onboarding-Vorlage geändert', 'audit.verify': 'Hashkette geprüft', 'audit.export': 'Protokoll exportiert',
  'honeytoken.hit': 'Honeypot-Treffer', 'honeytoken.create': 'Honeypot ausgelegt', 'honeytoken.update': 'Honeypot geändert', 'honeytoken.delete': 'Honeypot entfernt',
  'honeytoken.ack': 'Honeypot-Treffer bewertet', 'honeytoken.reopen': 'Honeypot-Treffer wieder geöffnet', 'honeytoken.settings': 'Honeypot-Einstellungen geändert',
  'honeytoken.exception_create': 'Honeypot-Ausnahme angelegt', 'honeytoken.exception_delete': 'Honeypot-Ausnahme entfernt',
  'logserver.connect': 'Log-Server verbunden', 'logserver.disconnect': 'Verbindung zum Log-Server entfernt', 'logserver.open': 'Log-Server geöffnet (Zustand, Server, Siegelkette)', 'logserver.search': 'Log-Server durchsucht', 'logserver.context': 'Log-Server: Umfeld einer Meldung angesehen', 'logserver.export': 'Log-Server: Treffer exportiert',
  'auth.denied': 'Zugriff verweigert', 'system.retention': 'Aufbewahrung angewendet',
};

const AREAS = [
  { value: '', label: 'Alle Bereiche' }, { value: 'monitor', label: 'Uptime' }, { value: 'host', label: 'Server' }, { value: 'subnet', label: 'Netze' },
  { value: 'vault', label: 'Vault' }, { value: 'site', label: 'Dienststellen' }, { value: 'tool', label: 'Werkzeuge' }, { value: 'stock', label: 'Lager' }, { value: 'user', label: 'Nutzer & Anmeldung' },
  { value: 'task', label: 'Aufgaben' }, { value: 'onboarding', label: 'Onboarding intern' }, { value: 'offboarding', label: 'Offboarding' }, { value: 'meeting', label: 'Besprechungen' }, { value: 'team_calendar', label: 'Anwesenheit' }, { value: 'logserver', label: 'Log-Server' }, { value: 'system', label: 'System & Protokoll' },
];

const short = (h?: string | null) => (h ? `${h.slice(0, 8)}…${h.slice(-4)}` : '–');

/** Prüfung der Hashkette: rechnet jeden Eintrag nach, folgt den Verweisen und prüft die signierten Checkpoints. */
function ChainPanel({ onChecked }: { onChecked: () => void }) {
  const [res, setRes] = useState<ChainCheck | null>(null);
  const { busy, error, save } = useSaver();
  const snack = useSnackbar();
  const verify = async () => {
    await save(async () => { setRes(await api.post<ChainCheck>('/api/audit/verify')); }, 'Prüfung abgeschlossen');
    onChecked();
  };
  const exportFile = async () => {
    await api.download('/api/audit/export', undefined, 'werkbank-protokoll.jsonl');
    snack('Export heruntergeladen – prüfbar mit scripts/verify-audit.mjs');
    onChecked();
  };
  const tone = !res ? '' : res.ok ? 'chain-ok' : 'chain-bad';
  return (
    <section className={`card outlined chain-panel ${tone}`} aria-live="polite">
      <div className="chain-head">
        <Icon name={!res ? 'chain' : res.ok ? 'shield_check' : 'shield_x'} size={28} />
        <div className="stack gap-xs grow">
          <h2 className="title-m mt-0 mb-0">{!res ? 'Hashkette' : res.ok ? 'Hashkette intakt' : 'Hashkette NICHT intakt'}</h2>
          <p className="body-s muted mt-0 mb-0">
            {!res ? 'Jeder Eintrag enthält den SHA-256-Hash seines Vorgängers. Eine Änderung, Lücke oder ein abgeschnittenes Ende fällt bei der Prüfung auf.'
              : <>{res.entries.toLocaleString('de-DE')} Einträge nachgerechnet{res.start === 'aufbewahrung' ? ' (Anfang nach Aufbewahrungsfrist verankert)' : ''} · {fmtDateTime(res.checkedAt)} · {res.durationMs} ms</>}
          </p>
        </div>
        <div className="row nowrap">
          <button className="btn tonal" onClick={() => void verify()} disabled={busy}><Icon name="fingerprint" size={20} /> {busy ? 'Prüfe …' : 'Kette prüfen'}</button>
          <button className="btn text" onClick={() => void exportFile()}><Icon name="download" size={20} /> Exportieren</button>
        </div>
      </div>
      <ErrorBanner error={error} />
      {res ? (
        <dl className="chain-facts">
          <div><dt>Kopf der Kette</dt><dd className="mono">{res.head ? <>#{res.head.id} · <span title={res.head.hash}>{short(res.head.hash)}</span></> : '–'}</dd></div>
          <div><dt>Signierte Checkpoints</dt><dd>{res.checkpoints.keyLoaded ? `${res.checkpoints.verified} von ${res.checkpoints.total} gültig` : 'Schlüssel fehlt – nur Hashkette geprüft'}
            {res.checkpoints.last ? <span className="muted"> · letzter {fmtRelative(res.checkpoints.last.at)}</span> : null}</dd></div>
          <div><dt>Format</dt><dd>{res.v2.toLocaleString('de-DE')} × v2 (alle Felder){res.v1 ? `, ${res.v1.toLocaleString('de-DE')} × v1` : ''}</dd></div>
          <div><dt>Neuer Checkpoint</dt><dd className="mono">{res.checkpoint ? <span title={res.checkpoint.hash}>#{res.checkpoint.id} · {short(res.checkpoint.hash)}</span> : res.ok ? 'unverändert' : 'nicht gesetzt (Kette gebrochen)'}</dd></div>
        </dl>
      ) : null}
      {res && !res.ok ? (
        <ul className="chain-problems">
          {res.problems.map((p, i) => <li key={i}><span className="chip status tone-error">{({ inhalt: 'geändert', luecke: 'Lücke', gabel: 'eingeschoben', kopf: 'Ende', checkpoint: 'Checkpoint' } as const)[p.kind]}</span> {p.text}</li>)}
        </ul>
      ) : null}
    </section>
  );
}

export default function AuditLog({ embedded = false }: { embedded?: boolean }) {
  const sitesOn = useSitesOn();
  const [page, setPage] = useState(1);
  const [area, setArea] = useState('');
  const { data, error, loading, reload } = useApi(() => api.get<{ items: AuditEntry[]; total: number; limited?: boolean }>('/api/audit', { page, pageSize: 50, entity: area }), [page, area]);
  return (
    <>
      {embedded ? <p className="body-m muted mt-0">Wer hat wann was geändert oder eingesehen. Einträge sind unveränderlich und hash-verkettet.</p>
        : <PageHead title="Protokoll" sub="Wer hat wann was geändert oder eingesehen. Einträge sind unveränderlich und hash-verkettet." />}
      {data?.limited ? <div className="banner tone-info"><Icon name="info" /><div>{sitesOn ? 'Sie sehen Ihre eigenen Aktionen und die Einträge Ihrer Dienststelle. Das ganze Protokoll und den Export hat die Haupt-Dienststelle.' : 'Vorgänge zu Vault-Einträgen, die Sie nicht sehen dürfen, sind ausgeblendet. Den Export haben nur Admins ohne diese Einschränkung.'}</div></div>
        : data ? <ChainPanel onChecked={() => { if (page === 1) reload(); }} /> : null}
      <div className="wb-toolbar">
        <select className="select" value={area} onChange={(e) => { setArea(e.target.value); setPage(1); }} aria-label="Bereich">
          {AREAS.filter((a) => sitesOn || a.value !== 'site').map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Zeit</th><th>Person</th><th>Aktion</th><th>Objekt</th><th>Details</th><th>Hash</th></tr></thead>
            <tbody>
              {data.items.map((e) => (
                <tr key={e.id}>
                  <td className="mono">{fmtDateTime(e.ts)}</td>
                  <td>{e.actor_name ?? 'System'}</td>
                  <td><span className={`chip ${e.outcome === 'success' ? (e.action === 'vault.reveal' ? 'tone-warning' : 'tone-neutral') : 'tone-error'}`}>{ACTION_LABEL[e.action] ?? e.action}</span></td>
                  <td className="mono body-s">{String(e.details['name'] ?? e.details['hostname'] ?? (e.details['number'] !== undefined ? `#${String(e.details['number'])}` : undefined) ?? e.details['cidr'] ?? e.entity_id ?? '–')}</td>
                  <td className="body-s muted">{Object.entries(e.details).filter(([k]) => !['name', 'hostname', 'site_id'].includes(k)).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</td>
                  <td className="mono body-s muted chain-cell" title={e.row_hash ? `#${e.id}\nHash: ${e.row_hash}\nVorgänger: ${e.prev_hash ?? '–'}` : undefined}>{e.row_hash ? e.row_hash.slice(0, 8) : '–'}</td>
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
