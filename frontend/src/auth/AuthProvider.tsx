import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, DEMO } from '../api/client';
import { SessionBanner } from '../components/SessionBanner';
import { PageLoader } from '../components/ui';
import { SitePickProvider } from '../components/sites';
import { initKeycloak, keycloak, loadRuntimeConfig, logout } from './keycloak';

export type PageId = 'aufgaben' | 'uptime' | 'server' | 'lager' | 'doku' | 'zertifikate' | 'onboarding' | 'besprechungen' | 'anwesenheit' | 'offboarding';
export type PageLevel = 'read' | 'write';
/** Dienststelle, deren Lager, Server und Uptime die Person sieht; write = dort auch ändern, main = Haupt-Dienststelle */
export interface Site { id: string; name: string; active: boolean; write: boolean; main?: boolean }
export interface Me {
  sub: string; username: string; name: string; email: string | null; version: string; role: 'admin' | 'uhd' | 'lead' | 'extern';
  /** Freigegebene Seiten (Rollenverwaltung); Admins: alle mit „write“ */
  pages?: Partial<Record<PageId, PageLevel>>;
  tools?: string[];
  /** Oberflächen hinter dem Bastion, die dieses Konto öffnen darf (sonst null) */
  bastion?: { url: string; apps: { name: string; title: string; url: string }[] } | null;
  /** Gehört zur Haupt-Dienststelle und sieht die ganze Werkbank. Sonst nur, was je Dienststelle getrennt ist (Backend: siteGate.ts) */
  main: boolean;
  /** Mindestens einer Dienststelle zugeordnet */
  hasSite?: boolean;
  /** Trennung nach Dienststellen eingeschaltet; aus: `sites` enthält nur die eine, und nirgends gibt es etwas zu wählen */
  sitesOn?: boolean;
  sites?: Site[];
}

const AuthCtx = createContext<{ me: Me; refresh: () => void } | null>(null);

let bootstrap: Promise<Me> | null = null;
function bootstrapOnce(): Promise<Me> {
  bootstrap ??= (async () => {
    if (!DEMO) {
      const cfg = await loadRuntimeConfig();
      await initKeycloak(cfg);
    }
    // Zugriff prüft ausschließlich das Backend (Realm-Rolle); ohne Rolle antwortet /api/me mit 403
    return api.get<Me>('/api/me');
  })();
  return bootstrap;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<{ message: string; code: string | null } | null>(null);

  useEffect(() => {
    bootstrapOnce().then(setMe).catch((e: unknown) => {
      setError({ message: e instanceof Error ? e.message : 'Anmeldung fehlgeschlagen', code: e instanceof ApiError ? e.code : null });
    });
  }, []);

  if (error) {
    return (
      <main className="loader-wavy">
        <div className="card stack" role="alert">
          <h1 className="headline-s">{error.code === 'missing_role' ? 'Kein Zugriff auf die Werkbank' : error.code === 'mfa_required' ? 'Zweiter Faktor erforderlich' : 'Anmeldung nicht möglich'}</h1>
          <p className="muted">{error.message}</p>
          {error.code === 'missing_role' ? (
            <p className="body-m">Die Werkbank ist für Administration (Gruppe Werkbank-Admins) und User-Help-Desk (Gruppe Werkbank-UHD) freigeschaltet. Die Gruppe wird in Keycloak vergeben.</p>
          ) : null}
          {error.code === 'mfa_required' ? (
            <>
              <p className="body-m">Die Anmeldung muss mit einem Einmalcode (OTP-App) erfolgen. Ist noch kein zweiter Faktor eingerichtet,
                richte ihn jetzt ein und melde dich danach neu an.</p>
              <div className="row">
                <button className="btn filled" onClick={() => void keycloak().login({ prompt: 'login' })}>Neu anmelden</button>
                <button className="btn tonal" onClick={() => void keycloak().login({ action: 'CONFIGURE_TOTP' })}>Zweiten Faktor einrichten</button>
              </div>
            </>
          ) : null}
          <div className="row">
            <button className="btn filled" onClick={() => window.location.reload()}>Erneut versuchen</button>
            <button className="btn outlined" onClick={() => { try { logout(); } catch { window.location.assign('/'); } }}>Abmelden</button>
          </div>
        </div>
      </main>
    );
  }
  // nach Änderungen an Dienststellen und Zuordnungen, ohne die Seite neu zu laden
  const refresh = () => { api.get<Me>('/api/me').then(setMe).catch(() => undefined); };
  if (!me) return <PageLoader label="Anmeldung über Keycloak …" />;
  return <AuthCtx.Provider value={{ me, refresh }}><SitePickProvider key={me.sub}>{children}</SitePickProvider><SessionBanner /></AuthCtx.Provider>;
}

export function useAuth(): { me: Me; refresh: () => void } {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('AuthProvider fehlt');
  return ctx;
}

/** Darf die angemeldete Person die Seite sehen bzw. bearbeiten? (Das Backend prüft unabhängig davon.) */
export function pageLevel(me: Me, page: PageId): PageLevel | null {
  if (me.role === 'admin' && me.main) return 'write';
  return me.pages?.[page] ?? null;
}
export function useCanEdit(page: PageId): boolean {
  return pageLevel(useAuth().me, page) === 'write';
}
