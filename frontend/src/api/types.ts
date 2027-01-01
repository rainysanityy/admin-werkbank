import type { HeapSummary } from './heapHardening';
export type MonitorStatus = 'pending' | 'up' | 'warn' | 'down' | 'paused' | 'maintenance';
export type MonitorKind = 'ping' | 'tcp' | 'http' | 'tls';

export interface MonitorListItem {
  id: string; name: string; group_name: string; kind: MonitorKind; target: string; port: number | null; interval_s: number;
  enabled: boolean; status: MonitorStatus; status_since: string; last_checked_at: string | null; last_message: string;
  last_latency_ms: number | null; cert_expires_at: string | null; host_id: string | null; host_name: string | null; site_id?: string; site_name?: string;
  uptime_24h: string | null; recent: [string, number | null][]; public_name?: string | null; public_group?: string;
}

export interface MonitorInput {
  name: string; group_name: string; kind: MonitorKind; target: string; port: number | null; interval_s: number; timeout_ms: number;
  fail_threshold: number; expect_status: string; keyword: string; verify_tls: boolean; cert_warn_days: number; enabled: boolean;
  notes: string; host_id: string | null; public_name: string | null; public_group: string; site_id?: string; site_name?: string;
}

export interface MonitorFull extends MonitorInput {
  id: string; status: MonitorStatus; status_since: string; last_checked_at: string | null; last_message: string;
  last_latency_ms: number | null; cert_expires_at: string | null; created_by: string | null; created_at: string;
}

export interface MonitorEvent { id?: number; ts: string; from_status: string; to_status: string; message: string; monitor_id?: string; name?: string }

export interface Dashboard {
  monitors: MonitorListItem[];
  events: MonitorEvent[];
  expiringCerts: { source: 'monitor' | 'vault'; id: string; name: string; not_after: string }[];
}

export interface MonitorDetailData {
  monitor: MonitorFull;
  stats: { uptime_24h: string | null; uptime_7d: string | null; uptime_30d: string | null; avg_latency_24h: string | null; max_latency_24h: number | null };
  daily: { day: string; total: number; ok: number }[];
  series: { t: string; latency: number | null; ok: boolean }[];
  events: MonitorEvent[];
  checks: { ts: string; status: string; latency_ms: number | null; message: string }[];
}

export interface Subnet {
  id: string; cidr: string; name: string; vlan: number | null; gateway: string | null; dns_servers: string; location: string; notes: string;
  used?: number; size?: number | null; updated_by?: string | null; updated_at?: string; site_id?: string; site_name?: string;
}

export interface HostItem {
  id: string; hostname: string; ip: string; mac: string | null; kind: string; environment: string; os: string; purpose: string;
  location: string; responsible: string; tags: string[]; notes: string; subnet_id?: string | null; subnet_name?: string | null; vlan?: number | null;
  monitor_status?: MonitorStatus | null; updated_by?: string | null; updated_at?: string; site_id?: string; site_name?: string;
}

export interface VaultStatus { backend: 'openbao' | 'local' | 'none'; ready: boolean; sealed?: boolean; message: string;
  /** OpenBao vorhanden, aber für die Werkbank noch nicht eingerichtet */
  setup?: 'uninitialized' | 'no_credentials' | 'unreachable' }
/** Stand der OpenBao-Ersteinrichtung (nur Admins) */
export interface OpenBaoSetupState {
  available: boolean; reachable?: boolean; initialized?: boolean; sealed?: boolean | null; credentials?: boolean;
  allowed?: boolean; needsCode?: boolean; defaults?: { shares: number; threshold: number };
}
export interface OpenBaoInitResult { keys: string[]; shares: number; threshold: number; credentialsSaved: boolean; error?: string }

export interface VaultItem {
  id: string; kind: 'password' | 'tls' | 'smime' | 'ssh' | 'note'; name: string; username: string; url: string; host_id: string | null;
  host_name?: string | null; tags: string[]; description: string; secret_fields: string[];
  cert_subject: string | null; cert_issuer: string | null; cert_serial: string | null; cert_sha256: string | null;
  cert_not_before: string | null; cert_not_after: string | null; cert_san: string | null;
  updated_by: string | null; updated_at: string;
  /** wann das Geheimnis (Kennwort, Notiz) zuletzt gesetzt wurde – für die Vault-Hygiene */
  secret_changed_at?: string | null;
  /** SSH: Person, die den Schlüssel hochgeladen hat (nur sie darf ihn nutzen) */
  owner_name?: string | null; mine?: boolean;
  /** Kennwort für Remotedesktop gesperrt: nie mehr anzeigbar, nur das RDP-Gateway bekommt es */
  rdp_only?: boolean;
  /** Dienststelle: nur deren Admins sehen den Eintrag */
  site_id: string; site_name: string;
}
/** Vault: eigene Dienststellen und mögliche Ziele für eine Übergabe */
export interface VaultSites { mine: { id: string; name: string; active: boolean }[]; targets: { id: string; name: string; has_admins: boolean }[] }
export type TransferStatus = 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';
export interface VaultTransfer {
  id: string; item_name: string; item_kind: VaultItem['kind']; purpose: string; delete_source: boolean; source_deleted: boolean | null;
  created_by: string; created_at: string; expires_at: string; decided_by: string | null; decided_at: string | null; decide_note: string;
  from_name: string; to_name: string; status: TransferStatus; incoming: boolean; outgoing: boolean; new_item_id: string | null;
}
export interface SitePerson { sub: string; name: string; username: string }
export interface SiteEntry { id: string; name: string; active: boolean; mine: boolean; items: number; articles: number; is_main: boolean;
  /** Artikel unter Mindestbestand, ausgegebene Geräte, Zertifikate mit Ablauf in 30 Tagen, wartende Übergaben */
  low: number; lent: number; expiring: number; waiting: number;
  /** Server und Monitore mit Ausfall oder Warnung */
  hosts: number; down: number;
  /** Namen der Personen, die auch zur Haupt-Dienststelle gehören und deshalb alles sehen (nur für deren Admins) */
  see_all: string[];
  /** eigenes Ticketsystem im Service-Portal; sonst reine Werkbank-Dienststelle */
  portal: boolean;
  /** Seite der Dienststelle im Service-Portal */
  portal_link: string | null;
  admins: (SitePerson & { added_by: string; added_at: string })[];
  /** alle anderen Rollen (User-Help-Desk, Abteilungsleiter, Externe) */
  members: (SitePerson & { added_by: string; added_at: string })[] }
/** main = darf alle Dienststellen verwalten; ticketsystem = Ticketsysteme lassen sich von hier aus anlegen und ändern */
export interface SiteAdminData { sites: SiteEntry[]; people: SitePerson[]; staff: SitePerson[]; synced: boolean; ticketsystem: boolean; main: boolean; me: string;
  /** Zuordnung liegt unter Einstellungen → Nutzer (Hauptstandort-Admins mit eingerichteter Nutzerverwaltung) */
  userAdmin: boolean;
  /** Personen der Haupt-Dienststelle und ihre Sicht auf die anderen (nur für Admins, die alles sehen) */
  views: SiteView[]; portalViews: string | null }
/** own = hier eingestellt, portal = vom Portal vorgegeben (null = keine Einschränkung), sees = was daraus folgt (ohne die eigenen) */
export interface SiteView { sub: string; name: string; username: string; admin: boolean; assigned: string[]; own: string[] | null; portal: string[] | null; sees: string[] }
export interface HostOrder { host_ids: string[]; favorites: string[] }

export interface AuditEntry {
  id: number; ts: string; actor_name: string | null; action: string; entity_type: string; entity_id: string | null;
  outcome: 'success' | 'denied' | 'failure'; details: Record<string, unknown>;
  chain_v?: number; prev_hash?: string | null; row_hash?: string | null;
}
export interface ChainProblem { id: string | null; kind: 'inhalt' | 'luecke' | 'gabel' | 'kopf' | 'checkpoint'; text: string }
export interface ChainCheck {
  ok: boolean; entries: number; v1: number; v2: number; start: 'GENESIS' | 'aufbewahrung' | null; head: { id: string; hash: string } | null;
  problems: ChainProblem[]; checkedAt: string; durationMs: number; checkpoint: { id: string; hash: string } | null;
  checkpoints: { total: number; signed: number; verified: number; failed: number; last: { at: string; id: string } | null; keyLoaded: boolean };
}

export interface VaultLockState { required: boolean; enrolled: boolean; unlockedUntil: string | null; lockedUntil: string | null; minutes: number }
export interface TotpAccount { sub: string; username: string; confirmed_at: string | null; locked_until: string | null; created_at: string; self: boolean }

/* ---------------------------------------------------------------- Bereitstellung */
export type ShareState = 'ready' | 'revoked' | 'expired' | 'used' | 'blocked';
export interface ShareItem {
  id: string; file_name: string; format: 'p12' | 'pem' | 'cert'; recipient: string; message: string;
  expires_at: string; max_downloads: number; downloads: number; failed_pins: number;
  revoked_at: string | null; revoked_by: string | null; created_by: string; created_at: string; last_access_at: string | null; state: ShareState;
}
export interface ShareCreated { id: string; url: string; pin: string; expiresAt: string; fileName: string }
export interface PublicShareInfo { state: ShareState; fileName: string; expiresAt: string; message: string; remaining: number }

/* ---------------------------------------------------------------- Lager */
export type StockCategory = 'laptop' | 'desktop' | 'monitor' | 'dock' | 'keyboard' | 'mouse' | 'headset' | 'phone' | 'tablet' | 'cable' | 'printer' | 'other';
export interface StockArticle {
  id: string; category: StockCategory; name: string; manufacturer: string; serialized: boolean;
  quantity: number; min_quantity: number; location: string; room: string; shelf: string; bin: string; notes: string;
  in_stock: number; issued: number; repair: number; devices: number; site_id: string; site_name: string;
  updated_by: string; updated_at: string;
}
export type DeviceStatus = 'stock' | 'issued' | 'repair' | 'retired';
export interface StockDevice {
  id: string; article_id: string; article_name: string; category: StockCategory; manufacturer: string;
  serial_no: string; status: DeviceStatus; assigned_to: string; assigned_at: string | null;
  /** Keycloak-Konto (sub) und Anmeldename der Person, Ticket der aktuellen Ausgabe */
  assigned_sub: string | null; assigned_username: string; assigned_ticket: string;
  location: string; room: string; shelf: string; bin: string; notes: string; updated_by: string; updated_at: string;
  /** Lagerort des Artikels (gilt, wenn am Gerät nichts eingetragen ist) */
  a_location: string; a_room: string; a_shelf: string; a_bin: string;
  site_id: string; site_name: string;
}
export interface StockMovement {
  id: number; article_id: string | null; device_id: string | null; article_name: string; serial_no: string;
  kind: 'in' | 'out' | 'return' | 'repair' | 'retire' | 'correct' | 'delete'; quantity: number; person: string; ticket: string; note: string;
  person_sub?: string | null;
  created_by: string; created_at: string;
  /** Übernahmeprotokoll mit Unterschrift, falls vorhanden */
  handover_id?: string | null;
  site_name?: string;
}

/* Startseite, Links, Glocke, Einstellungen, öffentliche Statusseite */
export type Severity = 'info' | 'success' | 'warning' | 'error';
export interface Notice { id: string; kind: string; severity: Severity; title: string; body?: string; link: string; created_at: string; read?: boolean }
export interface NoticeList { items: Notice[]; unread: number }
/** group_name = „Kategorie / Unterkategorie“ (nur Anzeige), color = eigene oder geerbte Kategoriefarbe ('' = automatisch aus tone_key) */
export interface LinkItem { id: string; title: string; url: string; category_id: string | null; group_name: string; color: string; tone_key: string; note: string; icon: string; sort_order: number }
/** Kategorie der Links; parent_id gesetzt = Unterkategorie (nur eine Ebene). color: '' | Farbton | #rrggbb */
export interface LinkCategory { id: string; parent_id: string | null; name: string; color: string; sort_order: number; link_count: number }
export interface LowStock { id: string; name: string; category: StockCategory; min_stock: number; available: number }
export interface HomeStock { low: LowStock[]; movements: StockMovement[]; articles: number; devices: number; issued: number }
export interface HomeData {
  role: 'admin' | 'uhd' | 'lead' | 'extern';
  /** Haupt-Dienststelle; sonst fehlen alle Bereiche, die noch nicht je Dienststelle getrennt sind */
  main?: boolean;
  /** UHD/Abteilungsleiter: freigegebene Seiten und Werkzeuge */
  pages?: Partial<Record<'aufgaben' | 'uptime' | 'server' | 'lager' | 'doku' | 'besprechungen' | 'anwesenheit', 'read' | 'write'>>;
  tools?: string[];
  /** fehlt, wenn das Lager für die Rolle nicht freigegeben ist */
  stock?: HomeStock;
  notifications: Notice[];
  monitors?: { total: number; up: number; warn: number; down: number; pending: number; paused: number;
    problems: { id: string; name: string; group_name: string; status: MonitorStatus; status_since: string; last_message: string }[] };
  certs?: { source: 'monitor' | 'vault'; id: string; name: string; not_after: string }[];
  inventory?: { hosts: number; subnets: number; vault: number };
  shares?: { active: number };
  hardening?: { generatedAt: string | null; pass: number; fail: number; warn: number; info: number; score: number | null };
  audit?: { id: string; ts: string; actor_name: string | null; action: string; entity_type: string; outcome: string }[];
  tasks?: HomeTasks;
  /** eigene Anordnung der Startseite (null = Vorgabe der Rolle) */
  layout?: { id: string; hidden: boolean; wide: boolean }[] | null;
  /** Vorgabe der Rolle (Einstellungen → Rollen → Startseite; null = Werkbank-Standard) */
  role_layout?: { id: string; hidden: boolean; wide: boolean }[] | null;
  /** Admin-Vorschau einer anderen Rolle (?als=) */
  preview?: boolean;
  /** Karten für Leitung und Help-Desk, nur mit Freigabe der jeweiligen Seite */
  team_today?: { id: string; kind: CalKind; label: string; away: boolean; person_name: string; deputy_name: string; contact: string; end_date: string; recurring: boolean }[];
  meetings?: { items: { id: string; title: string; meeting_date: string; start_time: string | null; location: string; status: 'draft' | 'final'; participants: number }[]; open_tasks: number };
  team_tasks?: { open: number; progress: number; waiting: number; done_week: number; overdue: number; unassigned: number;
    projects: { id: string; name: string; color: ProjectColor; end_date: string | null; open: number; done: number }[];
    people: { name: string; open: number; overdue: number }[];
    recurring: { id: string; title: string; next_due: string }[] };
  doc_reviews?: { id: string; title: string; owner: string; mine: boolean | null; review_due: string; overdue: boolean }[];
}
export type HomeRole = HomeData['role'];
export interface RoleHomeLayout { role: HomeRole; layout: HomeData['layout']; updated_by: string | null; updated_at: string | null; personal: number }
export type CheckStatus = 'pass' | 'fail' | 'warn' | 'info' | 'na' | 'skip';
export interface HardeningCheck { section: string; title: string; status: CheckStatus; detail: string; ref?: string; why?: string; fix?: string }
export interface HardeningData {
  host: { generatedAt: string; hostname: string; stale: boolean } | null;
  checks: HardeningCheck[]; app: HardeningCheck[];
  summary: { pass: number; fail: number; warn: number; info: number; na: number; skip: number; score: number | null };
}
export type Access = 'admin' | 'uhd' | 'lead' | 'extern' | 'none';
export type RolePage = 'aufgaben' | 'uptime' | 'server' | 'lager' | 'doku' | 'zertifikate' | 'onboarding' | 'besprechungen' | 'anwesenheit' | 'offboarding';
export interface RolePageGrant { page: RolePage; role: 'uhd' | 'lead' | 'extern'; level: 'read' | 'write'; granted_by?: string; granted_at?: string }
export interface RolesAdmin {
  roles: ('uhd' | 'lead' | 'extern')[];
  pages: { id: RolePage; name: string; readOnly?: boolean }[];
  locked: { id: string; name: string; reason: string }[];
  grants: RolePageGrant[];
  /** Oberflächen am vCenter-Bastion je Rolle; null = BASTION_URL oder Nutzerverwaltung nicht eingerichtet */
  infrastructure: { apps: { name: string; title: string }[]; grants: { app: string; role: 'uhd' | 'lead' | 'extern'; granted_by: string; granted_at: string }[] } | null;
}
export interface InfrastructureSaved { ok: true; changes: string[]; added: number; removed: number; pending: boolean }
export interface AdminUser { id: string; username: string; name: string; email: string | null; enabled: boolean; access: Access; otp: boolean; otpPending: boolean; created: string | null; deletable?: boolean; /** Freigegebene Bastion-Oberflächen (Namen, z. B. vcenter, isp) */ bastion?: string[]; /** davon über die Rolle freigegeben (Einstellungen → Rollen) */ bastionRole?: string[] }
export interface RegistrationCheck { checked: boolean; registrationAllowed: boolean | null; leaks: string[] }
export interface CreatedUser { ok: true; id: string; username: string; access: Access; temporaryPassword: string; unexpected: string[] }
export interface AdminUserList { users: AdminUser[]; adminCount: number; uhdCount: number; leadCount?: number; externCount?: number; bastionCounts?: Record<string, number> }
export interface ToolGrant { tool: string; role: 'uhd' | 'lead' | 'extern'; granted_by: string; granted_at: string }
export interface ToolPermissions { tools: { id: string; name: string; server: boolean }[]; roles: ('uhd' | 'lead' | 'extern')[]; grants: ToolGrant[] }
export interface PublicService { key: number; name: string; group: string; status: 'up' | 'degraded' | 'down' | 'unknown' | 'maintenance'; uptime30d: number | null; daily: { day: string; uptime: number }[] }
export type NoticeLevel = 'info' | 'maintenance' | 'warning' | 'error';
export interface PublicStatus { title: string; intro?: string; notice?: string; noticeLevel?: NoticeLevel; contact?: string; showBars?: boolean; showPercent?: boolean;
  updatedAt: string; overall: PublicService['status']; services: PublicService[]; maintenances?: PublicMaintenance[] }
export interface PublicMaintenance { title: string; description: string; startsAt: string; endsAt: string; active: boolean; allServices: boolean; services: string[] }
export interface StatusPageSettings { title: string; intro: string; notice: string; notice_level: NoticeLevel; contact: string; show_bars: boolean; show_percent: boolean }
export interface StatusPageMonitor { id: string; name: string; group_name: string; kind: MonitorKind; status: MonitorStatus; public_name: string | null; public_group: string; public_order: number }
export interface StatusPageAdmin { enabled: boolean; defaultTitle: string; settings: StatusPageSettings; monitors: StatusPageMonitor[] }

/* ---------------------------------------------------------------- Aufgaben */
export type TaskStatus = 'open' | 'progress' | 'waiting' | 'done';
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export interface TaskItem {
  site_id: string; site_name: string;
  id: string; number: number; title: string; status: TaskStatus; column_id: string; priority: TaskPriority;
  project_id: string | null; project_name: string | null; project_color: ProjectColor | null; start_date: string | null;
  /** Zuständige, Reihenfolge wie gewählt */
  assignees: TaskAssignee[]; due_date: string | null;
  /** alle verknüpften Server und Monitore (Reihenfolge wie gewählt); host_id/host_name = erster Server (Bahn auf dem Board) */
  host_ids: string[]; monitor_ids: string[]; hosts: TaskLink[]; monitors: TaskLink[];
  host_id: string | null; host_name: string | null;
  labels: string[]; ticket: string; sort_order: number; version: number;
  created_by: string; created_at: string; updated_by: string; updated_at: string; done_at: string | null;
  comments: number; checklist_total: number; checklist_done: number;
  /** angelegt von einer wiederkehrenden Aufgabe */
  recurrence_id?: string | null; recurrence_title?: string | null;
}
export interface TaskAssignee { sub: string; name: string }
export interface TaskLink { id: string; name: string }
export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export interface RecurrenceRule { freq: RecurrenceFreq; every: number; weekday: number | null; month_day: number | null; month_week: number | null; month: number | null }
export interface RecurrenceInput extends RecurrenceRule {
  site_id?: string;
  title: string; description: string; priority: TaskPriority; assignee_subs: string[]; host_ids: string[]; monitor_ids: string[]; project_id: string | null;
  labels: string[]; checklist: string[]; lead_days: number; skip_if_open: boolean; active: boolean; start_from: string | null;
}
export interface TaskRecurrence extends Omit<RecurrenceInput, 'start_from'> {
  site_id: string; site_name: string;
  id: string; assignees: TaskAssignee[]; hosts: TaskLink[]; monitors: TaskLink[]; project_name: string | null; project_color: ProjectColor | null;
  next_due: string; next_create: string; last_task_id: string | null; last_task_number: number | null; last_task_status: TaskStatus | null; last_run_at: string | null;
  created_count: number; skipped_count: number; last_skipped_due: string | null; version: number; created_by_sub: string; created_by: string; created_at: string;
  updated_by: string; updated_at: string; rule_text: string; upcoming: string[];
}
export interface TaskChecklistItem { id: string; text: string; done: boolean; done_by: string; sort_order: number }
export interface TaskComment { id: string; author_name: string; body: string; created_at: string }
export interface TaskActivity { id: string; actor_name: string; field: string; old_value: string; new_value: string; created_at: string }
export interface TaskDetail extends Omit<TaskItem, 'comments'> {
  comment_count?: number;
  description: string; created_by_sub: string;
  checklist: TaskChecklistItem[]; comments: TaskComment[]; activity: TaskActivity[];
}
/** sites: Dienststellen, an denen die Person Aufgaben übernehmen kann */
export interface TaskPerson { sub: string; username: string; name: string; sites: string[] }
export interface TaskInput {
  site_id?: string;
  title: string; description: string; status: TaskStatus; priority: TaskPriority; assignee_subs: string[]; due_date: string | null;
  host_ids: string[]; monitor_ids: string[]; labels: string[]; ticket: string;
  /** Kanban-Spalte; ohne Angabe die erste Spalte des Status */
  column_id?: string | null;
  project_id?: string | null; start_date?: string | null;
}
export type ProjectColor = 'indigo' | 'blue' | 'teal' | 'green' | 'amber' | 'orange' | 'red' | 'pink' | 'violet' | 'slate';
/** Projekt: bündelt Aufgaben, Zeitraum für den Zeitstrahl */
export interface TaskProject {
  site_id: string; site_name: string;
  id: string; name: string; description: string; color: ProjectColor; start_date: string | null; end_date: string | null; archived: boolean; version: number;
  created_by: string; created_at: string; updated_by: string; updated_at: string;
  tasks_total: number; tasks_done: number; tasks_from: string | null; tasks_to: string | null;
}
export interface TaskProjectInput { site_id?: string; name: string; description: string; color: ProjectColor; start_date: string | null; end_date: string | null; archived: boolean }
/** Kanban-Spalte: gehört zu einem der vier Status, optional mit WIP-Limit */
export interface TaskColumn { id: string; name: string; status: TaskStatus; wip_limit: number | null; sort_order: number }
export interface HomeTasks { items: TaskItem[]; open: number; mine: number; overdue: number; unassigned: number }

/* ---------------------------------------------------------------- Wartungsfenster */
export interface MaintenanceWindow {
  id: string; title: string; description: string; starts_at: string; ends_at: string; all_monitors: boolean; monitor_ids: string[];
  public: boolean; announce_hours: number; created_by: string; created_at: string; updated_by: string | null; updated_at: string;
  cancelled_at: string | null; state: 'planned' | 'active' | 'done' | 'cancelled'; monitors: { id: string; name: string }[]; site_id?: string; site_name?: string;
}
export interface MaintenanceInput {
  title: string; description: string; starts_at: string; ends_at: string; all_monitors: boolean; monitor_ids: string[]; public: boolean; announce_hours: number;
  site_id?: string;
}

/* ---------------------------------------------------------------- Patch-Stand */
export interface PatchHost {
  site_id: string; site_name: string;
  host_id: string; hostname: string; ip: string; os: string; environment: string; kind: string;
  token_hint: string | null; agent_since: string | null; last_seen_at: string | null; last_ip: string | null;
  reported_at: string | null; os_name: string | null; os_version: string | null; pkg_manager: string | null;
  kernel_running: string | null; kernel_latest: string | null; reboot_required: boolean | null;
  updates_total: number | null; updates_security: number | null; last_update_at: string | null; uptime_s: number | null;
  agent_version: string | null; security_since: string | null;
}
export interface PatchList { hosts: PatchHost[]; staleHours: number; securityDays: number; strictIp: boolean }
export type PatchSeverity = '' | 'critical' | 'important' | 'moderate' | 'low';
/** Ab Agent 1.3 zusätzlich: Quelle, Hinweis (Advisory), Schweregrad, CVEs, Titel (Windows). */
export interface PatchPackage { name: string; from: string; to: string; security: boolean; repo?: string; advisory?: string; severity?: PatchSeverity; cves?: string[]; title?: string }
export interface PatchHostDetails {
  auto_updates?: string; reboot_reasons?: string[]; services_restart?: string[]; kernels?: string[]; repos?: string[];
  history?: { date: string; count: number }[];
}
export interface PatchDetail extends PatchHost { packages: PatchPackage[]; details?: PatchHostDetails; staleHours: number; securityDays: number }

/* ---------------------------------------------------------------- Suche */
export interface SearchHit { type: string; id: string; title: string; subtitle: string; link: string }

/* ---------------------------------------------------------------- Web-SSH */
export interface SshKey { id: string; name: string; username: string; host_id: string | null; host_name: string | null }
export interface SshSession {
  site_id: string; site_name: string;
  id: string; username: string; display_name: string; host_id: string | null; hostname: string; target_ip: string; port: number; login_user: string;
  vault_name: string; client_ip: string | null; status: 'pending' | 'active' | 'ended' | 'failed' | 'expired'; kill_requested: boolean;
  host_key_fp: string | null; created_at: string; started_at: string | null; ended_at: string | null; end_reason: string;
  bytes_out: number; rec_chunks: number; rec_bytes: number; cols: number; rows: number;
}
export interface SshRecording { cols: number; rows: number; hostname: string; login_user: string; username: string; events: [number, string, string][] }
export interface SshHostKey { key_type: string; fingerprint: string; accepted_by: string; accepted_at: string }

/* ---------------------------------------------------------------- Web-RDP */
export interface RdpCredential { id: string; name: string; username: string; host_id: string | null; host_name: string | null; rdp_only?: boolean }
export interface RdpCertInfo { sha256: string; sha1: string; subject: string; issuer: string; validFrom?: string; validTo?: string; valid_to?: string | null;
  trusted?: boolean; selfSigned?: boolean; protocol?: 'tls' | 'nla'; tlsVersion?: string; mode?: 'confirmed' | 'ca'; accepted_by?: string; accepted_at?: string }
export interface RdpCertState { pinned: RdpCertInfo | null; current: RdpCertInfo | null; state: 'ok' | 'auto' | 'new' | 'changed' | 'error'; error: string | null }
export interface RdpStatus { enabled: boolean; idleMinutes: number; maxHours: number; recording: boolean; clipboard: 'both' | 'to-server' | 'from-server' | 'off'; security: string; keyboard: string }
export interface RdpSession {
  site_id: string; site_name: string;
  id: string; username: string; display_name: string; host_id: string | null; hostname: string; target_ip: string; port: number; login_user: string; login_domain: string;
  vault_name: string; client_ip: string | null; status: 'pending' | 'active' | 'ended' | 'failed' | 'expired'; kill_requested: boolean; cert_sha256: string;
  created_at: string; started_at: string | null; ended_at: string | null; end_reason: string; bytes_out: number; rec_chunks: number; rec_bytes: number; width: number; height: number;
}

/* ---------------------------------------------------------------- Dokumentation */
/** Einstufung: Freitext (Standard: offen, intern, vertraulich) */
export type DocClass = string;
export type DocStatus = 'entwurf' | 'freigegeben' | 'veraltet';
export type DocAccessRole = 'uhd' | 'lead' | 'extern';
export interface DocFolder {
  id: string; parent_id: string | null; name: string; sort_order: number;
  /** null = alle mit Doku-Zugriff, [] = nur Admins */
  access_roles?: DocAccessRole[] | null;
  /** wer den Ordner samt übergeordneter Beschränkungen tatsächlich sieht */
  effective_roles?: DocAccessRole[] | null;
  site_id: string; site_name?: string;
}
export interface DocItem {
  id: string; folder_id: string | null; kind: 'page' | 'file'; title: string; classification: DocClass; status: DocStatus; tags: string[];
  owner: string; review_due: string | null; version: number; approved_by: string | null; approved_at: string | null;
  /** Konto der verantwortlichen Person, Prüfintervall in Monaten, letzte Überprüfung */
  owner_sub?: string | null; review_months?: number | null; reviewed_at?: string | null; reviewed_by?: string;
  created_by: string; created_at: string; updated_by: string; updated_at: string;
  file_name: string | null; file_mime: string | null; file_size: number | null; review_overdue: boolean; excerpt?: string | null;
  /** Seiten: richtext = Editor wie Word (JSON), markdown = ältere Seiten */
  format?: 'markdown' | 'richtext';
  /** Mitgelieferte Doku (Konzepte, Handbuch aus dem Repository); dazu gibt es ein PDF unter /api/docs/:id/pdf */
  system_key?: string | null;
  site_id: string; site_name?: string;
}
export interface DocVersion { version: number; comment: string; created_by: string; created_at: string; file_name: string | null; file_size: number | null; file_sha256: string | null; content_size: number | null }
export interface DocReview { id: string; version: number; reviewed_by: string; reviewed_at: string; note: string; next_due: string | null }
export interface DocDetail extends DocItem { content: string | null; versions: DocVersion[]; reviews?: DocReview[] }
export interface DocTree { folders: DocFolder[]; docs: DocItem[] }

export type TransponderStatus = 'stock' | 'issued' | 'lost' | 'blocked' | 'retired';
export interface Transponder {
  id: string; number: string; kind: 'transponder' | 'karte' | 'schluessel'; profile: string; status: TransponderStatus;
  holder: string; department: string; issued_at: string | null; due_back: string | null; lost_at: string | null; ticket: string; notes: string;
  holder_sub?: string | null; holder_username?: string;
  overdue: boolean; created_by: string; created_at: string; updated_by: string; updated_at: string; site_id: string; site_name: string;
}
export interface TransponderEvent {
  id: string; transponder_id: string | null; number: string; kind: 'create' | 'update' | 'issue' | 'return' | 'lost' | 'block' | 'retire' | 'delete' | 'link';
  holder: string; ticket: string; note: string; created_by: string; created_at: string; holder_sub?: string | null;
}

export interface StockForecast {
  article_id: string; site_id: string; name: string; manufacturer: string; category: StockCategory; available: number; min_quantity: number;
  used30: number; used120: number; perWeek: number; daysLeft: number | null; emptyOn: string | null; belowMinOn: string | null;
  confidence: 'none' | 'low' | 'medium' | 'high';
}
export interface StockHandover {
  id: string; direction: 'out' | 'return'; signer_name: string; statement: string; signature: string; sha256: string; signed_at: string; witnessed_by: string;
  article_name: string; serial_no: string; quantity: number; person: string; ticket: string; intact: boolean;
}
export interface HandoverInput { signer_name: string; signature: string }
/* ---------------------------------------------------------------- Onboarding */
export type OnbPhase = 'before' | 'day1' | 'week1' | 'month1';
export type OnbOwner = 'it' | 'person' | 'mentor' | 'lead';
export type OnbRole = 'admin' | 'uhd' | 'lead';
export interface OnbStep { id: string; position: number; phase: OnbPhase; title: string; description: string; owner: OnbOwner; link: string; done_at: string | null; done_by: string }
export interface Onboarding { id: string; site_id: string; site_name: string; person_name: string; username: string; role: OnbRole; start_date: string; mentor: string; note: string;
  status: 'active' | 'done' | 'cancelled'; created_by: string; created_at: string; closed_at: string | null; total: number; done: number;
  phases?: { phase: OnbPhase; total: number; done: number }[]; next?: { title: string; owner: OnbOwner } | null; steps?: OnbStep[] }
export interface OnbTemplateStep { phase: OnbPhase; title: string; description: string; owner: OnbOwner; link: string }
export interface OnbTemplate { steps: OnbTemplateStep[]; custom: boolean; updated_by?: string; updated_at?: string }

/* ---------------------------------------------------------------- Offboarding */
export type OffPhase = 'before' | 'lastday' | 'after';
export type OffOwner = 'it' | 'uhd' | 'lead';
export type OffInventoryKind = 'devices' | 'transponders' | 'tasks' | 'recurrences' | 'docs' | 'vault' | 'deputy' | 'oncall' | 'mentor' | 'account';
export interface OffStep { id: string; position: number; phase: OffPhase; title: string; description: string; owner: OffOwner; link: string; done_at: string | null; done_by: string }
export interface OffTemplateStep { phase: OffPhase; title: string; description: string; owner: OffOwner; link: string }
export interface OffTemplate { steps: OffTemplateStep[]; custom: boolean; updated_by?: string; updated_at?: string }
export interface OffInventory {
  account: { state: 'active' | 'disabled' | 'deleted' | 'unknown' | 'none'; username: string | null; werkbank_role: string | null };
  devices: { id: string; article: string; serial_no: string; ticket: string; since: string | null }[];
  transponders: { id: string; number: string; kind: string; status: string; since: string | null }[];
  tasks: { id: string; number: number; title: string; status: string; due_date: string | null }[];
  recurrences: { id: string; title: string; next_due: string }[];
  docs: { id: string; title: string; review_due: string | null }[];
  vault: { count: number; items: { id: string; name: string; kind: string }[] | null };
  deputy: { id: string; person_name: string; kind: string; start_date: string; end_date: string | null; recurring: boolean }[];
  /** Rufbereitschaften und eigene wiederkehrende Einträge jeder Art */
  oncall: { id: string; kind: CalKind; label: string; start_date: string; end_date: string | null; recurring: boolean }[];
  mentor: { id: string; person_name: string }[];
  open: Partial<Record<OffInventoryKind, number>>;
  open_total: number;
}
export interface Offboarding {
  id: string; site_id: string; site_name: string; person_name: string; person_sub: string | null; person_username: string; last_day: string; successor_sub: string | null; successor_name: string;
  note: string; status: 'active' | 'done' | 'cancelled'; close_note: string;
  /** Sicht der lesenden Person ist eingeschränkt: an anderen Dienststellen kann noch etwas offen sein */
  partial?: boolean; open_at_close: Record<string, number> | null;
  created_by: string; created_at: string; closed_by: string; closed_at: string | null; version: number; total: number; done: number;
  phases?: { phase: OffPhase; total: number; done: number }[]; open?: Partial<Record<OffInventoryKind | 'steps', number>> | null;
  steps?: OffStep[]; inventory?: OffInventory | null; can?: { tasks: boolean; docs: boolean; account: boolean };
}
export interface OffPerson { sub: string; username: string; name: string; werkbank_role: string | null; enabled: boolean | null }

/** OpenBao-Entsperrung (Unseal) nach Neustart */
export interface SealState {
  initialized: boolean; sealed: boolean; threshold: number; shares: number; progress: number; nonce: string;
  contributors: string[]; youContributed: boolean; distinct: boolean; webUnseal: boolean;
  /** Versiegeln über die Oberfläche erlaubt (Admin + REQUIRE_MFA=1 + VAULT_WEB_SEAL=1) */
  webSeal?: boolean;
  /** OpenBao-Recht sys/seal vorhanden (null = nicht prüfbar) */
  canSeal?: boolean | null;
  /** laufende SSH-/RDP-Sitzungen (nur wenn entsperrt) */
  active?: { ssh: number; rdp: number } | null;
  /** letztes Versiegeln über die Oberfläche (nur wenn versiegelt) */
  lastSeal?: { by: string; at: string; reason: string } | null;
}
/** Recht zum Versiegeln einrichten (Root-Token-Vorgang in OpenBao) */
export interface SealRightState {
  started: boolean; nonce: string; progress: number; required: number; complete: boolean;
  /** Vorgang wurde von dieser Werkbank begonnen (sonst z. B. vom Skript) */
  ours: boolean; granted: boolean; canSeal: boolean | null; distinct: boolean; contributors: string[]; youContributed: boolean;
}
/** Schnellbefehl im SSH-Terminal (je Person; host_id null = alle Server) */
export interface SshSnippetStep { cmd: string; confirm: boolean }
export interface SshSnippet {
  id: string; host_id: string | null; host_name?: string | null; name: string; category: string;
  /** fertige Zeile (Schritte verbunden mit && bzw. ;) */
  command: string; steps: SshSnippetStep[]; chain: 'and' | 'seq'; run: boolean; pinned: boolean; confirm: boolean; sort: number;
  description?: string;
  /** mitgelieferter Befehl (Schlüssel); builtin_rev null = angepasst */
  builtin?: string | null; builtin_rev?: number | null;
}
export interface SshSnippetBuiltin {
  key: string; rev: number; name: string; category: string; description: string; chain: 'and' | 'seq'; run: boolean;
  steps: SshSnippetStep[]; command: string; snippet_id: string | null; state: 'active' | 'changed' | 'hidden';
}

/* ---------------------------------------------------------------- Zertifikats-Ablauf */
export type CertSource = 'vault' | 'monitor' | 'rdp';
export interface CertEntry {
  source: CertSource; id: string; name: string; subject: string; issuer: string; detail: string;
  host_id: string | null; host_name: string | null; not_after: string; days: number; link: string;
}
export interface CertList { items: CertEntry[]; steps: number[] }

/* ---------------------------------------------------------------- Vault-Hygiene */
export interface HygieneItem { id: string; name: string; username: string; host_name: string | null; rdp_only: boolean; mine: boolean; changed_at: string; days: number }
export interface HygieneReport { maxDays: number; checked: number; computed: number; old: HygieneItem[]; duplicates: HygieneItem[][] }

/* ---------------------------------------------------------------- Server-Steckbrief */
export interface ProfileMonitor {
  id: string; name: string; kind: MonitorKind; target: string; port: number | null; status: MonitorStatus; status_since: string; last_checked_at: string | null;
  last_latency_ms: number | null; last_message: string; cert_expires_at: string | null; enabled: boolean; uptime_7d: string | null; uptime_30d: string | null;
}
export interface ProfilePatch {
  agent: boolean; last_seen_at: string | null; reported_at: string | null; os_name: string | null; os_version: string | null; pkg_manager: string | null;
  kernel_running: string | null; kernel_latest: string | null; reboot_required: boolean | null; updates_total: number | null; updates_security: number | null;
  security_since: string | null; last_update_at: string | null; uptime_s: number | null; overdue: boolean; stale: boolean;
}
export interface ProfileSession {
  id: string; username: string; display_name: string; login_user: string; vault_name: string; created_at: string; started_at: string | null;
  ended_at: string | null; end_reason: string; status: SshSession['status']; rec_chunks?: number;
}
export interface HostProfile {
  host: HostItem;
  monitors: ProfileMonitor[] | null;
  maintenance: { id: string; title: string; starts_at: string; ends_at: string; all_monitors: boolean; state: 'active' | 'planned' }[] | null;
  patch: ProfilePatch | null;
  tasks: (Pick<TaskItem, 'id' | 'number' | 'title' | 'status' | 'priority' | 'due_date'> & { assignee_names: string })[] | null;
  docs: { id: string; title: string; kind: 'page' | 'file'; status: DocStatus; classification: DocClass; updated_at: string; folder: string | null }[] | null;
  certs: CertEntry[] | null;
  sessions: { ssh: ProfileSession[]; rdp: ProfileSession[] } | null;
  securityDays: number; staleHours: number;
}

/* ---------------------------------------------------------------- Sicherheit über alle Server */
export interface SecurityHost {
  site_id: string; site_name: string;
  host_id: string; hostname: string; ip: string; environment: string; last_seen_at: string | null;
  received_at: string | null; generated_at: string | null;
  pass: number | null; fail: number | null; warn: number | null; skip: number | null; na: number | null; score: number | null;
  ssh_fail_24h: number; sudo_fail_24h: number; ssh_ok_24h: number; last_login: string | null;
  /** Heap-Härtung (hardened_malloc) aus dem letzten Bericht; null = Bericht ohne diese Prüfung */
  heap: HeapSummary | null;
}
export interface LoginPolicyInfo { failBurst: number; failWindowMin: number; hours: [number, number]; days: number[]; tz: string; retentionDays: number }
export interface SecurityHosts { hosts: SecurityHost[]; policy: LoginPolicyInfo }
export interface HostHardening {
  host_id: string; hostname: string; received_at: string | null; generated_at: string | null; reported_hostname: string | null;
  checks: HardeningCheck[]; summary: HardeningData['summary'];
}
export type LoginKind = 'ssh_fail' | 'ssh_ok' | 'sudo_fail';
export interface LoginEvent { site_name: string; id: string; at: string; kind: LoginKind; username: string; src_ip: string | null; host_id: string; hostname: string; offHours: boolean }
export type HoneypotKind = 'ssh_user' | 'vault' | 'file';
export interface Honeytoken {
  site_id: string; site_name: string;
  id: string; kind: 'ssh_user' | 'vault'; username: string | null; vault_item_id: string | null; vault_name: string | null; vault_kind: string | null;
  note: string; created_by: string; created_at: string; hits: number; last_hit: string | null;
  paused: boolean; paused_at: string | null; paused_until: string | null; paused_by: string | null;
}
export type HitResult = 'test' | 'harmless' | 'incident';
export interface HoneytokenHit {
  site_id: string; site_name: string;
  id: string; token_id: string | null; kind: HoneypotKind; at: string; received_at: string | null; host_id: string | null; hostname: string; actor: string;
  src_ip: string | null; detail: string; token_label: string | null;
  /** Meldung des Agenten zerlegt (nur Honeypot-Datei) */
  file: { path: string; program: string; run_as: string; syscall: string } | null;
  acknowledged_at: string | null; acknowledged_by: string | null; ack_result: HitResult | null; ack_note: string;
  /** Grund der Ausnahme, die zutraf: kein Alarm */
  exception_id: string | null; suppressed_by: string | null;
}
export interface HoneypotException {
  site_id: string; site_name: string;
  id: string; kind: 'ssh_user' | 'file'; host_id: string | null; hostname: string | null; actor: string; program: string; src: string | null;
  note: string; expires_at: string | null; expired: boolean; created_by: string; created_at: string; hits: number; last_hit: string | null;
}
export interface HoneypotServer {
  host_id: string; hostname: string; ip: string; site_name: string; agent: boolean; last_seen_at: string | null; agent_version: string | null; pkg_manager: string | null;
  report_at: string | null; file_status: HardeningCheck['status'] | null; file_detail: string | null; hits30: number; last_hit: string | null;
}
export interface HoneypotSettings {
  bell_ssh_user: boolean; bell_vault: boolean; bell_file: boolean; group_minutes: number; remind_hours: number; retention_days: number;
  updated_by: string; updated_at: string | null;
}
export interface HoneytokenData {
  tokens: Honeytoken[]; exceptions: HoneypotException[]; servers: HoneypotServer[]; settings: HoneypotSettings;
  open: number; last30: number; excepted30: number; canConfigure: boolean;
}
export interface HoneypotTop { label: string; n: number; last: string }
export interface HoneytokenHits {
  hits: HoneytokenHit[]; total: number; page: number; page_size: number; days: number;
  daily: { day: string; kind: HoneypotKind; n: number }[]; top: { ips: HoneypotTop[]; hosts: HoneypotTop[]; actors: HoneypotTop[] };
}
export interface HoneytokenHitDetail {
  hit: HoneytokenHit; session: { at: string; src_ip: string | null; username: string } | null;
  logins: { id: string; at: string; kind: LoginKind; username: string; src_ip: string | null; host_id: string; hostname: string }[]; related: HoneytokenHit[];
}
export interface LoginList { events: LoginEvent[]; top: { src_ip: string | null; users: string[] | null; n: number; last: string }[]; days: number }

export type ReviewSystem = 'Werkbank' | 'Bastion' | 'Portal' | 'Keycloak';
export interface ReviewItem {
  key: string; username: string; name: string; email: string; enabled: boolean;
  entries: { system: ReviewSystem; access: string; via: string }[];
  decision: 'keep' | 'remove' | null; comment: string; decided_by: string | null; decided_at: string | null;
}
export interface AccessReviewSummary {
  id: string; period: string; created_at: string; created_by: string; completed_at: string | null; completed_by: string | null;
  people: number; decided: number; removals: number;
}
export interface AccessReviewList { reviews: AccessReviewSummary[]; current: string; enabled: boolean; due: boolean; lastCompleted: string | null }
export interface AccessReview {
  id: string; period: string; created_at: string; created_by: string; completed_at: string | null; completed_by: string | null;
  items: ReviewItem[];
  sources: { missing: string[]; pageGrants: { page: string; role: string; level: string }[]; toolGrants: { tool: string; role: string }[]; /** seit Migration 065 */ infraGrants?: { app: string; role: string }[];
    groups: { path: string; realmRoles: string[]; members: number }[] };
}

/** Aufbewahrung der SSH-/RDP-Aufzeichnungen (Sicherheit → SSH-/RDP-Sitzungen) */
export interface RecordingRetention {
  ssh_days: number; rdp_days: number; max_mb: number; custom: boolean; updated_at: string | null; updated_by: string;
  defaults: { ssh_days: number; rdp_days: number; max_mb: number };
  usage: { ssh: { count: number; mb: number; oldest: string | null }; rdp: { count: number; mb: number; oldest: string | null }; total_mb: number };
  result?: { ageSsh: number; ageRdp: number; capSsh: number; capRdp: number; capMb: number; usedMb: number; maxMb: number };
}

/* Lager: Personen und Tickets */
/** Person für eine Ausgabe: Name, optional verknüpft mit dem Keycloak-Konto */
export interface PersonPick { name: string; sub: string | null; username: string }
export type AccountState = 'active' | 'disabled' | 'deleted' | 'unknown' | 'none';
/** Dienststelle im Lager; write = dort auch buchen (die Haupt-Dienststelle sieht alle, bucht aber nur an den eigenen) */
export interface StockMeta { portalUrl: string | null; accounts: boolean }
export interface StockPerson {
  key: string; name: string; sub: string | null; username: string; devices: number; transponders: number; lost: number;
  since: string | null; tickets: string[]; account: AccountState;
}
export interface PersonSearch {
  accounts: { sub: string; username: string; name: string; email: string | null; enabled: boolean }[];
  known: { key: string; name: string; sub: string | null; username: string }[];
  error?: string | null;
}
/** Verlaufseintrag (Lagerjournal oder Transponder-Verlauf) */
export interface StockHistoryItem {
  id: string; source: 'stock' | 'transponder'; created_at: string; kind: string; person: string; ticket: string; note: string; created_by: string;
  article_name?: string; serial_no?: string; quantity?: number; accessory?: boolean; number?: string; handover_id?: string | null; person_sub?: string | null;
}
export interface StockPersonDetail {
  key: string; sub: string | null; name: string;
  account: { state: AccountState; username?: string; name?: string; email?: string | null };
  devices: StockDevice[]; transponders: Transponder[]; history: StockHistoryItem[];
  suggestions: { sub: string; username: string; name: string; email: string | null; enabled: boolean }[];
}
export interface StockTicket {
  ticket: string; devices: StockDevice[]; transponders: Transponder[]; history: StockHistoryItem[]; people: { key: string; name: string }[];
}

// ---------------------------------------------------------------- Besprechungen
export type Attendance = 'open' | 'present' | 'excused' | 'absent';
export type MeetingItemKind = 'decision' | 'task' | 'info';
export interface MeetingParticipant { id?: string; name: string; person_sub: string | null; function: string; attendance: Attendance }
export interface MeetingItem {
  id: string | null; kind: MeetingItemKind; text: string; owner_name: string; owner_sub: string | null; due_date: string | null;
  task_id?: string | null; task_number?: number | null; task_title?: string | null; task_status?: TaskStatus | null; task_column?: string | null; task_assignee?: string | null;
  /** Aufgabe liegt inzwischen an einer anderen Dienststelle, die diese nicht sieht */
  task_moved?: boolean;
}
export interface MeetingSummary {
  id: string; title: string; series: string; meeting_date: string; start_time: string | null; end_time: string | null; location: string; chair: string; minute_taker: string;
  status: 'draft' | 'final'; finalized_at: string | null; finalized_by: string; version: number; created_by: string; created_at: string; updated_by: string; updated_at: string;
  participants: number; present: number; excused: number; absent: number; decisions: number; tasks: number; tasks_pending: number; tasks_open: number;
  site_id: string; site_name?: string;
}
export interface Meeting extends Omit<MeetingSummary, 'participants'> {
  agenda: string; notes: string; participants: MeetingParticipant[]; items: MeetingItem[]; can_reopen: boolean; can_create_tasks: boolean;
}
export interface MeetingMeta {
  series: string[]; people: { sub: string; name: string; role: string }[]; can_create_tasks: boolean;
  task_people: { sub: string; name: string }[]; projects: { id: string; name: string; color: string }[];
}

// ---------------------------------------------------------------- Anwesenheit & Vertretung
export type CalKind = 'persoenlich' | 'dienstlich' | 'mobil' | 'rufbereitschaft' | 'freitext';
export interface CalEntry {
  /** label und away nur bei „freitext“: eigene Bezeichnung und ob die Person damit als abwesend zählt */
  id: string; kind: CalKind; label: string; away: boolean; person_name: string; person_sub: string | null; start_date: string; end_date: string;
  deputy_name: string; deputy_sub: string | null; contact: string; note: string; created_by: string; created_at: string; updated_by: string; updated_at: string;
  warnings?: string[]; site_id: string;
  /** Termin einer Reihe: id ist dann „<Reihe>:<Tag>“, start_date = end_date = Tag */
  series_id?: string | null; repeat?: CalRepeat;
}
/** Regel einer Reihe; end_date null = ohne Ende, skipped = ausgefallene Termine (ab dem letzten Monat) */
export interface CalRepeat { weekdays: number[]; every: number; start_date: string; end_date: string | null; skipped: string[] }
export interface CalPerson { sub: string | null; name: string }

/* ---------------------------------------------------------------- Log-Server (nur lesen) */
export type LogLevel = 'emerg' | 'alert' | 'crit' | 'err' | 'warning' | 'notice' | 'info' | 'debug';
export interface LogLine { id: string; received: string; sent: string; host: string; ip: string; facility: string; level: LogLevel; program: string; message: string; file: string; raw: string }
/** complete = false: die Zeit auf dem Log-Server reichte nicht; vollständig sind nur die Tage ab complete_from (null = keiner) */
export interface LogHits { total: number; lines: LogLine[]; unit: 'hour' | 'day'; buckets: { from: string; to: string; total: number; severe: number }[]; complete: boolean; complete_from: string | null }
export interface LogClient { name: string; ip: string; self: boolean; state: 'ok' | 'silent' | 'blocked'; last_at: string | null; cert_until: string | null; bytes_today: number }
export interface LogSeal { nr: number; at: string; action: 'versiegelt' | 'geloescht'; path: string; sha256: string }
export interface LogStatus { name: string; clients: LogClient[]; /** Ordner von Absendern ohne hinterlegte IP */ unknown: string[]; disk: { used: number; total: number; warnPct: number }; retentionDays: number; silentHours: number;
  chain: { ok: boolean; checked: boolean; entries: number; head: string; quick_at: string | null; full_at: string | null; problems: number; recent: LogSeal[] } }
export interface LogAccess { hostname: string; ip: string; port: number; created_by: string; created_at: string; /** auf dem Log-Server auszuführen */ command: string }
export type LogServerState =
  | { state: 'none'; enabled: boolean; hosts: { id: string; hostname: string; ip: string }[]; own_ip: string }
  | { state: 'hostkey'; access: LogAccess; key_type: string; fingerprint: string }
  | LogServerError
  /** verbunden; Inhalte erst mit Anlass (LogServerOpen) */
  | { state: 'ready'; access: LogAccess };
export interface LogServerError { state: 'error'; access: LogAccess; /** noch nie verbunden: die Freigabe auf dem Log-Server steht aus */ pending: boolean; code: string; message: string }
export type LogServerOpen = LogServerError | { state: 'ready'; access: LogAccess; status: LogStatus };
