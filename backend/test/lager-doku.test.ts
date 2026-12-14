import { describe, expect, it } from 'vitest';
import { decodeSignature, forecast, handoverStatement } from '../src/routes/stock.js';
import { sanitizeSketch } from '../src/richtext.js';

describe('Lager-Prognose', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  it('ohne genug Ausgaben keine Prognose', () => {
    expect(forecast({ available: 5, min: 2, used30: 1, used120: 1, outs: 1, now }).daysLeft).toBeNull();
    expect(forecast({ available: 5, min: 2, used30: 0, used120: 0, outs: 0, now }).confidence).toBe('none');
  });
  it('rechnet Reichweite, Leer- und Mindestbestandsdatum', () => {
    // 30 Tage: 30 Stück (1/Tag), Tag 31–120: 0 → Rate = 2/3 pro Tag
    const f = forecast({ available: 10, min: 4, used30: 30, used120: 30, outs: 10, now });
    expect(f.perWeek).toBeCloseTo(4.7, 1);
    expect(f.daysLeft).toBe(15);
    expect(f.emptyOn).toBe('2026-12-29');
    expect(f.belowMinOn).toBe('2026-12-23');
    expect(f.confidence).toBe('high');
  });
  it('leerer Bestand = 0 Tage, ohne Mindestbestand kein Datum dafür', () => {
    const f = forecast({ available: 0, min: 0, used30: 6, used120: 12, outs: 4, now });
    expect(f.daysLeft).toBe(0);
    expect(f.belowMinOn).toBeNull();
    expect(f.confidence).toBe('medium');
  });
});

describe('Übernahmeprotokoll', () => {
  it('Erklärung enthält Person, Gerät, Seriennummer, Vorgang', () => {
    const t = handoverStatement({ direction: 'out', signer: 'Erika Muster', item: 'ThinkPad T14', serial: 'PF4', asset: 'INV-1', quantity: 1, ticket: 'SR-1', at: new Date('2026-12-14T09:30:00Z') });
    expect(t).toContain('Ich, Erika Muster, bestätige');
    expect(t).toContain('ThinkPad T14, Seriennummer PF4, Inventarnummer INV-1');
    expect(t).toContain('Vorgang SR-1');
    expect(t).toContain('10:30');
    expect(handoverStatement({ direction: 'return', signer: 'A B', item: 'Maus', quantity: 3, ticket: '', at: new Date() })).toContain('3 × Maus');
  });
  it('nimmt nur echte PNGs an', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
    expect(decodeSignature(`data:image/png;base64,${png.toString('base64')}`).length).toBe(208);
    expect(() => decodeSignature(`data:image/png;base64,${Buffer.alloc(300).toString('base64')}`)).toThrow();
    expect(() => decodeSignature('data:image/png;base64,AAAA')).toThrow();
  });
});

describe('Zeichnungen in der Doku', () => {
  it('lässt nur bekannte Felder und Farben durch', () => {
    const out = JSON.parse(sanitizeSketch(JSON.stringify([
      { id: 'a1', type: 'rect', x: 1, y: 2, w: 3, h: 4, stroke: '#c62828', fill: 'none', width: 4, z: 1, onclick: 'x' },
      { id: 'b"<', type: 'text', x: 0, y: 0, w: 0, h: 0, stroke: 'red;', fill: 'url(x)', width: 999, z: 2, text: '<b>hi</b>', fontSize: 5000 },
      { type: 'script' },
    ]))!);
    expect(out).toHaveLength(2);
    expect(out[0]).not.toHaveProperty('onclick');
    expect(out[1]).toMatchObject({ id: 'b', stroke: '#1f1f1f', fill: 'none', width: 40, fontSize: 200, text: '<b>hi</b>' });
  });
  it('Unsinn → null', () => {
    expect(sanitizeSketch('nope')).toBeNull();
    expect(sanitizeSketch(JSON.stringify({ a: 1 }))).toBeNull();
    expect(sanitizeSketch(undefined)).toBeNull();
  });
});
