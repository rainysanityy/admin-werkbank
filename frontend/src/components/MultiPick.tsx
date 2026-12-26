import type { TaskPerson } from '../api/types';
import { Icon } from './Icon';

/** Höchstens so viele Server, Monitore bzw. Zuständige je Aufgabe (wie im Backend) */
export const MAX_LINKS = 20;
/** Mehrfachauswahl als Chips: gewählte mit ×, daneben eine Auswahl „+ hinzufügen“ mit den übrigen */
export function MultiPick({ id, value, options, icon, what, onChange, disabled, known, more = `weiterer ${what}`, none = `kein ${what}` }: {
  id: string; value: string[]; options: { id: string; label: string; hint?: string }[]; icon: string; what: string; more?: string; none?: string;
  onChange: (v: string[]) => void; disabled?: boolean; known?: { id: string; name: string }[];
}) {
  const name = (x: string) => options.find((o) => o.id === x)?.label ?? known?.find((k) => k.id === x)?.name ?? what;
  const rest = options.filter((o) => !value.includes(o.id)).sort((a, b) => a.label.localeCompare(b.label, 'de'));
  return (
    <div className="label-input multi-pick">
      {value.map((x) => (
        <span key={x} className="tag task-ref"><Icon name={icon} size={12} /> {name(x)}
          {disabled ? null : <button type="button" className="tag-x" aria-label={`${what} ${name(x)} entfernen`} onClick={() => onChange(value.filter((y) => y !== x))}><Icon name="close" size={12} /></button>}
        </span>
      ))}
      {value.length < MAX_LINKS && rest.length && !disabled ? (
        <select id={id} className="multi-add" value="" aria-label={`${what} hinzufügen`} onChange={(e) => { if (e.target.value) onChange([...value, e.target.value]); }}>
          <option value="">{value.length ? `+ ${more}` : `+ ${what} hinzufügen`}</option>
          {rest.map((o) => <option key={o.id} value={o.id}>{o.label}{o.hint ? ` · ${o.hint}` : ''}</option>)}
        </select>
      ) : !value.length ? <span className="muted body-s">{none}</span> : null}
    </div>
  );
}

/** Zuständige: eine oder mehrere Personen */
export function PeoplePicker({ id, value, people, onChange, me, disabled, known }: {
  id: string; value: string[]; people: Pick<TaskPerson, 'sub' | 'name'>[]; onChange: (v: string[]) => void; me: string; disabled?: boolean; known?: { sub: string; name: string }[];
}) {
  return <MultiPick id={id} value={value} options={people.map((p) => ({ id: p.sub, label: p.sub === me ? `${p.name} (ich)` : p.name }))} icon="person"
    what="Person" more="weitere Person" none="niemand" onChange={onChange} disabled={disabled} known={known?.map((k) => ({ id: k.sub, name: k.name }))} />;
}
