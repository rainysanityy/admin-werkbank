import { describe, expect, it } from 'vitest';
import { ALL_SITES, jumpsToEntry, ownSite } from '../src/util/ownSite';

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

describe('Sprung zu einem Eintrag zeigt alle Dienststellen', () => {
  it('Direktlink und Wechsel in den Bereich', () => {
    expect(jumpsToEntry(at('/sicherheit/anmeldungen', '?host=h1'), null, false)).toBe(true);
    expect(jumpsToEntry(at('/lager/geraete', '?q=SN1'), at('/'), false)).toBe(true);
    expect(jumpsToEntry(at('/uptime'), at('/'), false)).toBe(false);
  });
  it('Glocke und Suche auch innerhalb des Bereichs', () => {
    expect(jumpsToEntry(at('/lager', '?q=x', ALL_SITES), at('/lager'), false)).toBe(true);
  });
  it('Filter auf der Seite ändert nichts, Verlassen beendet den Sprung', () => {
    expect(jumpsToEntry(at('/aufgaben/zeitstrahl', '?project=p1'), at('/aufgaben', '?project=p1'), false)).toBe(false);
    expect(jumpsToEntry(at('/sicherheit/patches'), at('/sicherheit/patches', '?host=h1'), true)).toBe(true);
    expect(jumpsToEntry(at('/inventar'), at('/sicherheit/patches'), true)).toBe(false);
    expect(jumpsToEntry(at('/werkzeuge/doku'), at('/werkzeuge/whiteboard'), true)).toBe(false);
  });
});
