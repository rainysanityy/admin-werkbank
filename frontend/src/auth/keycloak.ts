import { forgetSite } from '../util/ownSite';
import Keycloak from 'keycloak-js';
import { Session } from './session';

export interface RuntimeConfig {
  keycloakUrl: string;
  realm: string;
  clientId: string;
}

let kc: Keycloak | null = null;
let current: Session | null = null;
let runtimeConfig: RuntimeConfig | null = null;

/** Lädt /config.json (zur Laufzeit austauschbar, kein Rebuild nötig). Gleiche Origin als Default. */
export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  let raw: Partial<RuntimeConfig> = {};
  try {
    const res = await fetch('/config.json', { cache: 'no-store', credentials: 'omit' });
    if (res.ok) raw = (await res.json()) as Partial<RuntimeConfig>;
  } catch {
    /* Defaults verwenden */
  }
  const sameOriginAuth = `${window.location.origin}/auth`;
  const url = typeof raw.keycloakUrl === 'string' && raw.keycloakUrl.startsWith('https://') ? raw.keycloakUrl : sameOriginAuth;
  runtimeConfig = {
    keycloakUrl: url,
    realm: raw.realm || 'itportal',
    clientId: raw.clientId || 'werkbank-frontend',
  };
  return runtimeConfig;
}

export function getRuntimeConfig(): RuntimeConfig | null {
  return runtimeConfig;
}

/**
 * OIDC Authorization Code Flow mit PKCE (S256).
 * Tokens werden ausschließlich im Speicher gehalten (kein localStorage → geringere XSS-Exfiltrationsfläche).
 */
export async function initKeycloak(cfg: RuntimeConfig): Promise<Keycloak> {
  kc = new Keycloak({ url: cfg.keycloakUrl, realm: cfg.realm, clientId: cfg.clientId });
  await kc.init({
    onLoad: 'login-required',
    pkceMethod: 'S256',
    checkLoginIframe: false,
    responseMode: 'query',
    scope: 'openid profile email',
  });
  const k = kc;
  const session = new Session(k, () => { void k.login(); });
  current = session;
  k.onTokenExpired = () => { session.refresh().catch(() => undefined); };
  window.addEventListener('online', session.retryNow);
  return kc;
}

export function keycloak(): Keycloak {
  if (!kc) throw new Error('Keycloak nicht initialisiert');
  return kc;
}

/** Zustand der Anmeldung (für den Hinweis bei Störungen); vor der Anmeldung null. */
export function authSession(): Session | null {
  return current;
}

/** Wirft AuthUnavailableError, wenn Keycloak nicht erreichbar und das Token abgelaufen ist (siehe session.ts). */
export async function getAccessToken(): Promise<string> {
  if (!current) throw new Error('Keycloak nicht initialisiert');
  return current.token();
}

export function logout(): void {
  forgetSite();
  void keycloak().logout({ redirectUri: `${window.location.origin}/` });
}

export function accountUrl(): string {
  return keycloak().createAccountUrl();
}
