/**
 * Verschlüsselung der Tresor-Einträge – zwei Wege:
 *  - OpenBao (empfohlen): Transit-Engine mit abgeleiteten Schlüsseln (derived, Kontext = Eintrags-ID).
 *    Der Schlüssel verlässt OpenBao nie; jede Ver-/Entschlüsselung steht zusätzlich im Audit-Log von OpenBao.
 *    Ist OpenBao versiegelt (nach Neustart), sind Anzeigen und Anlegen gesperrt, bis entsperrt wird.
 *  - Lokale Schlüsseldatei (AES-256-GCM, vault.ts): Rückfallebene ohne OpenBao und zum Lesen älterer Einträge.
 * Neue Einträge gehen an OpenBao, sobald es eingerichtet ist.
 */
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { HttpError } from './util.js';
import { seal as localSeal, unseal as localUnseal, type Sealed, type VaultKeys } from './vault.js';

export interface VaultStatus { backend: 'openbao' | 'local' | 'none'; ready: boolean; sealed?: boolean; message: string }

export interface VaultCrypto {
  status(): Promise<VaultStatus>;
  seal(itemId: string, secret: Record<string, string>): Promise<Sealed>;
  unseal(itemId: string, s: Sealed): Promise<Record<string, string>>;
}

export interface BaoOptions { addr: string; ca: string | null; roleId: string; secretId: string; mount: string; key: string }

const EMPTY = Buffer.alloc(0);
const BAO_PREFIX = 'bao:';

function readOpt(file: string | undefined): string {
  if (!file) return '';
  try { return readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

export function baoOptionsFromEnv(env: { BAO_ADDR?: string; BAO_CA_FILE?: string; BAO_ROLE_ID_FILE?: string; BAO_SECRET_ID_FILE?: string; BAO_TRANSIT_MOUNT: string; BAO_TRANSIT_KEY: string }): BaoOptions | null {
  const roleId = readOpt(env.BAO_ROLE_ID_FILE);
  const secretId = readOpt(env.BAO_SECRET_ID_FILE);
  if (!env.BAO_ADDR || !roleId || !secretId) return null; // noch nicht eingerichtet (scripts/openbao-init.sh)
  return { addr: env.BAO_ADDR.replace(/\/$/, ''), ca: readOpt(env.BAO_CA_FILE) || null, roleId, secretId, mount: env.BAO_TRANSIT_MOUNT, key: env.BAO_TRANSIT_KEY };
}

/** Minimaler OpenBao-Client (HTTP-API, ohne Fremdbibliothek). */
export class BaoClient {
  private token: string | null = null;
  private tokenExpires = 0;
  constructor(private readonly o: BaoOptions) {}

  request<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<{ status: number; data: T }> {
    const url = new URL(`${this.o.addr}/v1/${path}`);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = https.request(url, {
        method, timeout: 5000, ca: this.o.ca ?? undefined, agent: false,
        headers: { ...(token ? { 'X-Vault-Token': token } : {}), ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data: T;
          try { data = (text ? JSON.parse(text) : {}) as T; } catch { data = {} as T; }
          resolve({ status: res.statusCode ?? 0, data });
        });
      });
      req.on('timeout', () => req.destroy(new Error('OpenBao antwortet nicht')));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async health(): Promise<{ initialized: boolean; sealed: boolean } | null> {
    try {
      const r = await this.request<{ initialized: boolean; sealed: boolean }>('GET', 'sys/health?sealedcode=200&uninitcode=200&standbyok=true');
      return r.status === 200 ? r.data : null;
    } catch { return null; }
  }

  private async login(): Promise<string> {
    if (this.token && Date.now() < this.tokenExpires - 60_000) return this.token;
    const r = await this.request<{ auth?: { client_token: string; lease_duration: number } }>('POST', 'auth/approle/login', { role_id: this.o.roleId, secret_id: this.o.secretId });
    if (r.status === 503) throw new HttpError(503, 'Der Tresor ist versiegelt. Bitte OpenBao entsperren (scripts/openbao-unseal.sh).', 'vault_sealed');
    if (r.status !== 200 || !r.data.auth) throw new HttpError(503, 'Anmeldung der Werkbank an OpenBao fehlgeschlagen', 'vault_auth');
    this.token = r.data.auth.client_token;
    this.tokenExpires = Date.now() + r.data.auth.lease_duration * 1000;
    return this.token;
  }

  async transit<T>(op: 'encrypt' | 'decrypt', body: Record<string, string>): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.login();
      let r: { status: number; data: { data?: T; errors?: string[] } };
      try { r = await this.request('POST', `${this.o.mount}/${op}/${this.o.key}`, body, token); } catch {
        throw new HttpError(503, 'OpenBao ist nicht erreichbar', 'vault_unreachable');
      }
      if (r.status === 200 && r.data.data) return r.data.data;
      if (r.status === 403 && attempt === 0) { this.token = null; continue; } // Token abgelaufen/widerrufen
      if (r.status === 503) throw new HttpError(503, 'Der Tresor ist versiegelt. Bitte OpenBao entsperren (scripts/openbao-unseal.sh).', 'vault_sealed');
      throw new HttpError(502, `OpenBao: ${op === 'encrypt' ? 'Verschlüsseln' : 'Entschlüsseln'} fehlgeschlagen`, 'vault_transit');
    }
    throw new HttpError(503, 'Anmeldung der Werkbank an OpenBao fehlgeschlagen', 'vault_auth');
  }
}

export function createVaultCrypto(bao: BaoOptions | null, local: VaultKeys | null, client: BaoClient | null = bao ? new BaoClient(bao) : null): VaultCrypto {
  const ctx = (id: string) => Buffer.from(`werkbank-vault:${id}`).toString('base64');
  return {
    async status() {
      if (client) {
        const h = await client.health();
        if (!h) return { backend: 'openbao', ready: false, message: 'OpenBao ist nicht erreichbar.' };
        if (!h.initialized) return { backend: 'openbao', ready: false, message: 'OpenBao ist noch nicht initialisiert (scripts/openbao-init.sh).' };
        if (h.sealed) return { backend: 'openbao', ready: false, sealed: true, message: 'Der Tresor ist versiegelt. Zum Entsperren werden Schlüsselteile mehrerer Admins benötigt (scripts/openbao-unseal.sh).' };
        return { backend: 'openbao', ready: true, sealed: false, message: 'Verschlüsselung über OpenBao (Transit), Schlüssel verlässt OpenBao nicht.' };
      }
      if (local) return { backend: 'local', ready: true, message: 'Verschlüsselung mit lokaler Schlüsseldatei (AES-256-GCM). Empfohlen: OpenBao einrichten.' };
      return { backend: 'none', ready: false, message: 'Der Tresor ist nicht eingerichtet.' };
    },
    async seal(itemId, secret) {
      if (client) {
        const d = await client.transit<{ ciphertext: string }>('encrypt', { plaintext: Buffer.from(JSON.stringify(secret)).toString('base64'), context: ctx(itemId) });
        return { keyId: `${BAO_PREFIX}${bao!.key}`, iv: EMPTY, tag: EMPTY, data: Buffer.from(d.ciphertext, 'utf8') };
      }
      if (local) return localSeal(local, itemId, secret);
      throw new HttpError(503, 'Der Tresor ist nicht eingerichtet.', 'vault_disabled');
    },
    async unseal(itemId, s) {
      if (s.keyId.startsWith(BAO_PREFIX)) {
        if (!client) throw new HttpError(503, 'Eintrag liegt in OpenBao, OpenBao ist aber nicht eingerichtet.', 'vault_disabled');
        const d = await client.transit<{ plaintext: string }>('decrypt', { ciphertext: s.data.toString('utf8'), context: ctx(itemId) });
        return JSON.parse(Buffer.from(d.plaintext, 'base64').toString('utf8')) as Record<string, string>;
      }
      if (!local) throw new HttpError(503, 'Für diesen Eintrag fehlt die lokale Schlüsseldatei.', 'vault_disabled');
      return localUnseal(local, itemId, s);
    },
  };
}
