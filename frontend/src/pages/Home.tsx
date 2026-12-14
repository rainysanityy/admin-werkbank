import { TOOLS } from './Tools';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { HomeData, LinkItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { noticeIcon, useNotices } from '../components/Notifications';
import { MyOnboardingCard } from './Onboarding';
import { ErrorBanner, ListSkeleton, PageHead, StatusDot, useApi, useSnackbar } from '../components/ui';
import { daysUntil, fmtDate, fmtRelative, STATUS_LABEL } from '../util/format';
import { ACTION_LABEL } from './AuditLog';
import { LinkTile } from './Links';
import { DueChip, TASK_STATUS } from './Tasks';

function greeting(): string {
  const h = new Date().getHours();
  return h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
}

function Tile({ to, icon, tone, value, label }: { to: string; icon: string; tone: string; value: number | string; label: string }) {
  return (
    <Link to={to} className={`kpi kpi-link ${tone}`}>
      <Icon name={icon} size={28} />
      <div><div className="value">{value}</div><div className="label">{label}</div></div>
    </Link>
  );
}

function Notices({ items }: { items: HomeData['notifications'] }) {
  const nav = useNavigate();
  const { markRead } = useNotices();
  return (
    <div className="card stack">
      <h2 className="title-m mt-0 mb-0">Ungelesene Benachrichtigungen</h2>
      {items.length === 0 ? <p className="muted body-m">Alles gelesen.</p> : null}
      <div className="list">
        {items.map((n) => {
          const k = noticeIcon(n);
          return (
            <button key={n.id} type="button" className="list-item" onClick={() => { markRead(n.id); if (n.link) nav(n.link); }}>
              <span className={`notif-kind ${k.tone}`} aria-hidden="true"><Icon name={k.icon} size={16} /></span>
              <div><div className="body-m">{n.title}</div><div className="meta"><span>{fmtRelative(n.created_at)}</span></div></div>
              <span />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function StockCard({ stock }: { stock: NonNullable<HomeData['stock']> }) {
  return (
    <div className="card stack">
      <div className="row between"><h2 className="title-m mt-0 mb-0">Lager knapp</h2><Link to="/lager" className="btn text small">Zum Lager</Link></div>
      {stock.low.length === 0 ? <p className="muted body-m">Alle Artikel über dem Mindestbestand.</p> : null}
      <div className="list">
        {stock.low.map((a) => (
          <Link key={a.id} to="/lager" className="list-item">
            <Icon name="package" />
            <div><div className="body-m"><strong>{a.name}</strong></div><div className="meta"><span>Mindestbestand {a.min_stock}</span></div></div>
            <span className={`chip status ${a.available === 0 ? 'tone-error' : 'tone-warning'}`}>{a.available === 0 ? 'leer' : `${a.available} da`}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function MyTasks({ tasks }: { tasks: NonNullable<HomeData['tasks']> }) {
  return (
    <div className="card stack">
      <div className="row between">
        <h2 className="title-m mt-0 mb-0">Meine Aufgaben</h2>
        <Link to="/aufgaben" className="btn text small">Zum Board</Link>
      </div>
      <div className="row wrap home-task-facts body-s">
        <Link to="/aufgaben"><strong>{tasks.open}</strong> offen im Team</Link>
        {tasks.overdue ? <Link to="/aufgaben/liste" className="bad"><strong>{tasks.overdue}</strong> überfällig</Link> : null}
        {tasks.unassigned ? <Link to="/aufgaben"><strong>{tasks.unassigned}</strong> ohne Zuständige</Link> : null}
      </div>
      {tasks.items.length === 0 ? <p className="muted body-m mt-0 mb-0"><Icon name="check" size={18} /> Dir ist gerade nichts zugewiesen.</p> : null}
      <div className="list">
        {tasks.items.map((t) => (
          <Link key={t.id} to={`/aufgaben?id=${t.id}`} className="list-item">
            <Icon name={TASK_STATUS[t.status].icon} />
            <div><div className="body-m"><strong>#{t.number}</strong> {t.title}</div>
              <div className="meta"><span>{TASK_STATUS[t.status].label}</span>{t.host_name ? <span>{t.host_name}</span> : null}
                {t.checklist_total ? <span>{t.checklist_done}/{t.checklist_total} Schritte</span> : null}</div></div>
            {t.due_date ? <DueChip due={t.due_date} status={t.status} /> : <span />}
          </Link>
        ))}
      </div>
    </div>
  );
}

function TeamLinks() {
  const links = useApi(() => api.get<LinkItem[]>('/api/team-links'), []);
  const items = (links.data ?? []).slice(0, 12);
  if (!items.length) return null;
  return (
    <section aria-label="Links der Abteilung">
      <div className="section-title"><h2 className="title-l mt-0 mb-0">Abteilung</h2><Link to="/links/abteilung" className="btn text"><Icon name="users_group" size={18} /> Alle</Link></div>
      <div className="link-grid">{items.map((l) => <LinkTile key={l.id} l={l} />)}</div>
    </section>
  );
}

function MyLinks() {
  const links = useApi(() => api.get<LinkItem[]>('/api/links'), []);
  const items = (links.data ?? []).slice(0, 8);
  return (
    <section aria-label="Meine Links">
      <div className="section-title"><h2 className="title-l mt-0 mb-0">Meine Links</h2><Link to="/links" className="btn text"><Icon name="edit" size={18} /> Verwalten</Link></div>
      {links.data && items.length === 0 ? <p className="muted body-m">Noch keine Links. Unter <Link to="/links">Links</Link> legen Sie Ihre häufig genutzten Seiten ab.</p> : null}
      <div className="link-grid">{items.map((l) => <LinkTile key={l.id} l={l} />)}</div>
    </section>
  );
}

interface Slot { id: string; hidden: boolean; wide: boolean }
interface Widget { id: string; title: string; icon: string; wide: boolean; render: () => ReactNode }

/** Karten der Startseite: welche es gibt, hängt von Rolle und Freigaben ab. */
function widgets(data: HomeData, nav: (to: string) => void): Widget[] {
  const admin = data.role === 'admin';
  const m = data.monitors;
  const h = data.hardening;
  const tools = admin ? TOOLS : TOOLS.filter((t) => (data.tools ?? []).includes(t.id));
  const list: (Widget | null)[] = [
    {
      id: 'kpis', title: 'Kennzahlen', icon: 'chart', wide: true, render: () => (
        <div className="kpi-row home-kpis">
          {m ? <Tile to="/uptime" icon={m.down ? 'bolt' : m.warn ? 'warning' : 'check'} tone={m.down ? 'tone-error' : m.warn ? 'tone-warning' : 'tone-success'}
            value={`${m.up}/${m.total}`} label={m.down ? `${m.down} Ausfall · ${m.warn} Warnung` : m.warn ? `${m.warn} Warnung` : 'Dienste online'} /> : null}
          {admin ? <Tile to="/tresor" icon="certificate" tone={(data.certs ?? []).some((c) => (daysUntil(c.not_after) ?? 0) < 7) ? 'tone-error' : (data.certs ?? []).length ? 'tone-warning' : 'tone-success'}
            value={(data.certs ?? []).length} label="Zertifikate laufen bald ab" /> : null}
          {!admin && data.tasks ? <Tile to="/aufgaben" icon="list_check" tone={data.tasks.overdue ? 'tone-warning' : 'tone-neutral'} value={data.tasks.mine} label={data.tasks.overdue ? `meine Aufgaben · ${data.tasks.overdue} überfällig` : 'meine offenen Aufgaben'} /> : null}
          {!admin && data.stock ? <Tile to="/lager/geraete" icon="laptop" tone="tone-success" value={data.stock.devices} label="Geräte im Lager" /> : null}
          {data.stock ? <Tile to="/lager" icon="package" tone={data.stock.low.length ? 'tone-warning' : 'tone-success'} value={data.stock.low.length} label="Artikel unter Mindestbestand" /> : null}
          {h ? <Tile to="/einstellungen/haertung" icon={h.fail ? 'shield_x' : 'shield_check'} tone={h.fail ? 'tone-error' : h.warn ? 'tone-warning' : 'tone-success'}
            value={h.score === null ? '–' : `${h.score} %`} label={h.generatedAt ? `Härtung · ${h.fail} Abweichung${h.fail === 1 ? '' : 'en'}` : 'Härtung: kein Bericht'} /> : null}
        </div>
      ),
    },
    m ? {
      id: 'problems', title: 'Aktuelle Störungen', icon: 'activity', wide: false, render: () => (
        <div className="card stack">
          <div className="row between"><h2 className="title-m mt-0 mb-0">Aktuelle Störungen</h2><Link to="/uptime" className="btn text small">Zur Uptime</Link></div>
          {m.problems.length === 0 ? <p className="muted body-m"><Icon name="check" size={18} /> Alle {m.total} Dienste erreichbar{m.paused ? ` (${m.paused} pausiert)` : ''}.</p> : null}
          <div className="list">
            {m.problems.map((p) => (
              <Link key={p.id} to={`/monitore/${p.id}`} className="list-item">
                <StatusDot status={p.status} />
                <div>
                  <div className="body-m"><strong>{p.name}</strong> · {STATUS_LABEL[p.status]}</div>
                  <div className="meta"><span>seit {fmtRelative(p.status_since)}</span>{p.group_name ? <span>{p.group_name}</span> : null}<span>{p.last_message}</span></div>
                </div>
                <span />
              </Link>
            ))}
          </div>
        </div>
      ),
    } : null,
    { id: 'notices', title: 'Benachrichtigungen', icon: 'notifications', wide: false, render: () => <Notices items={data.notifications} /> },
    data.tasks ? { id: 'tasks', title: 'Meine Aufgaben', icon: 'list_check', wide: true, render: () => <MyTasks tasks={data.tasks!} /> } : null,
    data.certs ? {
      id: 'certs', title: 'Zertifikate, die bald ablaufen', icon: 'certificate', wide: false, render: () => (
        <div className="card stack">
          <h2 className="title-m mt-0 mb-0">Zertifikate, die bald ablaufen</h2>
          {(data.certs ?? []).length === 0 ? <p className="muted body-m">Keine in den nächsten 30 Tagen.</p> : null}
          <div className="list">
            {(data.certs ?? []).map((c) => {
              const d = daysUntil(c.not_after) ?? 0;
              return (
                <button key={`${c.source}${c.id}`} type="button" className="list-item" onClick={() => nav(c.source === 'monitor' ? `/monitore/${c.id}` : `/tresor?id=${c.id}`)}>
                  <Icon name={c.source === 'monitor' ? 'activity' : 'certificate'} />
                  <div><div className="body-m"><strong>{c.name}</strong></div><div className="meta"><span>{fmtDate(c.not_after)}</span></div></div>
                  <span className={`chip status ${d < 7 ? 'tone-error' : 'tone-warning'}`}>{d < 0 ? 'abgelaufen' : `${d} Tage`}</span>
                </button>
              );
            })}
          </div>
        </div>
      ),
    } : null,
    data.stock ? { id: 'stock', title: 'Lager', icon: 'package', wide: false, render: () => <StockCard stock={data.stock!} /> } : null,
    {
      id: 'tools', title: 'Werkzeuge', icon: 'apps', wide: false, render: () => (
        <div className="card stack">
          <div className="row between"><h2 className="title-m mt-0 mb-0">Werkzeuge</h2><Link to="/werkzeuge" className="btn text small">Alle</Link></div>
          {tools.length === 0 ? <p className="muted body-m">Für Ihre Rolle ist noch kein Werkzeug freigegeben.</p> : null}
          <div className="list">
            {tools.map((t) => (
              <Link key={t.id} to={`/werkzeuge/${t.id}`} className="list-item">
                <span className={`tile-icon small ${t.tone}`}><Icon name={t.icon} size={20} /></span>
                <div><div className="body-m"><strong>{t.name}</strong></div><div className="meta"><span>{t.desc}</span></div></div>
                <span />
              </Link>
            ))}
          </div>
        </div>
      ),
    },
    data.inventory ? {
      id: 'inventory', title: 'Bestand', icon: 'dns', wide: false, render: () => (
        <div className="card stack">
          <h2 className="title-m mt-0 mb-0">Bestand</h2>
          <div className="home-facts">
            <Link to="/inventar"><Icon name="dns" size={20} /><strong>{data.inventory?.hosts ?? 0}</strong> Server</Link>
            <Link to="/inventar/netze"><Icon name="lan" size={20} /><strong>{data.inventory?.subnets ?? 0}</strong> Netze</Link>
            <Link to="/tresor"><Icon name="lock" size={20} /><strong>{data.inventory?.vault ?? 0}</strong> Tresor-Einträge</Link>
            <Link to="/tresor"><Icon name="share" size={20} /><strong>{data.shares?.active ?? 0}</strong> offene Freigaben</Link>
          </div>
        </div>
      ),
    } : null,
    data.audit ? {
      id: 'activity', title: 'Letzte Aktivität', icon: 'history', wide: false, render: () => (
        <div className="card stack">
          <div className="row between"><h2 className="title-m mt-0 mb-0">Letzte Aktivität</h2><Link to="/einstellungen/protokoll" className="btn text small">Protokoll</Link></div>
          <div className="list">
            {(data.audit ?? []).map((a) => (
              <div key={a.id} className="list-item static">
                <Icon name={a.outcome === 'success' ? 'history' : 'warning'} />
                <div><div className="body-m">{ACTION_LABEL[a.action] ?? a.action}</div><div className="meta"><span>{a.actor_name ?? 'System'}</span><span>{fmtRelative(a.ts)}</span></div></div>
                <span />
              </div>
            ))}
          </div>
        </div>
      ),
    } : null,
    data.role === 'extern' ? null : { id: 'teamlinks', title: 'Links der Abteilung', icon: 'users_group', wide: true, render: () => <TeamLinks /> },
    { id: 'mylinks', title: 'Meine Links', icon: 'bookmark', wide: true, render: () => <MyLinks /> },
  ];
  return list.filter((w): w is Widget => w !== null);
}

/** Standard je Rolle: Admins ohne Werkzeug-Karte (die haben eine eigene Seite). */
function defaultSlots(all: Widget[], role: HomeData['role']): Slot[] {
  const hide = role === 'admin' ? new Set(['tools']) : new Set<string>();
  return all.map((w) => ({ id: w.id, hidden: hide.has(w.id), wide: w.wide }));
}

/** Gespeichertes Layout + neue Karten (hinten angehängt), unbekannte/nicht mehr freigegebene entfallen. */
function mergeSlots(saved: Slot[] | null | undefined, all: Widget[], role: HomeData['role']): Slot[] {
  const defs = defaultSlots(all, role);
  if (!saved?.length) return defs;
  const known = new Map(defs.map((d) => [d.id, d]));
  const out = saved.filter((s) => known.has(s.id)).map((s) => ({ id: s.id, hidden: !!s.hidden, wide: !!s.wide }));
  for (const d of defs) if (!out.some((s) => s.id === d.id)) out.push(d);
  return out;
}

export default function Home() {
  const { me } = useAuth();
  const nav = useNavigate();
  const snack = useSnackbar();
  const { data, error, loading, reload } = useApi(() => api.get<HomeData>('/api/home'), []);
  const [edit, setEdit] = useState<Slot[] | null>(null);
  const [saved, setSaved] = useState<Slot[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<unknown>(null);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible' && !edit) reload(); }, 60_000);
    return () => window.clearInterval(t);
  }, [reload, edit]);
  const first = me.name.split(' ')[0];
  const all = useMemo(() => (data ? widgets(data, nav) : []), [data, nav]);

  if (!data) return <><PageHead title={`${greeting()}, ${first}`} /><ErrorBanner error={error} />{loading ? <ListSkeleton rows={4} /> : null}</>;

  const slots = edit ?? mergeSlots(saved ?? data.layout, all, data.role);
  const byId = new Map(all.map((w) => [w.id, w]));
  const visible = slots.filter((s) => !s.hidden);
  const hidden = slots.filter((s) => s.hidden);
  const set = (fn: (xs: Slot[]) => Slot[]) => setEdit((xs) => fn(xs ?? slots));
  const move = (id: string, dir: -1 | 1) => set((xs) => {
    const vis = xs.filter((s) => !s.hidden); const i = vis.findIndex((s) => s.id === id); const j = i + dir;
    if (i < 0 || j < 0 || j >= vis.length) return xs;
    [vis[i], vis[j]] = [vis[j]!, vis[i]!];
    return [...vis, ...xs.filter((s) => s.hidden)];
  });
  const dropOn = (target: string) => {
    if (!dragId || dragId === target) return;
    set((xs) => {
      const from = xs.findIndex((s) => s.id === dragId); const to = xs.findIndex((s) => s.id === target);
      const copy = [...xs]; const [it] = copy.splice(from, 1); copy.splice(to, 0, it!); return copy;
    });
    setDragId(null);
  };
  const patch = (id: string, p: Partial<Slot>) => set((xs) => xs.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const showAgain = (id: string) => set((xs) => { const s = xs.find((x) => x.id === id)!; return [...xs.filter((x) => !x.hidden), { ...s, hidden: false }, ...xs.filter((x) => x.hidden && x.id !== id)]; });
  const persist = async (layout: Slot[]) => {
    setSaveErr(null);
    try { await api.put('/api/home', { layout }); setSaved(layout.length ? layout : defaultSlots(all, data.role)); setEdit(null); snack('Startseite gespeichert'); }
    catch (e) { setSaveErr(e); }
  };

  return (
    <>
      <PageHead title={`${greeting()}, ${first}`} sub={edit ? 'Karten ziehen oder mit den Pfeilen verschieben, Breite ändern, ausblenden.' : 'Das Wichtigste auf einen Blick'}>
        {edit ? (
          <>
            <button type="button" className="btn text" onClick={() => setEdit(defaultSlots(all, data.role))}><Icon name="refresh" size={20} /> Standard</button>
            <button type="button" className="btn text" onClick={() => setEdit(null)}>Abbrechen</button>
            <button type="button" className="btn filled" onClick={() => void persist(edit)}><Icon name="check" size={20} /> Fertig</button>
          </>
        ) : <button type="button" className="btn tonal" onClick={() => setEdit(slots)}><Icon name="edit" size={20} /> Startseite anpassen</button>}
      </PageHead>
      {edit ? null : <MyOnboardingCard />}
      <ErrorBanner error={error ?? saveErr} />
      {edit && hidden.length ? (
        <div className="home-hidden" role="group" aria-label="Ausgeblendete Karten">
          <span className="label-l">Ausgeblendet:</span>
          {hidden.map((s) => { const w = byId.get(s.id)!; return (
            <button key={s.id} type="button" className="chip filter" onClick={() => showAgain(s.id)} title="Wieder einblenden"><Icon name="add" size={16} /> {w.title}</button>
          ); })}
        </div>
      ) : null}
      {visible.length === 0 ? <p className="muted body-m">Alle Karten sind ausgeblendet. Über „Startseite anpassen“ holst du sie zurück.</p> : null}
      <div className={`home-grid${edit ? ' editing' : ''}`}>
        {visible.map((s, i) => {
          const w = byId.get(s.id)!;
          if (!edit) return <div key={s.id} className={`home-cell${s.wide ? ' wide' : ''}`}>{w.render()}</div>;
          return (
            <div key={s.id} className={`home-cell${s.wide ? ' wide' : ''}${dragId === s.id ? ' dragging' : ''}`} draggable
              onDragStart={(e) => { setDragId(s.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDragId(null)}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={(e) => { e.preventDefault(); dropOn(s.id); }}>
              <div className="home-edit-bar">
                <span className="row nowrap home-edit-title"><Icon name="menu" size={18} /><Icon name={w.icon} size={18} /> <strong>{w.title}</strong></span>
                <span className="row nowrap">
                  <button type="button" className="icon-btn small" disabled={i === 0} onClick={() => move(s.id, -1)} aria-label={`${w.title} nach vorn`} title="Nach vorn"><Icon name="arrow_up" size={18} /></button>
                  <button type="button" className="icon-btn small" disabled={i === visible.length - 1} onClick={() => move(s.id, 1)} aria-label={`${w.title} nach hinten`} title="Nach hinten"><Icon name="arrow_down" size={18} /></button>
                  <button type="button" className="btn text small" onClick={() => patch(s.id, { wide: !s.wide })} aria-pressed={s.wide}>{s.wide ? 'Halbe Breite' : 'Volle Breite'}</button>
                  <button type="button" className="icon-btn small" onClick={() => patch(s.id, { hidden: true })} aria-label={`${w.title} ausblenden`} title="Ausblenden"><Icon name="close" size={18} /></button>
                </span>
              </div>
              <div className="home-edit-body" aria-hidden="true">{w.render()}</div>
            </div>
          );
        })}
      </div>
    </>
  );
}
