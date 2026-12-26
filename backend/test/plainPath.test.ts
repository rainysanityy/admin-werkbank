import { describe, expect, it } from 'vitest';
import { isPlainPath } from '../src/plainPath.js';

describe('Schreibweise der Anfragepfade', () => {
  it.each([
    ['/api/hosts', '/api/hosts', true], ['/api/hosts', '/api/hosts?q=a%2Fb', true], ['/api/stock/:id/devices', '/api/stock/a%20b/devices', true],
    ['/api/hosts', '/api/host%73', false], ['/api/stock/:id/devices', '/api/stock/1/%64evices', false],
  ])('%s für %s: %s', (route, url, ok) => { expect(isPlainPath(route, url)).toBe(ok); });
});
