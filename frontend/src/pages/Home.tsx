import { TOOLS } from './Tools';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { HomeData, HomeRole, LinkItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { CountUp, Flip } from '../motion';
import { dropped, grabbed } from '../motion/motion';
import { noticeIcon, useNotices } from '../components/Notifications';
import { MyOnboardingCard } from './Onboarding';
import { ErrorBanner, ListSkeleton, PageHead, StatusDot, useApi, useSnackbar } from '../components/ui';
import { daysUntil, fmtDate, fmtRelative, STATUS_LABEL } from '../util/format';
import { ACTION_LABEL } from './AuditLog';
import { LinkTile } from './Links';
import { DueChip, TASK_STATUS } from './Tasks';
import { isAway } from '../util/presence';
import { HOME_ROLE_LABEL as ROLE_LABEL, MOVE_KIND, TEAM_KIND as CAL_KIND } from './homeLabels';

function greeting(): string {
  const h = new Date().getHours();
  return h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
}

function Tile({ to, icon, tone, value, label }: { to: string; icon: string; tone: string; value: number | string; label: string }) {
  return (
    <Link to={to} className={`kpi kpi-link ${tone}`}>
      <Icon name={icon} size={28} />
      <div><div className="value"><CountUp text={value} /></div><div className="label">{label}</div></div>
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

function TeamToday({ items }: { items: NonNullable<HomeData['team_today']> }) {
  const away = items.filter(isAway);
  const present = items.filter((x) => x.kind === 'freitext' && !x.away);
  const mobile = items.filter((x) => x.kind === 'mobil');
  const onCall = items.filter((x) => x.kind === 'rufbereitschaft');
  return (
    <div className="card stack">
      <div className="row between"><h2 className="title-m mt-0 mb-0">Heute im Team</h2><Link to="/werkzeuge/anwesenheit" className="btn text small">Anwesenheit</Link></div>
      {items.length === 0 ? <p className="muted body-m mt-0 mb-0"><Icon name="check" size={18} /> Heute sind alle da, niemand ist eingetragen.</p> : null}
      {onCall.length ? <div className="home-oncall body-m"><Icon name="phone_call" size={18} /> <span>Rufbereitschaft: {onCall.map((x) => <strong key={x.id}>{x.person_name}{x.contact ? ` (${x.contact})` : ''}</strong>).reduce<ReactNode[]>((a, n, i) => (i ? [...a, ', ', n] : [n]), [])}</span></div> : null}
      <div className="list">
        {away.map((x) => (
          <div key={x.id} className="list-item static">
            <Icon name={CAL_KIND[x.kind].icon} />
            <div><div className="body-m"><strong>{x.person_name}</strong> · {x.label || CAL_KIND[x.kind].label}</div>
              <div className="meta"><span>{x.recurring ? 'nur heute, wiederkehrend' : `bis ${fmtDate(x.end_date)}`}</span>{x.deputy_name ? <span>Vertretung: <strong>{x.deputy_name}</strong></span> : <span className="bad">keine Vertretung eingetragen</span>}</div></div>
            <span />
          </div>
        ))}
      </div>
      {mobile.length ? <p className="body-s muted mt-0 mb-0"><Icon name="home_share" size={16} /> Mobil: {mobile.map((x) => x.person_name).join(', ')}</p> : null}
      {present.length ? <p className="body-s muted mt-0 mb-0"><Icon name="user_check" size={16} /> Anwesend: {present.map((x) => `${x.person_name} (${x.label})`).join(', ')}</p> : null}
    </div>
  );
}

function MeetingsCard({ m }: { m: NonNullable<HomeData['meetings']> }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="card stack">
      <div className="row between"><h2 className="title-m mt-0 mb-0">Besprechungen</h2><Link to="/werkzeuge/besprechungen" className="btn text small">Alle</Link></div>
      {m.items.length === 0 ? <p className="muted body-m mt-0 mb-0">Keine anstehenden Besprechungen.</p> : null}
      <div className="list">
        {m.items.map((x) => (
          <Link key={x.id} to={`/werkzeuge/besprechungen/${x.id}`} className="list-item">
            <Icon name="presentation" />
            <div><div className="body-m"><strong>{x.title}</strong></div>
              <div className="meta"><span>{x.meeting_date === today ? 'heute' : fmtDate(x.meeting_date)}{x.start_time ? `, ${x.start_time} Uhr` : ''}</span>{x.location ? <span>{x.location}</span> : null}<span>{x.participants} Teilnehmende</span></div></div>
            <span className={`chip status ${x.status === 'final' ? 'tone-success' : 'tone-neutral'}`}>{x.status === 'final' ? 'Protokoll fertig' : 'Entwurf'}</span>
          </Link>
        ))}
      </div>
      {m.open_tasks ? <Link to="/aufgaben?q=Besprechung" className="body-s"><Icon name="list_check" size={16} /> {m.open_tasks} offene Aufgabe{m.open_tasks === 1 ? '' : 'n'} aus Besprechungen</Link> : null}
    </div>
  );
}

function TeamTasksCard({ t }: { t: NonNullable<HomeData['team_tasks']> }) {
  const total = t.open + t.progress + t.waiting;
  const seg = (n: number, cls: string, label: string) => (n ? <span className={`home-bar-seg ${cls}`} style={{ flexGrow: n }} title={`${label}: ${n}`} /> : null);
  return (
    <div className="card stack">
      <div className="row between"><h2 className="title-m mt-0 mb-0">Aufgaben im Team</h2><Link to="/aufgaben" className="btn text small">Zum Board</Link></div>
      <div className="home-bar" role="img" aria-label={`Offen ${t.open}, in Arbeit ${t.progress}, wartet ${t.waiting}`}>
        {seg(t.open, 'open', 'Offen')}{seg(t.progress, 'progress', 'In Arbeit')}{seg(t.waiting, 'waiting', 'Wartet')}
        {total === 0 ? <span className="home-bar-seg empty" style={{ flexGrow: 1 }} /> : null}
      </div>
      <div className="row wrap home-task-facts body-s">
        <span><span className="dot open" /> <strong>{t.open}</strong> offen</span>
        <span><span className="dot progress" /> <strong>{t.progress}</strong> in Arbeit</span>
        <span><span className="dot waiting" /> <strong>{t.waiting}</strong> wartet</span>
        <span><Icon name="check" size={14} /> <strong>{t.done_week}</strong> diese Woche erledigt</span>
        {t.overdue ? <Link to="/aufgaben/liste" className="bad"><strong>{t.overdue}</strong> überfällig</Link> : null}
        {t.unassigned ? <Link to="/aufgaben"><strong>{t.unassigned}</strong> ohne Zuständige</Link> : null}
      </div>
      {t.projects.length ? (
        <div className="stack-s">
          <div className="label-m muted">Projekte</div>
          {t.projects.map((p) => {
            const all = p.open + p.done;
            return (
              <Link key={p.id} to={`/aufgaben/zeitstrahl?project=${p.id}`} className="home-project">
                <span className={`tl-dot pc-${p.color}`} aria-hidden="true" /><span className="grow">{p.name}</span>
                <span className="home-progress" aria-hidden="true"><span style={{ width: `${all ? Math.round((p.done / all) * 100) : 0}%` }} /></span>
                <span className="body-s muted">{p.done}/{all}{p.end_date ? ` · bis ${fmtDate(p.end_date)}` : ''}</span>
              </Link>
            );
          })}
        </div>
      ) : null}
      {t.people.length ? (
        <div className="stack-s">
          <div className="label-m muted">Offen je Person</div>
          <div className="row wrap gap-xs">{t.people.map((p) => <span key={p.name} className={`chip ${p.overdue ? 'tone-warning' : ''}`}>{p.name}: {p.open}{p.overdue ? ` (${p.overdue} überfällig)` : ''}</span>)}</div>
        </div>
      ) : null}
      {t.recurring.length ? (
        <p className="body-s muted mt-0 mb-0"><Icon name="repeat" size={16} /> Demnächst wiederkehrend: {t.recurring.map((r) => `${r.title} (${fmtDate(r.next_due)})`).join(' · ')}</p>
      ) : null}
    </div>
  );
}

function DocReviewsCard({ items }: { items: NonNullable<HomeData['doc_reviews']> }) {
  return (
    <div className="card stack">
      <div className="row between"><h2 className="title-m mt-0 mb-0">Doku überprüfen</h2><Link to="/werkzeuge/doku" className="btn text small">Dokumentation</Link></div>
      {items.length === 0 ? <p className="muted body-m mt-0 mb-0"><Icon name="check" size={18} /> In den nächsten 30 Tagen ist nichts zu überprüfen.</p> : null}
      <div className="list">
        {items.map((d) => {
          const days = daysUntil(d.review_due) ?? 0;
          return (
            <Link key={d.id} to={`/werkzeuge/doku/${d.id}`} className="list-item">
              <Icon name="file_text" />
              <div><div className="body-m"><strong>{d.title}</strong></div><div className="meta"><span>{d.owner || 'ohne Verantwortliche'}{d.mine ? ' (ich)' : ''}</span><span>{fmtDate(d.review_due)}</span></div></div>
              <span className={`chip status ${d.overdue ? 'tone-error' : days <= 7 ? 'tone-warning' : 'tone-neutral'}`}>{d.overdue ? 'fällig' : days === 0 ? 'heute' : `in ${days} Tagen`}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function StockMoves({ stock }: { stock: NonNullable<HomeData['stock']> }) {
  return (
    <div className="card stack">
      <div className="row between"><h2 className="title-m mt-0 mb-0">Letzte Lagerbuchungen</h2><Link to="/lager/journal" className="btn text small">Journal</Link></div>
      <div className="home-facts">
        <Link to="/lager/geraete"><Icon name="laptop" size={20} /><strong>{stock.devices}</strong> Geräte im Lager</Link>
        <Link to="/lager/geraete"><Icon name="package_out" size={20} /><strong>{stock.issued}</strong> ausgegeben</Link>
      </div>
      {stock.movements.length === 0 ? <p className="muted body-m mt-0 mb-0">Noch keine Buchungen.</p> : null}
      <div className="list">
        {stock.movements.map((m) => (
          <div key={m.id} className="list-item static">
            <Icon name={MOVE_KIND[m.kind]?.icon ?? 'package'} />
            <div><div className="body-m"><strong>{m.article_name}</strong>{m.serial_no ? ` · ${m.serial_no}` : ''}</div>
              <div className="meta"><span>{MOVE_KIND[m.kind]?.label ?? m.kind}{m.quantity > 1 ? ` · ${m.quantity} Stück` : ''}</span>{m.person ? <span>{m.person}</span> : null}{m.ticket ? <span>{m.ticket}</span> : null}<span>{fmtRelative(m.created_at)}</span></div></div>
            <span />
          </div>
        ))}
      </div>
    </div>
  );
}

interface Slot { id: string; hidden: boolean; wide: boolean }
interface Widget { id: string; title: string; icon: string; wide: boolean; render: () => ReactNode }

/** Karten der Startseite: welche es gibt, hängt von Rolle und Freigaben ab. */
function widgets(data: HomeData, nav: (to: string) => void): Widget[] {
  const admin = data.role === 'admin';
  const m = data.monitors;
  const h = data.hardening;
  const tools = admin && data.main !== false ? TOOLS : TOOLS.filter((t) => (data.tools ?? []).includes(t.id));
  const list: (Widget | null)[] = [
    {
      id: 'kpis', title: 'Kennzahlen', icon: 'chart', wide: true, render: () => (
        <div className="kpi-row home-kpis">
          {m ? <Tile to="/uptime" icon={m.down ? 'bolt' : m.warn ? 'warning' : 'check'} tone={m.down ? 'tone-error' : m.warn ? 'tone-warning' : 'tone-success'}
            value={`${m.up}/${m.total}`} label={m.down ? `${m.down} Ausfall · ${m.warn} Warnung` : m.warn ? `${m.warn} Warnung` : 'Dienste online'} /> : null}
          {admin ? <Tile to="/vault" icon="certificate" tone={(data.certs ?? []).some((c) => (daysUntil(c.not_after) ?? 0) < 7) ? 'tone-error' : (data.certs ?? []).length ? 'tone-warning' : 'tone-success'}
            value={(data.certs ?? []).length} label="Zertifikate laufen bald ab" /> : null}
          {data.role === 'lead' && data.team_tasks ? <Tile to="/aufgaben" icon="chart_pie" tone={data.team_tasks.overdue ? 'tone-warning' : 'tone-neutral'}
            value={data.team_tasks.open + data.team_tasks.progress + data.team_tasks.waiting} label={data.team_tasks.overdue ? `offene Aufgaben im Team · ${data.team_tasks.overdue} überfällig` : 'offene Aufgaben im Team'} /> : null}
          {data.role === 'lead' && data.team_today ? <Tile to="/werkzeuge/anwesenheit" icon="user_off" tone={data.team_today.some((x) => isAway(x) && !x.deputy_name) ? 'tone-warning' : 'tone-neutral'}
            value={data.team_today.filter(isAway).length} label="heute abwesend" /> : null}
          {data.role === 'lead' && data.doc_reviews ? <Tile to="/werkzeuge/doku" icon="clock_check" tone={data.doc_reviews.some((d) => d.overdue) ? 'tone-error' : data.doc_reviews.length ? 'tone-warning' : 'tone-success'}
            value={data.doc_reviews.length} label="Doku-Überprüfungen (30 Tage)" /> : null}
          {!admin && data.role !== 'lead' && data.tasks ? <Tile to="/aufgaben" icon="list_check" tone={data.tasks.overdue ? 'tone-warning' : 'tone-neutral'} value={data.tasks.mine} label={data.tasks.overdue ? `meine Aufgaben · ${data.tasks.overdue} überfällig` : 'meine offenen Aufgaben'} /> : null}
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
                <button key={`${c.source}${c.id}`} type="button" className="list-item" onClick={() => nav(c.source === 'monitor' ? `/monitore/${c.id}` : `/vault?id=${c.id}`)}>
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
            <Link to="/vault"><Icon name="lock" size={20} /><strong>{data.inventory?.vault ?? 0}</strong> Vault-Einträge</Link>
            <Link to="/vault"><Icon name="share" size={20} /><strong>{data.shares?.active ?? 0}</strong> offene Freigaben</Link>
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
    data.team_today ? { id: 'team_today', title: 'Heute im Team', icon: 'calendar_user', wide: false, render: () => <TeamToday items={data.team_today!} /> } : null,
    data.team_tasks ? { id: 'team_tasks', title: 'Aufgaben im Team', icon: 'chart_pie', wide: false, render: () => <TeamTasksCard t={data.team_tasks!} /> } : null,
    data.meetings ? { id: 'meetings', title: 'Besprechungen', icon: 'presentation', wide: false, render: () => <MeetingsCard m={data.meetings!} /> } : null,
    data.doc_reviews ? { id: 'doc_reviews', title: 'Doku überprüfen', icon: 'clock_check', wide: false, render: () => <DocReviewsCard items={data.doc_reviews!} /> } : null,
    data.stock ? { id: 'stock_moves', title: 'Letzte Lagerbuchungen', icon: 'package_out', wide: false, render: () => <StockMoves stock={data.stock!} /> } : null,
    data.role === 'extern' ? null : { id: 'teamlinks', title: 'Links der Abteilung', icon: 'users_group', wide: true, render: () => <TeamLinks /> },
    { id: 'mylinks', title: 'Meine Links', icon: 'bookmark', wide: true, render: () => <MyLinks /> },
  ];
  return list.filter((w): w is Widget => w !== null);
}

/**
 * Werkbank-Standard je Rolle (gilt, solange ein Admin unter Einstellungen → Rollen → Startseite keine eigene Vorgabe speichert):
 * sichtbare Karten in dieser Reihenfolge, alle übrigen ausgeblendet (über „Startseite anpassen“ einblendbar).
 */
export const ROLE_DEFAULTS: Record<HomeRole, { show: string[]; wide?: string[] }> = {
  admin: { show: ['kpis', 'problems', 'notices', 'tasks', 'certs', 'stock', 'inventory', 'activity', 'teamlinks', 'mylinks'] },
  lead: { show: ['kpis', 'team_today', 'team_tasks', 'meetings', 'doc_reviews', 'notices', 'problems', 'tools', 'teamlinks', 'mylinks'] },
  uhd: { show: ['kpis', 'notices', 'stock', 'stock_moves', 'tasks', 'team_today', 'doc_reviews', 'tools', 'mylinks', 'teamlinks'] },
  extern: { show: ['notices', 'tasks', 'doc_reviews', 'tools', 'mylinks'] },
};

function builtinSlots(all: Widget[], role: HomeRole): Slot[] {
  const d = ROLE_DEFAULTS[role];
  const byId = new Map(all.map((w) => [w.id, w]));
  const shown = d.show.filter((id) => byId.has(id)).map((id) => ({ id, hidden: false, wide: d.wide?.includes(id) ?? byId.get(id)!.wide }));
  return [...shown, ...all.filter((w) => !d.show.includes(w.id)).map((w) => ({ id: w.id, hidden: true, wide: w.wide }))];
}

/** Gespeichertes Layout + neue Karten (ausgeblendet hinten angehängt), unbekannte/nicht mehr freigegebene entfallen. */
function overlay(saved: Slot[], base: Slot[]): Slot[] {
  const known = new Map(base.map((d) => [d.id, d]));
  const out = saved.filter((s) => known.has(s.id)).map((s) => ({ id: s.id, hidden: !!s.hidden, wide: !!s.wide }));
  for (const d of base) if (!out.some((s) => s.id === d.id)) out.push({ ...d, hidden: true });
  return out;
}
/** Vorgabe der Rolle: vom Admin gespeichert, sonst Werkbank-Standard */
function roleSlots(all: Widget[], role: HomeRole, roleLayout: Slot[] | null | undefined): Slot[] {
  const base = builtinSlots(all, role);
  return roleLayout?.length ? overlay(roleLayout, base) : base;
}
function mergeSlots(saved: Slot[] | null | undefined, all: Widget[], role: HomeRole, roleLayout: Slot[] | null | undefined): Slot[] {
  const base = roleSlots(all, role, roleLayout);
  return saved?.length ? overlay(saved, base) : base;
}

export default function Home() {
  const { role: roleParam } = useParams();
  const { me } = useAuth();
  const roleEdit = me.role === 'admin' && roleParam && roleParam in ROLE_LABEL ? roleParam as HomeRole : null;
  const nav = useNavigate();
  const snack = useSnackbar();
  const { data, error, loading, reload } = useApi(() => api.get<HomeData>('/api/home', roleEdit ? { als: roleEdit } : undefined), [roleEdit]);
  const [edit, setEdit] = useState<Slot[] | null>(null);
  const [saved, setSaved] = useState<Slot[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<unknown>(null);
  const [resetPersonal, setResetPersonal] = useState(false);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible' && !edit && !roleEdit) reload(); }, 60_000);
    return () => window.clearInterval(t);
  }, [reload, edit, roleEdit]);
  const first = me.name.split(' ')[0];
  const all = useMemo(() => (data ? widgets(data, nav) : []), [data, nav]);
  // Vorgabe gestalten: direkt im Bearbeiten-Modus mit der gespeicherten Vorgabe der Rolle
  useEffect(() => { if (roleEdit && data && all.length) { setEdit(roleSlots(all, data.role, saved ?? data.role_layout)); setResetPersonal(false); } }, [roleEdit, data, all, saved]);

  if (!data) return <><PageHead title={roleEdit ? `Startseite für ${ROLE_LABEL[roleEdit]}` : `${greeting()}, ${first}`} /><ErrorBanner error={error} />{loading ? <ListSkeleton rows={4} /> : null}</>;

  const slots = edit ?? mergeSlots(saved ?? data.layout, all, data.role, data.role_layout);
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
    try {
      if (roleEdit) {
        const r = await api.put<{ reset_personal: number }>(`/api/home/rollen/${roleEdit}`, { layout, reset_personal: resetPersonal });
        setSaved(layout.length ? layout : []);
        snack(`Vorgabe für ${ROLE_LABEL[roleEdit]} gespeichert${r.reset_personal ? ` · ${r.reset_personal} persönliche Anpassung${r.reset_personal === 1 ? '' : 'en'} zurückgesetzt` : ''}`);
        nav('/einstellungen/rollen');
        return;
      }
      await api.put('/api/home', { layout }); setSaved(layout.length ? layout : roleSlots(all, data.role, data.role_layout)); setEdit(null); snack('Startseite gespeichert');
    } catch (e) { setSaveErr(e); }
  };

  return (
    <>
      {roleEdit ? <nav className="breadcrumb body-m"><Link to="/einstellungen/rollen">Einstellungen → Rollen</Link> / Startseite</nav> : null}
      <PageHead title={roleEdit ? `Startseite für ${ROLE_LABEL[roleEdit]}` : `${greeting()}, ${first}`}
        sub={roleEdit ? 'Vorgabe für alle Personen dieser Rolle. Jede Person kann ihre Startseite danach weiter selbst anpassen.'
          : edit ? 'Karten ziehen oder mit den Pfeilen verschieben, Breite ändern, ausblenden.' : 'Das Wichtigste auf einen Blick'}>
        {edit ? (
          <>
            {roleEdit
              ? <button type="button" className="btn text" onClick={() => setEdit(builtinSlots(all, data.role))} title="Werkbank-Standard dieser Rolle"><Icon name="refresh" size={20} /> Werkbank-Standard</button>
              : <button type="button" className="btn text" onClick={() => setEdit(roleSlots(all, data.role, data.role_layout))} title={data.role_layout ? 'Vorgabe Ihrer Rolle' : 'Werkbank-Standard'}><Icon name="refresh" size={20} /> Standard</button>}
            <button type="button" className="btn text" onClick={() => (roleEdit ? nav('/einstellungen/rollen') : setEdit(null))}>Abbrechen</button>
            <button type="button" className="btn filled" onClick={() => void persist(edit)}><Icon name="check" size={20} /> {roleEdit ? 'Als Vorgabe speichern' : 'Fertig'}</button>
          </>
        ) : <button type="button" className="btn tonal" onClick={() => setEdit(slots)}><Icon name="edit" size={20} /> Startseite anpassen</button>}
      </PageHead>
      {roleEdit ? (
        <div className="banner tone-primary home-role-banner"><Icon name="info" />
          <div className="grow">Die Vorschau zeigt Ihre Daten mit den Freigaben der Rolle {ROLE_LABEL[roleEdit]}. Karten, deren Seite für die Rolle nicht freigegeben ist, fehlen hier und bei den Personen.
            <label className="checkbox mt-8"><input type="checkbox" checked={resetPersonal} onChange={(e) => setResetPersonal(e.target.checked)} /> Persönliche Anpassungen dieser Rolle verwerfen, damit alle die neue Vorgabe sehen</label></div></div>
      ) : null}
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
      <Flip className={`home-grid${edit ? ' editing' : ''}`} items=".home-cell" when={edit}>
        {visible.map((s, i) => {
          const w = byId.get(s.id)!;
          if (!edit) return <div key={s.id} className={`home-cell${s.wide ? ' wide' : ''}`}>{w.render()}</div>;
          return (
            <div key={s.id} className={`home-cell${s.wide ? ' wide' : ''}${dragId === s.id ? ' dragging' : ''}`} data-flip={s.id} draggable
              onDragStart={(e) => { grabbed(e); setDragId(s.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDragId(null)}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={(e) => { e.preventDefault(); if (dragId) dropped(e, dragId); dropOn(s.id); }}>
              <div className="home-edit-bar">
                <span className="row nowrap home-edit-title"><Icon name="menu" size={18} /><Icon name={w.icon} size={18} /> <strong>{w.title}</strong></span>
                <span className="row nowrap">
                  <button type="button" className="icon-btn small" disabled={i === 0} onClick={() => move(s.id, -1)} aria-label={`${w.title} nach vorn`} title="Nach vorn"><Icon name="arrow_up" size={18} /></button>
                  <button type="button" className="icon-btn small" disabled={i === visible.length - 1} onClick={() => move(s.id, 1)} aria-label={`${w.title} nach hinten`} title="Nach hinten"><Icon name="arrow_down" size={18} /></button>
                  <button type="button" className="btn text small" onClick={() => patch(s.id, { wide: !s.wide })} aria-pressed={s.wide}>{s.wide ? 'Eine Spalte' : 'Volle Breite'}</button>
                  <button type="button" className="icon-btn small" onClick={() => patch(s.id, { hidden: true })} aria-label={`${w.title} ausblenden`} title="Ausblenden"><Icon name="close" size={18} /></button>
                </span>
              </div>
              <div className="home-edit-body" aria-hidden="true">{w.render()}</div>
            </div>
          );
        })}
      </Flip>
    </>
  );
}
