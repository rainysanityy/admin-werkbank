import { useMemo, useState } from 'react';
import { describeCron, nextRuns, parseCron } from '../../util/cron';
import { fmtDateTime } from '../../util/format';

const EXAMPLES = ['*/5 * * * *', '0 2 * * *', '30 6 * * 1-5', '0 3 1 * *', '15 22 * * sun', '@hourly'];

export default function CronHelper() {
  const [expr, setExpr] = useState('30 6 * * 1-5');
  const r = useMemo(() => {
    try { const c = parseCron(expr); return { text: describeCron(c), runs: nextRuns(c, 6), error: null }; }
    catch (e) { return { text: '', runs: [], error: (e as Error).message }; }
  }, [expr]);
  return (
    <div className="split">
      <div className="card stack">
        <div className="field"><label htmlFor="cr-in">Cron-Ausdruck</label>
          <input id="cr-in" className="input mono" value={expr} onChange={(e) => setExpr(e.target.value)} />
          <span className="supporting mono">Minute Stunde Tag Monat Wochentag</span></div>
        {r.error ? <p className="text-error">{r.error}</p> : <p className="title-m">{r.text}</p>}
        <div className="row">{EXAMPLES.map((e) => <button key={e} className="chip filter mono" onClick={() => setExpr(e)}>{e}</button>)}</div>
      </div>
      <div className="card stack">
        <h2 className="title-m mt-0 mb-0">Nächste Ausführungen</h2>
        <ol className="plain-list">{r.runs.map((d) => <li key={d.toISOString()} className="mono body-m">{fmtDateTime(d.toISOString())}</li>)}</ol>
      </div>
    </div>
  );
}
