/**
 * Anmeldung im Hintergrund erneuern, ohne die Seite zu verlassen.
 *
 * Ist Keycloak nur kurz nicht erreichbar (Netz, Neustart, 5xx), bleibt die Seite stehen: Eingaben und offene
 * SSH-/RDP-Sitzungen bleiben erhalten, die Erneuerung wird mit wachsenden Pausen wiederholt. Neu angemeldet wird
 * nur, wenn Keycloak die Sitzung ausdrücklich ablehnt (abgelaufen, gesperrt, abgemeldet).
 *
 * Gleiche Datei in admin-werkbank und servicerequest (frontend/src/auth/session.ts).
 */

/** Der von hier benutzte Teil von keycloak-js */
export interface TokenSource {
  token?: string;
  refreshToken?: string;
  /** erneuert, wenn das Token kürzer als minValidity Sekunden gilt; -1 = immer */
  updateToken(minValidity: number): Promise<boolean>;
  isTokenExpired(minValidity?: number): boolean;
}

/** ok: alles gut · offline: Keycloak nicht erreichbar, Versuche laufen · ended: Sitzung abgelehnt */
export type SessionState = 'ok' | 'offline' | 'ended';

export class SessionEndedError extends Error {}
export class AuthUnavailableError extends Error {}

/** Mindestrestlaufzeit in Sekunden, ab der ein Token noch ohne Erneuerung benutzt wird */
const MIN_VALIDITY = 30;
const RETRY_MS = [3_000, 5_000, 10_000, 20_000, 30_000];
const TIMEOUT_MS = 15_000;

/** Hat Keycloak die Erneuerung abgelehnt? Token-Endpunkt: 400 invalid_grant, 401 Client nicht (mehr) zugelassen. */
function isRejected(e: unknown): boolean {
  const status = (e as { response?: { status?: unknown } } | null)?.response?.status;
  return status === 400 || status === 401;
}

export class Session {
  private current: SessionState = 'ok';
  private readonly listeners = new Set<() => void>();
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** onEnded: neu anmelden (führt von der Seite weg) */
  constructor(private readonly source: TokenSource, private readonly onEnded: () => void) {}

  readonly getState = (): SessionState => this.current;
  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  /** Gültiges Token für eine Anfrage; wirft AuthUnavailableError oder SessionEndedError. */
  async token(): Promise<string> {
    // Während einer Störung fragt nur der Wiederholer bei Keycloak nach, nicht jede einzelne Anfrage
    if (this.current !== 'offline') {
      try { await this.refresh(MIN_VALIDITY); } catch (e) { if (!(e instanceof AuthUnavailableError)) throw e; }
    }
    // Keycloak ist weg, aber das vorhandene Token gilt noch: weiterarbeiten
    if (this.source.token && !this.source.isTokenExpired(0)) return this.source.token;
    throw new AuthUnavailableError('Keycloak nicht erreichbar');
  }

  /** Token erneuern; minValidity -1 erzwingt es. */
  async refresh(minValidity = -1): Promise<void> {
    if (this.current === 'ended') throw new SessionEndedError('Sitzung abgelaufen');
    try {
      const renewed = await this.withTimeout(this.source.updateToken(minValidity));
      if (renewed || this.current === 'ok') this.set('ok');
    } catch (e) {
      if (isRejected(e) || !this.source.refreshToken) {
        this.set('ended');
        this.onEnded();
        throw new SessionEndedError('Sitzung abgelaufen');
      }
      this.set('offline');
      this.schedule();
      throw new AuthUnavailableError('Keycloak nicht erreichbar');
    }
  }

  /** Sofort erneut versuchen (Knopf im Hinweis, Netz wieder da). */
  readonly retryNow = (): void => {
    if (this.current !== 'offline') return;
    this.clearTimer();
    this.refresh().catch(() => undefined);
  };

  private schedule(): void {
    if (this.timer !== null) return;
    const wait = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)]!;
    this.attempt += 1;
    this.timer = setTimeout(() => { this.timer = null; this.refresh().catch(() => undefined); }, wait);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(next: SessionState): void {
    if (next !== 'offline') { this.clearTimer(); this.attempt = 0; }
    if (next === this.current) return;
    this.current = next;
    this.listeners.forEach((fn) => fn());
  }

  /** keycloak-js kennt keine Zeitgrenze: Ein nicht antwortender Server hielte sonst jede Anfrage auf. */
  private withTimeout<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new AuthUnavailableError('Zeitüberschreitung')), TIMEOUT_MS);
      p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e instanceof Error ? e : new Error(String(e))); });
    });
  }
}
