import { TOOLS } from './Tools';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { HomeData, LinkItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { noticeIcon, useNotices } from '../components/Notifications';
import { MyOnboardingCard } from './Onboarding';
import { ErrorBanner, ListSkeleton, PageHead, StatusDot, useApi } from '../components/ui';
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

export default function Home() {
  const { me } = useAuth();
  const nav = useNavigate();
  const { data, error, loading, reload } = useApi(() => api.get<HomeData>('/api/home'), []);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 60_000);
    return () => window.clearInterval(t);
  }, [reload]);
  const first = me.name.split(' ')[0];

  if (!data) return <><PageHead title={`${greeting()}, ${first}`} /><ErrorBanner error={error} />{loading ? <ListSkeleton rows={4} /> : null}</>;

  if (data.role !== 'admin' || !data.monitors) {
    // UHD und Abteilungsleiter: zeigt, was für die Rolle freigegeben ist (Rollenverwaltung)
    const tools = TOOLS.filter((t) => (data.tools ?? []).includes(t.id));
    const m = data.monitors;
    const parts = [data.tasks ? 'Aufgaben' : '', m ? 'Uptime' : '', data.stock ? 'Lager' : '', tools.length ? 'Werkzeuge' : ''].filter(Boolean);
    return (
      <>
        <PageHead title={`${greeting()}, ${first}`} sub={`${parts.length ? `${parts.join(', ')} und ` : ''}Benachrichtigungen auf einen Blick`} />
        <MyOnboardingCard />
        <ErrorBanner error={error} />
        {m || data.tasks || data.stock ? (
          <div className="kpi-row">
            {m ? <Tile to="/uptime" icon={m.down ? 'bolt' : m.warn ? 'warning' : 'check'} tone={m.down ? 'tone-error' : m.warn ? 'tone-warning' : 'tone-success'}
              value={`${m.up}/${m.total}`} label={m.down ? `${m.down} Ausfall · ${m.warn} Warnung` : m.warn ? `${m.warn} Warnung` : 'Dienste online'} /> : null}
            {data.tasks ? <Tile to="/aufgaben" icon="list_check" tone={data.tasks.overdue ? 'tone-warning' : 'tone-neutral'} value={data.tasks.mine} label={data.tasks.overdue ? `meine Aufgaben · ${data.tasks.overdue} überfällig` : 'meine offenen Aufgaben'} /> : null}
            {data.stock ? <Tile to="/lager/geraete" icon="laptop" tone="tone-success" value={data.stock.devices} label="Geräte im Lager" /> : null}
            {data.stock ? <Tile to="/lager" icon="warning" tone={data.stock.low.length ? 'tone-warning' : 'tone-success'} value={data.stock.low.length} label="unter Mindestbestand" /> : null}
          </div>
        ) : null}
        {data.tasks ? <MyTasks tasks={data.tasks} /> : null}
        <div className="grid cols-2">
          {data.stock ? <StockCard stock={data.stock} /> : null}
          {tools.length || !data.stock ? (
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
          ) : null}
          <Notices items={data.notifications} />
        </div>
        {data.role === 'extern' ? null : <TeamLinks />}
        <MyLinks />
      </>
    );
  }

  const m = data.monitors;
  const h = data.hardening!;
  return (
    <>
      <PageHead title={`${greeting()}, ${first}`} sub="Das Wichtigste aus Uptime, Aufgaben, Tresor, Lager und Server-Härtung" />
      <MyOnboardingCard />
      <ErrorBanner error={error} />
      <div className="kpi-row home-kpis">
        <Tile to="/uptime" icon={m.down ? 'bolt' : m.warn ? 'warning' : 'check'} tone={m.down ? 'tone-error' : m.warn ? 'tone-warning' : 'tone-success'}
          value={`${m.up}/${m.total}`} label={m.down ? `${m.down} Ausfall · ${m.warn} Warnung` : m.warn ? `${m.warn} Warnung` : 'Dienste online'} />
        <Tile to="/tresor" icon="certificate" tone={(data.certs ?? []).some((c) => (daysUntil(c.not_after) ?? 0) < 7) ? 'tone-error' : (data.certs ?? []).length ? 'tone-warning' : 'tone-success'}
          value={(data.certs ?? []).length} label="Zertifikate laufen bald ab" />
        <Tile to="/lager" icon="package" tone={data.stock?.low.length ? 'tone-warning' : 'tone-success'} value={data.stock?.low.length ?? 0} label="Artikel unter Mindestbestand" />
        <Tile to="/einstellungen/haertung" icon={h.fail ? 'shield_x' : 'shield_check'} tone={h.fail ? 'tone-error' : h.warn ? 'tone-warning' : 'tone-success'}
          value={h.score === null ? '–' : `${h.score} %`} label={h.generatedAt ? `Härtung · ${h.fail} Abweichung${h.fail === 1 ? '' : 'en'}` : 'Härtung: kein Bericht'} />
      </div>

      <div className="split">
        <div className="stack">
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
          {data.tasks ? <MyTasks tasks={data.tasks} /> : null}
          <div className="grid cols-2">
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
                      <span className={`chip status ${d < 0 ? 'tone-error' : d < 7 ? 'tone-error' : 'tone-warning'}`}>{d < 0 ? 'abgelaufen' : `${d} Tage`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {data.stock ? <StockCard stock={data.stock} /> : null}
          </div>
          <TeamLinks />
          <MyLinks />
        </div>
        <aside className="stack sticky-side">
          <Notices items={data.notifications} />
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Bestand</h2>
            <div className="home-facts">
              <Link to="/inventar"><Icon name="dns" size={20} /><strong>{data.inventory?.hosts ?? 0}</strong> Server</Link>
              <Link to="/inventar/netze"><Icon name="lan" size={20} /><strong>{data.inventory?.subnets ?? 0}</strong> Netze</Link>
              <Link to="/tresor"><Icon name="lock" size={20} /><strong>{data.inventory?.vault ?? 0}</strong> Tresor-Einträge</Link>
              <Link to="/tresor"><Icon name="share" size={20} /><strong>{data.shares?.active ?? 0}</strong> offene Freigaben</Link>
            </div>
          </div>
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
        </aside>
      </div>
    </>
  );
}
