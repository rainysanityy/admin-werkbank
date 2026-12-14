import { describe, expect, it } from 'vitest';
import { nextTransponderStatus } from '../src/routes/transponders.js';

describe('Türtransponder: Statusübergänge', () => {
  it('erlaubt nur sinnvolle Wechsel', () => {
    expect(nextTransponderStatus('stock', 'issue')).toBe('issued');
    expect(nextTransponderStatus('issued', 'issue')).toBeNull();
    expect(nextTransponderStatus('issued', 'return')).toBe('stock');
    expect(nextTransponderStatus('issued', 'lost')).toBe('lost');
    expect(nextTransponderStatus('lost', 'block')).toBe('blocked');
    expect(nextTransponderStatus('issued', 'block')).toBeNull();
    expect(nextTransponderStatus('blocked', 'return')).toBe('stock');
    expect(nextTransponderStatus('issued', 'retire')).toBeNull();
    expect(nextTransponderStatus('blocked', 'retire')).toBe('retired');
    expect(nextTransponderStatus('retired', 'issue')).toBeNull();
  });
});
