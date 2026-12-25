/**
 * Warteschlange für Whiteboard-Änderungen: bündelt, hält die Reihenfolge und verliert nichts.
 *
 *  - Je Element zählt nur die jüngste Änderung.
 *  - Vorübergehende Fehler (Netz, Anmeldung, 429, 5xx): Änderungen bleiben in der Warteschlange, neuer Versuch mit Pausen.
 *  - Endgültige Ablehnung (z. B. zu groß): Die Änderungen des Bündels gehen einzeln erneut raus, damit eine
 *    abgelehnte nicht die übrigen aufhält. Abgelehnte bleiben sichtbar gemeldet und lassen sich erneut senden.
 */
export type Op<E extends { id: string }> = { op: 'put'; el: E } | { op: 'del'; id: string };

export interface QueueState {
  /** noch nicht gespeichert (wartend, unterwegs oder abgelehnt) */
  unsaved: number;
  /** letzter Versuch ist fehlgeschlagen, der nächste folgt von selbst */
  retrying: boolean;
  /** endgültig abgelehnte Änderungen und der Grund */
  rejected: number;
  error: unknown;
}

const COLLECT_MS = 120;
const RETRY_MS = [2_000, 5_000, 10_000, 20_000, 30_000];
const MAX_OPS = 200;
/** deutlich unter der Grenze von Proxy und Backend (1 MB) */
const MAX_BYTES = 512 * 1024;
/** Diese Antworten ändern sich durch Wiederholen nicht */
const PERMANENT = new Set([400, 403, 404, 409, 413, 422]);

const idOf = <E extends { id: string }>(o: Op<E>): string => (o.op === 'put' ? o.el.id : o.id);
const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

export class OpQueue<E extends { id: string }> {
  private waiting: Op<E>[] = [];
  private inFlight: Op<E>[] = [];
  private rejected: Op<E>[] = [];
  private error: unknown = null;
  private retrying = false;
  private attempt = 0;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** so viele der nächsten Änderungen einzeln senden */
  private single = 0;

  constructor(private readonly send: (ops: Op<E>[]) => Promise<unknown>, private readonly onChange: (s: QueueState) => void) {}

  push(op: Op<E>): void {
    const id = idOf(op);
    this.waiting = this.waiting.filter((o) => idOf(o) !== id);
    this.rejected = this.rejected.filter((o) => idOf(o) !== id);
    this.waiting.push(op);
    this.notify();
    // während einer Störung nicht bei jeder Änderung neu anfragen
    if (!this.retrying) this.schedule(COLLECT_MS);
  }

  /** Elemente mit eigenen, noch nicht gespeicherten Änderungen */
  unsavedIds(): Set<string> {
    return new Set([...this.waiting, ...this.inFlight, ...this.rejected].map(idOf));
  }

  /** Sofort senden, auch zuvor Abgelehntes */
  retryNow(): void {
    const newer = new Set(this.waiting.map(idOf));
    this.waiting = [...this.rejected.filter((o) => !newer.has(idOf(o))), ...this.waiting];
    this.rejected = [];
    this.schedule(0);
  }

  private schedule(ms: number): void {
    if (this.timer !== null) { if (ms > 0) return; clearTimeout(this.timer); }
    this.timer = setTimeout(() => { this.timer = null; void this.run(); }, ms);
  }

  private take(): Op<E>[] {
    const max = this.single > 0 ? 1 : MAX_OPS;
    let n = 0; let size = 0;
    while (n < this.waiting.length && n < max) {
      size += bytes(this.waiting[n]);
      if (n > 0 && size > MAX_BYTES) break;
      n += 1;
    }
    if (this.single > 0) this.single -= 1;
    return this.waiting.splice(0, n);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    while (this.waiting.length) {
      this.inFlight = this.take();
      try {
        await this.send(this.inFlight);
        this.inFlight = [];
        this.retrying = false; this.attempt = 0; this.error = this.rejected.length ? this.error : null;
      } catch (e) {
        const failed = this.inFlight;
        this.inFlight = [];
        const status = (e as { status?: unknown } | null)?.status;
        const newer = new Set(this.waiting.map(idOf));
        const keep = failed.filter((o) => !newer.has(idOf(o)));
        this.error = e;
        if (typeof status === 'number' && PERMANENT.has(status)) {
          this.retrying = false;
          // Tafel weg oder kein Recht mehr: einzeln senden hilft nicht
          if (failed.length > 1 && status !== 403 && status !== 404) { this.waiting.unshift(...keep); this.single = keep.length; } else this.rejected.push(...keep);
        } else {
          this.waiting.unshift(...keep);
          this.retrying = true;
          this.schedule(RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)]!);
          this.attempt += 1;
          break;
        }
      }
      this.notify();
    }
    this.running = false;
    this.notify();
  }

  private notify(): void {
    this.onChange({ unsaved: this.waiting.length + this.inFlight.length + this.rejected.length, retrying: this.retrying, rejected: this.rejected.length, error: this.error });
  }
}
