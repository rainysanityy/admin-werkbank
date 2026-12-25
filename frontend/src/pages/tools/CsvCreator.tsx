import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { Icon } from '../../components/Icon';
import { OneSitePicker, SiteRequired, useOneSite } from '../../components/sites';
import { Dialog, ErrorBanner, ListSkeleton, useApi, useSaver, useSnackbar } from '../../components/ui';

interface Address { id: string; name: string; email: string }
interface Settings { fields: string[]; delimiter: string; lineEnding: 'crlf' | 'lf' }
interface Data { addresses: Address[]; settings: Settings; configured: boolean; locked?: boolean; lockedMessage?: string; canEdit?: boolean; canUse?: boolean }

/**
 * Nachbau des PowerShell-Skripts „CSV-Ersteller“: Adressen auswählen, je Adresse eine Zeile
 * „E-Mail;Feld1;Feld2;…“, UTF-8 ohne BOM, Dateiname = Zeitstempel. Die festen Felder sind einstellbar
 * und stehen nicht im Code. Adressliste und Felder gehören zu einer Dienststelle.
 */
export default function CsvCreator() {
  const snack = useSnackbar();
  const { cur } = useOneSite();
  const at = `?site=${cur?.id ?? ''}`;
  const { data, error, loading, reload } = useApi(() => api.get<Data>('/api/tools/csv', { site: cur?.id }), [cur?.id]);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  useEffect(() => { setSel(new Set()); }, [cur?.id]);
  const canUse = data?.canUse !== false;

  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data?.addresses ?? []).filter((a) => !n || a.name.toLowerCase().includes(n) || a.email.toLowerCase().includes(n));
  }, [data, q]);
  const s = data?.settings;
  const preview = (data?.addresses ?? []).filter((a) => sel.has(a.id)).map((a) => [a.email, ...(s?.fields ?? [])].join(s?.delimiter ?? ';'));
  const toggle = (id: string) => setSel((x) => { const y = new Set(x); if (y.has(id)) y.delete(id); else y.add(id); return y; });
  const allVisible = list.length > 0 && list.every((a) => sel.has(a.id));

  const exportCsv = async () => {
    try {
      const d = new Date(), pad = (n: number) => String(n).padStart(2, '0');
      // Name wie beim Skript (JJJJMMTT-HHMMSS.csv); im Betrieb liefert ihn der Server
      const fallback = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.csv`;
      await api.downloadPost(`/api/tools/csv/export${at}`, { ids: [...sel] }, fallback);
      snack(`CSV mit ${sel.size} Zeile${sel.size === 1 ? '' : 'n'} erstellt`);
    } catch (e) { snack((e as Error).message, true); }
  };

  return (
    <SiteRequired>
    <div className="stack">
      <OneSitePicker />
      <div className="row between">
        <p className="body-m muted mt-0">Postfächer auswählen. Je Auswahl entsteht eine Zeile im Format für das Card-Management-Tool, Dateiname ist die aktuelle Uhrzeit.</p>
        <div className="row">
          {canUse ? <button className="btn outlined" onClick={() => setImportOpen(true)}><Icon name="upload" size={20} /> Adressliste importieren</button> : null}
          {data?.canEdit !== false ? <button className="btn outlined" disabled={data?.locked} onClick={() => setSettingsOpen(true)}><Icon name="settings" size={20} /> Felder</button> : null}
        </div>
      </div>
      <ErrorBanner error={error} />
      {data?.locked ? (
        <div className="banner tone-error" role="alert"><Icon name="lock" /><div>Die festen Felder liegen verschlüsselt im Vault. {data.lockedMessage ?? 'Der Vault ist nicht verfügbar.'} Bis dahin ist der Export gesperrt.</div></div>
      ) : data && !data.configured ? (
        <div className="banner tone-warning"><Icon name="warning" /><div>Die festen Felder hinter der E-Mail-Adresse sind noch nicht eingestellt. {data.canEdit !== false ? <>Bitte unter <strong>Felder</strong> hinterlegen.</> : 'Das macht eine Admin-Person dieser Dienststelle.'}</div></div>
      ) : null}
      {loading && !data ? <ListSkeleton /> : null}
      {data ? (
        <div className="split">
          <div className="stack">
            <div className="wb-toolbar">
              <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name oder E-Mail …" aria-label="Adressen filtern" /></div>
              <button className="btn tonal" onClick={() => setSel((x) => { const y = new Set(x); list.forEach((a) => (allVisible ? y.delete(a.id) : y.add(a.id))); return y; })}>
                {allVisible ? 'Sichtbare abwählen' : 'Sichtbare auswählen'}</button>
            </div>
            <div className="pick-list" role="group" aria-label="Adressen">
              {list.map((a) => (
                <label key={a.id}>
                  <input type="checkbox" checked={sel.has(a.id)} onChange={() => toggle(a.id)} />
                  <span><strong>{a.name}</strong></span>
                  <span className="mono body-s muted">{a.email}</span>
                </label>
              ))}
              {list.length === 0 ? <p className="muted body-m">Keine Adressen.</p> : null}
            </div>
            <p className="body-s muted">{data.addresses.length} Adressen · {sel.size} ausgewählt</p>
          </div>
          <aside className="stack">
            <div className="card stack">
              <h2 className="title-m mt-0 mb-0">Vorschau</h2>
              <pre className="code-out wrap">{preview.length ? preview.join('\n') : '– noch nichts ausgewählt –'}</pre>
              <p className="body-s muted mt-0">UTF-8 ohne BOM, Zeilenende {s?.lineEnding === 'lf' ? 'LF' : 'CRLF (Windows)'}, ohne Kopfzeile.</p>
              <div className="row">
                <button className="btn filled" disabled={sel.size === 0 || !data.configured || !canUse} onClick={() => void exportCsv()}><Icon name="download" size={20} /> CSV erstellen</button>
                <button className="btn text" disabled={sel.size === 0} onClick={() => setSel(new Set())}>Auswahl leeren</button>
              </div>
            </div>
          </aside>
        </div>
      ) : null}
      {s ? <SettingsDialog key={cur?.id} at={at} open={settingsOpen} settings={s} onClose={() => setSettingsOpen(false)} onSaved={() => { setSettingsOpen(false); reload(); }} /> : null}
      <ImportDialog at={at} open={importOpen} onClose={() => setImportOpen(false)} onSaved={() => { setImportOpen(false); setSel(new Set()); reload(); }} />
    </div>
    </SiteRequired>
  );
}

function SettingsDialog({ at, open, settings, onClose, onSaved }: { at: string; open: boolean; settings: Settings; onClose: () => void; onSaved: () => void }) {
  const [fields, setFields] = useState(settings.fields.join(';'));
  const [lineEnding, setLineEnding] = useState(settings.lineEnding);
  const { busy, error, save } = useSaver();
  return (
    <Dialog open={open} title="Feste Felder" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy} onClick={() => void save(async () => {
          await api.put(`/api/tools/csv/settings${at}`, { fields: fields.split(';').map((f) => f.trim()), delimiter: ';', lineEnding });
          onSaved();
        }, 'Einstellungen gespeichert')}>Speichern</button></>}>
      <ErrorBanner error={error} />
      <p className="body-m mt-0">Was hinter der E-Mail-Adresse in jeder Zeile steht, mit Semikolon getrennt. Aus dem bisherigen Skript sind das drei Felder (z. B. Profil, Laufzeit und Sperrkennwort).</p>
      <div className="field"><label htmlFor="csv-fields">Felder</label>
        <input id="csv-fields" className="input mono" value={fields} onChange={(e) => setFields(e.target.value)} placeholder="11;30;…" /></div>
      <div className="field"><label htmlFor="csv-le">Zeilenende</label>
        <select id="csv-le" className="select" value={lineEnding} onChange={(e) => setLineEnding(e.target.value as 'crlf' | 'lf')}>
          <option value="crlf">CRLF (Windows, wie bisher)</option><option value="lf">LF (Linux)</option></select></div>
      <p className="body-s muted">Ist eines der Felder ein Kennwort, steht es damit in der Datenbank der Werkbank und in jeder erzeugten CSV. Zugriff haben nur Admins dieser Dienststelle, Änderungen werden protokolliert.</p>
    </Dialog>
  );
}

function ImportDialog({ at, open, onClose, onSaved }: { at: string; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'replace' | 'merge'>('merge');
  const { busy, error, save } = useSaver();
  return (
    <Dialog open={open} title="Adressliste importieren" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !text.trim()} onClick={() => void save(async () => {
          const r = await api.post<{ imported: number; skipped: number }>(`/api/tools/csv/import${at}`, { csv: text, mode });
          setText(''); onSaved();
          return r;
        }, 'Adressliste importiert')}>Importieren</button></>}>
      <ErrorBanner error={error} />
      <p className="body-m mt-0">Die bisherige Adressliste (CSV, Semikolon-getrennt, Spalten <span className="mono">Name</span> und <span className="mono">Email</span>) als Text einfügen (Datei im Editor öffnen, alles markieren, kopieren).</p>
      <textarea className="textarea mono" value={text} onChange={(e) => setText(e.target.value)} placeholder={'Name;Email\nIT-Leitstelle;it-leitstelle@example.org'} />
      <label className="checkbox"><input type="radio" name="mode" checked={mode === 'merge'} onChange={() => setMode('merge')} /> Ergänzen (vorhandene E-Mail-Adressen werden aktualisiert)</label>
      <label className="checkbox"><input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Komplette Liste ersetzen</label>
    </Dialog>
  );
}
