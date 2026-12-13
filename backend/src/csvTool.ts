/** Logik des CSV-Erstellers (ohne DB), getrennt testbar. */
export interface CsvSettings { fields: string[]; delimiter: ';'; lineEnding: 'crlf' | 'lf' }

export const DEFAULT_CSV_SETTINGS: CsvSettings = { fields: [], delimiter: ';', lineEnding: 'crlf' };

/** Eine Zeile je Adresse: "email;feld1;feld2;…" – keine Kopfzeile, wie das bisherige Skript. */
export function buildCsv(emails: string[], s: CsvSettings): string {
  const eol = s.lineEnding === 'lf' ? '\n' : '\r\n';
  return emails.map((e) => [e, ...s.fields].join(s.delimiter)).join(eol) + (emails.length ? eol : '');
}

/** Dateiname wie Get-Date -UFormat "%Y%m%d-%H%M%S" (lokale Zeit des Servers). */
export function csvFileName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.csv`;
}

/**
 * Adressliste im Format der bisherigen OBK-Adressen.csv lesen: Semikolon, Kopfzeile mit "Name" und "Email"
 * (Groß-/Kleinschreibung egal, auch "E-Mail"/"Mail"). Gibt gültige Zeilen und die Zahl übersprungener Zeilen zurück.
 */
export function parseAddressCsv(raw: string): { rows: { name: string; email: string }[]; skipped: number } {
  const text = raw.replace(/^﻿/, '');
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return { rows: [], skipped: 0 };
  const split = (l: string) => l.split(';').map((c) => c.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"'));
  const head = split(lines[0]!).map((h) => h.toLowerCase());
  const nameIdx = head.findIndex((h) => h === 'name');
  const mailIdx = head.findIndex((h) => ['email', 'e-mail', 'mail', 'emailadresse', 'e-mail-adresse'].includes(h));
  if (nameIdx < 0 || mailIdx < 0) throw new Error('Kopfzeile mit den Spalten „Name“ und „Email“ fehlt');
  const rows: { name: string; email: string }[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const l of lines.slice(1)) {
    const c = split(l);
    const name = (c[nameIdx] ?? '').slice(0, 200);
    const email = (c[mailIdx] ?? '').toLowerCase();
    if (!name || !/^[^@\s;]+@[^@\s;]+\.[^@\s;]+$/.test(email) || email.length > 254 || seen.has(email)) { skipped++; continue; }
    seen.add(email);
    rows.push({ name, email });
  }
  return { rows, skipped };
}
