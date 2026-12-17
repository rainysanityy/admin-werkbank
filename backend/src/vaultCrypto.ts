/**
 * Verschlüsselung der Vault-Einträge – zwei Wege:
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

export interface SealStatus { initialized: boolean; sealed: boolean; t: number; n: number; progress: number; nonce: string }

/** Entsperren (Unseal) von OpenBao mit Schlüsselteilen – nur vorhanden, wenn OpenBao eingerichtet ist. */
export interface Unsealer {
  sealStatus(): Promise<SealStatus>;
  /** Gibt einen Schlüsselteil an OpenBao weiter. Der Teil wird nirgends gespeichert oder protokolliert. */
  submitShare(share: string): Promise<SealStatus>;
  reset(): Promise<SealStatus>;
  /** Versiegelt OpenBao sofort (sys/seal). Braucht die Policy werkbank-seal (scripts/openbao-seal-recht.sh). */
  seal(): Promise<void>;
  /** Darf die Werkbank versiegeln? null = nicht prüfbar (versiegelt oder nicht erreichbar) */
  canSeal(): Promise<boolean | null>;
  sealRight: SealRight;
}

/** Stand eines Root-Token-Vorgangs (sys/generate-root) – nur Fortschritt, nie Token oder Einmalschlüssel */
export interface GenRootStatus { started: boolean; nonce: string; progress: number; required: number; complete: boolean }

/**
 * Recht zum Versiegeln (Policy werkbank-seal) über die Oberfläche einrichten:
 * kurzlebiges Root-Token aus Schlüsselteilen erzeugen, Policy setzen, Token sofort widerrufen.
 * Der Einmalschlüssel (OTP) bleibt nur im Speicher des Backends; geht er durch einen Neustart verloren,
 * muss der Vorgang neu beginnen.
 */
export interface SealRight {
  status(): Promise<GenRootStatus & { ours: boolean }>;
  start(): Promise<GenRootStatus & { ours: boolean }>;
  /** Teil eingeben; bei Abschluss wird die Policy gesetzt und das Token widerrufen (granted = true) */
  submit(share: string, nonce: string): Promise<GenRootStatus & { ours: boolean; granted: boolean }>;
  cancel(): Promise<void>;
}

export const SEAL_POLICY = 'werkbank-seal';
export const SEAL_POLICY_HCL = 'path "sys/seal" { capabilities = ["update", "sudo"] }\npath "sys/capabilities-self" { capabilities = ["update"] }\n';

export interface VaultCrypto {
  status(): Promise<VaultStatus>;
  unsealer?: Unsealer;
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

  private toSeal(d: Partial<SealStatus>): SealStatus {
    return { initialized: !!d.initialized, sealed: d.sealed !== false, t: Number(d.t ?? 0), n: Number(d.n ?? 0),
      progress: Number(d.progress ?? 0), nonce: typeof d.nonce === 'string' ? d.nonce : '' };
  }

  async sealStatus(): Promise<SealStatus> {
    let r: { status: number; data: Partial<SealStatus> };
    try { r = await this.request<Partial<SealStatus>>('GET', 'sys/seal-status'); } catch {
      throw new HttpError(503, 'OpenBao ist nicht erreichbar', 'vault_unreachable');
    }
    if (r.status !== 200) throw new HttpError(502, 'OpenBao: Status nicht lesbar', 'vault_unreachable');
    return this.toSeal(r.data);
  }

  /** sys/unseal ist in OpenBao ohne Token erreichbar; der Teil geht nur im Request-Body über TLS. */
  async unsealRequest(body: { key: string } | { reset: true }): Promise<SealStatus> {
    let r: { status: number; data: Partial<SealStatus> & { errors?: string[] } };
    try { r = await this.request('PUT', 'sys/unseal', body); } catch {
      throw new HttpError(503, 'OpenBao ist nicht erreichbar', 'vault_unreachable');
    }
    if (r.status === 200) {
      const st = this.toSeal(r.data);
      if (!st.sealed) { this.token = null; this.tokenExpires = 0; }
      return st;
    }
    // Fehlertext von OpenBao nicht durchreichen (könnte Eingaben spiegeln) – nur einordnen
    const msg = (r.data.errors ?? []).join(' ').toLowerCase();
    if (msg.includes('already') || msg.includes('duplicate')) throw new HttpError(409, 'Dieser Schlüsselteil wurde für diesen Vorgang schon eingegeben.', 'unseal_duplicate');
    if (msg.includes('failed to decrypt') || msg.includes('authentication failed') || msg.includes('keyring') || msg.includes('failed to unseal')) {
      throw new HttpError(400, 'Die Teile passen nicht zusammen (mindestens einer ist falsch). Der Vorgang wurde verworfen, bitte neu beginnen.', 'unseal_failed');
    }
    throw new HttpError(400, 'OpenBao hat den Schlüsselteil abgelehnt (Format falsch oder nicht zu diesem Vault).', 'unseal_rejected');
  }

  private sealCheck: { at: number; ok: boolean } | null = null;

  /**
   * Fragt OpenBao, ob das Token der Werkbank sys/seal darf (sys/capabilities-self steht in derselben Policy).
   * Ohne die Policy antwortet OpenBao mit 403 → false. Ergebnis 5 Minuten zwischengespeichert;
   * ein „nein“ wird einmal mit frischem Token nachgeprüft (Policy evtl. gerade erst ergänzt).
   */
  async canSeal(): Promise<boolean | null> {
    if (this.sealCheck && Date.now() - this.sealCheck.at < 300_000) return this.sealCheck.ok;
    for (let attempt = 0; attempt < 2; attempt++) {
      let token: string;
      try { token = await this.login(); } catch { return null; }
      let r: { status: number; data: { capabilities?: string[]; 'sys/seal'?: string[] } };
      try { r = await this.request('POST', 'sys/capabilities-self', { paths: ['sys/seal'] }, token); } catch { return null; }
      const caps = r.status === 200 ? (r.data['sys/seal'] ?? r.data.capabilities ?? []) : [];
      const ok = caps.includes('root') || (caps.includes('sudo') && caps.includes('update'));
      if (ok || attempt === 1) { this.sealCheck = { at: Date.now(), ok }; return ok; }
      this.token = null; // neues Token holen, damit eine frisch ergänzte Policy greift
    }
    return null;
  }

  async seal(): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.login();
      let r: { status: number };
      try { r = await this.request('PUT', 'sys/seal', undefined, token); } catch {
        throw new HttpError(503, 'OpenBao ist nicht erreichbar', 'vault_unreachable');
      }
      if (r.status === 204 || r.status === 200) { this.token = null; this.tokenExpires = 0; this.sealCheck = null; return; }
      if (r.status === 503) throw new HttpError(409, 'Der Vault ist bereits versiegelt.', 'vault_sealed');
      if (r.status === 403 && attempt === 0) { this.token = null; continue; }
      if (r.status === 403) {
        this.sealCheck = { at: Date.now(), ok: false };
        throw new HttpError(409, 'Die Werkbank darf OpenBao noch nicht versiegeln. Einmalig im Versiegeln-Dialog mit 3 Schlüsselteilen einrichten (oder auf dem Server: sudo werkbank-ctl ./scripts/openbao-seal-recht.sh).', 'seal_no_permission');
      }
      throw new HttpError(502, 'OpenBao: Versiegeln fehlgeschlagen', 'vault_seal_failed');
    }
  }

  /** Einmalschlüssel des laufenden Root-Token-Vorgangs (nur dieser Prozess, nur im Speicher) */
  private genOtp: { nonce: string; otp: string } | null = null;

  private toGen(d: Partial<GenRootStatus>): GenRootStatus & { ours: boolean } {
    const nonce = typeof d.nonce === 'string' ? d.nonce : '';
    return { started: !!d.started, nonce, progress: Number(d.progress ?? 0), required: Number(d.required ?? 0), complete: !!d.complete,
      ours: !!d.started && !!this.genOtp && this.genOtp.nonce === nonce };
  }

  private async sys<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<{ status: number; data: T }> {
    try { return await this.request<T>(method, path, body, token); } catch {
      throw new HttpError(503, 'OpenBao ist nicht erreichbar', 'vault_unreachable');
    }
  }

  async genRootStatus(): Promise<GenRootStatus & { ours: boolean }> {
    const r = await this.sys<Partial<GenRootStatus>>('GET', 'sys/generate-root/attempt');
    if (r.status === 503) throw new HttpError(409, 'Der Vault ist versiegelt.', 'vault_sealed');
    if (r.status !== 200) throw new HttpError(502, 'OpenBao: Stand nicht lesbar', 'vault_unreachable');
    return this.toGen(r.data);
  }

  /** Neuen Vorgang beginnen (ein laufender wird verworfen). OpenBao erzeugt den Einmalschlüssel. */
  async genRootStart(): Promise<GenRootStatus & { ours: boolean }> {
    await this.sys('DELETE', 'sys/generate-root/attempt');
    const r = await this.sys<Partial<GenRootStatus> & { otp?: string }>('PUT', 'sys/generate-root/attempt', {});
    if (r.status !== 200 || !r.data.otp || !r.data.nonce) throw new HttpError(502, 'OpenBao: Vorgang konnte nicht beginnen', 'sealright_start');
    this.genOtp = { nonce: r.data.nonce, otp: r.data.otp };
    return this.toGen(r.data);
  }

  async genRootCancel(): Promise<void> {
    this.genOtp = null;
    await this.sys('DELETE', 'sys/generate-root/attempt');
  }

  async genRootSubmit(key: string, nonce: string): Promise<GenRootStatus & { ours: boolean; granted: boolean }> {
    if (!this.genOtp || this.genOtp.nonce !== nonce) {
      throw new HttpError(409, 'Für diesen Vorgang fehlt der Einmalschlüssel (Werkbank neu gestartet oder Vorgang vom Skript). Bitte neu beginnen.', 'sealright_foreign');
    }
    const r = await this.sys<Partial<GenRootStatus> & { encoded_token?: string; encoded_root_token?: string; errors?: string[] }>(
      'PUT', 'sys/generate-root/update', { key, nonce });
    if (r.status !== 200) {
      const msg = (r.data.errors ?? []).join(' ').toLowerCase();
      if (msg.includes('already')) throw new HttpError(409, 'Dieser Schlüsselteil wurde für diesen Vorgang schon eingegeben.', 'unseal_duplicate');
      if (msg.includes('nonce')) throw new HttpError(409, 'Inzwischen wurde ein neuer Vorgang begonnen. Bitte die Anzeige prüfen.', 'unseal_nonce');
      // nach falschem Teil bei Erreichen der Schwelle verwirft OpenBao den Vorgang
      const st = await this.genRootStatus().catch(() => null);
      if (st && !st.started) this.genOtp = null;
      throw new HttpError(400, st && !st.started
        ? 'Die Teile passen nicht zusammen (mindestens einer ist falsch). Der Vorgang wurde verworfen, bitte neu beginnen.'
        : 'OpenBao hat den Schlüsselteil abgelehnt (Format falsch oder nicht zu diesem Vault).', st && !st.started ? 'unseal_failed' : 'unseal_rejected');
    }
    const st = this.toGen({ ...r.data, nonce });
    const encoded = r.data.encoded_token || r.data.encoded_root_token;
    if (!r.data.complete || !encoded) return { ...st, granted: false };
    const otp = this.genOtp.otp;
    this.genOtp = null;
    // Dekodieren wie `bao operator generate-root -decode`: Base64 (ohne Auffüllung) XOR Einmalschlüssel
    const bytes = Buffer.from(encoded.replace(/=+$/, ''), 'base64');
    if (bytes.length !== otp.length) throw new HttpError(502, 'OpenBao: Token passt nicht zum Einmalschlüssel', 'sealright_decode');
    const root = Buffer.from(bytes.map((b, i) => b ^ otp.charCodeAt(i))).toString('utf8');
    try {
      await this.applySealPolicy(root);
    } finally {
      await this.sys('POST', 'auth/token/revoke-self', undefined, root).catch(() => undefined);
    }
    this.token = null; this.tokenExpires = 0; this.sealCheck = null; // nächste Anmeldung bekommt die neue Policy
    return { started: false, nonce: '', progress: 0, required: st.required, complete: true, ours: false, granted: true };
  }

  /** Policy werkbank-seal schreiben und der AppRole „werkbank“ zusätzlich zuweisen (nur mit Root-Token). */
  private async applySealPolicy(root: string): Promise<void> {
    const p = await this.sys('PUT', `sys/policies/acl/${SEAL_POLICY}`, { policy: SEAL_POLICY_HCL }, root);
    if (p.status !== 204 && p.status !== 200) throw new HttpError(502, 'OpenBao: Policy konnte nicht geschrieben werden', 'sealright_policy');
    const role = await this.sys<{ data?: { token_policies?: string[] } }>('GET', 'auth/approle/role/werkbank', undefined, root);
    if (role.status !== 200) throw new HttpError(502, 'OpenBao: AppRole „werkbank“ nicht lesbar', 'sealright_role');
    const pol = role.data.data?.token_policies ?? [];
    if (!pol.includes(SEAL_POLICY)) {
      const w = await this.sys('POST', 'auth/approle/role/werkbank', { token_policies: [...pol, SEAL_POLICY] }, root);
      if (w.status !== 204 && w.status !== 200) throw new HttpError(502, 'OpenBao: AppRole konnte nicht ergänzt werden', 'sealright_role');
    }
  }

  private async login(): Promise<string> {
    if (this.token && Date.now() < this.tokenExpires - 60_000) return this.token;
    const r = await this.request<{ auth?: { client_token: string; lease_duration: number } }>('POST', 'auth/approle/login', { role_id: this.o.roleId, secret_id: this.o.secretId });
    if (r.status === 503) throw new HttpError(503, 'Der Vault ist versiegelt. Bitte OpenBao entsperren (Vault-Seite oder scripts/openbao-unseal.sh).', 'vault_sealed');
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
      if (r.status === 503) throw new HttpError(503, 'Der Vault ist versiegelt. Bitte OpenBao entsperren (Vault-Seite oder scripts/openbao-unseal.sh).', 'vault_sealed');
      throw new HttpError(502, `OpenBao: ${op === 'encrypt' ? 'Verschlüsseln' : 'Entschlüsseln'} fehlgeschlagen`, 'vault_transit');
    }
    throw new HttpError(503, 'Anmeldung der Werkbank an OpenBao fehlgeschlagen', 'vault_auth');
  }
}

export function createVaultCrypto(bao: BaoOptions | null, local: VaultKeys | null, client: BaoClient | null = bao ? new BaoClient(bao) : null): VaultCrypto {
  const ctx = (id: string) => Buffer.from(`werkbank-vault:${id}`).toString('base64');
  const unsealer: Unsealer | undefined = client ? {
    sealStatus: () => client.sealStatus(),
    submitShare: (key) => client.unsealRequest({ key }),
    reset: () => client.unsealRequest({ reset: true }),
    seal: () => client.seal(),
    canSeal: () => client.canSeal(),
    sealRight: {
      status: () => client.genRootStatus(),
      start: () => client.genRootStart(),
      submit: (key, nonce) => client.genRootSubmit(key, nonce),
      cancel: () => client.genRootCancel(),
    },
  } : undefined;
  return {
    unsealer,
    async status() {
      if (client) {
        const h = await client.health();
        if (!h) return { backend: 'openbao', ready: false, message: 'OpenBao ist nicht erreichbar.' };
        if (!h.initialized) return { backend: 'openbao', ready: false, message: 'OpenBao ist noch nicht initialisiert (scripts/openbao-init.sh).' };
        if (h.sealed) return { backend: 'openbao', ready: false, sealed: true, message: 'Der Vault ist versiegelt. Zum Entsperren geben mehrere Admins ihre Schlüsselteile ein, hier auf der Vault-Seite oder mit scripts/openbao-unseal.sh.' };
        return { backend: 'openbao', ready: true, sealed: false, message: 'Verschlüsselung über OpenBao (Transit), Schlüssel verlässt OpenBao nicht.' };
      }
      if (local) return { backend: 'local', ready: true, message: 'Verschlüsselung mit lokaler Schlüsseldatei (AES-256-GCM). Empfohlen: OpenBao einrichten.' };
      return { backend: 'none', ready: false, message: 'Der Vault ist nicht eingerichtet.' };
    },
    async seal(itemId, secret) {
      if (client) {
        const d = await client.transit<{ ciphertext: string }>('encrypt', { plaintext: Buffer.from(JSON.stringify(secret)).toString('base64'), context: ctx(itemId) });
        return { keyId: `${BAO_PREFIX}${bao!.key}`, iv: EMPTY, tag: EMPTY, data: Buffer.from(d.ciphertext, 'utf8') };
      }
      if (local) return localSeal(local, itemId, secret);
      throw new HttpError(503, 'Der Vault ist nicht eingerichtet.', 'vault_disabled');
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
