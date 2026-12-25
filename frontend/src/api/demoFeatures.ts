/**
 * Demo-Daten für Wartungsfenster, Patch-Stand, globale Suche, Web-SSH und Dokumentation.
 * Nur im Demo-Build (VITE_DEMO=1) geladen.
 */
import { ctx as demoSiteCtx, demoAtSite, demoNewSite } from './demoTaskSites';
import type { DocAccessRole, DocDetail, DocFolder, DocItem, HostItem, HostOrder, MaintenanceInput, MaintenanceWindow, MonitorListItem, PatchHost, PatchHostDetails, PatchPackage, PublicMaintenance, RdpSession, RecordingRetention, SearchHit, SshSession, SshSnippet } from './types';
import { SNIPPET_BUILTINS } from './sshSnippetBuiltins';
import { DOC_TEMPLATES } from '../pages/docTemplates';

/** Demo: Schnellbefehle (nur im Speicher) */
const snip = (id: string, sort: number, name: string, category: string, steps: [string, boolean?][], o: Partial<SshSnippet> = {}): SshSnippet => {
  const chain = o.chain ?? 'and';
  const st = steps.map(([cmd, confirm]) => ({ cmd, confirm: !!confirm }));
  return { id, host_id: null, name, category, steps: st, chain, command: st.map((x) => x.cmd).join(chain === 'and' ? ' && ' : '; '),
    run: true, pinned: false, confirm: st.some((x) => x.confirm), sort, ...o };
};
const SNIPPETS: SshSnippet[] = [
  snip('sn1', 1, 'Fehlerhafte Dienste', 'Dienste', [['systemctl --failed']], { pinned: true }),
  snip('sn2', 2, 'Plattenplatz', 'System', [['df -h -x tmpfs -x devtmpfs']], { pinned: true }),
  snip('sn3', 3, 'Sicherheitsupdates prüfen', 'Pakete', [['sudo dnf check-update --security']], { pinned: true }),
  snip('sn4', 4, 'Journal (Fehler)', 'Logs', [['journalctl -p err -b --no-pager | tail -20']], { pinned: true }),
  snip('sn5', 5, 'Neustart', 'System', [['sudo systemctl reboot', true]]),
  snip('sn6', 6, 'Logs folgen …', 'Logs', [['journalctl -fu ']], { run: false }),
  snip('sn7', 7, 'Updates einspielen', 'Pakete', [['sudo dnf -y upgrade --refresh'], ['sudo needs-restarting -r']], { pinned: true }),
  snip('sn8', 8, 'Systemüberblick', 'System', [['uptime'], ['free -h'], ['df -h /']], { chain: 'seq' }),
  snip('sn9', 9, 'nginx neu laden', 'Dienste', [['sudo nginx -t'], ['sudo systemctl reload nginx']]),
  snip('sn10', 10, 'Speicherfresser', 'System', [['ps aux --sort=-%mem | head -8']]),
  snip('sn11', 11, 'Container-Status', 'Dienste', [["docker ps --format 'table {{.Names}}\t{{.Status}}'"]], { host_id: 'h6', host_name: 'srv-db01' }),
  snip('sn12', 12, 'Logs eines Dienstes', 'Logs', [['journalctl -u {{Dienst}} -n 50 --no-pager']]),
  // mitgeliefert (wie beim ersten Öffnen angelegt), „Patch-Agent jetzt melden“ angeheftet
  ...SNIPPET_BUILTINS.map((b, i) => snip(`sb-${b.key}`, 20 + i, b.name, b.category, b.steps.map((s) => [s.cmd, s.confirm] as [string, boolean]),
    { chain: b.chain, run: b.run, description: b.description, builtin: b.key, builtin_rev: b.rev, pinned: b.key === 'agent-run' || b.key === 'hardening-quick' })),
];
const BUILTIN_HIDDEN = new Set<string>();
/** Demo: Reihenfolge und Favoriten je Startseite (nur im Speicher) */
const HOST_ORDER: Record<'ssh' | 'rdp', HostOrder> = {
  ssh: { host_ids: [], favorites: ['h6', 'h1'] },
  rdp: { host_ids: ['h3', 'h10', 'h2'], favorites: ['h3', 'h10'] },
};

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const inDaysIso = (d: number) => { const x = new Date(now + d * 86_400_000); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
/** Konten für „Verantwortlich“ (wie werkbank_people) */
const DOC_PEOPLE = [{ sub: 'u2', name: 'Lara Muster' }, { sub: 'demo-uhd', name: 'Lena Weber' }, { sub: 'demo', name: 'Max Beispiel' }, { sub: 'demo-lead', name: 'Sabine Hoffmann' }, { sub: 'u3', name: 'Tim Beispiel' }];
const ownerSub = (name: string) => DOC_PEOPLE.find((p) => p.name.toLowerCase() === name.trim().toLowerCase())?.sub ?? null;
type DocReviewRow = NonNullable<DocDetail['reviews']>[number];
const DOC_REVIEWS: Record<string, DocReviewRow[]> = {
  d1: [{ id: 'rv1', version: 4, reviewed_by: 'Max Beispiel', reviewed_at: ago(60 * 24 * 170), note: 'Schutzbedarf und Bausteine unverändert', next_due: '2027-06-30' },
    { id: 'rv0', version: 3, reviewed_by: 'Lara Muster', reviewed_at: ago(60 * 24 * 540), note: '', next_due: null }],
  d5: [{ id: 'rv2', version: 2, reviewed_by: 'Max Beispiel', reviewed_at: ago(60 * 24 * 178), note: 'Telefonnummern geprüft', next_due: null }],
};
/** Dienststelle ergänzen: ohne Angabe Hauptstandort (st1) */
type Sited<T> = Omit<T, 'site_id' | 'site_name'> & { site_id?: string };
const SITE_NAMES: Record<string, string> = { st1: 'Hauptstandort', st2: 'Nebenstandort', st3: 'Außenstelle Nord' };
const sited = <T extends { site_id?: string }>(x: T) => ({ ...x, site_id: x.site_id ?? 'st1', site_name: SITE_NAMES[x.site_id ?? 'st1']! });
const seenBy = (list: { site_id?: string }[], ctx: DemoCtx, at: string | null) =>
  list.map(sited).filter((x) => (at ? x.site_id === at : !ctx.sites || ctx.sites.includes(x.site_id)));
const RDP_FP = 'a4:71:0e:c2:9b:3d:58:f6:11:e0:7a:4c:d9:62:85:3b:fe:20:c7:91:5a:0d:b4:36:e8:13:9f:6c:27:d5:40:8b';
const RDP_PINNED = new Set<string>(['h2']);
const RDP_HOST_ID: Record<string, string> = { dc01: 'h3', dc02: 'h10', 'srv-file01': 'h2', 'nord-file01': 'h32' };
const rdpS = (id: string, who: string, host: string, ip: string, login: string, domain: string, cred: string, startMin: number, lenMin: number | null, status: RdpSession['status'], reason = '', rec = 0): Sited<RdpSession> => ({
  id, username: who.toLowerCase().replace(/[^a-z]/g, ''), display_name: who, host_id: RDP_HOST_ID[host] ?? null, hostname: host, target_ip: ip, port: 3389, login_user: login, login_domain: domain, vault_name: cred,
  client_ip: '10.20.0.15', status, kill_requested: false, cert_sha256: RDP_FP, created_at: ago(startMin), started_at: ago(startMin), ended_at: lenMin === null ? null : ago(startMin - lenMin),
  end_reason: reason, bytes_out: rec * 3, rec_chunks: rec ? Math.ceil(rec / 400000) : 0, rec_bytes: rec, width: 1600, height: 900 });
const RDP_SESSIONS: Sited<RdpSession>[] = [
  { ...rdpS('r5', 'Tom Muster', 'nord-file01', '10.40.0.20', 'Administrator', '', 'Lokaler Admin nord-file01', 60 * 4, 26, 'ended', 'Browser getrennt', 4_900_000), client_ip: '10.40.1.12', site_id: 'st3' },
  rdpS('r1', 'Lara Muster', 'dc01', '10.20.30.5', 'adm-lmuster', 'ZSAN', 'Domänen-Admin (Tier 1)', 12, null, 'active', '', 3_400_000),
  rdpS('r2', 'Max Beispiel', 'srv-file01', '10.20.30.20', 'Administrator', '', 'Lokaler Admin srv-file01', 60 * 5, 34, 'ended', 'Browser getrennt', 18_700_000),
  rdpS('r3', 'Max Beispiel', 'dc02', '10.20.30.6', 'adm-mbeispiel', 'ZSAN', 'Domänen-Admin (Tier 1)', 60 * 26, 1, 'failed', 'Anmeldung fehlgeschlagen'),
  rdpS('r4', 'Lara Muster', 'srv-file01', '10.20.30.20', 'Administrator', '', 'Lokaler Admin srv-file01', 60 * 50, 15, 'ended', 'Leerlauf (15 min)', 6_100_000),
];
const at = (min: number) => new Date(now + min * 60_000).toISOString();

export interface DemoCtx { sites?: string[]; hosts: HostItem[]; monitors: MonitorListItem[]; role: 'admin' | 'uhd' | 'lead' | 'extern' }

/* ---------------------------------------------------------------- Wartung */
let MW: (MaintenanceInput & { id: string; created_by: string; created_at: string; updated_by: string | null; updated_at: string; cancelled_at: string | null })[] = [
  { id: 'w1', title: 'Updates Datenbankserver', description: 'Sicherheitsupdates PostgreSQL und Neustart srv-db01.', starts_at: ago(25), ends_at: at(35), all_monitors: false, monitor_ids: ['m7'],
    public: false, announce_hours: 0, created_by: 'mbeispiel', created_at: ago(60 * 26), updated_by: null, updated_at: ago(60 * 26), cancelled_at: null },
  { id: 'w2', title: 'Wartung Service-Portal', description: 'Einspielen der neuen Version. Das Portal ist bis zu 30 Minuten nicht erreichbar.', starts_at: at(60 * 44), ends_at: at(60 * 45),
    all_monitors: false, monitor_ids: ['m1', 'm2'], public: true, announce_hours: 72, created_by: 'mbeispiel', created_at: ago(60 * 5), updated_by: null, updated_at: ago(60 * 5), cancelled_at: null },
  { id: 'w5', title: 'Update Fachanwendung Leitstelle', description: '', starts_at: at(60 * 50), ends_at: at(60 * 51), all_monitors: false, monitor_ids: ['m31'],
    public: false, announce_hours: 48, created_by: 'tmuster', created_at: ago(60 * 3), updated_by: null, updated_at: ago(60 * 3), cancelled_at: null, site_id: 'st3' },
  { id: 'w3', title: 'Stromwartung Rechenzentrum 1', description: 'USV-Prüfung durch den Hersteller.', starts_at: ago(60 * 24 * 9), ends_at: ago(60 * 24 * 9 - 120), all_monitors: true, monitor_ids: [],
    public: true, announce_hours: 168, created_by: 'tadmin', created_at: ago(60 * 24 * 20), updated_by: null, updated_at: ago(60 * 24 * 20), cancelled_at: null },
];
const mwState = (w: (typeof MW)[number]): MaintenanceWindow['state'] => w.cancelled_at ? 'cancelled' : Date.parse(w.ends_at) <= Date.now() ? 'done' : Date.parse(w.starts_at) <= Date.now() ? 'active' : 'planned';
export const demoMaintActive = (monitorId: string) => MW.some((w) => mwState(w) === 'active' && (w.all_monitors || w.monitor_ids.includes(monitorId)));
export function demoPublicMaintenances(publicNames: Map<string, string>): PublicMaintenance[] {
  return MW.filter((w) => w.public && !w.cancelled_at && Date.parse(w.ends_at) > Date.now() && Date.parse(w.starts_at) - w.announce_hours * 3600_000 <= Date.now())
    .map((w) => ({ title: w.title, description: w.description, startsAt: w.starts_at, endsAt: w.ends_at, active: mwState(w) === 'active', allServices: w.all_monitors,
      services: w.monitor_ids.map((id) => publicNames.get(id)).filter((x): x is string => !!x) }));
}

/* ---------------------------------------------------------------- Patch-Stand */
const P = (name: string, from: string, to: string, security = false, x: Partial<PatchPackage> = {}): PatchPackage => ({ name, from, to, security, ...x });
const hist = (...counts: number[]) => counts.map((c, i) => ({ date: new Date(Date.now() - (counts.length - i) * 7 * 86400_000).toISOString().slice(0, 10), count: c }));
type Rep = Partial<PatchHost> & { packages?: PatchPackage[]; details?: PatchHostDetails };
const REPORTS: Record<string, Rep> = {
  h31: { token_hint: 'Nd4r', os_name: 'AlmaLinux', os_version: '10.3', pkg_manager: 'dnf', kernel_running: '6.12.0-55.el10.x86_64', kernel_latest: '6.12.0-55.el10.x86_64',
    reboot_required: false, updates_total: 2, updates_security: 1, security_since: ago(60 * 24 * 2), last_update_at: ago(60 * 24 * 9), uptime_s: 86400 * 9, reported_at: ago(17),
    packages: [P('openssl-libs', '3.5.1-2.el10', '3.5.1-4.el10', true, { repo: 'baseos', severity: 'important', cves: ['CVE-2026-31790'] }), P('curl', '8.12.1-2.el10', '8.12.1-3.el10', false, { repo: 'appstream' })] },
  h1: { token_hint: 'Q2x9', os_name: 'Fedora Linux', os_version: '43 (Server Edition)', pkg_manager: 'dnf', kernel_running: '6.17.9-300.fc43.x86_64', kernel_latest: '6.17.11-300.fc43.x86_64',
    reboot_required: true, updates_total: 3, updates_security: 0, last_update_at: ago(60 * 30), uptime_s: 86400 * 12, reported_at: ago(14),
    packages: [P('podman', '5.6.2-1.fc43', '5.6.3-1.fc43', false, { repo: 'updates', advisory: 'FEDORA-2026-7c1e0a4b2d' }), P('vim-minimal', '9.1.1800-1.fc43', '9.1.1900-1.fc43', false, { repo: 'updates', advisory: 'FEDORA-2026-3f9a1d0e55' }),
      P('tzdata', '2025b-1.fc43', '2025c-1.fc43', false, { repo: 'updates', advisory: 'FEDORA-2026-b08c2e7f19' })],
    details: { auto_updates: 'dnf5-automatic, security, installiert', reboot_reasons: ['Kernel 6.17.11-300.fc43.x86_64 installiert, läuft noch 6.17.9-300.fc43.x86_64', 'Seit dem Start aktualisiert: kernel-core, glibc, systemd'],
      services_restart: ['dbus-broker.service', 'chronyd.service'], kernels: ['6.17.8-300.fc43.x86_64', '6.17.9-300.fc43.x86_64', '6.17.11-300.fc43.x86_64'],
      repos: ['fedora', 'updates', 'docker-ce-stable'], history: hist(14, 3, 22, 41, 7, 18) } },
  h9: { token_hint: 'aW3k', os_name: 'Fedora Linux', os_version: '43 (Server Edition)', pkg_manager: 'dnf', kernel_running: '6.17.11-300.fc43.x86_64', kernel_latest: '6.17.11-300.fc43.x86_64',
    reboot_required: false, updates_total: 0, updates_security: 0, last_update_at: ago(60 * 20), uptime_s: 86400 * 1 + 3600 * 4, reported_at: ago(31), packages: [] },
  h6: { token_hint: 'Zt0p', os_name: 'Rocky Linux', os_version: '10.1 (Red Quartz)', pkg_manager: 'dnf', kernel_running: '6.12.0-55.el10.x86_64', kernel_latest: '6.12.0-55.el10.x86_64',
    reboot_required: false, updates_total: 6, updates_security: 3, security_since: ago(60 * 24 * 9), last_update_at: ago(60 * 24 * 31), uptime_s: 86400 * 47, reported_at: ago(8),
    packages: [P('openssl-libs', '3.5.1-2.el10', '3.5.1-4.el10', true, { repo: 'baseos', advisory: 'RLSA-2026:10377', severity: 'important', cves: ['CVE-2026-31790', 'CVE-2026-31791', 'CVE-2026-32004'] }),
      P('postgresql17-server', '17.6-1PGDG', '17.7-1PGDG', true, { repo: 'pgdg17', cves: ['CVE-2026-28112'] }),
      P('glibc', '2.39-37.el10', '2.39-43.el10', true, { repo: 'baseos', advisory: 'RLSA-2026:10390', severity: 'moderate', cves: ['CVE-2026-0915'] }),
      P('curl', '8.12.1-2.el10', '8.12.1-3.el10', false, { repo: 'appstream', advisory: 'RLBA-2026:10412' }), P('rsyslog', '8.2412.0-1.el10', '8.2412.0-2.el10', false, { repo: 'appstream', advisory: 'RLBA-2026:10388' }),
      P('tuned', '2.25.1-1.el10', '2.26.0-1.el10', false, { repo: 'baseos', advisory: 'RLEA-2026:10401' })],
    details: { auto_updates: '', reboot_reasons: [], services_restart: [], kernels: ['6.12.0-52.el10.x86_64', '6.12.0-55.el10.x86_64'],
      repos: ['baseos', 'appstream', 'extras', 'pgdg17', 'pgdg-common'], history: hist(31, 12, 0, 54).filter((h) => h.count) } },
  h4: { token_hint: 'Lm7e', os_name: 'Debian GNU/Linux', os_version: '13 (trixie)', pkg_manager: 'apt', kernel_running: '6.12.48+deb13-amd64', kernel_latest: '6.12.57+deb13-amd64',
    reboot_required: true, updates_total: 4, updates_security: 2, security_since: ago(60 * 26), last_update_at: ago(60 * 24 * 6), uptime_s: 86400 * 6, reported_at: ago(22),
    packages: [P('linux-image-amd64', '6.12.48-1', '6.12.57-1', true, { repo: 'Debian-Security:13/stable-security' }), P('nginx', '1.26.3-3', '1.26.3-3+deb13u1', true, { repo: 'Debian-Security:13/stable-security' }),
      P('libc-bin', '2.41-12', '2.41-12+deb13u1', false, { repo: 'Debian:13.2/stable' }), P('base-files', '13.8', '13.9', false, { repo: 'Debian:13.2/stable' })],
    details: { auto_updates: '', reboot_reasons: ['Neustart verlangt von: linux-image-6.12.57+deb13-amd64'], services_restart: ['nginx.service'],
      kernels: ['6.12.48+deb13-amd64', '6.12.57+deb13-amd64'], repos: ['http://deb.debian.org/debian trixie/main', 'http://security.debian.org/debian-security trixie-security/main'], history: hist(9, 0, 17).filter((h) => h.count) } },
  h5: { token_hint: 'Rb4c', os_name: 'Fedora Linux', os_version: '43 (Server Edition)', pkg_manager: 'dnf', kernel_running: '6.17.9-300.fc43.x86_64', kernel_latest: '6.17.9-300.fc43.x86_64',
    reboot_required: false, updates_total: 9, updates_security: 1, security_since: ago(60 * 24 * 3), last_update_at: ago(60 * 24 * 14), uptime_s: 86400 * 14, reported_at: ago(60 * 70), agent_version: '1.1.0', packages: [P('borgbackup', '1.4.1-1.fc43', '1.4.2-1.fc43', true)] },
  h3: { token_hint: 'Wn5x', os_name: 'Windows Server 2025 Standard', os_version: '10.0.26100.6899', pkg_manager: 'windows', reboot_required: false, updates_total: 1, updates_security: 1,
    security_since: ago(60 * 5), last_update_at: ago(60 * 24 * 13), uptime_s: 86400 * 13, reported_at: ago(40),
    packages: [P('KB5070773', '', '2025-12', true, { title: '2025-12 Kumulatives Update für Microsoft Server Operating System, Version 24H2 für x64-basierte Systeme (KB5070773)', severity: 'critical', repo: 'Sicherheitsupdates', cves: ['CVE-2025-62221', 'CVE-2025-54100', 'CVE-2025-62554', 'CVE-2025-62562'] })],
    details: { auto_updates: 'herunterladen, Installation manuell', reboot_reasons: [], services_restart: [], kernels: [], repos: ['WSUS https://wsus.example.local:8531'], history: hist(3, 2, 4) } },
  h10: { token_hint: 'Vv8q', os_name: 'Windows Server 2025 Standard', os_version: '10.0.26100.7019', pkg_manager: 'windows', reboot_required: false, updates_total: 0, updates_security: 0,
    last_update_at: ago(60 * 24 * 2), uptime_s: 86400 * 2, reported_at: ago(12), packages: [] },
  h11: { token_hint: 'Xy1z', os_name: 'Fedora Linux', os_version: '43 (Server Edition)', pkg_manager: 'dnf', kernel_running: '6.17.11-300.fc43.x86_64', kernel_latest: '6.17.11-300.fc43.x86_64',
    reboot_required: false, updates_total: 0, updates_security: 0, last_update_at: ago(60 * 3), uptime_s: 3600 * 3, reported_at: ago(5), packages: [] },
};
function patchHost(h: HostItem): PatchHost {
  const r = REPORTS[h.id] ?? {};
  return {
    site_id: h.site_id ?? 'st1', site_name: SITE_NAMES[h.site_id ?? 'st1']!,
    host_id: h.id, hostname: h.hostname, ip: h.ip, os: h.os, environment: h.environment, kind: h.kind,
    token_hint: r.token_hint ?? null, agent_since: r.token_hint ? ago(60 * 24 * 30) : null, last_seen_at: r.reported_at ?? null, last_ip: r.reported_at ? h.ip : null,
    reported_at: r.reported_at ?? null, os_name: r.os_name ?? null, os_version: r.os_version ?? null, pkg_manager: r.pkg_manager ?? null,
    kernel_running: r.kernel_running ?? null, kernel_latest: r.kernel_latest ?? null, reboot_required: r.reboot_required ?? null,
    updates_total: r.updates_total ?? null, updates_security: r.updates_security ?? null, last_update_at: r.last_update_at ?? null, uptime_s: r.uptime_s ?? null,
    agent_version: r.agent_version ?? (r.token_hint ? (r.pkg_manager === 'windows' ? '1.3.0-win' : '1.3.0') : null), security_since: r.security_since ?? null,
  };
}

/* ---------------------------------------------------------------- SSH */
const SESSIONS: Sited<SshSession>[] = [
  { id: 's5', username: 'tmuster', display_name: 'Tom Muster', host_id: 'h31', hostname: 'nord-app01', target_ip: '10.40.0.11', port: 22, login_user: 'admin', vault_name: 'Admin-Schlüssel Nord',
    client_ip: '10.40.1.12', status: 'ended', kill_requested: false, host_key_fp: 'SHA256:Kd7wQm2ZrT5vXc9bNp1sLf4hGj8uYe3aRi6oWq0tBzM', created_at: ago(60 * 2), started_at: ago(60 * 2), ended_at: ago(60 * 2 - 9), end_reason: 'Vom Nutzer beendet',
    bytes_out: 22870, rec_chunks: 5, rec_bytes: 4310, cols: 120, rows: 32, site_id: 'st3' },
  { id: 's1', username: 'mbeispiel', display_name: 'Max Beispiel', host_id: 'h6', hostname: 'srv-db01', target_ip: '10.20.30.30', port: 22, login_user: 'admin', vault_name: 'Admin-Schlüssel Linux',
    client_ip: '10.20.10.15', status: 'active', kill_requested: false, host_key_fp: 'SHA256:4YWzxXGw6US1EKl2l3h45koSHummDBifHO8cmwU7G+8', created_at: ago(12), started_at: ago(12), ended_at: null, end_reason: '',
    bytes_out: 48211, rec_chunks: 9, rec_bytes: 9120, cols: 120, rows: 32 },
  { id: 's2', username: 'tadmin', display_name: 'Tina Admin', host_id: 'h5', hostname: 'srv-backup01', target_ip: '10.20.30.40', port: 22, login_user: 'borg', vault_name: 'Deploy-Schlüssel Backup',
    client_ip: '10.20.10.22', status: 'ended', kill_requested: false, host_key_fp: 'SHA256:p3Rk0Nn2xkAq8pTzVb1fJcL0cX8wq4pU2nS1mE6hQyA', created_at: ago(60 * 5), started_at: ago(60 * 5), ended_at: ago(60 * 5 - 18), end_reason: 'Vom Nutzer beendet',
    bytes_out: 120533, rec_chunks: 14, rec_bytes: 15800, cols: 140, rows: 36 },
  { id: 's3', username: 'mbeispiel', display_name: 'Max Beispiel', host_id: 'h1', hostname: 'srv-portal01', target_ip: '10.20.30.11', port: 22, login_user: 'admin', vault_name: 'Admin-Schlüssel Linux',
    client_ip: '10.20.10.15', status: 'ended', kill_requested: false, host_key_fp: 'SHA256:8aL3s1qWm0yZQ7Kc2b5n4xV9tR6pE1fH3jU0oI7kN2M', created_at: ago(60 * 26), started_at: ago(60 * 26), ended_at: ago(60 * 26 - 41), end_reason: 'Leerlauf (15 min)',
    bytes_out: 380112, rec_chunks: 31, rec_bytes: 40200, cols: 120, rows: 32 },
  { id: 's4', username: 'tadmin', display_name: 'Tina Admin', host_id: 'h4', hostname: 'srv-web02', target_ip: '10.20.30.51', port: 22, login_user: 'root', vault_name: 'Admin-Schlüssel Linux',
    client_ip: '10.20.10.22', status: 'failed', kill_requested: false, host_key_fp: null, created_at: ago(60 * 50), started_at: ago(60 * 50), ended_at: ago(60 * 50), end_reason: 'Anmeldung abgelehnt (root-Login gesperrt)',
    bytes_out: 0, rec_chunks: 0, rec_bytes: 0, cols: 120, rows: 32 },
];
const REC_EVENTS: [number, string, string][] = (() => {
  const out: [number, string, string][] = [];
  let t = 0.3;
  const type = (s: string) => { for (const c of s) { out.push([t, 'o', c]); t += 0.06; } };
  const say = (s: string, pause = 0.4) => { out.push([t, 'o', s]); t += pause; };
  say('Last login: Sun Dec 14 09:12:03 2026 from 10.20.30.12\r\n', 0.5);
  say('\x1b[32madmin@srv-db01\x1b[0m:~$ ', 0.6); type('sudo dnf -q check-update --security'); say('\r\n', 1.2);
  say('openssl-libs.x86_64     3.5.1-4.el10    baseos\r\nglibc.x86_64            2.39-43.el10    baseos\r\npostgresql17-server     17.7-1PGDG      pgdg17\r\n', 0.8);
  say('\x1b[32madmin@srv-db01\x1b[0m:~$ ', 0.7); type('systemctl status postgresql-17 --no-pager | head -3'); say('\r\n', 0.6);
  say('\x1b[1;32m●\x1b[0m postgresql-17.service - PostgreSQL 17 database server\r\n     Loaded: loaded (/usr/lib/systemd/system/postgresql-17.service; enabled)\r\n     Active: \x1b[1;32mactive (running)\x1b[0m since Fri 2026-10-28 08:01:44 CET; 47 days ago\r\n', 1);
  say('\x1b[32madmin@srv-db01\x1b[0m:~$ ', 0.8); type('exit'); say('\r\nlogout\r\n', 0.2);
  return out;
})();

/* ---------------------------------------------------------------- Doku */
const FOLDERS: DocFolder[] = [
  { id: 'fw', parent_id: null, name: 'Werkbank-Dokumentation', sort_order: -1, site_id: 'st1' },
  { id: 'f1', parent_id: null, name: 'Konzepte', sort_order: 0, site_id: 'st1' },
  { id: 'f2', parent_id: 'f1', name: 'Informationssicherheit', sort_order: 0, site_id: 'st1' },
  { id: 'f3', parent_id: null, name: 'Betriebshandbücher', sort_order: 1, site_id: 'st1' },
  { id: 'f4', parent_id: null, name: 'Notfallvorsorge', sort_order: 2, site_id: 'st1' },
  { id: 'f5', parent_id: null, name: 'Verträge & Nachweise', sort_order: 3, access_roles: ['lead'], site_id: 'st1' },
  { id: 'fn1', parent_id: null, name: 'Betriebshandbücher', sort_order: 0, site_id: 'st3' },
];
const ISK = `# Informationssicherheitskonzept Admin-Werkbank

| | |
|---|---|
| Geltungsbereich | Admin-Werkbank, Keycloak-Realm, Fedora-Host srv-werkbank01 |
| Verantwortlich (ISB) | Max Beispiel |
| Nächste Überprüfung | 30.06.2027 |

## 1 Einleitung und Geltungsbereich

Die Admin-Werkbank bündelt Werkzeuge der IT-Administration. Sie verarbeitet **Zugangsdaten** (Vault) und **Bildschirmausgaben von SSH-Sitzungen** und hat daher Schutzbedarf *hoch* in Vertraulichkeit und Integrität.

> Grundlage: BSI-Standard 200-2, IT-Grundschutz-Kompendium Edition 2023.

## 2 Strukturanalyse

### 2.1 Anwendungen
- Werkbank (Frontend, Backend, SSH-Gateway)
- Keycloak (gemeinsamer Realm mit dem Service-Portal)
- PostgreSQL 17, OpenBao (Transit)

### 2.2 IT-Systeme
| System | Rolle | Netz |
|---|---|---|
| srv-werkbank01 | Container-Host (rootless Docker) | 10.20.30.0/24 |
| srv-portal01 | Keycloak | 10.20.30.0/24 |

## 3 Schutzbedarfsfeststellung

| Objekt | Vertraulichkeit | Integrität | Verfügbarkeit |
|---|:---:|:---:|:---:|
| Vault | sehr hoch | hoch | normal |
| SSH-Aufzeichnungen | hoch | hoch | normal |
| Dokumentation | hoch | normal | normal |

## 4 Maßnahmen (Auszug)

- [x] Zwei-Faktor-Anmeldung für alle Rollen (REQUIRE_MFA)
- [x] Vault zusätzlich mit eigenem TOTP gesperrt
- [x] Protokoll als Hash-Kette mit HMAC-Prüfpunkten
- [ ] Jährlicher Penetrationstest durch Dritte
`;
const BH = `# Betriebshandbuch Service-Portal

## Überblick

- **Zweck:** Ticketsystem und Self-Service für alle Beschäftigten
- **Verantwortlich:** Tina Admin
- **Server:** \`srv-portal01\` (10.20.30.11)

## Regelbetrieb

### Wöchentliche Aufgaben
- [x] Updates im Wartungsfenster Dienstag 18 Uhr
- [ ] Backup-Wiederherstellung stichprobenartig prüfen

## Datensicherung

\`\`\`
borg list ssh://borg@srv-backup01/./portal
\`\`\`
`;
const NOTFALL_RICH = '{"type": "doc", "content": [{"type": "heading", "attrs": {"level": 1, "textAlign": "center"}, "content": [{"type": "text", "text": "Notfallhandbuch Rechenzentrum 1"}]}, {"type": "paragraph", "content": [{"type": "text", "text": "Einstufung: ", "marks": [{"type": "bold"}]}, {"type": "text", "text": "vertraulich"}, {"type": "text", "text": " · Geltungsbereich: Serverraum A, USV, Klimatisierung"}], "attrs": {"textAlign": "center"}}, {"type": "blockquote", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Im Notfall zuerst: ", "marks": [{"type": "bold"}]}, {"type": "text", "text": "Ruhe bewahren, Personen in Sicherheit bringen, dann die "}, {"type": "text", "text": "Notfallnummer 2222", "marks": [{"type": "bold"}, {"type": "textColor", "attrs": {"color": "red"}}]}, {"type": "text", "text": " anrufen."}]}]}, {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "1 Alarmierung"}]}, {"type": "paragraph", "content": [{"type": "text", "text": "Die Rufbereitschaft wird über die Leitstelle alarmiert. Bei "}, {"type": "text", "text": "Brand oder Wassereintritt", "marks": [{"type": "bold"}]}, {"type": "text", "text": " gilt zusätzlich die Brandschutzordnung, Teil B."}]}, {"type": "table", "content": [{"type": "tableRow", "content": [{"type": "tableHeader", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Rolle"}]}]}, {"type": "tableHeader", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Name"}]}]}, {"type": "tableHeader", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Erreichbar"}]}]}]}, {"type": "tableRow", "content": [{"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Notfallbeauftragte/r"}]}]}, {"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Max Beispiel"}]}]}, {"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "0171 0000001"}]}]}]}, {"type": "tableRow", "content": [{"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Rufbereitschaft Linux"}]}]}, {"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Tina Admin"}]}]}, {"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "0171 0000002"}]}]}]}, {"type": "tableRow", "content": [{"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Haustechnik (24/7)"}]}]}, {"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Leitstelle"}]}]}, {"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "2222", "marks": [{"type": "textColor", "attrs": {"color": "red"}}]}]}]}]}]}, {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "2 Sofortmaßnahmen bei Stromausfall"}]}, {"type": "orderedList", "attrs": {"start": 1}, "content": [{"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "USV-Status in der Werkbank prüfen ("}, {"type": "text", "text": "Uptime → USV Serverraum", "marks": [{"type": "italic"}]}, {"type": "text", "text": ")."}]}]}, {"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Restlaufzeit unter 10 Minuten: "}, {"type": "text", "text": "kontrolliertes Herunterfahren", "marks": [{"type": "bold"}, {"type": "highlight", "attrs": {"color": "yellow"}}]}, {"type": "text", "text": " nach Liste in Kapitel 4."}]}]}, {"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Netzersatzanlage beobachten, Anlauf im Betriebsbuch vermerken."}]}]}]}, {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "3 Checkliste Wiederanlauf"}]}, {"type": "taskList", "content": [{"type": "taskItem", "attrs": {"checked": true}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Klimatisierung läuft, Raumtemperatur unter 27 °C"}]}]}, {"type": "taskItem", "attrs": {"checked": true}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Storage und Datenbankserver zuerst starten"}]}]}, {"type": "taskItem", "attrs": {"checked": false}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "OpenBao mit drei Schlüsselteilen entsperren"}]}]}, {"type": "taskItem", "attrs": {"checked": false}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Statusseite: Wartungsfenster beenden"}]}]}]}, {"type": "paragraph", "content": [{"type": "text", "text": "Hinweis: ", "marks": [{"type": "bold"}]}, {"type": "text", "text": "Nach jedem Notfall ist eine "}, {"type": "text", "text": "Nachbereitung innerhalb von 5 Arbeitstagen", "marks": [{"type": "bold"}, {"type": "highlight", "attrs": {"color": "green"}}]}, {"type": "text", "text": " Pflicht (BSI-Standard 200-4)."}]}]}';

/** Mitgelieferte Doku (auf dem Server aus docs/src des Repositorys) */
const BUNDLED: [string, string, DocItem['classification'], string, string][] = [
  ['Benutzerhandbuch', 'Benutzerhandbuch', 'intern', '1.0', 'Admin-Werkbank – Bedienung für Administratorinnen und Administratoren'],
  ['Installationsanleitung', 'Installationsanleitung', 'intern', '1.0', 'Admin-Werkbank – Erstinstallation auf Fedora Server mit rootless Docker'],
  ['Infosicherheitskonzept', 'Informationssicherheitskonzept', 'vertraulich', '1.2', 'Admin-Werkbank – Schutzbedarf, Risiken, Maßnahmen (BSI IT-Grundschutz / NIST)'],
  ['Datenschutzkonzept', 'Datenschutzkonzept', 'intern', '1.2', 'Admin-Werkbank – Verarbeitung personenbezogener Daten nach DSGVO/BDSG'],
  ['Betriebskonzept', 'Betriebskonzept', 'intern', '1.2', 'Admin-Werkbank – Betrieb, Datensicherung, Wartung und Störungsbehebung'],
  ['Kryptokonzept', 'Kryptokonzept', 'vertraulich', '0.9', 'Admin-Werkbank – Verfahren, Schlüsselverwaltung und OpenBao (BSI CON.1, TR-02102)'],
  ['Rollen-und-Berechtigungskonzept', 'Rollen- und Berechtigungskonzept', 'intern', '1.5', 'Admin-Werkbank – Rollen, Vergabe, Rezertifizierung (BSI ORP.4)'],
];
let DOCS: (DocItem & { content: string | null; versions: DocDetail['versions'] })[] = [
  ...BUNDLED.map(([key, title, cls, ed, sub], i) => ({
    ...mkDoc(`dw${i}`, 'fw', 'page', title, cls, 'freigegeben', ['Werkbank', /konzept/i.test(key) ? 'Konzept' : 'Anleitung'], '', null, 1,
      `*${sub}*\n\nFassung ${ed}, Dezember 2026 · Einstufung: ${cls === 'vertraulich' ? 'Vertraulich – nur für den internen Gebrauch' : 'Intern'}\n\n# Hinweis\n\n> **Demo:** Auf dem Server steht hier der vollständige Text aus dem Repository (docs/src). Er wird bei jedem Update, das eine neue Fassung enthält, als neue Version eingespielt. Das PDF mit allen Abbildungen gibt es über die Schaltfläche **PDF**.\n`,
      60 * 24, 'werkbank'),
    approved_by: 'Werkbank (mitgeliefert)', system_key: key,
  })),
  { ...mkDoc('d1', 'f2', 'page', 'Informationssicherheitskonzept Admin-Werkbank', 'vertraulich', 'freigegeben', ['BSI', 'ISMS'], 'Max Beispiel', '2027-06-30', 4, ISK, 60 * 24 * 12, 'mbeispiel'),
    review_months: 12, reviewed_at: ago(60 * 24 * 170), reviewed_by: 'Max Beispiel' },
  { ...mkDoc('d4', 'f3', 'page', 'Betriebshandbuch Service-Portal', 'intern', 'freigegeben', ['Portal', 'srv-portal01'], 'Lara Muster', inDaysIso(-3), 3, BH, 60 * 24 * 5, 'tadmin'), review_months: 12 },
  { ...mkDoc('d5', 'f4', 'page', 'Notfallhandbuch Rechenzentrum 1', 'vertraulich', 'entwurf', ['Notfall', 'BSI 200-4'], 'Max Beispiel', inDaysIso(5), 3, NOTFALL_RICH, 60 * 24 * 2, 'mbeispiel'), format: 'richtext' as const,
    review_months: 6, reviewed_at: ago(60 * 24 * 178), reviewed_by: 'Max Beispiel' },
  { ...mkDoc('d8', 'f3', 'page', 'Serverdokumentation srv-db01', 'intern', 'freigegeben', ['srv-db01', 'Datenbank'], 'Tim Beispiel', inDaysIso(21), 2,
    DOC_TEMPLATES.find((t) => t.id === 'server')!.content('Serverdokumentation srv-db01', { host: { id: 'h6', hostname: 'srv-db01', ip: '10.20.30.30', mac: null, kind: 'vm', environment: 'prod', os: 'Rocky Linux 10',
      purpose: 'PostgreSQL für Fachanwendungen', location: 'RZ 1, Cluster 1', responsible: 'Tim Beispiel', tags: [], notes: '', subnet_name: 'Server-Netz', vlan: 30 } }), 60 * 24 * 40, 'tbeispiel'), review_months: 12 },
  { ...mkDoc('d9', 'f3', 'page', 'Störungsbericht Backup-Server 18.12.2026', 'intern', 'entwurf', ['Störung', 'srv-backup01'], 'Max Beispiel', null, 1,
    DOC_TEMPLATES.find((t) => t.id === 'stoerung')!.content('Störungsbericht Backup-Server 18.12.2026', { owner: 'Max Beispiel' }), 90, 'mbeispiel') },
  { ...mkDoc('dn1', 'fn1', 'page', 'Betriebshandbuch Leitstelle Nord', 'intern', 'freigegeben', ['Leitstelle'], 'Tom Muster', inDaysIso(12), 2, BH, 60 * 24 * 9, 'tmuster'), owner_sub: 'p4', review_months: 12 },
  mkDoc('dn2', 'fn1', 'page', 'Netzplan Außenstelle Nord', 'intern', 'entwurf', ['Netz'], 'Tom Muster', null, 1, BH, 60 * 5, 'tmuster'),
  mkDoc('d6', 'f5', 'file', 'Wartungsvertrag Firewall 2026', 'vertraulich', 'freigegeben', ['Vertrag'], 'Einkauf', null, 1, null, 60 * 24 * 90, 'tadmin', ['Wartungsvertrag_Firewall_2026.pdf', 'application/pdf', 482113]),
  mkDoc('d7', 'f3', 'file', 'Netzplan Gebäude A', 'intern', 'veraltet', ['Netz'], 'Tina Admin', null, 2, null, 60 * 24 * 200, 'tadmin', ['Netzplan_Gebaeude_A.vsdx', 'application/vnd.ms-visio.drawing', 1290331]),
];
function mkDoc(id: string, folder: string | null, kind: 'page' | 'file', title: string, cls: DocItem['classification'], status: DocItem['status'], tags: string[], owner: string,
  review: string | null, version: number, content: string | null, minAgo: number, by: string, file?: [string, string, number]) {
  return {
    id, folder_id: folder, kind, title, classification: cls, status, tags, owner, owner_sub: ownerSub(owner), review_due: review, version,
    review_months: null as number | null, reviewed_at: null as string | null, reviewed_by: '',
    approved_by: status === 'freigegeben' ? 'mbeispiel' : null, approved_at: status === 'freigegeben' ? ago(minAgo - 30) : null,
    created_by: by, created_at: ago(minAgo + 60 * 24 * 30), updated_by: by, updated_at: ago(minAgo),
    site_id: FOLDERS.find((f) => f.id === folder)?.site_id ?? 'st1',
    file_name: file?.[0] ?? null, file_mime: file?.[1] ?? null, file_size: file?.[2] ?? null,
    review_overdue: !!review && review < new Date().toISOString().slice(0, 10), content,
    versions: Array.from({ length: version }, (_, i) => ({
      version: version - i, comment: i === version - 1 ? 'Angelegt' : ['Kapitel 4 ergänzt', 'Schutzbedarf überarbeitet', 'Korrekturen nach Review', 'Tabellen aktualisiert'][i % 4]!,
      created_by: i % 2 ? 'tadmin' : by, created_at: ago(minAgo + i * 60 * 24 * 7), file_name: file?.[0] ?? null, file_size: file ? file[2] - i * 1000 : null,
      file_sha256: file ? 'b7f2c4d81e0a9f3d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a3928170615' : null, content_size: content ? content.length - i * 120 : null,
    })),
  };
}
const siteName = (id: string) => demoNewSite(id).site_name;
const docItem = (d: (typeof DOCS)[number]): DocItem => { const { content: _c, versions: _v, ...rest } = d; return { ...rest, site_name: siteName(d.site_id) }; };

/* ---------------------------------------------------------------- Router */
/** Steckbrief: Wartung, Patch-Stand, Doku, Sitzungen eines Servers (Demo) */
export function demoProfileParts(h: HostItem, ctx: DemoCtx) {
  const mon = ctx.monitors.filter((m) => m.host_id === h.id).map((m) => m.id);
  const ph = patchHost(h);
  const agent = !!ph.token_hint;
  const overdue = !!ph.security_since && Date.parse(ph.security_since) < Date.now() - 7 * 86_400_000;
  const stale = agent && (!ph.last_seen_at || Date.parse(ph.last_seen_at) < Date.now() - 48 * 3_600_000);
  const lc = h.hostname.toLowerCase();
  return {
    maintenance: MW.filter((w) => !w.cancelled_at && Date.parse(w.ends_at) > Date.now() && (w.all_monitors || w.monitor_ids.some((id) => mon.includes(id))))
      .map((w) => ({ id: w.id, title: w.title, starts_at: w.starts_at, ends_at: w.ends_at, all_monitors: w.all_monitors, state: mwState(w) === 'active' ? 'active' as const : 'planned' as const })),
    patch: { ...ph, agent, overdue, stale },
    docs: demoAtSite(DOCS).filter((d) => d.tags.some((t) => t.toLowerCase() === lc || t === h.ip) || d.title.toLowerCase().includes(lc))
      .map((d) => ({ id: d.id, title: d.title, kind: d.kind, status: d.status, classification: d.classification, updated_at: d.updated_at, folder: FOLDERS.find((f) => f.id === d.folder_id)?.name ?? null })),
    sessions: {
      ssh: SESSIONS.filter((x) => x.host_id === h.id || x.hostname === h.hostname).map(sited).slice(0, 5),
      rdp: RDP_SESSIONS.filter((x) => x.hostname === h.hostname).map(sited).slice(0, 5),
    },
  };
}

const RETENTION: RecordingRetention = {
  ssh_days: 180, rdp_days: 90, max_mb: 20480, custom: true, updated_at: '2026-12-17T13:00:00Z', updated_by: 'Demo Admin',
  defaults: { ssh_days: 180, rdp_days: 180, max_mb: 20480 },
  usage: { ssh: { count: 14, mb: 12.4, oldest: '2026-07-02T08:10:00Z' }, rdp: { count: 9, mb: 3470.2, oldest: '2026-09-20T09:00:00Z' }, total_mb: 3482.6 },
};

export function demoFeatures(method: string, path: string, q: URLSearchParams, body: unknown, ctx: DemoCtx): unknown {
  const hostName = (id: string | null | undefined) => (id ? ctx.hosts.find((h) => h.id === id)?.hostname ?? null : null);
  // Mehrere Server: riskante Befehle brauchen Bestätigung (wie im Backend, vereinfacht)
  if (path === '/api/ssh/batch' && method === 'POST') {
    const b = body as { host_ids: string[]; command: string; confirmed?: boolean };
    if (/\b(reboot|shutdown|poweroff|rm\s+-\w*[rf]|systemctl\s+(.*\s)?(stop|restart|disable)|dnf\s+(.*\s)?(update|upgrade|remove)|apt(-get)?\s+(.*\s)?(upgrade|remove|purge))\b/.test(b.command) && !b.confirmed) {
      throw Object.assign(new Error('Dieser Befehl kann Dienste unterbrechen oder Daten löschen. Bitte ausdrücklich bestätigen.'), { code: 'ssh_batch_confirm' });
    }
    return { id: `b${Date.now()}`, risky: !!b.confirmed, hosts: ctx.hosts.filter((h) => b.host_ids.includes(h.id)).map((h) => ({ id: h.id, hostname: h.hostname })) };
  }
  // Wartung
  if (path === '/api/maintenance' && method === 'GET') {
    const at = q.get('site');
    return MW.map((w) => ({ ...w, site_id: w.site_id ?? 'st1', site_name: { st2: 'Nebenstandort', st3: 'Außenstelle Nord' }[w.site_id ?? ''] ?? 'Hauptstandort' }))
      .filter((w) => (at ? w.site_id === at : !ctx.sites || ctx.sites.includes(w.site_id)))
      .map((w) => ({ ...w, state: mwState(w), monitors: w.monitor_ids.map((id) => ({ id, name: ctx.monitors.find((m) => m.id === id)?.name ?? id })) }))
      .sort((a, b) => ['active', 'planned', 'done', 'cancelled'].indexOf(a.state) - ['active', 'planned', 'done', 'cancelled'].indexOf(b.state) || a.starts_at.localeCompare(b.starts_at));
  }
  if (path === '/api/maintenance' && method === 'POST') {
    const id = `w${Date.now()}`;
    MW = [...MW, { ...(body as MaintenanceInput), id, created_by: 'mbeispiel', created_at: new Date().toISOString(), updated_by: null, updated_at: new Date().toISOString(), cancelled_at: null }];
    return { id };
  }
  let m = /^\/api\/maintenance\/([^/]+)(\/end)?$/.exec(path);
  if (m) {
    const w = MW.find((x) => x.id === m![1]);
    if (!w) throw new Error('Nicht gefunden');
    if (m[2]) { if (mwState(w) === 'active') w.ends_at = new Date().toISOString(); else w.cancelled_at = new Date().toISOString(); return { ok: true }; }
    Object.assign(w, body as MaintenanceInput, { updated_by: 'mbeispiel', updated_at: new Date().toISOString() });
    return { ok: true };
  }
  // Patches
  if (path === '/api/patches') return { hosts: ctx.hosts.filter((h) => !q.get('site') || (h.site_id ?? 'st1') === q.get('site')).map(patchHost), staleHours: 48, securityDays: 7, strictIp: true };
  m = /^\/api\/patches\/([^/]+)(\/token)?$/.exec(path);
  if (m) {
    const h = ctx.hosts.find((x) => x.id === m![1]);
    if (!h) throw new Error('Nicht gefunden');
    if (m[2] && method === 'POST') {
      const rnd = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[b % 64]).join('') + 'abcdefghijk';
      const token = `wbp_${rnd.slice(0, 43)}`;
      REPORTS[h.id] = { ...(REPORTS[h.id] ?? {}), token_hint: token.slice(-4) };
      return { token, hint: token.slice(-4) };
    }
    if (m[2] && method === 'DELETE') { if (REPORTS[h.id]) REPORTS[h.id]!.token_hint = undefined; return { ok: true }; }
    return { ...patchHost(h), packages: REPORTS[h.id]?.packages ?? [], details: REPORTS[h.id]?.details ?? {}, staleHours: 48, securityDays: 7 };
  }
  // Suche
  if (path === '/api/search') {
    const term = (q.get('q') ?? '').toLowerCase();
    const at = q.get('site');
    const main = !at || at === 'st1';
    const has = (...v: (string | null | undefined)[]) => v.some((x) => x?.toLowerCase().includes(term));
    const hits: SearchHit[] = [];
    {
      for (const h of ctx.hosts.filter((x) => (!at || x.site_id === at) && has(x.hostname, x.ip, x.purpose, x.os)).slice(0, 6)) hits.push({ type: 'host', id: h.id, title: h.hostname, subtitle: `${h.ip} · ${h.purpose}`, link: `/inventar?host=${h.id}` });
      for (const x of ctx.monitors.filter((y) => (!at || y.site_id === at) && has(y.name, y.target)).slice(0, 6)) hits.push({ type: 'monitor', id: x.id, title: x.name, subtitle: `${x.target} · ${x.status}`, link: `/monitore/${x.id}` });
      for (const d of demoAtSite(DOCS, at).filter((y) => has(y.title, y.content, y.file_name, ...y.tags)).slice(0, 6)) hits.push({ type: 'doc', id: d.id, title: d.title, subtitle: d.kind === 'file' ? d.file_name ?? '' : 'Seite', link: `/werkzeuge/doku/${d.id}` });
      if (main && has('Notebook Lenovo ThinkPad T14', 'PF4X2K1')) hits.push({ type: 'device', id: 'dv1', title: 'Lenovo ThinkPad T14 Gen 5', subtitle: 'SN PF4X2K1 · im Lager', link: '/lager/geraete?q=PF4X2K1' });
      if (main && has('Zertifikat Intranet erneuern', 'Patch')) hits.push({ type: 'task', id: 't1', title: '#12 Sicherheitsupdates srv-db01 einspielen', subtitle: 'In Arbeit · Max Beispiel', link: '/aufgaben' });
    }
    return hits;
  }
  // Reihenfolge und Favoriten (SSH/RDP-Startseite)
  m = /^\/api\/(ssh|rdp)\/order$/.exec(path);
  if (m) {
    if (method === 'PUT') { HOST_ORDER[m[1] as 'ssh' | 'rdp'] = body as HostOrder; return { ok: true }; }
    return HOST_ORDER[m[1] as 'ssh' | 'rdp'];
  }
  // Schnellbefehle
  if (path === '/api/ssh/snippets' && method === 'GET') {
    const hid = q.get('host_id');
    return SNIPPETS.filter((x) => !x.host_id || ctx.hosts.some((h) => h.id === x.host_id)).filter((x) => !hid || !x.host_id || x.host_id === hid).sort((a, b) => a.category.toLowerCase().localeCompare(b.category.toLowerCase()) || a.sort - b.sort);
  }
  if (path === '/api/ssh/snippets' && method === 'POST') {
    const b = body as SshSnippet;
    const x = snip(`sn${Date.now()}`, SNIPPETS.length + 1, b.name, b.category ?? '', b.steps.map((st) => [st.cmd, st.confirm]), { chain: b.chain, run: b.run, pinned: b.pinned, host_id: b.host_id, host_name: hostName(b.host_id), description: b.description ?? '' });
    SNIPPETS.push(x); return x;
  }
  if (path === '/api/ssh/snippets-order' && method === 'PUT') {
    (body as { ids: string[] }).ids.forEach((id, i) => { const x = SNIPPETS.find((y) => y.id === id); if (x) x.sort = i + 1; });
    return { ok: true };
  }
  if (path.startsWith('/api/recordings/retention')) {
    if (method === 'PUT') Object.assign(RETENTION, body as object, { custom: true, updated_by: 'Demo Admin', updated_at: new Date().toISOString() });
    if (method === 'DELETE') Object.assign(RETENTION, RETENTION.defaults, { custom: false });
    return method === 'POST' ? { ...RETENTION, result: { ageSsh: 0, ageRdp: 1, capSsh: 0, capRdp: 0, capMb: 0, usedMb: 3482, maxMb: RETENTION.max_mb } } : RETENTION;
  }
  if (path === '/api/ssh/snippet-builtins') {
    return SNIPPET_BUILTINS.map((b) => {
      const r = SNIPPETS.find((x) => x.builtin === b.key);
      return { ...b, command: b.steps.map((x) => x.cmd).join(b.chain === 'and' ? ' && ' : '; '), snippet_id: r?.id ?? null, state: !r ? 'hidden' : r.builtin_rev == null ? 'changed' : 'active' };
    });
  }
  if (path === '/api/ssh/snippet-builtins/restore') {
    const key = (body as { key?: string } | undefined)?.key;
    SNIPPET_BUILTINS.forEach((b, i) => {
      if (key && b.key !== key) return;
      const fresh = snip(`sb-${b.key}`, 20 + i, b.name, b.category, b.steps.map((s) => [s.cmd, s.confirm] as [string, boolean]), { chain: b.chain, run: b.run, description: b.description, builtin: b.key, builtin_rev: b.rev });
      const j = SNIPPETS.findIndex((x) => x.builtin === b.key);
      if (j < 0) SNIPPETS.push(fresh); else if (key) SNIPPETS[j] = { ...fresh, pinned: SNIPPETS[j]!.pinned, sort: SNIPPETS[j]!.sort };
      BUILTIN_HIDDEN.delete(b.key);
    });
    return { ok: true };
  }
  m = /^\/api\/ssh\/snippets\/([^/]+)\/pin$/.exec(path);
  if (m) { const x = SNIPPETS.find((y) => y.id === m![1]); if (x) x.pinned = (body as { pinned: boolean }).pinned; return { ok: true }; }
  m = /^\/api\/ssh\/snippets\/([^/]+)$/.exec(path);
  if (m) {
    const i = SNIPPETS.findIndex((x) => x.id === m![1]);
    if (method === 'DELETE') { if (i >= 0) { if (SNIPPETS[i]!.builtin) BUILTIN_HIDDEN.add(SNIPPETS[i]!.builtin!); SNIPPETS.splice(i, 1); } return { ok: true }; }
    const b = body as SshSnippet;
    const old = SNIPPETS[i];
    if (old) {
      const x = snip(old.id, old.sort, b.name, b.category ?? '', b.steps.map((st) => [st.cmd, st.confirm]), { chain: b.chain, run: b.run, pinned: b.pinned, host_id: b.host_id, host_name: hostName(b.host_id), description: b.description ?? '', builtin: old.builtin });
      const same = old.name === x.name && old.command === x.command && old.category === x.category && old.run === x.run && (old.description ?? '') === (x.description ?? '');
      SNIPPETS[i] = { ...x, builtin_rev: old.builtin ? (same ? old.builtin_rev : null) : null };
    }
    return SNIPPETS[i];
  }
  // SSH
  if (path === '/api/ssh/status') return { enabled: true, idleMinutes: 15, maxHours: 8, recordingDays: 180 };
  if (path === '/api/ssh/keys') return [{ id: 'v7', name: 'Deploy-Schlüssel Backup', username: 'borg', host_id: 'h5', host_name: 'srv-backup01' }, { id: 'v8', name: 'Admin-Schlüssel Linux', username: 'admin', host_id: null, host_name: null }];
  m = /^\/api\/ssh\/hostkeys\/([^/]+)$/.exec(path);
  if (m) return m[1] === 'h6' || m[1] === 'h1' ? [{ key_type: 'ssh-ed25519', fingerprint: 'SHA256:4YWzxXGw6US1EKl2l3h45koSHummDBifHO8cmwU7G+8', accepted_by: 'mbeispiel', accepted_at: ago(60 * 24 * 20) }] : [];
  if (path === '/api/ssh/sessions' && method === 'GET') return seenBy(SESSIONS, ctx, q.get('site'));
  if (path === '/api/ssh/sessions' && method === 'POST') return { id: 'demo', ticket: 'wbs_demo' };
  m = /^\/api\/ssh\/sessions\/([^/]+)\/(recording|terminate)$/.exec(path);
  if (m && m[2] === 'recording') { const s = SESSIONS.find((x) => x.id === m![1])!; return { cols: s.cols, rows: s.rows, hostname: s.hostname, login_user: s.login_user, username: s.username, events: REC_EVENTS }; }
  if (m && m[2] === 'terminate') { const s = SESSIONS.find((x) => x.id === m![1]); if (s) { s.status = 'ended'; s.ended_at = new Date().toISOString(); s.end_reason = 'Von Admin beendet'; } return { ok: true }; }
  // RDP
  if (path === '/api/rdp/status') return { enabled: true, idleMinutes: 15, maxHours: 8, recording: true, clipboard: 'both', security: 'nla', keyboard: 'de-de-qwertz' };
  if (path === '/api/rdp/credentials') return [
    { id: 'v20', name: 'Domänen-Admin (Tier 1)', username: 'ZSAN\\adm-mbeispiel', host_id: null, host_name: null, rdp_only: true },
    { id: 'v21', name: 'Lokaler Admin srv-file01', username: 'Administrator', host_id: 'h2', host_name: 'srv-file01', rdp_only: false },
  ];
  m = /^\/api\/rdp\/cert\/([^/]+)$/.exec(path);
  if (m && method === 'GET') {
    const cur = { sha256: RDP_FP, sha1: '3f:1c:9a:72:44:b0:d1:6e:0a:58:c3:27:e9:4d:16:aa:92:bf:05:7c', subject: `CN=${ctx.hosts.find((h) => h.id === m![1])?.hostname ?? 'srv'}.zsan.local`,
      issuer: `CN=${ctx.hosts.find((h) => h.id === m![1])?.hostname ?? 'srv'}.zsan.local`, validFrom: ago(60 * 24 * 90), validTo: new Date(now + 86400e3 * 92).toISOString(), trusted: false, selfSigned: true, protocol: 'nla', tlsVersion: 'TLSv1.2' };
    if (RDP_PINNED.has(m[1]!) || (m[1] === 'h3' && !sessionStorage.getItem('wb-demo-rdpcert'))) return { pinned: { ...cur, valid_to: cur.validTo, mode: 'confirmed', accepted_by: 'mbeispiel', accepted_at: ago(60 * 24 * 40) }, current: cur, state: 'ok', error: null };
    return { pinned: null, current: cur, state: 'new', error: null };
  }
  if (m && method === 'POST') { RDP_PINNED.add(m[1]!); return { ok: true }; }
  if (m && method === 'DELETE') { RDP_PINNED.delete(m[1]!); return { removed: 1 }; }
  if (path === '/api/rdp/sessions' && method === 'GET') return seenBy(RDP_SESSIONS, ctx, q.get('site'));
  if (path === '/api/rdp/sessions' && method === 'POST') return { id: 'demo', ticket: 'wbr_demo' };
  m = /^\/api\/rdp\/sessions\/([^/]+)\/terminate$/.exec(path);
  if (m) { const s = RDP_SESSIONS.find((x) => x.id === m![1]); if (s) { s.status = 'ended'; s.ended_at = new Date().toISOString(); s.end_reason = 'Von einer Admin-Person beendet'; } return { ok: true }; }
  // Doku
  // Ordnerrechte wie im Backend: Beschränkungen aller übergeordneten Ordner schneiden sich, Admins sehen alles
  const effRoles = (id: string | null): DocAccessRole[] => {
    let roles: DocAccessRole[] = ['extern', 'lead', 'uhd'];
    for (let f = FOLDERS.find((x) => x.id === id), n = 0; f && n < 10; f = FOLDERS.find((x) => x.id === f!.parent_id), n++) {
      if (f.access_roles) roles = roles.filter((r) => f!.access_roles!.includes(r));
    }
    return roles;
  };
  const seen = (id: string | null) => ctx.role === 'admin' || !id || effRoles(id).includes(ctx.role as DocAccessRole);
  if (path === '/api/docs' && method === 'GET') return {
    folders: demoAtSite(FOLDERS, q.get('site')).filter((f) => seen(f.id)).map((f) => ({ ...f, site_name: siteName(f.site_id), access_roles: f.access_roles ?? null, effective_roles: effRoles(f.id) })),
    docs: demoAtSite(DOCS, q.get('site')).filter((d) => seen(d.folder_id)).map(docItem).sort((a, b) => a.title.localeCompare(b.title)),
  };
  m = /^\/api\/docs\/folders\/([^/]+)\/access$/.exec(path);
  if (m && method === 'PUT') { const f = FOLDERS.find((x) => x.id === m![1]); if (f) f.access_roles = (body as { roles: DocAccessRole[] | null }).roles; return { ok: true, access_roles: f?.access_roles ?? null }; }
  if (path === '/api/docs/people') return demoSiteCtx.sites.length > 1 ? DOC_PEOPLE : [{ sub: 'p4', name: 'Tom Muster' }];
  m = /^\/api\/docs\/([^/]+)\/reviewed$/.exec(path);
  if (m) {
    const d = demoAtSite(DOCS).find((x) => x.id === m![1]);
    if (!d) throw new Error('Nicht gefunden');
    const b = body as { note: string; next_due: string | null };
    const me = ctx.role === 'lead' ? 'Sabine Hoffmann' : ctx.role === 'uhd' ? 'Lena Weber' : 'Max Beispiel';
    const next = b.next_due ?? (d.review_months ? (() => { const x = new Date(); x.setMonth(x.getMonth() + d.review_months!); return x.toISOString().slice(0, 10); })() : null);
    Object.assign(d, { reviewed_at: new Date().toISOString(), reviewed_by: me, review_due: next, review_overdue: false });
    (DOC_REVIEWS[d.id] ??= []).unshift({ id: `rv${Date.now()}`, version: d.version, reviewed_by: me, reviewed_at: new Date().toISOString(), note: b.note, next_due: next });
    return { ok: true, review_due: next };
  }
  if (path === '/api/docs/search') {
    const term = (q.get('q') ?? '').toLowerCase();
    return demoAtSite(DOCS, q.get('site')).filter((d) => seen(d.folder_id)).filter((d) => [d.title, d.content ?? '', d.file_name ?? '', ...d.tags].some((v) => v.toLowerCase().includes(term))).map((d) => {
      const i = d.content?.toLowerCase().indexOf(term) ?? -1;
      return { ...docItem(d), excerpt: i >= 0 ? d.content!.slice(Math.max(0, i - 60), i + 120) : null };
    });
  }
  if (path === '/api/docs' && method === 'POST') {
    const b = body as { title: string; folder_id: string | null; classification: DocItem['classification']; content: string; format?: 'markdown' | 'richtext'; comment: string; owner?: string; review_months?: number | null; tags?: string[]; site_id?: string };
    const due = b.review_months ? (() => { const x = new Date(); x.setMonth(x.getMonth() + b.review_months!); return x.toISOString().slice(0, 10); })() : null;
    const d = { ...mkDoc(`d${Date.now()}`, b.folder_id, 'page', b.title, b.classification, 'entwurf', b.tags ?? [], b.owner ?? '', due, 1, b.content, 0, 'mbeispiel'), format: b.format ?? 'markdown', review_months: b.review_months ?? null,
      site_id: FOLDERS.find((f) => f.id === b.folder_id)?.site_id ?? demoNewSite(b.site_id).site_id };
    d.versions[0]!.comment = b.comment;
    DOCS = [...DOCS, d];
    return { id: d.id };
  }
  if (path === '/api/docs/folders' && method === 'POST') { const b = body as { name: string; parent_id: string | null; site_id?: string }; const f = { id: `f${Date.now()}`, sort_order: 9, ...b, site_id: FOLDERS.find((x) => x.id === b.parent_id)?.site_id ?? demoNewSite(b.site_id).site_id }; FOLDERS.push(f); return f; }
  m = /^\/api\/docs\/folders\/([^/]+)$/.exec(path);
  if (m) {
    const i = FOLDERS.findIndex((f) => f.id === m![1]);
    if (method === 'DELETE') { if (DOCS.some((d) => d.folder_id === m![1]) || FOLDERS.some((f) => f.parent_id === m![1])) throw new Error('Der Ordner ist nicht leer'); FOLDERS.splice(i, 1); }
    else Object.assign(FOLDERS[i]!, body);
    return { ok: true };
  }
  m = /^\/api\/docs\/([^/]+)(?:\/(versions|status)(?:\/(\d+))?)?$/.exec(path);
  if (m) {
    const d = demoAtSite(DOCS).find((x) => x.id === m![1]);
    if (!d) throw new Error('Nicht gefunden');
    if (m[2] === 'versions') { const v = d.versions.find((x) => x.version === Number(m![3])); return { ...v, format: d.format, content: Number(m[3]) === d.version || d.format === 'richtext' ? d.content : `${d.content ?? ''}\n\n*(ältere Fassung – Demo)*` }; }
    if (m[2] === 'status') {
      const s = (body as { status: DocItem['status'] }).status;
      Object.assign(d, { status: s, approved_by: s === 'freigegeben' ? 'mbeispiel' : null, approved_at: s === 'freigegeben' ? new Date().toISOString() : null });
      return { ok: true };
    }
    if (method === 'DELETE') { DOCS = DOCS.filter((x) => x !== d); return { ok: true }; }
    if (method === 'PUT') {
      const b = body as { title: string; folder_id: string | null; classification: DocItem['classification']; tags: string[]; owner: string; review_due: string | null; review_months?: number | null; content?: string; format?: 'markdown' | 'richtext'; comment: string; site_id?: string };
      const changed = b.content !== undefined && b.content !== d.content;
      Object.assign(d, { title: b.title, folder_id: b.folder_id, site_id: FOLDERS.find((f) => f.id === b.folder_id)?.site_id ?? b.site_id ?? d.site_id, classification: b.classification, tags: b.tags, owner: b.owner, owner_sub: ownerSub(b.owner), review_due: b.review_due,
        review_months: b.review_months ?? null, review_overdue: !!b.review_due && b.review_due < inDaysIso(0), updated_at: new Date().toISOString(), updated_by: 'mbeispiel' });
      if (changed) {
        d.content = b.content!; d.format = b.format ?? d.format; d.version++;
        d.versions.unshift({ version: d.version, comment: b.comment, created_by: 'mbeispiel', created_at: new Date().toISOString(), file_name: null, file_size: null, file_sha256: null, content_size: b.content!.length });
        if (d.status === 'freigegeben') Object.assign(d, { status: 'entwurf', approved_by: null, approved_at: null });
      }
      return { version: d.version };
    }
    return { ...docItem(d), content: d.content, versions: d.versions, reviews: DOC_REVIEWS[d.id] ?? [] };
  }
  return undefined;
}
