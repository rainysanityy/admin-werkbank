/**
 * Platzhalter in Schnellbefehlen: {{NAME}} (Großbuchstabe am Anfang, damit Docker-/Go-Vorlagen wie {{.Names}} unberührt bleiben).
 * WERKBANK_URL, WERKBANK_HOST, WERKBANK_NAME, WERKBANK_SHA256 und WERKBANK_CA_SHA256 füllt der Browser selbst, alle anderen werden beim Ausführen abgefragt.
 */
import { api } from '../api/client';

const RE = /\{\{([A-ZÄÖÜ][A-Za-z0-9ÄÖÜäöüß_ -]{0,39})\}\}/g;
export const AUTO_VARS: Record<string, string> = {
  WERKBANK_URL: 'Adresse der Werkbank',
  WERKBANK_HOST: 'Werkbank-Server mit Port',
  WERKBANK_NAME: 'Werkbank-Servername',
  WERKBANK_SHA256: 'SHA-256-Fingerabdruck des Werkbank-Zertifikats',
  WERKBANK_CA_SHA256: 'Prüfsumme der CA-Kette des Werkbank-Zertifikats',
};

/** Alle Platzhalter in der Reihenfolge des ersten Auftretens */
export function placeholders(cmds: string[]): string[] {
  const out: string[] = [];
  for (const c of cmds) for (const m of c.matchAll(RE)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

export const fillVars = (cmd: string, values: Record<string, string>): string =>
  cmd.replace(RE, (all, name: string) => (values[name] !== undefined && values[name] !== '' ? values[name]! : all));

/** Eingabe für einen Platzhalter: eine Zeile, keine Steuerzeichen */
export const cleanVar = (v: string) => v.replace(/[\u0000-\u001F\u007F]/g, '').trim();

/** Werte, die der Browser kennt; der Fingerabdruck nur, wenn er gebraucht wird (eine Anfrage) */
export async function autoValues(names: string[]): Promise<Record<string, string>> {
  const loc = window.location;
  const v: Record<string, string> = {};
  if (names.includes('WERKBANK_URL')) v.WERKBANK_URL = loc.origin;
  if (names.includes('WERKBANK_HOST')) v.WERKBANK_HOST = `${loc.hostname}:${loc.port || (loc.protocol === 'http:' ? '80' : '443')}`;
  if (names.includes('WERKBANK_NAME')) v.WERKBANK_NAME = loc.hostname;
  if (names.includes('WERKBANK_SHA256') || names.includes('WERKBANK_CA_SHA256')) {
    try {
      const tls = await api.get<{ active: { fingerprint256?: string } | null; caChain?: { sha256: string } | null }>('/api/patches/tls');
      if (names.includes('WERKBANK_SHA256') && tls.active?.fingerprint256) v.WERKBANK_SHA256 = tls.active.fingerprint256.toUpperCase();
      if (names.includes('WERKBANK_CA_SHA256') && tls.caChain?.sha256) v.WERKBANK_CA_SHA256 = tls.caChain.sha256.toLowerCase();
    } catch { /* bleibt offen und wird abgefragt */ }
  }
  return v;
}
