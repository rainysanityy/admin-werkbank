import { createDecipheriv, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkPin, hashPin, sealForLink } from '../src/routes/shares.js';

describe('Bereitstellung: PIN-Hash', () => {
  it('prüft richtige und falsche PIN', () => {
    const h = hashPin('12345678');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(checkPin('12345678', h)).toBe(true);
    expect(checkPin('12345679', h)).toBe(false);
    expect(checkPin('12345678', 'kaputt')).toBe(false);
  });
  it('verwendet je Freigabe ein eigenes Salz', () => {
    expect(hashPin('00000000')).not.toBe(hashPin('00000000'));
  });
});

describe('Bereitstellung: Link-Verschlüsselung', () => {
  const open = (key: Buffer, iv: Buffer, data: Buffer, aad: string) => {
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(data.subarray(data.length - 16));
    return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]).toString('utf8');
  };
  it('lässt sich mit Schlüssel und Freigabe-ID entschlüsseln (Format wie WebCrypto)', () => {
    const id = randomUUID();
    const s = sealForLink(id, { fileName: 'a.p12', dataB64: 'AAEC' });
    expect(s.key).toHaveLength(32);
    expect(JSON.parse(open(s.key, s.iv, s.data, id))).toEqual({ fileName: 'a.p12', dataB64: 'AAEC' });
  });
  it('scheitert mit anderer Freigabe-ID (AAD) oder verändertem Chiffrat', () => {
    const id = randomUUID();
    const s = sealForLink(id, { x: 1 });
    expect(() => open(s.key, s.iv, s.data, randomUUID())).toThrow();
    const bad = Buffer.from(s.data); bad[0] = bad[0]! ^ 1;
    expect(() => open(s.key, s.iv, bad, id)).toThrow();
  });
});
