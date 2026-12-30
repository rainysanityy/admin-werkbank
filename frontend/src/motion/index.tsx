import { Component, createRef, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react';
import { leave, LIVE, scene, snapshotPage, spring, still, takeLanding, turnPage, type Move, type Scene } from './motion';

/* ---------------------------------------------------------------- Seitenwechsel */
/** Wie tief liegt eine Seite? Übersicht 0, einzelner Server, Monitor, Vorgang … 1. Reiter einer Übersicht zählen nicht als tiefer. */
const TABS = /^\/(aufgaben|lager|sicherheit|einstellungen|links)\/|^\/inventar\/netze$|^\/ssh\/schnellbefehle$|\/vorlagen?$/;
const depth = (p: string) => (p.startsWith('/monitore/') ? 1 : p.split('/').filter(Boolean).length - 1 - (TABS.test(p) ? 1 : 0));

function moveBetween(from: string, to: string, a: Scene, b: Scene, back: boolean): Move {
  const deeper = Math.max(0, depth(to)) - Math.max(0, depth(from));
  if (deeper) return { kind: deeper > 0 ? 'in' : 'back', dir: 1 };
  const [x, y] = a.tabs && a.tabs === b.tabs && a.nav === b.nav ? [a.tab, b.tab] : [a.nav, b.nav];
  return { kind: 'side', dir: (x >= 0 && y >= 0 && x !== y ? y < x : back) ? -1 : 1 };
}

/** Umhüllt den Seiteninhalt ohne eigenes Element: Klassenkomponente, weil nur sie das alte Bild vor der Änderung sieht. */
export class PageMotion extends Component<{ path: string; back: boolean; children: ReactNode }> {
  override getSnapshotBeforeUpdate(prev: { path: string }) {
    if (prev.path === this.props.path || LIVE.test(prev.path) || LIVE.test(this.props.path)) return null;
    const now = scene(), area = (p: string) => p.split('/')[1];
    // Unter Reitern bleibt der Kopf stehen: kein Abbild der ganzen Seite nötig
    const stays = now.tabs && area(prev.path) === area(this.props.path) && depth(prev.path) === depth(this.props.path);
    return { old: stays ? null : snapshotPage(), scene: now };
  }
  override componentDidUpdate(prev: { path: string }, _s: unknown, snap: { old: HTMLElement | null; scene: Scene } | null) {
    if (!snap) return;
    const now = scene(), sameTabs = !!now.tabs && now.tabs === snap.scene.tabs && now.nav === snap.scene.nav;
    turnPage(snap.old, moveBetween(prev.path, this.props.path, snap.scene, now, this.props.back), sameTabs);
  }
  override render() { return this.props.children; }
}

/* ---------------------------------------------------------------- Ausblenden beim Entfernen */
/** <div>, das beim Entfernen ausblendet (Menüs, Meldungen). `to`: Ziel der Bewegung als transform; `top`: auch über offenen Fenstern. */
export function Leaving({ to, top = false, ...rest }: { to: string; top?: boolean } & HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current, since = performance.now();
    return () => { if (el?.isConnected && performance.now() - since > 60) leave(el, to, { modal: top }); };
  }, [to, top]);
  return <div ref={ref} {...rest} />;
}

/** Nimmt das Abbild eines Fensters zum Ausblenden, bevor sein Inhalt wechselt: sonst steht dort kurz der Text des schon zurückgesetzten Fensters. */
export class BeforeClose extends Component<{ open: boolean; run: () => void }> {
  override getSnapshotBeforeUpdate(prev: { open: boolean }) { if (prev.open && !this.props.open) this.props.run(); return null; }
  override componentDidUpdate() { /* React verlangt sie zu getSnapshotBeforeUpdate */ }
  override render() { return null; }
}

/* ---------------------------------------------------------------- Umsortieren und Filtern */
interface FlipProps extends HTMLAttributes<HTMLElement> {
  /** Selektor der bewegten Elemente. Trägt eines data-flip, wird es daran auch unter einem anderen Elternelement wiedererkannt (Kanban-Spalten). */
  items: string;
  as?: 'div' | 'ul' | 'tbody';
  /** Nur bewegen, wenn sich dieser Wert ändert (sonst bei jeder Änderung) */
  when?: unknown;
}
/** Darüber kostet das Messen mehr, als die Bewegung bringt */
const MAX = 300;
const place = () => location.pathname + location.hash.split('?')[0];
interface Before { box: DOMRect; items: Map<HTMLElement, { rect: DOMRect; parent: Element | null }> }
/** Kinder gleiten an ihren neuen Platz, wenn sich Reihenfolge oder Auswahl ändert; entfernte blenden aus. */
export class Flip extends Component<FlipProps> {
  private ref = createRef<HTMLElement>();
  private at = place();
  private all() { return [...(this.ref.current?.querySelectorAll<HTMLElement>(this.props.items) ?? [])]; }
  private box() { return this.ref.current!.getBoundingClientRect(); }
  override getSnapshotBeforeUpdate(prev: FlipProps): Before | null {
    if (still() || !this.ref.current || ('when' in this.props && prev.when === this.props.when)) return null;
    const all = this.all();
    return all.length > MAX ? null : { box: this.box(), items: new Map(all.map((el) => [el, { rect: el.getBoundingClientRect(), parent: el.parentElement }])) };
  }
  override componentDidUpdate(_p: unknown, _s: unknown, snap: Before | null) {
    const moved = this.at !== place(); // Seitenwechsel: den bewegt PageMotion
    this.at = place();
    if (!snap || moved) return;
    const all = this.all();
    if (all.length > MAX) return;
    const land = takeLanding(), fresh = new Map(all.filter((el) => !snap.items.has(el)).map((el) => [el.dataset['flip'], el]));
    const kept = new Map<HTMLElement, DOMRect>();
    for (const [el, { rect, parent }] of snap.items) {
      const key = el.dataset['flip'], twin = el.isConnected ? el : key ? fresh.get(key) : undefined;
      if (twin) { if (rect.bottom > -400 && rect.top < innerHeight + 400) kept.set(twin, rect); }
      else if (!land || key !== land.from) leave(el, 'scale(.96)', { rect, z: 5, duration: 140, parent: parent?.isConnected ? parent : this.ref.current });
    }
    const target = land ? all.find((el) => el.dataset['flip'] === land.to) : undefined;
    if (land && target) kept.set(target, new DOMRect(land.x, land.y, 0, 0));
    // Laufende Bewegungen beenden, sonst wird die Zwischenlage gemessen; erst alles messen, dann bewegen
    for (const el of kept.keys()) for (const a of el.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
    const next = new Map([...kept.keys()].map((el) => [el, el.getBoundingClientRect()]));
    // Gegenüber der Liste messen: rutscht sie als Ganzes, sollen die Zeilen nicht hinterherlaufen
    const s = spring('smooth'), box = this.box(), ox = box.left - snap.box.left, oy = box.top - snap.box.top;
    kept.forEach((a, el) => {
      const b = next.get(el)!;
      if (el === target) {
        el.animate([{ transform: `translate3d(${a.left - b.left}px, ${a.top - b.top}px, 0) scale(1.04)`, zIndex: 6 }, { transform: 'none', zIndex: 6 }], spring('snappy'));
        return;
      }
      const dx = a.left + ox - b.left, dy = a.top + oy - b.top;
      // Kommt die Zeile von weit außerhalb der neuen Liste, wäre diese erst leer: nur ein kurzes Stück und einblenden
      const top = a.top + oy, far = top > box.bottom - 20 || top + a.height < box.top + 20;
      if (far) el.animate([{ transform: `translate3d(0, ${dy > 0 ? 28 : -28}px, 0)`, opacity: 0 }, { transform: 'none', opacity: 1 }], s);
      else if (Math.abs(dx) + Math.abs(dy) > 1) el.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'none' }], s);
    });
  }
  override render() {
    const { as: Tag = 'div', items: _items, when: _when, ...rest } = this.props;
    return <Tag ref={this.ref as never} {...rest} />;
  }
}

/* ---------------------------------------------------------------- Zahlen zählen hoch */
/** Zeigt `text`; die erste Zahl darin läuft vom vorigen Wert (beim Öffnen von 0) zum neuen. */
export function CountUp({ text: value }: { text: string | number }) {
  const text = String(value);
  const ref = useRef<HTMLSpanElement>(null), last = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current, m = /[\d.]+(?:,\d+)?/.exec(text);
    if (!el || !m || still()) return;
    const goal = Number(m[0].replace(/\./g, '').replace(',', '.')), from = last.current, digits = m[0].split(',')[1]?.length ?? 0;
    if (!Number.isFinite(goal) || goal === from) return;
    const nf = new Intl.NumberFormat('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - t0) / 900)), v = from + (goal - from) * (1 - 2 ** (-10 * t)) / (1 - 2 ** -10);
      last.current = v;
      el.textContent = t < 1 ? text.replace(m[0], nf.format(v)) : text;
      if (t < 1) raf = requestAnimationFrame(step); else last.current = goal;
    };
    step(t0);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  return <span ref={ref} className="count-up">{text}</span>;
}
