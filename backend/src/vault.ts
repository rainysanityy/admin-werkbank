/**
 * Tresor-Verschlüsselung: AES-256-GCM, Schlüssel liegen außerhalb der Datenbank
 * (Docker-Secret, Datei mit Zeilen "schlüssel-id:base64(32 Byte)"; die erste Zeile ist der aktive Schlüssel,
 * weitere Zeilen sind ältere Schlüssel zum Entschlüsseln nach einer Rotation).
 * Die Datensatz-ID ist als AAD gebunden: ein Chiffrat lässt sich nicht unbemerkt einem anderen Eintrag unterschieben.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface VaultKeys { activeId: string; keys: Map<string, Buffer> }

export function parseVaultKeys(text: string): VaultKeys {
  const keys = new Map<string, Buffer>();
  let activeId = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-z0-9-]{1,32}):([A-Za-z0-9+/=]{40,})$/.exec(line);
    if (!m) throw new Error('Tresor-Schlüsseldatei: ungültige Zeile (Format "id:base64")');
    const key = Buffer.from(m[2]!, 'base64');
    if (key.length !== 32) throw new Error(`Tresor-Schlüssel ${m[1]} muss 32 Byte lang sein`);
    if (keys.has(m[1]!)) throw new Error(`Tresor-Schlüssel ${m[1]} doppelt vorhanden`);
    keys.set(m[1]!, key);
    if (!activeId) activeId = m[1]!;
  }
  if (!activeId) throw new Error('Tresor-Schlüsseldatei enthält keinen Schlüssel');
  return { activeId, keys };
}

export function loadVaultKeys(file: string): VaultKeys | null {
  try {
    return parseVaultKeys(readFileSync(file, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export interface Sealed { keyId: string; iv: Buffer; tag: Buffer; data: Buffer }

export function seal(keys: VaultKeys, itemId: string, secret: Record<string, string>): Sealed {
  const key = keys.keys.get(keys.activeId)!;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(`werkbank-vault:${itemId}`));
  const data = Buffer.concat([c.update(JSON.stringify(secret), 'utf8'), c.final()]);
  return { keyId: keys.activeId, iv, tag: c.getAuthTag(), data };
}

export function unseal(keys: VaultKeys, itemId: string, s: Sealed): Record<string, string> {
  const key = keys.keys.get(s.keyId);
  if (!key) throw new Error(`Tresor-Schlüssel ${s.keyId} ist nicht geladen`);
  const d = createDecipheriv('aes-256-gcm', key, s.iv);
  d.setAAD(Buffer.from(`werkbank-vault:${itemId}`));
  d.setAuthTag(s.tag);
  const plain = Buffer.concat([d.update(s.data), d.final()]).toString('utf8');
  return JSON.parse(plain) as Record<string, string>;
}
