/**
 * Dienststellen mit eigenem Ticketsystem im Service-Portal anlegen, ändern und wieder herausnehmen.
 *
 * Anmeldung wie beim Zertifikats-Push mit dem Dienstkonto der Werkbank (werkbank-admin-api) an /api/integration/werkbank/.
 * Die Werkbank vergibt die Kennung (sites.portal_id). Dadurch darf ein Aufruf nach verlorener Antwort wiederholt werden,
 * und die Liste, die das Portal danach schickt (POST /api/integration/sites), trifft auf den schon vorhandenen Eintrag.
 */
import { netCause } from './certRollout.js';
import { HttpError } from './util.js';

/** Zweimal muss unter die 15 s passen, die der Proxy auf das Backend wartet */
const TIMEOUT_S = 5;
/** Verbindung stand, die Antwort fehlt: das Portal kann den Auftrag ausgeführt haben */
const lost = (e: unknown) => (e as Error).name === 'TimeoutError' || ['UND_ERR_SOCKET', 'ECONNRESET'].includes((e as { cause?: { code?: string } }).cause?.code ?? '');

export class PortalSites {
  constructor(private readonly o: { url: string; token: () => Promise<string>; fetchImpl?: typeof fetch }) {}

  create(b: { id: string; name: string; active: boolean; phone: string; startValues: boolean; actor: string }) { return this.post('', b); }
  update(id: string, b: { name: string; active: boolean; actor: string }) { return this.post(`/${id}`, b); }
  /** Endgültig, geht nur ohne Tickets; im Portal schon gelöscht = in Ordnung */
  remove(id: string, actor: string) { return this.post(`/${id}/delete`, { actor }); }

  /** Seite der Dienststelle im Portal (Team, Zeiten, Fristen) */
  link(id: string): string { return new URL(`/admin/dienststellen/${id}`, this.o.url).href; }

  private async post(path: string, body: object): Promise<void> {
    let token: string;
    try { token = await this.o.token(); } catch { throw new HttpError(502, 'Keycloak stellt der Werkbank gerade kein Token für das Service-Portal aus. Es wurde nichts gespeichert.', 'portal_token'); }
    const send = () => (this.o.fetchImpl ?? fetch)(new URL(`/api/integration/werkbank/sites${path}`, this.o.url), {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_S * 1000),
    });
    let res: Response;
    try {
      res = await send().catch((e: unknown) => { if (lost(e)) return send(); throw e; });
    } catch (e) {
      if (lost(e)) throw new HttpError(504, 'Das Service-Portal hat nicht geantwortet. Die Werkbank hat nichts gespeichert. Hat das Portal den Auftrag doch noch ausgeführt, gleicht es sich hier in den nächsten 15 Minuten von selbst ab.', 'portal_timeout');
      throw new HttpError(502, `Service-Portal nicht erreichbar: ${netCause(e)}. Es wurde nichts gespeichert.`, 'portal_unreachable');
    }
    if (res.ok) return;
    const b = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (res.status === 401 || res.status === 403) throw new HttpError(502, `Das Service-Portal lehnt die Anmeldung der Werkbank ab (HTTP ${res.status}). Prüfen unter Einstellungen → Zertifikat → Verbindung prüfen. Es wurde nichts gespeichert.`, 'portal_denied');
    if (res.status === 404) {
      throw new HttpError(409, path
        ? 'Diese Dienststelle gibt es im Service-Portal nicht mehr. Mit „Nein“ beim Ticketsystem führen Sie sie nur in der Werkbank weiter.'
        : 'Das Service-Portal nimmt noch keine Dienststellen von der Werkbank an. Dort zuerst das Update einspielen und den Empfang einschalten (./scripts/werkbank-kopplung.sh --zertifikat). Es wurde nichts gespeichert.', 'portal_not_ready');
    }
    if (res.status === 409 || res.status === 422) throw new HttpError(409, `Service-Portal: ${b.message ?? 'abgelehnt'}`, 'portal_rejected');
    throw new HttpError(502, `Das Service-Portal meldet einen Fehler (HTTP ${res.status}). Es wurde nichts gespeichert.`, 'portal_error');
  }
}
