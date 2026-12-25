/** Demo-Daten für das Whiteboard (ohne Backend): eine Netzskizze und ein zweiter Teilnehmer mit Cursor. */
import type { El } from '../pages/tools/Whiteboard';
import { ctx, demoAtSite, demoNewSite } from './demoTaskSites';

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const WB1 = '6b1f3c2a-9d4e-4f7a-8b21-3c5d7e9f1a20';

const el = (id: string, e: Partial<El> & Pick<El, 'type' | 'x' | 'y'>): El =>
  ({ id: `demo-${id}`, w: 0, h: 0, stroke: '#1f1f1f', fill: 'none', width: 3, z: 1, ...e } as El);

const NETZ: El[] = [
  el('t0', { type: 'text', x: 40, y: 10, text: 'Standort Nord – Zielbild 2027', fontSize: 30, stroke: '#1f1f1f', width: 1, z: 1 }),
  el('r1', { type: 'rect', x: 340, y: 90, w: 200, h: 70, stroke: '#1565c0', z: 2 }),
  el('t1', { type: 'text', x: 362, y: 108, text: 'Firewall fw01\n10.20.0.254', fontSize: 18, stroke: '#1565c0', width: 1, z: 3 }),
  el('r2', { type: 'rect', x: 340, y: 250, w: 200, h: 70, stroke: '#1f1f1f', z: 2 }),
  el('t2', { type: 'text', x: 362, y: 268, text: 'Core-Switch\nVLAN 10/20/50', fontSize: 18, width: 1, z: 3 }),
  el('a1', { type: 'arrow', x: 440, y: 160, points: [0, 0, 0, 88], stroke: '#1f1f1f', z: 2 }),
  el('r3', { type: 'rect', x: 60, y: 420, w: 190, h: 70, stroke: '#2e7d32', z: 2 }),
  el('t3', { type: 'text', x: 80, y: 438, text: 'VLAN 10 Server\n10.20.30.0/24', fontSize: 17, stroke: '#2e7d32', width: 1, z: 3 }),
  el('r4', { type: 'rect', x: 345, y: 420, w: 190, h: 70, stroke: '#ef6c00', z: 2 }),
  el('t4', { type: 'text', x: 365, y: 438, text: 'VLAN 20 Clients\n10.20.40.0/22', fontSize: 17, stroke: '#ef6c00', width: 1, z: 3 }),
  el('r5', { type: 'rect', x: 630, y: 420, w: 190, h: 70, stroke: '#c62828', z: 2 }),
  el('t5', { type: 'text', x: 650, y: 438, text: 'VLAN 50 DMZ\n10.20.50.0/28', fontSize: 17, stroke: '#c62828', width: 1, z: 3 }),
  el('a2', { type: 'arrow', x: 400, y: 320, points: [0, 0, -240, 98], z: 2 }),
  el('a3', { type: 'arrow', x: 440, y: 320, points: [0, 0, 0, 98], z: 2 }),
  el('a4', { type: 'arrow', x: 480, y: 320, points: [0, 0, 245, 98], z: 2 }),
  el('e1', { type: 'ellipse', x: 600, y: 60, w: 180, h: 110, stroke: '#6a1b9a', fill: 'none', z: 2 }),
  el('t6', { type: 'text', x: 640, y: 100, text: 'Internet', fontSize: 20, stroke: '#6a1b9a', width: 1, z: 3 }),
  el('l1', { type: 'line', x: 540, y: 125, points: [0, 0, 62, -10], stroke: '#6a1b9a', z: 2 }),
  el('i1', { type: 'icon', x: 290, y: 100, w: 44, h: 44, text: 'firewall', stroke: '#1565c0', z: 3 }),
  el('i2', { type: 'icon', x: 290, y: 260, w: 44, h: 44, text: 'switch', stroke: '#1f1f1f', z: 3 }),
  el('i3', { type: 'icon', x: 70, y: 500, w: 48, h: 48, text: 'server2', stroke: '#2e7d32', z: 3 }),
  el('i4', { type: 'icon', x: 130, y: 500, w: 48, h: 48, text: 'database', stroke: '#2e7d32', z: 3 }),
  el('i5', { type: 'icon', x: 355, y: 500, w: 48, h: 48, text: 'laptop', stroke: '#ef6c00', z: 3 }),
  el('i6', { type: 'icon', x: 415, y: 500, w: 48, h: 48, text: 'printer2', stroke: '#ef6c00', z: 3 }),
  el('i7', { type: 'icon', x: 560, y: 80, w: 40, h: 40, text: 'cloud', stroke: '#6a1b9a', z: 3 }),
  el('i8', { type: 'icon', x: 780, y: 430, w: 36, h: 36, text: 'shield_lock', stroke: '#c62828', z: 3 }),
  el('p1', { type: 'pen', x: 625, y: 510, points: [0, 0, 20, -8, 60, -12, 110, -6, 160, 2, 220, 6, 250, 0], stroke: '#c62828', width: 4, z: 4 }),
  el('n1', { type: 'note', x: 880, y: 80, w: 220, h: 150, fill: '#fff59d', text: 'Offen: Regel 4711 entfernen, Reverse Proxy nur 443 aus der DMZ', fontSize: 16, width: 1, z: 5 }),
  el('n2', { type: 'note', x: 880, y: 260, w: 220, h: 130, fill: '#a5d6a7', text: 'Change CHG-2026-131 am 18.12. – Lara übernimmt', fontSize: 16, width: 1, z: 5 }),
  el('n3', { type: 'note', x: 880, y: 420, w: 220, h: 120, fill: '#90caf9', text: 'WLAN-Gäste in eigenes VLAN 60?', fontSize: 16, width: 1, z: 5 }),
];

interface DemoBoard { id: string; site_id: string; name: string; seq: number; created_by: string; created_at: string; updated_by: string; updated_at: string; els: Map<string, El> }
const boards: DemoBoard[] = [
  { id: WB1, site_id: 'st1', name: 'Netzplan Standort Nord', seq: 42, created_by: 'Max Beispiel', created_at: ago(60 * 26), updated_by: 'Lara Muster', updated_at: ago(3), els: new Map(NETZ.map((e) => [e.id, e])) },
  { id: '0c4e8a1b-2f3d-4e5a-9b6c-7d8e9f0a1b2c', site_id: 'st1', name: 'Retro Dezember', seq: 17, created_by: 'Lara Muster', created_at: ago(60 * 72), updated_by: 'Tim Beispiel', updated_at: ago(60 * 20), els: new Map() },
  { id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', site_id: 'st1', name: 'Ablauf Laptop-Ausgabe', seq: 8, created_by: 'Lena Weber', created_at: ago(60 * 24 * 6), updated_by: 'Lena Weber', updated_at: ago(60 * 24 * 2), els: new Map() },
  { id: '5d2e7f10-3b4c-4d8e-a1f6-2c9b8a7e6d50', site_id: 'st3', name: 'Raumplan Leitstelle', seq: 6, created_by: 'Tom Muster', created_at: ago(60 * 50), updated_by: 'Kim Nord', updated_at: ago(60 * 5),
    els: new Map(NETZ.filter((e) => ['r2', 't2', 'n1'].includes(e.id.slice(5))).map((e) => [e.id, e])) },
];
const OTHER = [{ client: 'demo-lara', name: 'Lara Muster', x: 700, y: 330, color: '#2e7d32' }];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function demoWhiteboard(method: string, path: string, query: URLSearchParams, body: unknown): Promise<unknown> {
  if (path === '/api/whiteboards' && method === 'GET') {
    return demoAtSite(boards, query.get('site')).map((b) => ({ id: b.id, ...demoNewSite(b.site_id), name: b.name, seq: String(b.seq), created_by: b.created_by, created_at: b.created_at, updated_by: b.updated_by,
      updated_at: b.updated_at, elements: b.els.size || (b.seq > 10 ? 12 : 5), online: b.id === WB1 ? 1 : 0 }));
  }
  if (path === '/api/whiteboards' && method === 'POST') {
    const b: DemoBoard = { id: crypto.randomUUID(), site_id: demoNewSite((body as { site_id?: string }).site_id).site_id, name: (body as { name: string }).name, seq: 0, created_by: ctx.name, created_at: new Date().toISOString(),
      updated_by: ctx.name, updated_at: new Date().toISOString(), els: new Map() };
    boards.unshift(b);
    return { id: b.id, name: b.name };
  }
  const m = /^\/api\/whiteboards\/([0-9a-f-]{36})(?:\/(ops|changes|presence))?$/.exec(path);
  if (!m) return undefined;
  const b = demoAtSite(boards).find((x) => x.id === m[1]);
  if (!b) throw new Error('Whiteboard nicht gefunden');
  if (!m[2] && method === 'GET') return { id: b.id, ...demoNewSite(b.site_id), name: b.name, seq: String(b.seq), elements: [...b.els.values()], presence: b.id === WB1 ? OTHER : [] };
  if (!m[2] && method === 'PUT') { b.name = (body as { name: string }).name; return { ok: true }; }
  if (!m[2] && method === 'DELETE') { boards.splice(boards.indexOf(b), 1); return { ok: true }; }
  if (m[2] === 'ops') {
    b.seq++;
    for (const o of (body as { ops: ({ op: 'put'; el: El } | { op: 'del'; id: string })[] }).ops) { if (o.op === 'put') b.els.set(o.el.id, o.el); else b.els.delete(o.id); }
    return { seq: String(b.seq) };
  }
  if (m[2] === 'presence') return { ok: true };
  // changes: in der Demo kommt nichts Neues – wie Long-Polling 25 s warten
  if (query.get('wait') !== '0') await sleep(25_000);
  return { seq: String(b.seq), name: b.name, changes: [], presence: b.id === WB1 ? OTHER : [] };
}
