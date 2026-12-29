/**
 * Reihenfolge und Favoriten der Server auf den Startseiten SSH und RDP (je Konto, im Backend gespeichert).
 * Favoriten stehen oben in einem eigenen Abschnitt. Im Modus „Anordnen“ lassen sich Karten ziehen
 * (Maus) oder mit den Pfeilknöpfen verschieben (Tablet, Tastatur).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { HostItem, HostOrder } from '../api/types';
import { Icon } from '../components/Icon';
import { Flip } from '../motion';
import { dropped, grabbed } from '../motion/motion';
import { useSites } from '../components/sites';
import { StatusDot, useSnackbar } from '../components/ui';

/** Verbinden geht nur zu Servern der eigenen Dienststellen (das Backend weist andere ab), eingegrenzt auf die Auswahl oben. */
export function useConnectable(): (h: HostItem) => boolean {
  const { canEdit, site } = useSites('server');
  return useCallback((h) => canEdit(h.site_id) && (!site || h.site_id === site), [canEdit, site]);
}

export type OrderScope = 'ssh' | 'rdp';

export function useHostOrder(scope: OrderScope, hosts: HostItem[] | null | undefined, fallback: (a: HostItem, b: HostItem) => number) {
  const snack = useSnackbar();
  const [order, setOrder] = useState<HostOrder>({ host_ids: [], favorites: [] });
  useEffect(() => {
    let alive = true;
    api.get<HostOrder>(`/api/${scope}/order`).then((o) => { if (alive) setOrder(o); }).catch(() => { /* ohne gespeicherte Reihenfolge weiter */ });
    return () => { alive = false; };
  }, [scope]);

  /** Alle Server in gespeicherter Reihenfolge; neue (noch nicht einsortierte) hinten nach der Standardsortierung. */
  const sorted = useMemo(() => {
    const pos = new Map(order.host_ids.map((id, i) => [id, i]));
    return [...(hosts ?? [])].sort((a, b) => {
      const pa = pos.get(a.id); const pb = pos.get(b.id);
      if (pa !== undefined && pb !== undefined) return pa - pb;
      if (pa !== undefined) return -1;
      if (pb !== undefined) return 1;
      return fallback(a, b);
    });
  }, [hosts, order.host_ids, fallback]);
  const favs = useMemo(() => new Set(order.favorites), [order.favorites]);

  const save = useCallback((next: HostOrder) => {
    const prev = order;
    setOrder(next);
    api.put(`/api/${scope}/order`, next).catch((e: Error) => { setOrder(prev); snack(e.message, true); });
  }, [order, scope, snack]);

  const toggleFav = (id: string) => save({ host_ids: sorted.map((h) => h.id),
    favorites: favs.has(id) ? order.favorites.filter((x) => x !== id) : [...order.favorites, id] });

  /** id vor beforeId setzen (null = ans Ende) – bezogen auf die komplette Liste, auch wenn gefiltert. */
  const moveBefore = (id: string, beforeId: string | null) => {
    if (id === beforeId) return;
    const ids = sorted.map((h) => h.id).filter((x) => x !== id);
    const at = beforeId ? ids.indexOf(beforeId) : -1;
    ids.splice(at < 0 ? ids.length : at, 0, id);
    save({ host_ids: ids, favorites: order.favorites });
  };
  /** Innerhalb der sichtbaren Gruppe um eine Stelle verschieben. */
  const moveBy = (group: HostItem[], id: string, delta: -1 | 1) => {
    const i = group.findIndex((h) => h.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= group.length) return;
    moveBefore(id, delta < 0 ? group[j]!.id : nextAfter(group[j]!.id));
  };
  const nextAfter = (id: string) => { const i = sorted.findIndex((h) => h.id === id); return sorted[i + 1]?.id ?? null; };
  const reset = () => save({ host_ids: [], favorites: order.favorites });
  const custom = order.host_ids.length > 0;
  return { sorted, favs, toggleFav, moveBefore, moveBy, reset, custom };
}

/** Kartenraster mit Stern, Ziehen und Pfeilen im Anordnen-Modus. */
export function HostGrid({ hosts, arrange, order, icon, iconTone, children, label }: {
  hosts: HostItem[]; arrange: boolean; order: ReturnType<typeof useHostOrder>;
  icon: (h: HostItem) => string; iconTone: (h: HostItem) => string; children: (h: HostItem) => ReactNode; label: string;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const { showSite } = useSites('server');
  return (
    <Flip className="ssh-grid" role="list" aria-label={label} items=".ssh-host" when={hosts.map((h) => h.id).join()}>
      {hosts.map((h, i) => {
        const fav = order.favs.has(h.id);
        return (
          <div key={h.id} role="listitem" data-flip={h.id}
            className={`card outlined ssh-host${arrange ? ' arranging' : ''}${dragId === h.id ? ' dragging' : ''}${overId === h.id && dragId !== h.id ? ' drop-before' : ''}`}
            draggable={arrange}
            onDragStart={(e) => { grabbed(e); setDragId(h.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', h.id); }}
            onDragEnd={() => { setDragId(null); setOverId(null); }}
            onDragOver={(e) => { if (!dragId) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOverId(h.id); }}
            onDrop={(e) => { e.preventDefault(); if (dragId) { dropped(e, dragId); order.moveBefore(dragId, h.id); } setDragId(null); setOverId(null); }}>
            <div className="row">
              <span className={`doc-ico ${iconTone(h)}`}><Icon name={icon(h)} size={22} /></span>
              <div className="stack-0 grow min-w-0">
                <span className="title-s mono ellipsis">{h.hostname}</span>
                <span className="body-s muted mono">{h.ip}</span>
              </div>
              {h.monitor_status ? <StatusDot status={h.monitor_status} /> : null}
              <button type="button" className={`icon-btn fav-btn${fav ? ' on' : ''}`} aria-pressed={fav}
                aria-label={fav ? `${h.hostname} aus Favoriten entfernen` : `${h.hostname} als Favorit`} title={fav ? 'Aus Favoriten entfernen' : 'Als Favorit oben anzeigen'}
                onClick={() => order.toggleFav(h.id)}><Icon name="star" size={20} /></button>
            </div>
            <div className="body-s muted ellipsis">{[showSite ? h.site_name : '', h.os, h.environment, h.purpose].filter(Boolean).join(' · ') || '–'}</div>
            {arrange ? (
              <div className="row host-move">
                <button type="button" className="btn outlined" disabled={i === 0} onClick={() => order.moveBy(hosts, h.id, -1)} aria-label={`${h.hostname} nach vorne`}><Icon name="back" size={20} /> Nach vorn</button>
                <button type="button" className="btn outlined" disabled={i === hosts.length - 1} onClick={() => order.moveBy(hosts, h.id, 1)} aria-label={`${h.hostname} nach hinten`}>Nach hinten <Icon name="chevron" size={20} /></button>
              </div>
            ) : children(h)}
          </div>
        );
      })}
    </Flip>
  );
}

export function ArrangeHint({ onReset }: { onReset?: () => void }) {
  return (
    <div className="banner tone-info"><Icon name="info" />
      <div className="row wrap grow"><span className="grow">Karten ziehen oder mit <em>Nach vorn</em>/<em>Nach hinten</em> verschieben. Mit dem Stern kommt ein Server zu den Favoriten nach oben. Gilt nur für dich.</span>
        {onReset ? <button type="button" className="btn text" onClick={onReset}><Icon name="undo" size={20} /> Standardreihenfolge</button> : null}</div>
    </div>
  );
}
