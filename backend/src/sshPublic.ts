/**
 * Öffentlichen SSH-Schlüssel und Fingerabdruck aus einem privaten Schlüssel ableiten – ohne Fremdbibliothek.
 *
 * Hintergrund: Private SSH-Schlüssel verlassen die Werkbank nach dem Speichern nie wieder
 * (nur das SSH-Gateway nutzt sie intern). Angezeigt werden nur öffentlicher Schlüssel und Fingerabdruck.
 *
 *  - OpenSSH-Format (openssh-key-v1): der öffentliche Schlüssel steht unverschlüsselt im Kopf,
 *    auch bei passphrasegeschützten Schlüsseln
 *  - PEM (PKCS#1, PKCS#8, SEC1): über node:crypto, bei Verschlüsselung mit der hinterlegten Passphrase
 */
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';

export interface SshPublic { publicKey: string; fingerprint: string; type: string }

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const sshString = (b: Buffer | string) => { const v = typeof b === 'string' ? Buffer.from(b) : b; return Buffer.concat([u32(v.length), v]); };
/** mpint: Big-Endian, führende Nullen weg, bei gesetztem höchsten Bit eine 0 voran */
const mpint = (b: Buffer) => {
  let i = 0; while (i < b.length - 1 && b[i] === 0) i++;
  let v = b.subarray(i);
  if (v[0]! & 0x80) v = Buffer.concat([Buffer.from([0]), v]);
  return sshString(v);
};

function readString(buf: Buffer, off: number): [Buffer, number] {
  if (off + 4 > buf.length) throw new Error('kurz');
  const len = buf.readUInt32BE(off);
  if (off + 4 + len > buf.length) throw new Error('kurz');
  return [buf.subarray(off + 4, off + 4 + len), off + 4 + len];
}

function fromBlob(blob: Buffer): SshPublic {
  const [type] = readString(blob, 0);
  const t = type.toString('latin1');
  if (!/^[a-z0-9@.-]{3,64}$/.test(t)) throw new Error('Typ');
  const fp = createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
  return { type: t, publicKey: `${t} ${blob.toString('base64')}`, fingerprint: `SHA256:${fp}` };
}

function fromOpenSsh(pem: string): SshPublic {
  const b64 = pem.replace(/-----(BEGIN|END) OPENSSH PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  const magic = Buffer.from('openssh-key-v1\0', 'latin1');
  if (!buf.subarray(0, magic.length).equals(magic)) throw new Error('kein openssh-key-v1');
  let off = magic.length;
  [, off] = readString(buf, off); // cipher
  [, off] = readString(buf, off); // kdf
  [, off] = readString(buf, off); // kdf-Optionen
  if (buf.readUInt32BE(off) < 1) throw new Error('kein Schlüssel');
  off += 4;
  const [blob] = readString(buf, off);
  return fromBlob(blob);
}

const CURVES: Record<string, [string, string]> = { 'P-256': ['ecdsa-sha2-nistp256', 'nistp256'], 'P-384': ['ecdsa-sha2-nistp384', 'nistp384'], 'P-521': ['ecdsa-sha2-nistp521', 'nistp521'] };

function fromPem(pem: string, passphrase: string | undefined): SshPublic {
  const jwk = createPublicKey(createPrivateKey({ key: pem, format: 'pem', passphrase: passphrase || undefined })).export({ format: 'jwk' });
  const b = (s: string | undefined) => Buffer.from(s ?? '', 'base64url');
  if (jwk.kty === 'RSA') return fromBlob(Buffer.concat([sshString('ssh-rsa'), mpint(b(jwk.e)), mpint(b(jwk.n))]));
  if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') return fromBlob(Buffer.concat([sshString('ssh-ed25519'), sshString(b(jwk.x))]));
  if (jwk.kty === 'EC' && jwk.crv && CURVES[jwk.crv]) {
    const [name, curve] = CURVES[jwk.crv]!;
    return fromBlob(Buffer.concat([sshString(name), sshString(curve), sshString(Buffer.concat([Buffer.from([4]), b(jwk.x), b(jwk.y)]))]));
  }
  throw new Error('Schlüsseltyp nicht unterstützt');
}

/** Liefert null, wenn der Schlüssel nicht lesbar ist (z. B. falsche Passphrase bei PEM). */
export function sshPublicFromPrivate(privateKey: string, passphrase?: string): SshPublic | null {
  try {
    return /BEGIN OPENSSH PRIVATE KEY/.test(privateKey) ? fromOpenSsh(privateKey) : fromPem(privateKey, passphrase);
  } catch {
    return null;
  }
}
