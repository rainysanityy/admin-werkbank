/** Gemeinsames der Honeypot-Ansichten: Bezeichnungen, Bewertung, Zustand je Server. */
import type { HitResult, HoneypotKind, HoneypotServer, HoneytokenHit } from '../../api/types';
import { Icon } from '../../components/Icon';
import { agentAtLeast } from '../../util/agentVersion';

export const KIND: Record<HoneypotKind, { label: string; icon: string; color: 'c1' | 'c2' | 'c3' }> = {
  ssh_user: { label: 'Honeypot-Konto', icon: 'person', color: 'c1' },
  file: { label: 'Honeypot-Datei', icon: 'file_text', color: 'c2' },
  vault: { label: 'Honeypot im Vault', icon: 'key', color: 'c3' },
};
export const KINDS = Object.keys(KIND) as HoneypotKind[];

export const RESULT: Record<HitResult, { label: string; tone: string; hint: string }> = {
  test: { label: 'Eigener Test', tone: 'tone-neutral', hint: 'Selbst oder im Team ausgelöst' },
  harmless: { label: 'Harmlos', tone: 'tone-success', hint: 'Erklärbar, z. B. Backup, Scan, Versehen' },
  incident: { label: 'Vorfall', tone: 'tone-error', hint: 'Echter Angriff oder Missbrauch' },
};

export function HitState({ h }: { h: HoneytokenHit }) {
  if (h.suppressed_by) return <span className="chip tone-neutral" title={h.suppressed_by}><Icon name="user_check" size={16} /> Ausnahme</span>;
  if (!h.acknowledged_at) return <span className="chip tone-error"><Icon name="alarm" size={16} /> offen</span>;
  const r = h.ack_result ? RESULT[h.ack_result] : { label: 'Erledigt', tone: 'tone-neutral' };
  return <span className={`chip ${r.tone}`}><Icon name={h.ack_result === 'incident' ? 'warning' : 'check'} size={16} /> {r.label}</span>;
}

/** Systemaufrufe auf x86-64, die auditd für die Honeypot-Datei meldet */
const SYSCALL: Record<string, string> = {
  '2': 'open, geöffnet', '257': 'openat, geöffnet', '437': 'openat2, geöffnet', '76': 'truncate, geleert', '82': 'rename, umbenannt', '264': 'renameat, umbenannt', '316': 'renameat2, umbenannt',
  '87': 'unlink, gelöscht', '263': 'unlinkat, gelöscht', '90': 'chmod, Rechte geändert', '268': 'fchmodat, Rechte geändert', '92': 'chown, Besitzer geändert', '260': 'fchownat, Besitzer geändert',
  '188': 'setxattr, Attribute geändert', '191': 'getxattr, Attribute gelesen', '192': 'lgetxattr, Attribute gelesen',
};
export const syscallText = (n: string) => (SYSCALL[n] ? `${n} (${SYSCALL[n]})` : n || '–');

const STALE_H = 3;
export interface FileState { key: 'ok' | 'todo' | 'off' | 'none'; label: string; tone: string; hint: string }
/** Meldet dieser Server einen Zugriff auf die Honeypot-Datei? Nur aus dem, was Agent und Härtungsbericht sagen. */
export function fileState(s: HoneypotServer): FileState {
  const todo = (label: string, hint: string, tone = 'tone-warning'): FileState => ({ key: 'todo', label, tone, hint });
  if (s.pkg_manager === 'windows') return { key: 'none', label: 'nur Linux', tone: 'tone-neutral', hint: 'Die Honeypot-Datei gibt es nur auf gehärteten Linux-Servern.' };
  if (!s.agent) return { key: 'none', label: 'kein Agent', tone: 'tone-neutral', hint: 'Ohne Patch-Agent meldet dieser Server nichts.' };
  if (!s.last_seen_at) return todo('Agent meldet nicht', 'Token erzeugt, der Agent hat sich noch nie gemeldet.');
  if (Date.now() - Date.parse(s.last_seen_at) > STALE_H * 3_600_000) return todo('Agent meldet nicht', 'Der Agent meldet sonst stündlich. Treffer kommen erst an, wenn er wieder läuft.', 'tone-error');
  if (!agentAtLeast(s.agent_version, [1, 4])) return todo('Agent zu alt', 'Zugriffe auf die Datei meldet der Agent ab 1.4. Schnellbefehl „Patch-Agent neu laden“ unter SSH.');
  if (!s.report_at) return todo('kein Härtungsbericht', 'Ob die Datei liegt, sagt der Bericht der Härtung (harden.sh).');
  if (!s.file_status) return todo('Härtung zu alt', 'Der Bericht kennt die Honeypot-Datei noch nicht. Härtung aktualisieren.');
  if (s.file_status === 'pass') return { key: 'ok', label: 'aktiv', tone: 'tone-success', hint: s.file_detail ?? '' };
  if (s.file_status === 'warn') return todo('Neustart nötig', s.file_detail ?? '');
  if (s.file_status === 'skip') return { key: 'off', label: 'bewusst aus', tone: 'tone-neutral', hint: 'Auf dem Server abgeschaltet (KOEDER=no).' };
  if (s.file_status === 'na') return { key: 'none', label: 'nicht möglich', tone: 'tone-neutral', hint: s.file_detail ?? '' };
  return todo('fehlt', s.file_detail ?? 'Nicht eingerichtet.', 'tone-error');
}
/** Anmeldeversuche mit Honeypot-Konten kommen aus dem Journal (Linux-Agent ab 1.1) */
export const loginsWatched = (s: HoneypotServer) => s.agent && s.pkg_manager !== 'windows' && agentAtLeast(s.agent_version, [1, 1])
  && !!s.last_seen_at && Date.now() - Date.parse(s.last_seen_at) <= STALE_H * 3_600_000;

/** Ende einer Auswahl „n Tage“ bzw. eines Datums (Tagesende, Ortszeit) als ISO-Zeit; leer = unbegrenzt */
export const endOfDay = (d: string): string | null => (d ? new Date(`${d}T23:59:59`).toISOString() : null);
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
