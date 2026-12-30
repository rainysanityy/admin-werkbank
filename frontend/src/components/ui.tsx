import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode,
} from 'react';
import { ApiError } from '../api/client';
import { BeforeClose, Leaving } from '../motion';
import { leave, still } from '../motion/motion';
import { STATUS_LABEL, STATUS_TONE } from '../util/format';
import { Icon } from './Icon';
import { Success, type Win } from './Success';

/* ---------------------------------------------------------------- Status-Chip */
export function StatusChip({ status }: { status: string }) {
  return <span className={`chip status ${STATUS_TONE[status] ?? 'tone-neutral'}`}>{STATUS_LABEL[status] ?? status}</span>;
}

/** Farbiger Punkt (Ampel) – für Listen und Karten */
export function StatusDot({ status, label }: { status: string; label?: string }) {
  return <span className={`status-dot s-${status}`} role="img" aria-label={label ?? STATUS_LABEL[status] ?? status} title={STATUS_LABEL[status] ?? status} />;
}

/** Seitenkopf mit Titel, Untertitel und Aktionen */
export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1 className="headline-m mb-0">{title}</h1>
        {sub ? <p className="body-m muted">{sub}</p> : null}
      </div>
      {children ? <div className="row">{children}</div> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- Skeleton */
export function Skeleton({ height = 20, width = '100%', radius }: { height?: number; width?: number | string; radius?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Maße per CSSOM setzen (CSP-konform)
    if (!ref.current) return;
    ref.current.style.height = `${height}px`;
    ref.current.style.width = typeof width === 'number' ? `${width}px` : width;
    if (radius !== undefined) ref.current.style.borderRadius = `${radius}px`;
  }, [height, width, radius]);
  return <div ref={ref} className="skeleton" aria-hidden="true" />;
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="stack" role="status" aria-label="Wird geladen">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={76} radius={20} />
      ))}
    </div>
  );
}

export function PageLoader({ label = 'Wird geladen …' }: { label?: string }) {
  return (
    <div className="loader-wavy" role="status" aria-live="polite">
      <div className="stack">
        <div className="progress-linear" />
        <span className="muted">{label}</span>
      </div>
    </div>
  );
}

export function EmptyState({ icon = 'inbox', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={48} />
      <p className="title-l">{title}</p>
      {children}
    </div>
  );
}

/** Hinweis für Rollen, denen eine Seite nur zum Lesen freigegeben ist (Rollenverwaltung). */
export function ReadOnlyNote() {
  return <div className="banner tone-neutral" role="note"><Icon name="visibility" />Nur ansehen: Ändern ist hier für Sie nicht freigegeben.</div>;
}

export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? error.message : 'Unerwarteter Fehler. Bitte erneut versuchen.';
  return (
    <div className="banner tone-error" role="alert">
      <Icon name="warning" />
      <div>
        <strong>{msg}</strong>
        {error instanceof ApiError && error.issues.length > 0 ? (
          <ul className="body-m">{error.issues.map((i) => <li key={i.path + i.message}>{i.message}</li>)}</ul>
        ) : null}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Segmented */
export function Segmented<T extends string>({
  value, onChange, options, label,
}: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: string }[]; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.icon ? <Icon name={o.icon} size={18} /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="row between" aria-label="Seitennavigation">
      <span className="muted body-m">{total} Einträge · Seite {page} von {pages}</span>
      <span className="row">
        <button className="btn outlined small" disabled={page <= 1} onClick={() => onPage(page - 1)}>Zurück</button>
        <button className="btn outlined small" disabled={page >= pages} onClick={() => onPage(page + 1)}>Weiter</button>
      </span>
    </nav>
  );
}

/* ---------------------------------------------------------------- Dialog */
/** Fenster ausblenden (auch die Suche); vor dem Schließen aufrufen */
export const fadeDialog = (d: HTMLDialogElement | null) => { if (d?.open) leave(d, 'translateY(12px) scale(.95)', { modal: true }); };
/** Esc selbst behandeln: ohne vorherigen Klick meldet der Browser nur „schon geschlossen“, dann fehlt das Ausblenden */
export const escCloses = (onClose: () => void) => (e: KeyboardEvent<HTMLDialogElement>) => {
  if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || (e.target as Element).closest('dialog') !== e.currentTarget) return;
  e.preventDefault();
  onClose();
};
export function Dialog({ open, title, children, onClose, actions, closeOnBackdrop = false, wide = false }: {
  /** breites Fenster (z. B. Aufgabe mit Seitenleiste) */
  wide?: boolean;
  open: boolean; title: string; children: ReactNode; onClose: () => void; actions: ReactNode;
  /** Klick neben das Fenster schließt es (nur für reine Infofenster – Formulare verlieren sonst Eingaben) */
  closeOnBackdrop?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      // Ein Fenster löst ein anderes ab: der abgedunkelte Hintergrund bleibt stehen, statt kurz aufzuhellen
      const before = document.querySelector('dialog.motion-ghost');
      before?.classList.add('swap');
      d.classList.toggle('swap', !!before);
      d.showModal();
      // Der Browser fokussiert das erste bedienbare Element – ohne eigenes Eingabefeld ist das oft ein Knopf
      // ganz unten (z. B. „Schließen“), und lange Inhalte stehen dann am Ende. Dann oben beginnen.
      const f = document.activeElement;
      if (!f || f === d || f.closest('.dialog-actions')) {
        d.focus();
        d.scrollTop = 0;
        d.querySelector<HTMLElement>('.dialog-body')?.scrollTo({ top: 0 });
      }
    }
    if (!open && d.open) d.close();
  }, [open]);
  // Fenster, die mit ihrem Bauteil verschwinden, blenden ebenso aus
  useLayoutEffect(() => { const d = ref.current; return () => fadeDialog(d); }, []);
  return (
    <dialog ref={ref} className={`dialog${wide ? ' dialog-wide' : ''}`} aria-labelledby="dlg-title" tabIndex={-1} onClose={onClose} onCancel={onClose} onKeyDown={escCloses(onClose)}
      onClick={closeOnBackdrop ? (e) => { if (e.target === e.currentTarget) onClose(); } : undefined}>
      <BeforeClose open={open} run={() => fadeDialog(ref.current)} />
      <div className="dialog-head">
        <h2 id="dlg-title" className="headline-s">{title}</h2>
        <button type="button" className="icon-btn dialog-close" onClick={onClose} aria-label="Schließen" title="Schließen (Esc)">
          <Icon name="close" size={20} />
        </button>
      </div>
      <div className="stack">{children}</div>
      <div className="dialog-actions">{actions}</div>
    </dialog>
  );
}

/* ---------------------------------------------------------------- Snackbar */
interface Snack { id: number; text: string; error?: boolean }
/** Meldung unten; mit `true` als Fehler, mit einem Win als Erfolgsanimation in der Bildmitte. */
type Snackbar = (text: string, as?: boolean | Win) => void;
const SnackCtx = createContext<Snackbar>(() => undefined);

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [snacks, setSnacks] = useState<Snack[]>([]);
  const [win, setWin] = useState<{ id: number; win: Win } | null>(null);
  const show = useCallback<Snackbar>((text, as = false) => {
    const id = Date.now() + Math.random(), error = as === true;
    if (typeof as === 'object' && !still()) { setWin({ id, win: as }); return; }
    setSnacks((s) => [...s.slice(-2), { id, text, error }]);
    window.setTimeout(() => setSnacks((s) => s.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <SnackCtx.Provider value={show}>
      {children}
      <div className="snackbar-host" role="status" aria-live="polite">
        {snacks.map((s) => (
          <Leaving key={s.id} className={`snackbar ${s.error ? 'error' : ''}`} to="translateY(16px) scale(.94)">
            <Icon name={s.error ? 'warning' : 'check'} size={20} />
            <span>{s.text}</span>
          </Leaving>
        ))}
      </div>
      <div aria-live="polite">{win ? <Success key={win.id} win={win.win} onDone={() => setWin((w) => (w?.id === win.id ? null : w))} /> : null}</div>
    </SnackCtx.Provider>
  );
}
export const useSnackbar = () => useContext(SnackCtx);

/* ---------------------------------------------------------------- Datenhook */
export function useApi<T>(loader: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    loader()
      .then((d) => alive && setData(d))
      .catch((e: unknown) => alive && setError(e))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1), setData };
}

/** Speichern mit Ladezustand, Fehler und Erfolgsmeldung (Admin-Formulare); mit `win` als Erfolgsanimation. */
export function useSaver() {
  const snack = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = async (fn: () => Promise<unknown>, msg: string, after?: () => void, win?: Win) => {
    setBusy(true); setError(null);
    try { await fn(); snack(msg, win); after?.(); return true; } catch (e) { setError(e); return false; } finally { setBusy(false); }
  };
  return { busy, error, save, setError };
}
