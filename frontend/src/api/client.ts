import { getAccessToken, keycloak } from '../auth/keycloak';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly issues: { path: string; message: string }[] = [],
    public readonly code: string | null = null,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

function buildUrl(path: string, query?: Query): string {
  // Nur relative API-Pfade derselben Origin zulassen
  if (!path.startsWith('/api/')) throw new Error('Ungültiger API-Pfad');
  const url = new URL(path, window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  return url.pathname + url.search;
}

export const DEMO = import.meta.env.VITE_DEMO === '1';

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  if (DEMO) {
    // Demo-Modus (nur für Designprüfung): Beispieldaten im Browser, kein Backend, kein Keycloak
    const { demoRequest } = await import('./demo');
    return demoRequest<T>(method, buildUrl(path, query), body);
  }
  const token = await getAccessToken();
  const res = await fetch(buildUrl(path, query), {
    method,
    credentials: 'omit',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    await keycloak().login();
    throw new ApiError(401, 'Sitzung abgelaufen');
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; issues?: { path: string; message: string }[] };
    throw new ApiError(res.status, data.message ?? `Fehler ${res.status}`, data.issues ?? [], data.error ?? null);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Datei herunterladen (mit Anmeldung) – z. B. die CSV-Exporte. */
async function download(path: string, query: Query | undefined, fallbackName: string, body?: unknown): Promise<void> {
  if (DEMO) {
    const { demoDownload } = await import('./demo');
    return saveBlob(await demoDownload(buildUrl(path, query), body), fallbackName);
  }
  const token = await getAccessToken();
  const res = await fetch(buildUrl(path, query), {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'omit', cache: 'no-store',
    headers: { Authorization: `Bearer ${token}`, Accept: '*/*', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, data.message ?? `Fehler ${res.status}`, [], data.error ?? null);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  saveBlob(await res.blob(), name);
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Datei als application/octet-stream hochladen (Dateiname URL-kodiert in X-Filename). */
async function upload<T>(path: string, file: File, query?: Query): Promise<T> {
  if (DEMO) {
    const { demoRequest } = await import('./demo');
    return demoRequest<T>('POST', buildUrl(path, query), { fileName: file.name, size: file.size });
  }
  const token = await getAccessToken();
  const res = await fetch(buildUrl(path, query), {
    method: 'POST', credentials: 'omit', cache: 'no-store',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
    body: file,
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; issues?: { path: string; message: string }[] };
    throw new ApiError(res.status, data.message ?? (res.status === 413 ? 'Die Datei ist zu groß' : `Fehler ${res.status}`), data.issues ?? [], data.error ?? null);
  }
  return (await res.json()) as T;
}

export const api = {
  download,
  upload,
  /** Datei per POST erzeugen und herunterladen (Angaben im Body statt in der Adresse) */
  downloadPost: (path: string, body: unknown, fallbackName: string) => download(path, undefined, fallbackName, body),
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};
