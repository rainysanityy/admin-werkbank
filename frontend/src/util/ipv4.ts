/** Kleine IPv4-Helfer für die Subnetzansicht (freie Adressen, Auslastung). */
export function ipToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!;
}

export function intToIp(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export interface V4Range { network: number; broadcast: number; prefix: number; firstHost: number; lastHost: number; size: number }

export function parseCidr(cidr: string): V4Range | null {
  const [ip, p] = cidr.split('/');
  const base = ipToInt(ip ?? '');
  const prefix = Number(p);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (base & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const firstHost = prefix >= 31 ? network : network + 1;
  const lastHost = prefix >= 31 ? broadcast : broadcast - 1;
  return { network, broadcast, prefix, firstHost, lastHost, size: lastHost - firstHost + 1 };
}

/** Erste freie Adressen im Netz (ohne Netz-/Broadcastadresse, Gateway und belegte Adressen). */
export function freeAddresses(cidr: string, used: Iterable<string>, limit = 10): string[] {
  const r = parseCidr(cidr);
  if (!r) return [];
  const taken = new Set<number>();
  for (const u of used) { const n = ipToInt(u); if (n !== null) taken.add(n); }
  const out: string[] = [];
  // große Netze nicht vollständig durchlaufen
  const end = Math.min(r.lastHost, r.firstHost + 65_535);
  for (let n = r.firstHost; n <= end && out.length < limit; n++) {
    if (!taken.has(n)) out.push(intToIp(n));
  }
  return out;
}
