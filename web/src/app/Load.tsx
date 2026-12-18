import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addDays, cap, CapacityLoad, coachApi, dayLabel, EvoMetric, EvoPoint, LineFilter, Load, LoadClass, LoadLine, LoadLines, LoadMetric,
  LoadRound, LoadSessionRow, LoadTableRow, LoadWork, longDate, MONTH_NAMES, PeriodKind, Session, shortDate,
} from './data';
import { RecordSheet } from './Record';
import { Icon, Seg, Sheet, Skeleton } from './ui';

/**
 * Carga: el trabajo de un alumno por capacidad y patrón. Un solo período manda
 * sobre todo lo que se ve (cifra, barras, evolución, ejercicios y tabla), y
 * cada total dice a qué se refiere. `readOnly` deja la misma vista sin los
 * controles del profe.
 */

export interface LoadPeriodSel { kind: PeriodKind; anchor: string | null }
const KIND_LABEL: Record<PeriodKind, string> = { semana: 'Semana', '7d': '7 días', '28d': '28 días', mes: 'Mes', todo: 'Todo' };
const KIND_TITLE: Record<PeriodKind, string> = {
  semana: 'Trabajo semanal', '7d': 'Trabajo de los últimos 7 días', '28d': 'Trabajo de los últimos 28 días', mes: 'Trabajo del mes', todo: 'Trabajo de todo el historial',
};
const nf = (v: number): string => v.toLocaleString('es-AR', { maximumFractionDigits: 1 });
const pl = (n: number, one: string, many: string): string => `${nf(n)} ${n === 1 ? one : many}`;

/** "7 al 13 de diciembre" · "30 de noviembre al 6 de diciembre". */
export function rangeLabel(from: string, to: string): string {
  const m = (d: string) => MONTH_NAMES[Number(d.slice(5, 7)) - 1]!;
  const n = (d: string) => Number(d.slice(8, 10));
  if (from === to) return `${n(from)} de ${m(from)}`;
  return from.slice(0, 7) === to.slice(0, 7) ? `${n(from)} al ${n(to)} de ${m(to)}` : `${n(from)} de ${m(from)} al ${n(to)} de ${m(to)}`;
}
const periodLabel = (p: Load['period']): string =>
  p.kind === 'mes' ? `${cap(MONTH_NAMES[Number(p.from.slice(5, 7)) - 1]!)} de ${p.from.slice(0, 4)}` : rangeLabel(p.from, p.to);

/** Cómo se lee cada medida: "18 series", "32 min", "90 s de sostén". */
function metricText(m: Pick<LoadMetric, 'id' | 'unit'>, v: number): string {
  switch (m.id) {
    case 'sets': return pl(v, 'serie', 'series');
    case 'dyn_sets': return pl(v, 'serie dinámica', 'series dinámicas');
    case 'min': return `${nf(v)} min`;
    case 'days': return pl(v, 'día', 'días');
    case 'hold_s': return `${nf(v)} s de sostén`;
    case 'sessions': return pl(v, 'sesión', 'sesiones');
    case 'contacts': return pl(v, 'contacto', 'contactos');
    case 'reps': return pl(v, 'repetición explosiva', 'repeticiones explosivas');
    default: return `${nf(v)} ${m.unit}`;
  }
}
/** La medida que encabeza la capacidad: la primera que tiene dato. */
// La medida que encabeza: la primera con datos. Si a esa le falta el dato en más de la
// mitad de los ejercicios (p. ej. movilidad casi sin tiempos), encabeza la siguiente.
const thin = (m: LoadMetric): boolean => Boolean(m.coverage && m.coverage.of > 0 && m.coverage.have * 2 < m.coverage.of);
const partial = (c: CapacityLoad): { have: number; of: number; what: string; label: string } | null => {
  const m = c.metrics.find((x) => x.done != null && x.coverage && x.coverage.of > 0 && x.coverage.have < x.coverage.of);
  return m ? { ...m.coverage!, label: m.label.toLowerCase() } : null;
};
const headline = (c: CapacityLoad): LoadMetric =>
  c.metrics.find((m) => m.done != null && !thin(m)) ?? c.metrics.find((m) => m.done != null) ?? c.metrics[0]!;
const previstas = (m: LoadMetric): string => (m.id === 'min' || m.id === 'hold_s' || m.id === 'contacts' || m.id === 'days' ? 'previstos' : 'previstas');
const confirmadas = (m: LoadMetric): string => (previstas(m) === 'previstos' ? 'confirmados' : 'confirmadas');

const ORIGIN_LABEL = { confirmado: 'Confirmado', plan: 'Según el plan', previsto: 'Sólo previsto' } as const;
const WHY: Record<NonNullable<LoadLine['why']>, string> = {
  futura: 'todavía no llegó', pendiente: 'sin hacer', ausente: 'ausente ese día', anulada: 'sesión anulada', omitido: 'no lo tildó',
};
const STATE_LABEL: Record<LoadSessionRow['state'], string> = { hecha: 'Hecha', futura: 'Prevista', pendiente: 'Sin hacer', ausente: 'Ausente', anulada: 'Anulada' };

function roundText(r: LoadRound): string {
  if (r.done === 'no') return 'no la hizo';
  const one = (x: { reps: number | null; load_kg: number | null; secs: number | null }): string =>
    [x.reps != null ? `${x.reps} reps` : null, x.secs != null ? dur(x.secs) : null, x.load_kg != null ? `${nf(x.load_kg)} kg` : null].filter(Boolean).join(' · ') || 'sin números';
  const tail = [r.rir != null ? `RIR ${r.rir}` : null, r.zone ? `Z${r.zone}` : null, r.partial ? 'un solo lado' : null, r.done === 'parcial' ? 'parcial' : null].filter(Boolean);
  const body = r.sides
    ? [r.sides.L ? `Izq ${one(r.sides.L)}` : null, r.sides.R ? `Der ${one(r.sides.R)}` : null].filter(Boolean).join(' / ')
    : one(r);
  return [body, ...tail].join(' · ');
}

// ── vista principal ─────────────────────────────────────────────────────────

export function LoadView({ studentId, studentName, sessions, period, onPeriod, readOnly, toast, onChanged }: {
  studentId: string; studentName: string; sessions: Session[];
  period: LoadPeriodSel; onPeriod: (p: LoadPeriodSel) => void;
  /** Vista de lectura: sin corregir ni anular. */
  readOnly?: boolean; toast: (m: string) => void; onChanged?: () => void;
}) {
  const [load, setLoad] = useState<Load | null>(null);
  const [err, setErr] = useState('');
  const [capSel, setCapSel] = useState<LoadClass | null>(null);
  const [sheet, setSheet] = useState<{ title: string; scope: string; filter: LineFilter } | null>(null);
  const [evo, setEvo] = useState<{ title: string; metrics: EvoMetric[] } | null>(null);
  const [origin, setOrigin] = useState(false);
  const [recording, setRecording] = useState<Session | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setErr('');
    coachApi.load(studentId, period.kind, period.anchor)
      .then((r) => { if (live) setLoad(r.load); })
      .catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [studentId, period.kind, period.anchor, tick]);

  const openSession = useCallback((id: string, day: string) => {
    setSheet({ title: `Sesión del ${longDate(day)}`, scope: 'Todo lo de esa sesión', filter: { session: id } });
  }, []);

  if (err) return <p className="err">No se pudo cargar la carga: {err}</p>;
  if (!load) return <Skeleton />;
  const p = load.period;
  const scope = p.kind === 'todo' ? 'todo el historial' : periodLabel(p);
  const sel = capSel ? load.capacities.find((c) => c.id === capSel) ?? null : null;
  const nav = (anchor: string | null) => onPeriod({ kind: p.kind, anchor });
  const s = load.sessions;

  return (
    <>
      <section className="card ld">
        <div className="label">{KIND_TITLE[p.kind]}</div>
        <div className="ld-kinds"><Seg small value={p.kind} onChange={(k) => onPeriod({ kind: k, anchor: null })} options={(Object.keys(KIND_LABEL) as PeriodKind[]).map((k) => [k, KIND_LABEL[k]])} /></div>
        <div className="ld-nav">
          {p.prev_anchor ? <button className="iconbtn" aria-label="Período anterior" onClick={() => nav(p.prev_anchor)}>{Icon.chev}</button> : <span />}
          <b>{p.kind === 'todo' ? `Desde el ${shortDate(p.from)} ${p.from.slice(0, 4)}` : periodLabel(p)}</b>
          {p.prev_anchor ? <button className="iconbtn next" aria-label="Período siguiente" disabled={!p.next_anchor} onClick={() => nav(p.next_anchor)}>{Icon.chev}</button> : <span />}
        </div>
        <p className="ld-sum">
          {s.done ? `${pl(s.done, 'sesión', 'sesiones')} · ${s.with_plan} con datos del plan${s.with_records ? ` · ${s.with_records} con registros` : ''}` : 'Sin sesiones hechas en el período'}
          {s.planned_only ? ` · ${pl(s.planned_only, 'prevista', 'previstas')} sin hacer` : ''}{s.annulled ? ` · ${pl(s.annulled, 'anulada', 'anuladas')}` : ''}
        </p>
      </section>

      {!sel ? (
        <>
          <section className="card ld">
            {load.capacities.length ? (
              <div className="ld-caps">
                {load.capacities.map((c) => <CapRow key={c.id} c={c} onOpen={() => { setCapSel(c.id); window.scrollTo({ top: 0 }); }} />)}
              </div>
            ) : <p className="empty">No hay trabajo previsto ni registrado en este período.</p>}
            <p className="hint" style={{ marginTop: 10 }}>Datos del plan y registros confirmados. Cada capacidad se cuenta en su unidad: no se suman entre sí.</p>
            <div className="ld-links">
              <button className="linkbtn" onClick={() => setOrigin(true)}>Ver origen de los datos {Icon.chev}</button>
              <button className="linkbtn" onClick={() => setEvo({ title: 'Evolución', metrics: load.evolution.global })}>Ver evolución {Icon.chev}</button>
            </div>
          </section>
          <DetailTable load={load} cls="todas" scope={`Todas las capacidades · ${scope}`} onSession={openSession} />
        </>
      ) : (
        <CapDetail c={sel} load={load} scope={scope} onBack={() => setCapSel(null)}
          onLines={(title, filter) => setSheet({ title, scope: `${sel.label} · ${scope}`, filter: { capacity: sel.id, ...filter } })}
          onEvo={(title, metrics) => setEvo({ title, metrics })} onSession={openSession} />
      )}

      {sheet && (
        <LinesSheet studentId={studentId} period={period} title={sheet.title} scope={sheet.scope} filter={sheet.filter} tick={tick}
          onClose={() => setSheet(null)} onSession={openSession}
          onRecord={readOnly ? undefined : (id) => { const x = sessions.find((y) => y.id === id); if (x) setRecording(x); }} />
      )}
      {evo && <EvoSheet title={evo.title} metrics={evo.metrics} onClose={() => setEvo(null)} onSession={(id, day) => { setEvo(null); openSession(id, day); }} />}
      {origin && <OriginSheet load={load} scope={scope} onClose={() => setOrigin(false)} onSession={(id, day) => { setOrigin(false); openSession(id, day); }} />}
      {recording && (
        <RecordSheet session={recording} studentId={studentId} studentName={studentName} mode="coach" toast={toast}
          onClose={() => setRecording(null)} onSaved={() => { setTick((t) => t + 1); onChanged?.(); }} />
      )}
    </>
  );
}

function CapRow({ c, onOpen }: { c: CapacityLoad; onOpen: () => void }) {
  const m = headline(c);
  const sub: string[] = [];
  if (m.done != null && m.planned != null && m.planned !== m.done) sub.push(`${nf(m.planned)} ${previstas(m)}`);
  if (m.done == null && c.lines.done) sub.push(`${pl(c.lines.done, 'ejercicio hecho', 'ejercicios hechos')} sin ese dato`);
  const cov = partial(c);
  if (cov) sub.push(`${cov.have} de ${cov.of} ${cov.what}`);
  return (
    <button className="ld-cap" onClick={onOpen} style={{ ['--c' as string]: c.id === 'sin_clasificar' ? 'var(--line)' : `var(--cap-${c.id})` }}>
      <i aria-hidden="true" />
      <span className="n"><b>{c.label}</b>{sub.length > 0 && <small>{sub.join(' · ')}</small>}</span>
      <span className="v">{m.done == null ? 'Sin datos' : metricText(m, m.done)}</span>
      {Icon.chev}
    </button>
  );
}

// ── detalle de una capacidad ────────────────────────────────────────────────

function Bar({ label, done, planned, sub, onClick, soft }: { label: string; done: number; planned: number; sub?: string; onClick?: () => void; soft?: number }) {
  const max = Math.max(planned, done, soft ?? 0, 1);
  return (
    <button className="ld-bar" onClick={onClick} disabled={!onClick}>
      <span className="t"><b>{label}</b><span>{planned && planned !== done ? `${nf(done)}/${nf(planned)}` : nf(done)}</span></span>
      <span className="track" aria-hidden="true">
        {soft != null && soft > done && <i className="soft" style={{ width: `${(soft / max) * 100}%` }} />}
        <i style={{ width: `${(Math.min(done, max) / max) * 100}%` }} />
        {planned > 0 && planned < max && <u style={{ left: `${(planned / max) * 100}%` }} />}
      </span>
      {sub && <small>{sub}</small>}
    </button>
  );
}

function CapDetail({ c, load, scope, onBack, onLines, onEvo, onSession }: {
  c: CapacityLoad; load: Load; scope: string; onBack: () => void;
  onLines: (title: string, filter: LineFilter) => void; onEvo: (title: string, metrics: EvoMetric[]) => void;
  onSession: (id: string, day: string) => void;
}) {
  const [tab, setTab] = useState<'patrones' | 'musculos'>('patrones');
  const [estimated, setEstimated] = useState(false);
  const m = headline(c);
  const p = load.period;
  const prevLabel = p.prev ? (p.kind === 'semana' ? 'La semana anterior, hasta el mismo día' : p.kind === 'mes' ? 'El mes anterior, hasta el mismo día' : `Los ${p.kind === '7d' ? '7' : '28'} días anteriores`) : '';
  return (
    <>
      <button className="linkbtn back" onClick={onBack}>{Icon.back} Todas las capacidades</button>
      <section className="card ld" style={{ ['--c' as string]: c.id === 'sin_clasificar' ? 'var(--muted)' : `var(--cap-${c.id})` }}>
        <div className="label">{c.label} · {scope}</div>
        <h2 className="ld-big">
          {m.done == null ? 'Sin datos' : m.planned != null && m.planned !== m.done ? `${nf(m.done)} de ${metricText(m, m.planned)} ${previstas(m)}` : metricText(m, m.done)}
        </h2>
        {m.done != null && (
          <p className="ld-sum">{nf(m.confirmed)} {confirmadas(m)} · {nf(m.from_plan)} según el plan</p>
        )}
        {m.done == null && <p className="ld-sum">Hay {pl(c.lines.done, 'ejercicio hecho', 'ejercicios hechos')}, pero ninguno tiene {m.id === 'contacts' ? 'la equivalencia de contactos definida en la biblioteca' : 'el tiempo anotado'}.</p>}
        {m.done != null && m.planned != null && m.done < m.planned && (
          <p className="hint" style={{ marginTop: 4 }}>La diferencia con lo previsto es sólo eso: no dice por qué faltó.</p>
        )}
        {m.prev != null && <p className="hint" style={{ marginTop: 4 }}>{prevLabel}: {metricText(m, m.prev)}.</p>}
        {partial(c) && (
          <p className="hint" style={{ marginTop: 4 }}>{partial(c)!.have} de {partial(c)!.of} {partial(c)!.what}: el resto no suma {partial(c)!.label}.</p>
        )}

        {c.metrics.filter((x) => x.id !== m.id).length > 0 && (
          <dl className="dl">
            {c.metrics.filter((x) => x.id !== m.id).map((x) => (
              <div key={x.id} style={{ display: 'contents' }}>
                <dt>{x.label}</dt>
                <dd>{x.done == null ? 'Sin datos' : metricText(x, x.done)}{x.done != null && x.planned != null && x.planned !== x.done ? ` de ${nf(x.planned)} ${previstas(x)}` : ''}</dd>
              </div>
            ))}
          </dl>
        )}
        {c.zones && c.zones.length > 0 && (
          <div className="ld-zones">
            {c.zones.map((z) => <span key={z.zone} className={`mini${z.zone ? '' : ' none'}`}>{z.zone ? `Zona ${z.zone}` : 'Sin zona'} · {nf(z.min)} min</span>)}
          </div>
        )}

        {c.patterns && (
          <>
            <div className="ld-tabs"><Seg small value={tab} onChange={setTab} options={[['patrones', 'Patrones'], ['musculos', 'Músculos']]} /></div>
            {tab === 'patrones' ? (
              <div className="ld-bars">
                {c.patterns.map((x) => (
                  <Bar key={x.id || 'sin'} label={x.label} done={x.done} planned={x.planned}
                    sub={[x.confirmed ? `${x.confirmed} ${x.confirmed === 1 ? 'confirmada' : 'confirmadas'}` : null, x.partial ? `${x.partial} con un solo lado` : null].filter(Boolean).join(' · ') || undefined}
                    onClick={() => onLines(x.label, { pattern: x.id })} />
                ))}
                <p className="hint">Cada serie cuenta en un solo patrón: el principal del ejercicio. Tocá uno para ver sus series.</p>
              </div>
            ) : (
              <div className="ld-bars">
                {c.muscles?.length ? c.muscles.filter((x) => estimated || x.direct > 0).map((x) => (
                  <Bar key={x.id} label={x.label} done={x.direct} planned={0} soft={estimated ? x.estimated : undefined}
                    sub={estimated && x.estimated !== x.direct ? `${nf(x.estimated)} con el aporte secundario` : undefined}
                    onClick={() => onLines(x.label, { muscle: x.id })} />
                )) : <p className="hint">Ningún ejercicio de fuerza del período tiene músculos cargados en la biblioteca.</p>}
                <label className="chk-inline"><input type="checkbox" checked={estimated} onChange={() => setEstimated(!estimated)} /> Vista estimada (suma el aporte secundario)</label>
                <p className="hint">
                  Series directas: 1 por cada músculo principal del ejercicio.{estimated ? ` En la vista estimada, cada serie suma además ${nf(load.secondary_factor)} a sus músculos secundarios.` : ''}
                  {' '}Un ejercicio trabaja varios músculos: estas barras no se suman para obtener el total de series.
                  {c.muscles_suggested ? ` En ${pl(c.muscles_suggested, 'ejercicio', 'ejercicios')} los músculos están sugeridos por el nombre; se confirman en la biblioteca.` : ''}
                </p>
              </div>
            )}
          </>
        )}
        {c.volume_kg > 0 && <p className="hint" style={{ marginTop: 10 }}>Kilos movidos en {c.label.toLowerCase()} ({scope}): {nf(c.volume_kg)} kg.</p>}
        <div className="ld-links">
          <button className="linkbtn" onClick={() => onEvo(`Evolución de ${c.label.toLowerCase()}`, load.evolution.by_capacity[c.id] ?? [])}>Ver evolución de {c.label.toLowerCase()} {Icon.chev}</button>
        </div>
      </section>

      <section className="card ld">
        <div className="card-h"><h2>Ejercicios</h2></div>
        <p className="hint" style={{ marginTop: -4 }}>{c.label} · {scope}</p>
        <div className="rows">
          {c.exercises.map((e) => (
            <button key={e.key} className="frow" onClick={() => onLines(e.name, { exercise: e.key })}>
              <span className="fw">
                <b>{e.name}</b>
                <small>
                  {m.id === 'sets' || c.metrics.some((x) => x.id === 'sets') ? (e.planned !== e.done ? `${nf(e.done)} de ${pl(e.planned, 'serie', 'series')}` : pl(e.done, 'serie', 'series')) : pl(e.sessions, 'sesión', 'sesiones')}
                  {e.pattern_label ? ` · ${e.pattern_label}` : ''}{e.confirmed ? ` · ${e.confirmed} ${e.confirmed === 1 ? 'vez confirmado' : 'veces confirmado'}` : ''}
                </small>
                <small>{e.last_done ? 'Último' : 'Previsto'} ({shortDate(e.last_day)}): {e.last}</small>
              </span>
              <span className="chev" aria-hidden="true">{Icon.chev}</span>
            </button>
          ))}
        </div>
      </section>
      <DetailTable load={load} cls={c.id} scope={`${c.label} · ${scope}`} onSession={onSession} />
    </>
  );
}

// ── registro detallado (tabla) ──────────────────────────────────────────────

const dur = (s: number): string => (s >= 120 && s % 30 === 0 ? `${nf(s / 60)} min` : `${s} s`);
const mins = (s: number): string => (s >= 60 ? `${nf(Math.round(s / 6) / 10)} min` : `${s} s`);
const EMPTY: LoadWork = { sets: 0, reps: 0, hold_s: 0, aerobic_s: 0, volume_kg: 0 };

function DetailTable({ load, cls, scope, onSession }: { load: Load; cls: string; scope: string; onSession: (id: string, day: string) => void }) {
  const kind = load.period.kind;
  const [by, setBy] = useState<'sessions' | 'weeks' | 'months'>(kind === 'todo' ? 'months' : kind === 'semana' || kind === '7d' ? 'sessions' : 'weeks');
  useEffect(() => setBy(kind === 'todo' ? 'months' : kind === 'semana' || kind === '7d' ? 'sessions' : 'weeks'), [kind]);
  const rows: LoadTableRow[] = load.table[by];
  const w = (r: LoadTableRow): LoadWork => r.work[cls] ?? EMPTY;
  const shown = cls === 'todas' ? rows : rows.filter((r) => w(r).sets > 0);
  const has = (f: (x: LoadWork) => number) => shown.some((r) => f(w(r)) > 0);
  // La carga interna es de la sesión entera: no se muestra al filtrar una capacidad.
  const srpe = cls === 'todas' && shown.some((r) => r.srpe_load != null);
  const label = (r: LoadTableRow): string => (by === 'sessions' ? `${dayLabel(r.from)} ${MONTH_NAMES[Number(r.from.slice(5, 7)) - 1]!.slice(0, 3)}`
    : by === 'weeks' ? rangeLabel(r.from, addDays(r.from, 6) < r.to ? r.to : r.to).replace(/ de (\w{3})\w*/g, ' $1')
      : `${cap(MONTH_NAMES[Number(r.from.slice(5, 7)) - 1]!)} ${r.from.slice(2, 4)}`);
  return (
    <details className="card ld-det">
      <summary><b>Ver registro detallado</b><span aria-hidden="true">+</span></summary>
      <p className="hint" style={{ marginTop: 8 }}>{scope}. Sólo lo realizado.</p>
      <div style={{ margin: '8px 0' }}><Seg small value={by} onChange={setBy} options={[['sessions', 'Sesión'], ['weeks', 'Semana'], ['months', 'Mes']]} /></div>
      {shown.length ? (
        <div className="tbl-wrap">
          <table className="tbl wk">
            <thead>
              <tr>
                <th>{by === 'sessions' ? 'Fecha' : by === 'weeks' ? 'Semana' : 'Mes'}</th>
                {by !== 'sessions' && <th>Clases</th>}
                {has((x) => x.sets) && <th>Series</th>}
                {has((x) => x.reps) && <th>Reps</th>}
                {has((x) => x.hold_s) && <th>{cls === 'todas' || cls === 'movilidad' ? 'Tiempo' : 'Sostén'}</th>}
                {has((x) => x.aerobic_s) && <th>Aeróbico</th>}
                {has((x) => x.volume_kg) && <th>Kilos</th>}
                {srpe && <th>Carga interna</th>}
              </tr>
            </thead>
            <tbody>
              {[...shown].reverse().map((r) => (
                <tr key={r.key}>
                  <td className="nw">{by === 'sessions' ? <button className="linkbtn" onClick={() => onSession(r.key, r.from)}>{label(r)}</button> : label(r)}</td>
                  {by !== 'sessions' && <td className={by === 'weeks' ? 'nw' : ''}>{by === 'weeks' ? r.days.map(dayLabel).join(' · ') || '—' : r.sessions || '—'}</td>}
                  {has((x) => x.sets) && <td>{w(r).sets || '—'}</td>}
                  {has((x) => x.reps) && <td>{w(r).reps ? nf(w(r).reps) : '—'}</td>}
                  {has((x) => x.hold_s) && <td className="nw">{w(r).hold_s ? mins(w(r).hold_s) : '—'}</td>}
                  {has((x) => x.aerobic_s) && <td className="nw">{w(r).aerobic_s ? mins(w(r).aerobic_s) : '—'}</td>}
                  {has((x) => x.volume_kg) && <td className="nw">{w(r).volume_kg ? `${nf(w(r).volume_kg)} kg` : '—'}</td>}
                  {srpe && <td className="nw">{r.srpe_load != null ? `${r.srpe_load} UA` : '—'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="hint">Sin sesiones hechas en el período.</p>}
      <p className="hint" style={{ fontSize: 12, marginTop: 8 }}>
        Series: cada vuelta de cada ejercicio. Kilos: kilos × repeticiones de las series con carga. {cls === 'todas' ? 'Tiempo: sostén y movilidad con tiempo anotado. ' : ''}Las columnas sin datos no se muestran.
        {srpe ? ' Carga interna: minutos × esfuerzo de la sesión, cuando el alumno lo respondió.' : ''}
      </p>
    </details>
  );
}

// ── series detrás de un número ──────────────────────────────────────────────

function LinesSheet({ studentId, period, title, scope, filter, tick, onClose, onSession, onRecord }: {
  studentId: string; period: LoadPeriodSel; title: string; scope: string; filter: LineFilter; tick: number;
  onClose: () => void; onSession: (id: string, day: string) => void; onRecord?: (sessionId: string) => void;
}) {
  const [data, setData] = useState<LoadLines | null>(null);
  const [err, setErr] = useState('');
  const key = JSON.stringify(filter);
  useEffect(() => {
    let live = true;
    setData(null);
    coachApi.loadLines(studentId, period.kind, period.anchor, filter).then((r) => { if (live) setData(r); }).catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [studentId, period.kind, period.anchor, key, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const bySession = useMemo(() => {
    const m = new Map<string, LoadLine[]>();
    for (const l of data?.lines ?? []) m.set(l.session_id, [...(m.get(l.session_id) ?? []), l]);
    return [...m.entries()].sort((a, b) => a[1][0]!.day.localeCompare(b[1][0]!.day));
  }, [data]);
  const lines = data?.lines ?? [];
  const counted = lines.filter((l) => !l.excluded);
  const done = counted.reduce((a, l) => a + (l.done?.sets ?? 0), 0);
  const planned = counted.reduce((a, l) => a + l.planned.sets, 0);
  const conf = counted.filter((l) => l.origin === 'confirmado').reduce((a, l) => a + (l.done?.sets ?? 0), 0);
  const single = Boolean(filter.session);
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>{scope}.</p>
      {err && <p className="err">{err}</p>}
      {!data && !err ? <Skeleton /> : (
        <>
          <p className="ld-sum" style={{ marginTop: 8 }}>
            {done === planned ? pl(done, 'serie', 'series') : `${done} de ${pl(planned, 'serie prevista', 'series previstas')}`} · {conf} confirmadas · {done - conf} según el plan
          </p>
          {done < planned && <p className="hint" style={{ marginTop: 2 }}>Faltan {planned - done} respecto del plan. No se asume el motivo.</p>}
          {!lines.length && <p className="empty">No hay series para mostrar.</p>}
          {bySession.map(([sid, ls]) => (
            <div className="ld-ses" key={sid}>
              <div className="ld-ses-h">
                <b>{cap(longDate(ls[0]!.day))}</b>
                {!single && <button className="linkbtn" onClick={() => onSession(sid, ls[0]!.day)}>Ver sesión {Icon.chev}</button>}
              </div>
              {ls.map((l) => (
                <div className={`ld-line${l.excluded ? ' off' : ''}`} key={l.id}>
                  <div className="ld-line-h">
                    <b>{l.name}</b>
                    <span className={`pill${l.origin === 'confirmado' ? ' ok' : l.origin === 'previsto' ? ' low' : ''}`}>{ORIGIN_LABEL[l.origin]}</span>
                  </div>
                  <small>
                    {l.done ? pl(l.done.sets, 'serie', 'series') : `${pl(l.planned.sets, 'serie prevista', 'series previstas')} · ${l.why ? WHY[l.why] : ''}`}
                    {l.done && l.planned.sets !== l.done.sets ? ` de ${l.planned.sets} previstas` : ''}
                    {l.dose ? ` · indicado: ${l.dose}` : ''}
                    {l.excluded === 'calentamiento' ? ' · entrada en calor: no suma' : l.excluded === 'no_aplica' ? ' · no aplica: no suma' : ''}
                    {l.source ? ` · lo anotó ${l.source === 'coach' ? 'el profe' : 'el alumno'}` : ''}
                  </small>
                  {(l.origin === 'confirmado' || l.rounds.some((r) => r.reps != null || r.secs != null || r.load_kg != null)) && (
                    <ol className="ld-rounds">{l.rounds.map((r, i) => <li key={i} className={r.done === 'no' ? 'no' : ''}><span>{r.n}</span>{roundText(r)}</li>)}</ol>
                  )}
                  {l.notes && <small className="qnote">“{l.notes}”</small>}
                  {data?.quality[l.exercise_key] && l.cls === 'control_motor' && (
                    <small>Última valoración ({shortDate(data.quality[l.exercise_key]!.day)}): {data.quality[l.exercise_key]!.score}/5{data.quality[l.exercise_key]!.note ? ` · ${data.quality[l.exercise_key]!.note}` : ''}</small>
                  )}
                </div>
              ))}
              {single && onRecord && <button className="btn wide" style={{ marginTop: 10 }} onClick={() => onRecord(sid)}>{Icon.note} Corregir lo realizado</button>}
            </div>
          ))}
        </>
      )}
    </Sheet>
  );
}

// ── evolución ───────────────────────────────────────────────────────────────

function EvoSheet({ title, metrics, onClose, onSession }: { title: string; metrics: EvoMetric[]; onClose: () => void; onSession: (id: string, day: string) => void }) {
  const [by, setBy] = useState<'weekly' | 'monthly'>('weekly');
  return (
    <Sheet title={title} onClose={onClose}>
      <Seg small value={by} onChange={setBy} options={[['weekly', 'Por semana'], ['monthly', 'Por mes']]} />
      {!metrics.length && <p className="empty">Todavía no hay datos para graficar.</p>}
      {metrics.map((m) => <EvoChart key={m.id} m={m} points={m[by]} weekly={by === 'weekly'} onSession={onSession} />)}
      <p className="hint" style={{ fontSize: 12 }}>Un gráfico por medida. Tocá una barra para ver las sesiones de ese tramo. La carga interna es de la sesión entera: no se reparte por capacidad ni por patrón.</p>
    </Sheet>
  );
}

function EvoChart({ m, points, weekly, onSession }: { m: EvoMetric; points: EvoPoint[]; weekly: boolean; onSession: (id: string, day: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const max = Math.max(1, ...points.map((p) => p.value ?? 0));
  const sel = points.find((p) => p.key === open);
  const lab = (p: EvoPoint) => (weekly ? `${Number(p.from.slice(8))}/${Number(p.from.slice(5, 7))}` : MONTH_NAMES[Number(p.from.slice(5, 7)) - 1]!.slice(0, 3));
  return (
    <div className="ld-evo">
      <div className="card-h"><h3 style={{ margin: 0 }}>{m.label}</h3><span className="mini">{m.unit}</span></div>
      <div className="ld-evo-bars" role="group" aria-label={`${m.label} ${weekly ? 'por semana' : 'por mes'}`}>
        {points.map((p) => (
          <button key={p.key} aria-pressed={open === p.key} disabled={!p.sessions.length}
            aria-label={`${weekly ? `Semana del ${shortDate(p.from)}` : cap(MONTH_NAMES[Number(p.from.slice(5, 7)) - 1]!)}: ${p.value == null ? 'sin datos' : `${nf(p.value)} ${m.unit}`}`}
            onClick={() => setOpen(open === p.key ? null : p.key)}>
            <span className="val">{p.value == null ? '·' : p.value ? nf(p.value) : ''}</span>
            <i style={{ height: `${((p.value ?? 0) / max) * 100}%` }} />
            <span className="lab">{lab(p)}</span>
          </button>
        ))}
      </div>
      {sel && (
        <div className="ld-evo-pick">
          <b>{weekly ? rangeLabel(sel.from, sel.to) : `${cap(MONTH_NAMES[Number(sel.from.slice(5, 7)) - 1]!)} ${sel.from.slice(0, 4)}`}: {sel.value == null ? 'sin datos' : `${nf(sel.value)} ${m.unit}`}</b>
          <div className="chips-row">
            {sel.sessions.map((s) => <button key={s.id} className="tog" onClick={() => onSession(s.id, s.day)}>{dayLabel(s.day)} {MONTH_NAMES[Number(s.day.slice(5, 7)) - 1]!.slice(0, 3)}</button>)}
          </div>
        </div>
      )}
    </div>
  );
}

// ── origen de los datos ─────────────────────────────────────────────────────

function OriginSheet({ load, scope, onClose, onSession }: { load: Load; scope: string; onClose: () => void; onSession: (id: string, day: string) => void }) {
  const r = load.reconcile;
  return (
    <Sheet title="Origen de los datos" onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>{cap(scope)}.</p>
      <dl className="dl">
        <dt>Confirmado</dt><dd>Hay un registro, del profe o del alumno: vale lo anotado, incluido el cero si marcó que no lo hizo.</dd>
        <dt>Según el plan</dt><dd>La sesión se hizo y nadie corrigió nada: se toma lo indicado como estimación.</dd>
        <dt>Sólo previsto</dt><dd>Sesiones futuras, sin hacer, con ausencia o anuladas, y ejercicios que el alumno no tildó. Cuentan para el plan, no para lo hecho.</dd>
      </dl>
      <div className="sect-lab" style={{ marginTop: 16 }}>Sesiones del período</div>
      <div className="rows">
        {load.sessions.list.length ? load.sessions.list.map((x) => (
          <button key={x.id} className="frow" onClick={() => onSession(x.id, x.date)}>
            <span className="fw">
              <b>{cap(longDate(x.date))}{x.title ? ` · ${x.title}` : ''}</b>
              <small>{x.state === 'hecha' ? `${x.confirmed} ${x.confirmed === 1 ? 'ejercicio confirmado' : 'ejercicios confirmados'} · ${x.from_plan} según el plan` : `${x.lines} ejercicios previstos`}</small>
            </span>
            <span className={`pill${x.state === 'hecha' ? ' ok' : x.state === 'futura' ? '' : ' low'}`}>{STATE_LABEL[x.state]}</span>
          </button>
        )) : <p className="hint">No hay sesiones en este período.</p>}
      </div>
      <div className="sect-lab" style={{ marginTop: 16 }}>Conciliación de lo realizado</div>
      <dl className="dl">
        <dt>Todo lo hecho</dt><dd>{pl(r.sets, 'serie', 'series')} en {pl(r.exercises, 'ejercicio', 'ejercicios')}.</dd>
        <dt>En capacidades</dt><dd>{pl(r.in_capacities.sets, 'serie', 'series')} en {pl(r.in_capacities.lines, 'ejercicio', 'ejercicios')}.</dd>
        <dt>Sin clasificar</dt><dd>{pl(r.unclassified.sets, 'serie', 'series')} en {pl(r.unclassified.lines, 'ejercicio', 'ejercicios')}{r.unclassified.names.length ? `: ${r.unclassified.names.join(', ')}.` : '.'}</dd>
        <dt>No aplica</dt><dd>{pl(r.not_applicable.sets, 'serie', 'series')} en {pl(r.not_applicable.lines, 'renglón', 'renglones')}{r.not_applicable.names.length ? `: ${r.not_applicable.names.join(', ')}.` : '.'} No suman al volumen.</dd>
        {r.warmup.lines > 0 && <><dt>Entrada en calor</dt><dd>{pl(r.warmup.sets, 'serie', 'series')} en {pl(r.warmup.lines, 'ejercicio', 'ejercicios')}. No suman al volumen.</dd></>}
      </dl>
      <p className="hint" style={{ fontSize: 12 }}>
        «Sin clasificar» son ejercicios sin capacidad en la biblioteca; «No aplica», renglones que marcaste como que no son trabajo. Los dos se corrigen en Más → Ejercicios.
      </p>
    </Sheet>
  );
}
