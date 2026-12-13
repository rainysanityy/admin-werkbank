import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, newTotpSecret, otpauthUri, verifyTotp } from '../src/totp.js';

// RFC 6238 Anhang B: Geheimnis "12345678901234567890" (ASCII), SHA1
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (RFC 6238)', () => {
  it('Base32 hin und zurück', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
    expect(base32Decode(newTotpSecret())).toHaveLength(20);
  });

  it('Testvektoren (6 Ziffern = letzte 6 der 8-stelligen RFC-Werte)', () => {
    const k = Buffer.from('12345678901234567890');
    expect(hotp(k, Math.floor(59 / 30))).toBe('287082');
    expect(hotp(k, Math.floor(1111111109 / 30))).toBe('081804');
    expect(hotp(k, Math.floor(1234567890 / 30))).toBe('005924');
    expect(hotp(k, Math.floor(2000000000 / 30))).toBe('279037');
  });

  it('prüft mit ±1 Zeitschritt und verhindert Wiederverwendung', () => {
    const now = 1234567890 * 1000;
    const step = Math.floor(1234567890 / 30);
    expect(verifyTotp(RFC_SECRET, '005924', null, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, '005924', step, now)).toBeNull(); // schon benutzt
    const prev = hotp(Buffer.from('12345678901234567890'), step - 1);
    expect(verifyTotp(RFC_SECRET, prev, null, now)).toBe(step - 1);
    const old = hotp(Buffer.from('12345678901234567890'), step - 2);
    expect(verifyTotp(RFC_SECRET, old, null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', null, now)).toBeNull();
  });

  it('otpauth-URI', () => {
    expect(otpauthUri('ABC', 'max')).toBe('otpauth://totp/Admin-Werkbank%3Amax?secret=ABC&issuer=Admin-Werkbank&algorithm=SHA1&digits=6&period=30');
  });
});
