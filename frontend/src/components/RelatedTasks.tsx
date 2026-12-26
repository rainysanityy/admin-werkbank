import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { TaskItem } from '../api/types';
import { TASK_STATUS, DueChip } from '../pages/Tasks';
import { Icon } from './Icon';
import { useApi } from './ui';
import { pageLevel, useAuth } from '../auth/AuthProvider';

/** Offene Aufgaben zu einem Server oder Monitor (Monitor-Details, Server-Dialog) */
type Props = { host?: string; monitor?: string; compact?: boolean };
export function RelatedTasks(p: Props) {
  return pageLevel(useAuth().me, 'aufgaben') ? <TaskList {...p} /> : null;
}

function TaskList({ host, monitor, compact }: Props) {
  const q: Record<string, string> = host ? { host } : { monitor: monitor! };
  const { data } = useApi(() => api.get<TaskItem[]>('/api/tasks', { ...q, done: 'none' }), [host, monitor]);
  const qs = new URLSearchParams(q).toString();
  return (
    <div className={compact ? 'stack gap-xs' : 'card stack'}>
      <div className="row between">
        <h2 className={`${compact ? 'title-s' : 'title-m'} mt-0 mb-0`}>Offene Aufgaben</h2>
        <Link to={`/aufgaben?neu=1&${qs}`} className="btn text small"><Icon name="add" size={18} /> Aufgabe</Link>
      </div>
      {data && !data.length ? <p className="muted body-m mt-0 mb-0">Keine offenen Aufgaben.</p> : null}
      {data?.length ? (
        <div className="list">
          {data.slice(0, 6).map((t) => (
            <Link key={t.id} to={`/aufgaben?id=${t.id}`} className="list-item">
              <Icon name={TASK_STATUS[t.status].icon} />
              <div><div className="body-m"><strong>#{t.number}</strong> {t.title}</div>
                <div className="meta"><span>{TASK_STATUS[t.status].label}</span><span>{t.assignees.map((p) => p.name).join(', ') || 'niemand zuständig'}</span></div></div>
              <DueChip due={t.due_date} status={t.status} />
            </Link>
          ))}
        </div>
      ) : null}
      {data && data.length > 6 ? <Link to={`/aufgaben/liste?${qs}`} className="body-s">Alle {data.length} Aufgaben</Link> : null}
    </div>
  );
}
