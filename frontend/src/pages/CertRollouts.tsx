import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, ListSkeleton, useApi, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime } from '../util/format';

/* Zertifikate aus dem Tresor selbst ausrollen: Ziele, Status, Verlauf, Erneut ausrollen / Zurückrollen. */

export interface RolloutRow {
  id: string; target: string; vault_item_id: string | null; item_name: string; sha256: string; prev_sha256: string | null;
  kind: 'auto' | 'manual' | 'retry' | 'rollback'; status: 'running' | 'ok' | 'failed' | 'rolled_back' | 'waiting';
  message: string; started_by: string; started_at: string; finished_at: string | null; can_rollback: boolean;
}
export interface RolloutTarget {
  name: string; label: string; mode: 'push' | 'pull'; hostname: string | null; address: string | null; problem?: string;
  assignment: { vault_item_id: string; name: string; cert_not_after: string | null; assigned_by: string; assigned_at: string } | null;
  last: RolloutRow | null;
}
export interface RolloutOverview { targets: RolloutTarget[]; history: RolloutRow[] }

export const ROLLOUT_STATUS: Record<RolloutRow['status'], { label: string; tone: string }> = {
  running: { label: 'läuft …', tone: 'tone-info' },
  ok: { label: 'ausgerollt', tone: 'tone-success' },
  failed: { label: 'fehlgeschlagen', tone: 'tone-error' },
  rolled_back: { label: 'zurückgerollt', tone: 'tone-warning' },
  waiting: { label: 'wartet auf Abholung', tone: 'tone-neutral' },
};
const KIND: Record<RolloutRow['kind'], string> = { auto: 'automatisch', manual: 'zugewiesen', retry: 'erneut', rollback: 'Zurückrollen' };

export function RolloutChip({ r }: { r: RolloutRow }) {
  const s = ROLLOUT_STATUS[r.status];
  return <span className={`chip status ${s.tone}`}>{s.label}</span>;
}

/** Pollt, solange ein Vorgang läuft. */
export function usePollWhileRunning(data: RolloutOverview | null, reload: () => void) {
  const running = !!data?.history.some((h) => h.status === 'running');
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(reload, 3000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
}

export function CertRollouts() {
  const snack = useSnackbar();
  const ov = useApi(() => api.get<RolloutOverview>('/api/admin/cert-rollouts'), []);
  const [confirm, setConfirm] = useState<{ t: RolloutTarget; what: 'retry' | 'rollback' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [check, setCheck] = useState<{ step: string; ok: boolean; detail: string }[] | null>(null);
  const [checking, setChecking] = useState(false);
  usePollWhileRunning(ov.data, ov.reload);
  const runCheck = async () => {
    setChecking(true); setCheck(null);
    try { setCheck((await api.post<{ steps: { step: string; ok: boolean; detail: string }[] }>('/api/admin/cert-rollouts/portal/check', {})).steps); }
    catch (e) { setCheck([{ step: 'Prüfung', ok: false, detail: (e as Error).message }]); } finally { setChecking(false); }
  };

  if (ov.loading && !ov.data) return <ListSkeleton rows={2} />;
  const data = ov.data;
  const prevOf = (t: RolloutTarget) => data?.history.find((h) => h.target === t.name && h.status === 'ok');

  const act = async () => {
    if (!confirm) return;
    setBusy(true); setError(null);
    try {
      await api.post(`/api/vault/deploy/${confirm.t.name}/${confirm.what}`, {});
      snack(confirm.what === 'retry' ? `Wird erneut auf ${confirm.t.label} ausgerollt` : `${confirm.t.label} wird zurückgerollt`);
      setConfirm(null); ov.reload();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <section className="card stack" aria-labelledby="rollout-h">
      <div className="row between wrap">
        <h2 id="rollout-h" className="title-l row"><Icon name="rocket" /> Automatisch ausrollen aus dem Tresor</h2>
        <button className="icon-btn" onClick={ov.reload} aria-label="Aktualisieren" title="Aktualisieren"><Icon name="refresh" /></button>
      </div>
      <p className="body-m muted mt-0">
        Neues TLS-Zertifikat mit privatem Schlüssel in den <Link to="/vault">Tresor (Vault)</Link> laden: Passt es zum Hostnamen eines Ziels und läuft
        länger als das bisherige, rollt die Werkbank es selbst aus, prüft per TLS-Handshake, dass es ankommt, und meldet das Ergebnis
        in der Glocke. Kommt es nicht an, wird automatisch zurückgerollt.
      </p>
      <ErrorBanner error={ov.error} />
      <div className="rollout-targets">
        {data?.targets.map((t) => {
          const prev = prevOf(t);
          return (
            <div key={t.name} className="card filled stack gap-xs rollout-target">
              <div className="row between wrap">
                <strong className="row"><Icon name={t.name === 'werkbank' ? 'tool' : 'server'} size={20} /> {t.label}</strong>
                <span className={`chip ${t.mode === 'push' ? 'tone-primary' : 'tone-neutral'}`}>{t.mode === 'push' ? 'Werkbank liefert' : 'Ziel holt ab'}</span>
              </div>
              <span className="mono body-s">{t.hostname ?? t.name}</span>
              {t.problem ? <div className="banner tone-warning"><Icon name="warning" /><span className="body-s">{t.problem}</span></div> : null}
              {t.assignment
                ? <span className="body-s">Zertifikat: <strong>{t.assignment.name}</strong>{t.assignment.cert_not_after ? <> · gültig bis {fmtDate(t.assignment.cert_not_after)}</> : null}</span>
                : <span className="body-s muted">Noch kein Zertifikat aus dem Tresor zugewiesen.</span>}
              {t.last ? (
                <div className="stack gap-xs">
                  <div className="row wrap"><RolloutChip r={t.last} /><span className="body-s muted">{fmtDateTime(t.last.started_at)} · {KIND[t.last.kind]} · {t.last.started_by}</span></div>
                  {t.last.message ? <span className="body-s">{t.last.message}</span> : null}
                </div>
              ) : null}
              <div className="row wrap">
                <button className="btn outlined" disabled={!t.assignment || t.last?.status === 'running'} onClick={() => setConfirm({ t, what: 'retry' })}>
                  <Icon name="send" size={20} /> Erneut ausrollen</button>
                {t.mode === 'push' ? (
                  <button className="btn text" disabled={!prev?.can_rollback || t.last?.status === 'running'} onClick={() => setConfirm({ t, what: 'rollback' })}
                    title={prev?.can_rollback ? 'Vorheriges Zertifikat aus dem Tresor wieder ausrollen' : 'Kein vorheriges Zertifikat im Tresor'}>
                    <Icon name="undo" size={20} /> Zurückrollen</button>
                ) : null}
                {t.name === 'portal' ? (
                  <button className="btn text" disabled={checking} onClick={() => void runCheck()} title="Anmeldung, Freigabe und TLS zum Portal prüfen, ohne etwas auszurollen">
                    <Icon name="activity" size={20} /> {checking ? 'Prüfe …' : 'Verbindung prüfen'}</button>
                ) : null}
              </div>
              {t.name === 'portal' && check ? (
                <ul className="issues" aria-live="polite">
                  {check.map((c) => <li key={c.step} className={c.ok ? 'tone-success' : 'tone-error'}><Icon name={c.ok ? 'check' : 'close'} size={16} /><span><strong>{c.step}:</strong> {c.detail}</span></li>)}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
      {data && data.history.length ? (
        <details>
          <summary className="body-m">Verlauf ({data.history.length})</summary>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Zeit</th><th>Ziel</th><th>Zertifikat</th><th>Art</th><th>Ergebnis</th><th>Hinweis</th></tr></thead>
              <tbody>
                {data.history.map((h) => (
                  <tr key={h.id}>
                    <td className="nowrap">{fmtDateTime(h.started_at)}</td>
                    <td>{data.targets.find((t) => t.name === h.target)?.label ?? h.target}</td>
                    <td>{h.item_name}<div className="mono body-s muted">{h.sha256.slice(0, 23)}…</div></td>
                    <td>{KIND[h.kind]}<div className="body-s muted">{h.started_by}</div></td>
                    <td><RolloutChip r={h} /></td>
                    <td className="body-s">{h.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}

      <Dialog open={confirm !== null} title={confirm?.what === 'rollback' ? `${confirm.t.label} zurückrollen?` : `Erneut auf ${confirm?.t.label} ausrollen?`}
        onClose={() => setConfirm(null)}
        actions={<><button className="btn text" onClick={() => setConfirm(null)}>Abbrechen</button>
          <button className="btn filled" disabled={busy} onClick={() => void act()}>{confirm?.what === 'rollback' ? 'Zurückrollen' : 'Ausrollen'}</button></>}>
        <ErrorBanner error={error} />
        {confirm?.what === 'rollback'
          ? <p>Das Zertifikat vor dem letzten Ausrollen ({confirm && prevOf(confirm.t)?.prev_sha256 ? <span className="mono body-s">{prevOf(confirm.t)!.prev_sha256!.slice(0, 23)}…</span> : 'aus dem Tresor'}) wird wieder zugewiesen und ausgerollt.</p>
          : <p>„{confirm?.t.assignment?.name}“ wird noch einmal an {confirm?.t.label} geliefert und geprüft.</p>}
        <p className="body-s muted">Dafür muss der Tresor entsperrt sein. Der private Schlüssel verlässt die Werkbank nur verschlüsselt (TLS) zum Ziel.</p>
      </Dialog>
    </section>
  );
}
