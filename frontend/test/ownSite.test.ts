import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_SITES, forgetSite, jumpsToEntry, ownSite, storedSite, storeSite } from '../src/util/ownSite';

const s = (id: string, write: boolean, main = false, active = true) => ({ id, write, main, active });
const at = (pathname: string, search = '', state: unknown = null) => ({ pathname, search, state });

describe('eigene Dienststelle als Vorgabe', () => {
  it('Haupt-Dienststelle, auch wenn sie nicht vorn steht oder man an mehreren eingetragen ist', () => {
    expect(ownSite([s('nord', false), s('neben', true), s('haupt', true, true)])?.id).toBe('haupt');
  });
  it('Außenstelle: die eigene, auch wenn die Haupt-Dienststelle sichtbar ist', () => {
    expect(ownSite([s('haupt', false, true), s('nord', true)])?.id).toBe('nord');
  });
  it('inaktive eigene zählt nicht, ohne eigene die Haupt-Dienststelle', () => {
    expect(ownSite([s('alt', true, false, false), s('neu', true)])?.id).toBe('neu');
    expect(ownSite([s('a', false), s('haupt', false, true)])?.id).toBe('haupt');
    expect(ownSite([])).toBeUndefined();
  });
});

describe('Sprung zu einem Eintrag zeigt vorübergehend alle Dienststellen', () => {
  it('nur mit Hinweis oder wenn die Werkbank mit einem Direktlink geöffnet wird', () => {
    expect(jumpsToEntry(at('/sicherheit/anmeldungen', '?host=h1'), null, false)).toBe(true);
    expect(jumpsToEntry(at('/lager', '?q=x', ALL_SITES), at('/lager'), false)).toBe(true);
    expect(jumpsToEntry(at('/uptime'), null, false)).toBe(false);
    expect(jumpsToEntry(at('/lager/geraete', '?q=SN1'), at('/'), false)).toBe(false);
  });
  it('gilt bis der Bereich verlassen wird', () => {
    expect(jumpsToEntry(at('/sicherheit/patches'), at('/sicherheit/patches', '?host=h1'), true)).toBe(true);
    expect(jumpsToEntry(at('/inventar', '?host=h1'), at('/sicherheit/patches'), true)).toBe(false);
    expect(jumpsToEntry(at('/werkzeuge/doku'), at('/werkzeuge/whiteboard'), true)).toBe(false);
  });
});

describe('gewählte Dienststelle merken', () => {
  afterEach(() => vi.unstubAllGlobals());
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  };
  it('je Person, bis zum Abmelden', () => {
    vi.stubGlobal('sessionStorage', memory());
    storeSite('anna', 'nord');
    expect(storedSite('anna')).toBe('nord');
    expect(storedSite('ben')).toBeNull();
    forgetSite();
    expect(storedSite('anna')).toBeNull();
  });
  it('ohne Speicher (Datei-Vorschau in Firefox) kein Fehler', () => {
    const no = () => { throw new Error('SecurityError'); };
    vi.stubGlobal('sessionStorage', { getItem: no, setItem: no, removeItem: no });
    expect(() => { storeSite('anna', 'nord'); forgetSite(); }).not.toThrow();
    expect(storedSite('anna')).toBeNull();
  });
});
