/** Anfragepfade müssen der Schreibweise der Route entsprechen; Parameter sind davon ausgenommen. */
import type { FastifyInstance } from 'fastify';
import { notFound } from './util.js';

export function isPlainPath(route: string, url: string): boolean {
  const raw = url.split(/[?;#]/, 1)[0]!.split('/');
  const pattern = route.split('/');
  return raw.length === pattern.length && pattern.every((part, i) => part.includes(':') || part === raw[i]);
}

/** Vor der Anmeldeprüfung registrieren */
export function requirePlainPath(app: FastifyInstance): void {
  app.addHook('onRequest', async (req) => {
    const route = req.routeOptions.url;
    if (route !== undefined && !isPlainPath(route, req.url)) throw notFound();
  });
}
