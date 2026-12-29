import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { Notice, NoticeList } from '../api/types';
import { Flip, Leaving } from '../motion';
import { fmtDateTime, fmtRelative } from '../util/format';
import { ALL_SITES } from '../util/ownSite';
import { Icon } from './Icon';

/**
 * Glocke wie im Service-Portal: Zähler in der Kopfzeile, Liste der letzten Meldungen.
 * Abgefragt jede Minute, beim Seitenwechsel und wenn das Fenster wieder in den Vordergrund kommt.
 * Optional zusätzlich als Desktop-Hinweis des Browsers.
 */
const POLL_MS = 60_000;
const DESKTOP_KEY = 'wb.desktopNotifications';

interface Ctx { items: Notice[]; unread: number; refresh: () => void; markRead: (id: string) => void; markAllRead: () => void; remove: (id: string) => void; clear: (onlyRead: boolean) => void }
const NoticeCtx = createContext<Ctx>({ items: [], unread: 0, refresh: () => undefined, markRead: () => undefined, markAllRead: () => undefined, remove: () => undefined, clear: () => undefined });
export const useNotices = () => useContext(NoticeCtx);

function desktopEnabled(): boolean {
  try {
    return 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem(DESKTOP_KEY) === 'on';
  } catch {
    return false;
  }
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<NoticeList>({ items: [], unread: 0 });
  const seen = useRef<Set<string> | null>(null);
  const { pathname } = useLocation();

  const refresh = useCallback(() => {
    api.get<NoticeList>('/api/notifications', { limit: 30 })
      .then((d) => {
        if (seen.current && desktopEnabled() && document.visibilityState === 'hidden') {
          for (const n of d.items) {
            if (!n.read && !seen.current.has(n.id)) {
              try { new Notification(n.title, { body: n.body ?? '', tag: `wb-${n.id}` }); } catch { /* nicht unterstützt */ }
            }
          }
        }
        seen.current = new Set(d.items.map((n) => n.id));
        setData(d);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => { refresh(); }, [refresh, pathname]);
  useEffect(() => {
    const timer = window.setInterval(refresh, POLL_MS);
    const onVis = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [refresh]);

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = data.unread > 0 ? `(${data.unread}) ${base}` : base;
  }, [data.unread]);

  const markRead = useCallback((id: string) => {
    setData((d) => {
      const target = d.items.find((n) => n.id === id);
      if (!target || target.read) return d;
      return { items: d.items.map((n) => (n.id === id ? { ...n, read: true } : n)), unread: Math.max(0, d.unread - 1) };
    });
    api.post(`/api/notifications/${encodeURIComponent(id)}/read`).catch(() => undefined);
  }, []);

  const markAllRead = useCallback(() => {
    setData((d) => ({ items: d.items.map((n) => ({ ...n, read: true })), unread: 0 }));
    api.post('/api/notifications/read-all').catch(() => undefined);
  }, []);

  /** Entfernen gilt nur für das eigene Konto; andere Empfänger sehen die Meldung weiter. */
  const remove = useCallback((id: string) => {
    setData((d) => {
      const target = d.items.find((n) => n.id === id);
      return { items: d.items.filter((n) => n.id !== id), unread: target && !target.read ? Math.max(0, d.unread - 1) : d.unread };
    });
    api.del(`/api/notifications/${encodeURIComponent(id)}`).catch(() => undefined);
  }, []);

  const clear = useCallback((onlyRead: boolean) => {
    setData((d) => (onlyRead ? { items: d.items.filter((n) => !n.read), unread: d.unread } : { items: [], unread: 0 }));
    api.post('/api/notifications/clear', { onlyRead }).then(refresh).catch(() => undefined);
  }, [refresh]);

  const value = useMemo<Ctx>(() => ({ ...data, refresh, markRead, markAllRead, remove, clear }), [data, refresh, markRead, markAllRead, remove, clear]);
  return <NoticeCtx.Provider value={value}>{children}</NoticeCtx.Provider>;
}

function DesktopToggle() {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [on, setOn] = useState(desktopEnabled());
  if (!supported) return null;
  if (Notification.permission === 'denied') return <p className="body-s muted notif-foot">Desktop-Hinweise sind im Browser blockiert.</p>;
  const toggle = async () => {
    try {
      if (on) { localStorage.setItem(DESKTOP_KEY, 'off'); setOn(false); return; }
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm === 'granted') { localStorage.setItem(DESKTOP_KEY, 'on'); setOn(true); }
    } catch { /* Speicher/Berechtigung nicht verfügbar */ }
  };
  return (
    <label className="notif-switch">
      <span className="body-m">Desktop-Hinweise, wenn die Werkbank im Hintergrund ist</span>
      <input type="checkbox" role="switch" className="switch" checked={on} onChange={() => void toggle()} />
    </label>
  );
}

/** Symbol und Tönung je Art: Ausfall, Lager, Zertifikat, Freigabe, Härtung. */
export function noticeIcon(n: Pick<Notice, 'kind' | 'severity'>): { icon: string; tone: string } {
  const tone = n.severity === 'error' ? 'bad' : n.severity === 'warning' ? 'warn' : n.severity === 'success' ? 'good' : 'info';
  const icon = n.kind.startsWith('monitor.') ? (n.kind === 'monitor.up' ? 'check' : 'activity')
    : n.kind.startsWith('stock.') ? 'package'
      : n.kind === 'task.comment' ? 'chat'
      : n.kind.startsWith('task.') ? 'list_check'
      : n.kind.startsWith('cert.') ? 'certificate'
        : n.kind.startsWith('share.') ? 'share'
          : n.kind.startsWith('hardening.') ? 'shield_x'
            : n.kind.startsWith('login.') ? 'fingerprint'
            : n.kind.startsWith('access_review.') ? 'user_check'
            : n.kind === 'vault.transfer' ? 'arrows_exchange'
            : n.kind.startsWith('site.') ? 'map_pin'
            : n.kind === 'vault.sealed' ? 'lock'
            : n.kind === 'vault.unsealed' ? 'lock_open'
            : n.kind === 'vault.sealright' ? 'shield_lock'
            : 'notifications';
  return { icon, tone };
}

/** Glocke in der Kopfzeile. */
export function NotificationBell() {
  const { items, unread, markRead, markAllRead, refresh, remove, clear } = useNotices();
  const [confirmAll, setConfirmAll] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    refresh();
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open, refresh]);

  const openItem = (n: Notice) => {
    setOpen(false);
    markRead(n.id);
    if (n.link) navigate(n.link, { state: ALL_SITES });
  };

  return (
    <div ref={ref} className="menu-anchor">
      <button className="icon-btn bell" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        aria-label={unread > 0 ? `Benachrichtigungen, ${unread} ungelesen` : 'Benachrichtigungen'} title="Benachrichtigungen">
        <Icon name="notifications" />
        {unread > 0 ? <span key={unread} className="nav-badge bell-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
      {open ? (
        <Leaving className="menu-pop notif-pop" role="dialog" aria-label="Benachrichtigungen" to="scale(.92)">
          <div className="row between notif-head">
            <span className="title-m">Benachrichtigungen</span>
            <span className="row notif-actions">
              {unread > 0 ? <button className="btn text small" onClick={markAllRead}><Icon name="done_all" size={18} /> Alle als gelesen</button> : null}
              {items.some((n) => n.read) ? <button className="btn text small" onClick={() => clear(true)} title="Alle gelesenen Meldungen löschen"><Icon name="delete" size={18} /> Gelesene löschen</button> : null}
              {items.length > 0 ? (confirmAll
                ? <button className="btn text small danger-text" onClick={() => { clear(false); setConfirmAll(false); }} onBlur={() => setConfirmAll(false)} autoFocus><Icon name="delete" size={18} /> Wirklich alle löschen?</button>
                : <button className="btn text small" onClick={() => setConfirmAll(true)} title="Alle Meldungen löschen"><Icon name="delete" size={18} /> Alle löschen</button>) : null}
            </span>
          </div>
          {items.length === 0 ? (
            <p className="muted body-m notif-empty">Keine Benachrichtigungen. Hier erscheinen Ausfälle und Wiederanläufe, ablaufende Zertifikate, knapper Lagerbestand, abgeholte oder gesperrte Freigaben und Abweichungen bei der Server-Härtung.</p>
          ) : (
            <Flip as="ul" className="notif-list" items=".notif-row">
              {items.map((n) => {
                const k = noticeIcon(n);
                return (
                  <li key={n.id} className="notif-row">
                    <button className={`notif-item ${n.read ? '' : 'unread'}`} onClick={() => openItem(n)}>
                      <span className={`notif-kind ${k.tone}`} aria-hidden="true"><Icon name={k.icon} size={16} /><span className="notif-dot" /></span>
                      <span className="stack gap-xs">
                        <span className="body-m notif-msg">{n.read ? null : <span className="sr-only">Ungelesen: </span>}{n.title}</span>
                        {n.body ? <span className="body-s muted notif-body">{n.body}</span> : null}
                        <time className="body-s muted" dateTime={n.created_at} title={fmtDateTime(n.created_at)}>{fmtRelative(n.created_at)}</time>
                      </span>
                    </button>
                    <button className="icon-btn small notif-del" onClick={() => remove(n.id)} aria-label={`Meldung entfernen: ${n.title}`} title="Entfernen">
                      <Icon name="close" size={18} />
                    </button>
                  </li>
                );
              })}
            </Flip>
          )}
          <hr />
          <DesktopToggle />
        </Leaving>
      ) : null}
    </div>
  );
}
