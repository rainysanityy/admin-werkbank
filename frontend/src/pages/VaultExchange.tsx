/**
 * Austausch zwischen Dienststellen: Eintrag übergeben (Dialog) und Bereich „Austausch“ mit eingehenden, ausgehenden und
 * abgeschlossenen Übergaben. Bis zur Annahme ist nur sichtbar, was hier steht, nie der Inhalt.
 */
import { useState } from 'react';
import { api } from '../api/client';
import type { TransferStatus, VaultItem, VaultSites, VaultTransfer } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, Segmented, useSaver } from '../components/ui';
import { fmtDateTime, VAULT_KIND_ICON, VAULT_KIND_LABEL } from '../util/format';

const STATUS: Record<TransferStatus, { label: string; tone: string }> = {
  pending: { label: 'Wartet auf Annahme', tone: 'tone-warning' },
  accepted: { label: 'Angenommen', tone: 'tone-success' },
  declined: { label: 'Abgelehnt', tone: 'tone-error' },
  revoked: { label: 'Zurückgezogen', tone: 'tone-neutral' },
  expired: { label: 'Abgelaufen', tone: 'tone-neutral' },
};
const DAYS = [1, 3, 7];

/** SSH-Schlüssel und RDP-Zugänge gehören einer Person und bleiben bei ihr. */
export const canTransfer = (i: VaultItem) => i.kind !== 'ssh' && !i.rdp_only;

export function TransferDialog({ item, sites, onClose }: { item: VaultItem; sites: VaultSites; onClose: (done: boolean) => void }) {
  const targets = sites.targets.filter((s) => s.id !== item.site_id);
  const [to, setTo] = useState(targets.find((s) => s.has_admins)?.id ?? '');
  const [purpose, setPurpose] = useState('');
  const [days, setDays] = useState(3);
  const [remove, setRemove] = useState(false);
  const { busy, error, save } = useSaver();
  const name = targets.find((s) => s.id === to)?.name;
  const submit = () => save(() => api.post(`/api/vault/${item.id}/transfers`, { to_site: to, purpose: purpose.trim(), days, delete_source: remove }),
    `An ${name} übergeben. Du bekommst eine Meldung in der Glocke.`, () => onClose(true));
  return (
    <Dialog open title={`Übergeben: ${item.name}`} onClose={() => onClose(false)}
      actions={<><button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !to || !purpose.trim()} onClick={() => void submit()}><Icon name="send" size={20} /> Übergeben</button></>}>
      <p className="body-m muted mt-0">Die Admins der anderen Dienststelle sehen Name, Art, Zweck und Frist. Den Inhalt bekommen sie erst, wenn sie annehmen. Dann haben sie einen eigenen Eintrag.</p>
      <div className="field"><label htmlFor="tr-to">An Dienststelle <span className="req">*</span></label>
        <select id="tr-to" className="select" value={to} onChange={(e) => setTo(e.target.value)}>
          {!to ? <option value="">– keine Dienststelle mit Admins –</option> : null}
          {targets.map((s) => <option key={s.id} value={s.id} disabled={!s.has_admins}>{s.name}{s.has_admins ? '' : ' (noch keine Admins)'}</option>)}</select></div>
      <div className="field"><label htmlFor="tr-purpose">Zweck <span className="req">*</span></label>
        <input id="tr-purpose" className="input" maxLength={300} value={purpose} autoFocus onChange={(e) => setPurpose(e.target.value)} placeholder="z. B. neuer Webserver am Nebenstandort" />
        <span className="supporting">Steht auch in der Glocke. Bitte keine Geheimnisse eintragen.</span></div>
      <div className="field"><label>Annehmen innerhalb von</label>
        <Segmented label="Frist" value={String(days)} onChange={(v) => setDays(Number(v))} options={DAYS.map((d) => ({ value: String(d), label: d === 1 ? '1 Tag' : `${d} Tagen` }))} /></div>
      <label className="radio-row"><input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />
        <span>Nach der Annahme bei mir löschen<br /><span className="body-s muted">Bleibt erhalten, wenn der Eintrag bis dahin geändert wurde oder noch ausgerollt ist.</span></span></label>
      {item.kind === 'tls' || item.kind === 'smime' ? <div className="banner tone-info"><Icon name="info" /><div className="body-s">Der private Schlüssel geht mit. Ein später erneuertes Zertifikat muss neu übergeben werden.</div></div> : null}
      <ErrorBanner error={error} />
    </Dialog>
  );
}

function DeclineDialog({ t, onClose }: { t: VaultTransfer; onClose: (done: boolean) => void }) {
  const [note, setNote] = useState('');
  const { busy, error, save } = useSaver();
  return (
    <Dialog open title={`Ablehnen: ${t.item_name}`} onClose={() => onClose(false)}
      actions={<><button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy} onClick={() => void save(() => api.post(`/api/vault/transfers/${t.id}/decline`, { note: note.trim() }), 'Abgelehnt', () => onClose(true))}>Ablehnen</button></>}>
      <p className="body-m muted mt-0">Das verschlüsselte Paket wird sofort gelöscht. {t.from_name} behält den Eintrag und bekommt eine Meldung.</p>
      <div className="field"><label htmlFor="tr-note">Grund (optional)</label>
        <input id="tr-note" className="input" maxLength={300} value={note} autoFocus onChange={(e) => setNote(e.target.value)} /></div>
      <ErrorBanner error={error} />
    </Dialog>
  );
}

function TransferRow({ t, children }: { t: VaultTransfer; children?: React.ReactNode }) {
  return (
    <div className="list-item static transfer-row">
      <span className={`avatar ${t.item_kind === 'password' ? 'tone-primary' : t.item_kind === 'note' ? 'tone-neutral' : 'tone-tertiary'}`}><Icon name={VAULT_KIND_ICON[t.item_kind] ?? 'lock'} size={20} /></span>
      <div>
        <div className="body-l"><strong>{t.item_name}</strong></div>
        <div className="meta">
          <span>{VAULT_KIND_LABEL[t.item_kind]}</span>
          <span>{t.from_name} an {t.to_name}</span>
          <span>{t.created_by}, {fmtDateTime(t.created_at)}</span>
          {t.status === 'pending' ? <span>annehmen bis {fmtDateTime(t.expires_at)}</span> : null}
        </div>
        <div className="body-m">{t.purpose}</div>
        {t.status !== 'pending' && t.decided_by ? <div className="body-s muted">{STATUS[t.status].label} von {t.decided_by}, {fmtDateTime(t.decided_at ?? t.created_at)}{t.decide_note ? `: ${t.decide_note}` : ''}</div> : null}
        {t.status === 'accepted' && t.outgoing && t.source_deleted === false ? <div className="body-s muted">Das Original wurde nicht gelöscht, weil es geändert wurde oder noch benutzt wird.</div> : null}
      </div>
      <span className="row">{children ?? <span className={`chip status ${STATUS[t.status].tone}`}>{STATUS[t.status].label}</span>}</span>
    </div>
  );
}

export function ExchangeView({ list, onChanged, onOpenItem }: {
  list: { data: VaultTransfer[] | null; error: unknown; loading: boolean; reload: () => void }; onChanged: () => void; onOpenItem: (id: string) => void;
}) {
  const { save, busy, error } = useSaver();
  const [declining, setDeclining] = useState<VaultTransfer | null>(null);
  const all = list.data ?? [];
  const incoming = all.filter((t) => t.status === 'pending' && t.incoming);
  const outgoing = all.filter((t) => t.status === 'pending' && t.outgoing);
  const done = all.filter((t) => t.status !== 'pending');
  const refresh = () => { list.reload(); onChanged(); };
  const accept = (t: VaultTransfer) => {
    let id = '';
    void save(async () => { id = (await api.post<{ id: string }>(`/api/vault/transfers/${t.id}/accept`)).id; }, `Angenommen. „${t.item_name}“ liegt jetzt im Vault von ${t.to_name}.`, () => { refresh(); onOpenItem(id); },
      { title: 'Angenommen', sub: `„${t.item_name}“ liegt jetzt im Vault von ${t.to_name}` });
  };
  const revoke = (t: VaultTransfer) => {
    if (!window.confirm(`Übergabe von „${t.item_name}“ an ${t.to_name} zurückziehen?`)) return;
    void save(() => api.post(`/api/vault/transfers/${t.id}/revoke`), 'Übergabe zurückgezogen', refresh);
  };
  if (list.loading && !list.data) return <ListSkeleton rows={3} />;
  return (
    <div className="stack">
      <ErrorBanner error={list.error ?? error} />
      {list.data && !all.length ? <EmptyState icon="arrows_exchange" title="Noch keine Übergaben">Einen Vault-Eintrag öffnen und „An Dienststelle übergeben“ wählen.</EmptyState> : null}
      {incoming.length ? <section className="stack gap-xs"><h2 className="title-m mb-0">Für deine Dienststelle</h2>
        <div className="list">{incoming.map((t) => (
          <TransferRow key={t.id} t={t}>
            <button className="btn text" disabled={busy} onClick={() => setDeclining(t)}>Ablehnen</button>
            <button className="btn filled" disabled={busy} onClick={() => accept(t)}><Icon name="check" size={20} /> Annehmen</button>
          </TransferRow>))}</div></section> : null}
      {outgoing.length ? <section className="stack gap-xs"><h2 className="title-m mb-0">Von deiner Dienststelle, wartet auf Annahme</h2>
        <div className="list">{outgoing.map((t) => (
          <TransferRow key={t.id} t={t}><button className="btn text" disabled={busy} onClick={() => revoke(t)}><Icon name="close" size={18} /> Zurückziehen</button></TransferRow>))}</div></section> : null}
      {done.length ? <section className="stack gap-xs"><h2 className="title-m mb-0">Abgeschlossen</h2>
        <div className="list">{done.map((t) => <TransferRow key={t.id} t={t} />)}</div></section> : null}
      {declining ? <DeclineDialog t={declining} onClose={(d) => { setDeclining(null); if (d) refresh(); }} /> : null}
    </div>
  );
}
