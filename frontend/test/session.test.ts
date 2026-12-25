import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthUnavailableError, Session, SessionEndedError, type TokenSource } from '../src/auth/session';

const answer = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

function setup() {
  let left = 300; // Restlaufzeit des Tokens in Sekunden
  const source = {
    token: 'alt', refreshToken: 'r',
    isTokenExpired: (min = 0) => left < min || left <= 0,
    updateToken: vi.fn<(min: number) => Promise<boolean>>(),
  } satisfies TokenSource;
  const works = async (min: number) => { if (min >= 0 && left >= min) return false; left = 300; source.token = 'neu'; return true; };
  source.updateToken.mockImplementation(works);
  const onEnded = vi.fn();
  const s = new Session(source, onEnded);
  return { s, source, onEnded, setLeft: (n: number) => { left = n; }, fail: (e: unknown) => source.updateToken.mockRejectedValue(e), recover: () => source.updateToken.mockImplementation(works) };
}

describe('Sitzung bei Störung von Keycloak', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([['Netzfehler', new TypeError('Failed to fetch')], ['HTTP 502', answer(502)], ['HTTP 503', answer(503)], ['zu viele Anfragen', answer(429)]])('%s: angemeldet bleiben und von selbst weitermachen', async (_n, err) => {
    const t = setup();
    const states: string[] = [];
    t.s.subscribe(() => states.push(t.s.getState()));
    t.setLeft(10); t.fail(err);
    expect(await t.s.token()).toBe('alt'); // gilt noch
    expect(t.s.getState()).toBe('offline');
    t.setLeft(0);
    await expect(t.s.token()).rejects.toBeInstanceOf(AuthUnavailableError);
    t.recover();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(t.s.getState()).toBe('ok');
    expect(await t.s.token()).toBe('neu');
    expect(t.onEnded).not.toHaveBeenCalled();
    expect(states).toEqual(['offline', 'ok']);
  });

  it.each([400, 401])('Keycloak lehnt die Sitzung ab (HTTP %i): neu anmelden, genau einmal', async (status) => {
    const t = setup();
    t.setLeft(0); t.fail(answer(status));
    await expect(t.s.token()).rejects.toBeInstanceOf(SessionEndedError);
    await expect(t.s.token()).rejects.toBeInstanceOf(SessionEndedError);
    expect(t.s.getState()).toBe('ended');
    expect(t.onEnded).toHaveBeenCalledTimes(1);
  });

  it('Ablehnung nach einer Störung beendet die Sitzung doch', async () => {
    const t = setup();
    t.fail(answer(503)); await t.s.refresh().catch(() => undefined);
    t.fail(answer(400)); await vi.advanceTimersByTimeAsync(3_000);
    expect(t.onEnded).toHaveBeenCalledTimes(1);
  });

  it('während der Störung fragen einzelne Anfragen nicht bei Keycloak nach, die Pausen wachsen', async () => {
    const t = setup();
    t.fail(answer(503)); await t.s.refresh().catch(() => undefined);
    for (let i = 0; i < 20; i++) await t.s.token();
    expect(t.source.updateToken).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(68_000); // 3 + 5 + 10 + 20 + 30
    expect(t.source.updateToken).toHaveBeenCalledTimes(6);
  });

  it('Keycloak antwortet gar nicht: nach 15 s als Störung behandeln', async () => {
    const t = setup();
    t.source.updateToken.mockReturnValue(new Promise(() => undefined));
    const p = expect(t.s.refresh()).rejects.toBeInstanceOf(AuthUnavailableError);
    await vi.advanceTimersByTimeAsync(15_000);
    await p;
    expect(t.s.getState()).toBe('offline');
  });

  it('„Jetzt versuchen“ wartet nicht', async () => {
    const t = setup();
    t.fail(answer(503)); await t.s.refresh().catch(() => undefined);
    t.recover(); t.s.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.s.getState()).toBe('ok');
  });
});
