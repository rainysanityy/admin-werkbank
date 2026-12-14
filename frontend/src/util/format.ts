const dtf = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
const df = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' });
const tf = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const rtf = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' });

export const fmtDateTime = (iso?: string | null) => (iso ? dtf.format(new Date(iso)) : '–');
export const fmtDate = (iso?: string | null) => (iso ? df.format(new Date(iso)) : '–');
export const fmtTime = (iso?: string | null) => (iso ? tf.format(new Date(iso)) : '–');

export function fmtRelative(iso?: string | null): string {
  if (!iso) return '–';
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return df.format(new Date(iso));
}

export function daysUntil(iso?: string | null): number | null {
  if (!iso) return null;
  return Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

export const fmtPct = (v: number | string | null | undefined) =>
  v === null || v === undefined ? '–' : `${Number(v).toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`;

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
}

export const STATUS_LABEL: Record<string, string> = {
  up: 'Online', warn: 'Warnung', down: 'Ausfall', pending: 'Ausstehend', paused: 'Pausiert', maintenance: 'Wartung', maint: 'Wartung',
};
export const STATUS_TONE: Record<string, string> = {
  up: 'tone-success', warn: 'tone-warning', down: 'tone-error', pending: 'tone-neutral', paused: 'tone-neutral', maintenance: 'tone-tertiary', maint: 'tone-tertiary',
};
export const KIND_LABEL: Record<string, string> = { ping: 'Ping', tcp: 'TCP-Port', http: 'HTTP(S)', tls: 'TLS-Zertifikat' };
export const HOST_KIND_LABEL: Record<string, string> = {
  server: 'Server', vm: 'VM', container: 'Container', network: 'Netzwerk', storage: 'Storage', printer: 'Drucker', appliance: 'Appliance', other: 'Sonstiges',
};
export const ENV_LABEL: Record<string, string> = { prod: 'Produktion', test: 'Test', dev: 'Entwicklung', other: 'Sonstige' };
export const VAULT_KIND_LABEL: Record<string, string> = {
  password: 'Kennwort', tls: 'TLS-Zertifikat', smime: 'E-Mail-Zertifikat (S/MIME)', ssh: 'SSH-Schlüssel', note: 'Geheime Notiz',
};
export const VAULT_KIND_ICON: Record<string, string> = { password: 'key', tls: 'certificate', smime: 'mail', ssh: 'lock', note: 'edit' };
