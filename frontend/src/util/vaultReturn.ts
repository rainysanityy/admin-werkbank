/**
 * Zurück nach dem Entsperren: Seiten, die den gesperrten Vault brauchen (SSH, RDP, Aufzeichnungen), verlinken auf
 * /vault?zurueck=<Pfad>. Nach dem Entsperren springt der Vault dorthin. Nur Pfade dieser Werkbank (kein offener Redirect).
 */
export const VAULT_BACK_PARAM = 'zurueck';

export const vaultUnlockPath = (back: string) => `/vault?${VAULT_BACK_PARAM}=${encodeURIComponent(back)}`;

// Feste Basis statt location.origin (bei file:// und in abgeschotteten iframes "null")
const BASE = 'http://werkbank.invalid';

/** Nur interne Pfade: beginnt mit genau einem /, keine Steuerzeichen/Backslashes, gleiche Herkunft, nicht wieder /vault */
export function safeBackPath(v: string | null | undefined): string | null {
  if (!v || v.length > 500 || !/^\/(?![/\\])/.test(v) || /[\u0000-\u001F\u007F\\]/.test(v)) return null;
  try {
    const u = new URL(v, BASE);
    if (u.origin !== BASE || u.pathname === '/vault' || u.pathname.startsWith('/vault/')) return null;
    return u.pathname + u.search + u.hash;
  } catch { return null; }
}

/** Lesbarer Name des Ziels für den Hinweis auf dem Sperrbildschirm */
export function backLabel(path: string): string {
  if (path.startsWith('/ssh/mehrere')) return 'SSH auf mehreren Servern';
  if (path.startsWith('/ssh')) return 'SSH';
  if (path.startsWith('/rdp')) return 'Remotedesktop';
  if (path.startsWith('/sicherheit') || path.startsWith('/inventar')) return 'den Sitzungen';
  return 'der vorherigen Seite';
}
