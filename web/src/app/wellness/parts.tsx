/**
 * Piezas compartidas de Wellness: textos de un hábito, la semana día por día, el formulario
 * de diseño y el registro de un día.
 *
 * Tono (PRD §11): «Registrar práctica», «Ajustar hábito», «Sin registro», «Integrado».
 * Nunca «fallaste» ni rachas: un día sin dato no es un incumplimiento.
 */
import { DAY2, DAY_LONG_MON, dayNames, perWeek } from '../data';
import { ReactNode, useState } from 'react';
import { ApiError } from '../../api';
import { cap, longDate } from '../data';
import { Icon, Seg, Sheet } from '../ui';
import { Change, DayStatus, DayView, Dimension, DimensionId, Habit, HabitInput, Kind, LogInput, ScheduleKind, Template, VersionFields, WeekSummary } from './api';

export const DAY_LETTER = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const DAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
export const STATUS_LABEL: Record<DayStatus, string> = {
  done: 'Completado', partial: 'Parcial', missed: 'No realizado', pending: 'Sin registro', open: 'Disponible', off: 'No programado', future: 'Todavía no llegó',
};
export const HABIT_STATUS: Record<Habit['status'], string> = {
  draft: 'Borrador', proposed: 'Propuesta', active: 'Activo', paused: 'Pausado', integrated: 'Integrado', archived: 'Archivado', rejected: 'Rechazado',
};

export const num = (n: number): string => String(Math.round(n * 100) / 100).replace('.', ',');
const plural = (n: number, one: string, many: string): string => `${num(n)} ${n === 1 ? one : many}`;
export const dimLabel = (dims: Dimension[], id: DimensionId): string => dims.find((d) => d.id === id)?.label ?? id;

/** «20 min», «10 páginas», «3 veces por día». */
export function goalText(v: Pick<VersionFields, 'kind' | 'target' | 'unit' | 'schedule'>): string {
  if (v.kind === 'binary' || v.target == null) return 'Hacerlo';
  if (v.kind === 'duration') return `${num(v.target)} min`;
  if (v.kind === 'frequency') return `${plural(v.target, 'vez', 'veces')} por ${v.schedule === 'weekly' ? 'semana' : 'día'}`;
  return `${num(v.target)} ${v.unit ?? ''}`.trim();
}
/** «Todos los días», «Lun · Mié · Vie», «5 días por semana». */
export function scheduleText(v: Pick<VersionFields, 'kind' | 'schedule' | 'days' | 'quota'>): string {
  if (v.schedule === 'weekly') return v.kind === 'frequency' ? 'Cuando puedas, en la semana' : `${plural(v.quota ?? 0, 'día', 'días')} por semana`;
  if (v.days.length === 7) return 'Todos los días';
  if (v.days.join() === '0,1,2,3,4') return 'Lunes a viernes';
  return v.days.map((d) => DAY_SHORT[d]).join(' · ');
}
/** Lo que lleva hecho un día: «12 / 20 min», «2 de 3». */
export function dayValueText(h: Habit, d: DayView): string | null {
  const v = h.current;
  if (v.kind === 'binary' || d.value == null) return null;
  if (v.kind === 'frequency') return v.schedule === 'weekly' ? plural(d.value, 'vez', 'veces') : `${num(d.value)} de ${num(v.target ?? 0)}`;
  return `${num(d.value)} / ${num(v.target ?? 0)} ${v.kind === 'duration' ? 'min' : v.unit ?? ''}`.trim();
}
/** «3 de 5 esta semana». */
export function weekText(w: WeekSummary, h: Habit): string {
  if (w.schedule === 'weekly') {
    if (w.goal == null) return 'Sin oportunidades esta semana';
    const unit = h.current.kind === 'frequency' ? '' : w.goal === 1 ? ' día' : ' días';
    return `${num(w.units ?? 0)} de ${num(w.goal)}${unit}${w.excess ? ` (+${num(w.excess)})` : ''}`;
  }
  if (!w.scheduled) return 'Sin días programados todavía';
  return `${w.done} de ${w.scheduled}${w.partial ? ` · ${plural(w.partial, 'parcial', 'parciales')}` : ''}`;
}
export const weekRange = (week: string): string => {
  const end = new Date(`${week}T12:00:00`); end.setDate(end.getDate() + 6);
  const a = new Date(`${week}T12:00:00`);
  const m = (d: Date) => d.toLocaleDateString('es-AR', { month: 'short' }).replace('.', '');
  return a.getMonth() === end.getMonth() ? `${a.getDate()} al ${end.getDate()} de ${m(end)}` : `${a.getDate()} de ${m(a)} al ${end.getDate()} de ${m(end)}`;
};

// ── la semana, día por día (cada estado con forma propia, no sólo color) ────

export function DayMark({ status, extra }: { status: DayStatus; extra?: boolean }) {
  return (
    <i className={`wd ${status}${extra ? ' extra' : ''}`} aria-hidden="true">
      {status === 'done' ? Icon.check : status === 'missed' ? Icon.x : status === 'partial' ? <span /> : null}
    </i>
  );
}

export function WeekDots({ week, today, onDay }: { week: WeekSummary; today: string; onDay?: (d: DayView) => void }) {
  return (
    <div className="wk7" role="list">
      {week.days.map((d, i) => {
        const label = `${cap(longDate(d.date))}: ${STATUS_LABEL[d.status]}`;
        const can = onDay && d.status !== 'future' && d.status !== 'off';
        const inner = <><span>{DAY_LETTER[i]}</span><DayMark status={d.status} extra={d.extra} /></>;
        return can
          ? <button key={d.date} role="listitem" className={d.date === today ? 'today' : ''} aria-label={`${label}. Tocá para cambiarlo.`} onClick={() => onDay(d)}>{inner}</button>
          : <div key={d.date} role="listitem" className={d.date === today ? 'today' : ''} aria-label={label} title={label}>{inner}</div>;
      })}
    </div>
  );
}

export function Legend({ fixed }: { fixed: boolean }) {
  const items: DayStatus[] = fixed ? ['done', 'partial', 'missed', 'pending', 'off'] : ['done', 'partial', 'missed', 'open'];
  return <div className="wlegend">{items.map((s) => <span key={s}><DayMark status={s} />{STATUS_LABEL[s]}</span>)}</div>;
}

/** Adherencia de las semanas cerradas. Una semana sin oportunidades no se dibuja como cero. */
export function AdherenceLine({ weeks }: { weeks: WeekSummary[] }) {
  const closed = weeks.filter((w) => w.closed && w.adherence != null);
  if (closed.length < 2) return <p className="hint">El gráfico aparece cuando haya dos semanas cerradas.</p>;
  const W = 320, H = 120, L = 30, R = 10, T = 10, B = 22;
  const x = (i: number) => L + (i * (W - L - R)) / (closed.length - 1);
  const y = (v: number) => T + ((100 - v) * (H - T - B)) / 100;
  return (
    <svg className="wline" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Adherencia por semana: ${closed.map((w) => `${weekRange(w.week)}, ${w.adherence} por ciento`).join('; ')}`}>
      {[0, 50, 100].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text x={L - 6} y={y(v) + 4} textAnchor="end">{v}%</text></g>)}
      <polyline points={closed.map((w, i) => `${x(i)},${y(w.adherence!)}`).join(' ')} />
      {closed.map((w, i) => (
        <g key={w.week}>
          <circle cx={x(i)} cy={y(w.adherence!)} r={4} />
          <text x={x(i)} y={H - 6} textAnchor="middle">{new Date(`${w.week}T12:00:00`).getDate()}/{new Date(`${w.week}T12:00:00`).getMonth() + 1}</text>
        </g>
      ))}
    </svg>
  );
}

/** Escala 1–5 que se puede dejar sin responder. */
export function Scale({ value, onChange, low, high, label }: { value: number | null; onChange: (v: number | null) => void; low: string; high: string; label: string }) {
  return (
    <div className="wsc" role="group" aria-label={label}>
      <div className="wsc-b">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} aria-pressed={value === n} aria-label={`${n} de 5`} onClick={() => onChange(value === n ? null : n)}>{n}</button>
        ))}
      </div>
      <div className="wsc-l"><span>{low}</span><span>{high}</span></div>
    </div>
  );
}

// ── diseño de un hábito ─────────────────────────────────────────────────────

export interface Draft extends HabitInput { id?: string }
export const emptyDraft = (dimension: DimensionId = 'movimiento'): Draft => ({
  name: '', dimension, purpose: null, kind: 'binary', target: null, unit: null, schedule: 'days', days: [0, 1, 2, 3, 4, 5, 6], quota: 3,
  action: null, cue: null, minimum: null, if_then: null, environment: null, template_id: null, shared: false, review_on: null,
});
export const draftFromTemplate = (t: Template): Draft => ({
  ...emptyDraft(t.dimension), name: t.name, purpose: t.purpose, kind: t.kind, target: t.target, unit: t.unit, schedule: t.schedule,
  days: t.schedule === 'days' ? t.days : [0, 1, 2, 3, 4, 5, 6], quota: t.quota ?? 3, action: t.action, cue: t.cue, minimum: t.minimum, template_id: t.id,
});
export const draftFromHabit = (h: Habit): Draft => ({
  id: h.id, name: h.name, dimension: h.dimension, purpose: h.purpose, template_id: h.template_id, shared: h.shared, review_on: h.review_on,
  ...h.current, days: h.current.schedule === 'days' ? h.current.days : [0, 1, 2, 3, 4, 5, 6], quota: h.current.quota ?? 3,
});

const KIND_OPTS: Array<[Kind, string]> = [['binary', 'Sí / No'], ['duration', 'Minutos'], ['quantity', 'Cantidad'], ['frequency', 'Veces']];
export const txt = (v: string): string | null => v.trim() || null;
export const parseNum = (v: string): number | null => { const n = Number(v.replace(',', '.')); return v.trim() && Number.isFinite(n) ? n : null; };

type Shape = Pick<VersionFields, 'kind' | 'target' | 'unit' | 'schedule' | 'days' | 'quota' | 'cue' | 'minimum'>;
/** Qué le falta a la forma de un hábito para poder guardarse (o null si está completa). */
export function shapeError(d: Shape, target: string): string | null {
  const t = parseNum(target);
  if (d.kind !== 'binary' && (t == null || t <= 0)) return 'Falta la meta: un número mayor que cero.';
  if (d.kind === 'quantity' && !d.unit?.trim()) return 'Falta la unidad: vasos, páginas…';
  if (d.schedule === 'days' && !d.days.length) return 'Elegí al menos un día.';
  return null;
}
export const shapeValues = (d: Shape, target: string): { target: number | null; quota: number | null } => ({
  target: d.kind === 'binary' ? null : parseNum(target), quota: d.schedule === 'weekly' && d.kind !== 'frequency' ? d.quota ?? 3 : null,
});

/** Cómo se registra, la meta, el calendario, la señal y la versión mínima. Lo comparten un hábito y una práctica colectiva. */
export function HabitShape({ d, set, target, setTarget, lockKind, coach }: {
  d: Shape; set: (p: Partial<Shape>) => void; target: string; setTarget: (v: string) => void; lockKind?: boolean;
  /** Lo arma el profe (propuesta o práctica colectiva): cambia la pregunta de los días. */
  coach?: boolean;
}) {
  const weeklyFreq = d.kind === 'frequency' && d.schedule === 'weekly';
  const toggleDay = (i: number) => set({ days: d.days.includes(i) ? d.days.filter((x) => x !== i) : [...d.days, i].sort() });
  return (
    <>
    <div className="field full">
      <span className="lab">Cómo se registra</span>
      {lockKind
        ? <p className="hint" style={{ margin: 0 }}>{KIND_OPTS.find(([k]) => k === d.kind)?.[1]} — el tipo no se cambia una vez creado.</p>
        : <Seg small options={KIND_OPTS} value={d.kind} onChange={(kind) => set({ kind, unit: kind === 'quantity' ? d.unit : null })} />}
    </div>
    {d.kind !== 'binary' && (
      <>
        <div className={`field${d.kind === 'quantity' ? '' : ' full'}`}>
          <label htmlFor="wh-target">{d.kind === 'duration' ? 'Meta (minutos por día)' : d.kind === 'frequency' ? `Meta (veces por ${weeklyFreq ? 'semana' : 'día'})` : 'Meta por día'}</label>
          <input id="wh-target" inputMode="decimal" value={target} placeholder={d.kind === 'duration' ? '20' : '3'} onChange={(e) => setTarget(e.target.value)} />
        </div>
        {d.kind === 'quantity' && (
          <div className="field">
            <label htmlFor="wh-unit">Unidad</label>
            <input id="wh-unit" value={d.unit ?? ''} maxLength={20} placeholder="vasos, páginas…" onChange={(e) => set({ unit: txt(e.target.value) })} />
          </div>
        )}
      </>
    )}

    <div className="field full">
      <span className="lab">{coach ? '¿Cuándo lo va a hacer?' : '¿Cuándo querés hacerlo?'}</span>
      <Seg small options={[['days', 'Días fijos'], ['weekly', 'Meta semanal']] as Array<[ScheduleKind, string]>} value={d.schedule} onChange={(schedule) => set({ schedule })} />
      {d.schedule === 'days' ? (
        <>
          <div className="daychips" role="group" aria-label="Días de la semana">
            {DAY2.map((l, i) => <button key={i} type="button" aria-pressed={d.days.includes(i)} aria-label={DAY_LONG_MON[i]} onClick={() => toggleDay(i)}>{l}</button>)}
          </div>
          <small className={d.days.length ? 'daysum' : undefined}>
            {d.days.length ? <><b>{perWeek(d.days.length)}</b>{d.days.length < 7 ? ` · ${dayNames(d.days)}` : ''}</> : 'Elegí al menos un día.'}
          </small>
          {d.days.length < 7 && <button type="button" className="linkbtn" onClick={() => set({ days: [0, 1, 2, 3, 4, 5, 6] })}>Todos los días</button>}
        </>
      ) : weeklyFreq ? (
        <small>Sumás cada vez que lo hacés; la meta es el total de la semana.</small>
      ) : (
        <>
          <div className="stepper">
            <button aria-label="Un día menos" disabled={(d.quota ?? 3) <= 1} onClick={() => set({ quota: Math.max(1, (d.quota ?? 3) - 1) })}>−</button>
            <b>{plural(d.quota ?? 3, 'día', 'días')} por semana</b>
            <button aria-label="Un día más" disabled={(d.quota ?? 3) >= 7} onClick={() => set({ quota: Math.min(7, (d.quota ?? 3) + 1) })}>+</button>
          </div>
          <small>Los días los elegís sobre la marcha: cada día registrado suma una vez y los días libres no cuentan como faltas.</small>
        </>
      )}
    </div>

    <div className="field full">
      <label htmlFor="wh-cue">Señal <i>(cuándo, o después de qué)</i></label>
      <input id="wh-cue" value={d.cue ?? ''} maxLength={200} placeholder="Ej.: después de almorzar" onChange={(e) => set({ cue: txt(e.target.value) })} />
    </div>
    <div className="field full">
      <label htmlFor="wh-min">Versión mínima <i>(lo que hacés en un día difícil)</i></label>
      <input id="wh-min" value={d.minimum ?? ''} maxLength={200} placeholder="Ej.: caminar 5 minutos" onChange={(e) => set({ minimum: txt(e.target.value) })} />
      <small>Cuenta como práctica parcial, no como la meta completa.</small>
    </div>
    </>
  );
}

/**
 * Formulario de un hábito. Lo usan el alumno (crear, editar, aceptar una propuesta),
 * y el profe (proponer, y editar la biblioteca con `mode="template"`).
 */
export function HabitEditor({ title, initial, dimensions, mode, submit, onSave, onClose, note, lockKind }: {
  title: string; initial: Draft; dimensions: Dimension[]; mode: 'student' | 'coach' | 'template'; submit: string;
  onSave: (d: Draft) => Promise<void>; onClose: () => void; note?: ReactNode; lockKind?: boolean;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [target, setTarget] = useState(initial.target == null ? '' : num(initial.target));
  const [more, setMore] = useState(Boolean(initial.if_then || initial.environment || initial.review_on));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));

  const save = async () => {
    setErr('');
    if (!d.name.trim()) { setErr('Ponele un nombre corto y concreto.'); return; }
    const bad = shapeError(d, target);
    if (bad) { setErr(bad); return; }
    setBusy(true);
    try {
      await onSave({ ...d, name: d.name.trim(), ...shapeValues(d, target) });
    } catch (e) {
      setErr((e as ApiError).message || 'No se pudo guardar. Probá de nuevo.');
      setBusy(false);
    }
  };

  return (
    <Sheet title={title} onClose={onClose}>
      {note}
      <div className="fields" style={{ marginTop: 0 }}>
        <div className="field full">
          <label htmlFor="wh-name">Nombre</label>
          <input id="wh-name" value={d.name} maxLength={80} placeholder="Ej.: Caminar al aire libre" onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div className="field full">
          <label htmlFor="wh-dim">Dimensión</label>
          <select id="wh-dim" value={d.dimension} onChange={(e) => set({ dimension: e.target.value as DimensionId })}>
            {dimensions.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </div>
        <div className="field full">
          <label htmlFor="wh-purpose">Propósito <i>(opcional, recomendado)</i></label>
          <input id="wh-purpose" value={d.purpose ?? ''} maxLength={300} placeholder="¿Para qué lo querés? Ej.: moverme más en el día" onChange={(e) => set({ purpose: txt(e.target.value) })} />
        </div>

        <HabitShape d={d} set={set} target={target} setTarget={setTarget} lockKind={lockKind} coach={mode !== 'student'} />

        {mode !== 'template' && (more ? (
          <>
            <div className="field full">
              <label htmlFor="wh-if">Plan si–entonces</label>
              <input id="wh-if" value={d.if_then ?? ''} maxLength={300} placeholder="Ej.: si llueve, camino bajo techo" onChange={(e) => set({ if_then: txt(e.target.value) })} />
            </div>
            <div className="field full">
              <label htmlFor="wh-env">Preparar el entorno</label>
              <input id="wh-env" value={d.environment ?? ''} maxLength={300} placeholder="Ej.: dejar las zapatillas en la puerta" onChange={(e) => set({ environment: txt(e.target.value) })} />
            </div>
            <div className="field full">
              <label htmlFor="wh-rev">Revisarlo el</label>
              <input id="wh-rev" type="date" value={d.review_on ?? ''} onChange={(e) => set({ review_on: e.target.value || null })} />
            </div>
          </>
        ) : (
          <div className="field full"><button className="btn ghost" style={{ justifyContent: 'flex-start' }} onClick={() => setMore(true)}>{Icon.plus} Barreras, entorno y fecha de revisión</button></div>
        ))}

        {mode === 'student' && (
          <label className="wcheck field full">
            <input type="checkbox" checked={Boolean(d.shared)} onChange={(e) => set({ shared: e.target.checked })} />
            <span><b>Compartir con mi profe</b><small>Si no lo compartís, sólo lo ves vos: no aparece en su panel.</small></span>
          </label>
        )}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions"><button className="btn primary wide" disabled={busy} onClick={save}>{busy ? 'Guardando…' : submit}</button></div>
    </Sheet>
  );
}

// ── registro de un día ──────────────────────────────────────────────────────

/** Registrar, corregir o deshacer la práctica de un día. Sólo se cierra cuando el servidor guardó. */
export function LogSheet({ habit, day, today, onLog, onUndo, onClose }: {
  habit: Habit; day: DayView; today: string; onLog: (b: LogInput) => Promise<void>; onUndo: () => Promise<void>; onClose: () => void;
}) {
  const v = habit.versions.filter((x) => x.from <= day.date).pop() ?? habit.current;
  const [value, setValue] = useState(day.value == null ? '' : num(day.value));
  const [count, setCount] = useState(day.value ?? 0);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const logged = day.status === 'done' || day.status === 'partial' || day.status === 'missed';
  const unit = v.kind === 'duration' ? 'min' : v.unit ?? '';
  const run = async (key: string, fn: () => Promise<void>) => {
    setErr(''); setBusy(key);
    try { await fn(); onClose(); } catch (e) { setErr(`${(e as ApiError).message || 'No se pudo guardar.'} Tu dato sigue acá: probá de nuevo.`); setBusy(''); }
  };
  const saveValue = (minimum = false) => {
    const n = parseNum(value);
    if (n == null || n < 0) { setErr('Escribí un número, sin signo menos.'); return; }
    void run(minimum ? 'min' : 'save', () => onLog({ value: n, minimum }));
  };
  const B = ({ k, children, onClick, cls = '' }: { k: string; children: ReactNode; onClick: () => void; cls?: string }) => (
    <button className={`btn wide ${cls}`} disabled={Boolean(busy)} onClick={onClick}>{busy === k ? 'Guardando…' : children}</button>
  );
  return (
    <Sheet title={habit.name} onClose={onClose}>
      <p className="hint" style={{ marginTop: -6 }}>
        {day.date === today ? 'Hoy' : cap(longDate(day.date))} · {goalText(v)}{logged ? ` · ${STATUS_LABEL[day.status]}${day.minimum ? ' (versión mínima)' : ''}` : ''}
      </p>
      {v.kind === 'binary' ? (
        <div className="wstack">
          <B k="done" cls="primary" onClick={() => run('done', () => onLog({ state: 'done' }))}>{Icon.check} Lo hice</B>
          {v.minimum && <B k="min" onClick={() => run('min', () => onLog({ minimum: true }))}>Hice la versión mínima: {v.minimum}</B>}
        </div>
      ) : v.kind === 'frequency' ? (
        <div className="wstack">
          <div className="stepper big">
            <button aria-label="Una menos" disabled={count <= 0} onClick={() => setCount(Math.max(0, count - 1))}>−</button>
            <b>{plural(count, 'vez', 'veces')}</b>
            <button aria-label="Una más" onClick={() => setCount(count + 1)}>+</button>
          </div>
          <B k="save" cls="primary" onClick={() => run('save', () => onLog({ value: count }))}>Guardar</B>
        </div>
      ) : (
        <div className="wstack">
          <div className="field">
            <label htmlFor="wl-v">¿Cuánto hiciste? ({unit})</label>
            <input id="wl-v" inputMode="decimal" autoFocus value={value} placeholder={num(v.target ?? 0)} onChange={(e) => setValue(e.target.value)} />
          </div>
          <B k="save" cls="primary" onClick={() => saveValue()}>Guardar</B>
          {v.target != null && <B k="full" onClick={() => run('full', () => onLog({ state: 'done' }))}>Completé la meta: {goalText(v)}</B>}
          {v.minimum && <B k="min" onClick={() => (value.trim() ? saveValue(true) : void run('min', () => onLog({ minimum: true })))}>Hice la versión mínima: {v.minimum}</B>}
        </div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="wstack quiet">
        <B k="missed" cls="ghost" onClick={() => run('missed', () => onLog({ state: 'missed' }))}>No lo hice este día</B>
        {logged && <B k="undo" cls="ghost" onClick={() => run('undo', onUndo)}>Deshacer el registro</B>}
      </div>
    </Sheet>
  );
}

// ── piezas que comparten el alumno y el profe ───────────────────────────────

export const clean = (c: Change | null | undefined): Change => Object.fromEntries(Object.entries(c ?? {}).filter(([, v]) => v != null)) as Change;

/** Renglones legibles de un cambio propuesto, comparado con lo que rige hoy. */
export function changeLines(c: Change, h: Habit | undefined, compare = true): string[] {
  const out: string[] = [];
  const base = h?.current;
  if (c.target != null && base) out.push(`Meta: ${goalText({ ...base, ...clean(c) })}${compare ? ` (hoy ${goalText(base)})` : ''}`);
  if ((c.days || c.schedule || c.quota != null) && base) out.push(`Días: ${scheduleText({ ...base, ...clean(c) })}${compare ? ` (hoy ${scheduleText(base).toLowerCase()})` : ''}`);
  if (c.cue) out.push(`Señal: ${c.cue}`);
  if (c.minimum) out.push(`Versión mínima: ${c.minimum}`);
  if (c.if_then) out.push(`Plan si–entonces: ${c.if_then}`);
  if (c.environment) out.push(`Entorno: ${c.environment}`);
  return out;
}

export function LibrarySheet({ templates, dimensions, priorities, onPick, onFree, onClose }: {
  templates: Template[]; dimensions: Dimension[]; priorities: DimensionId[]; onPick: (t: Template) => void; onFree: () => void; onClose: () => void;
}) {
  const [dim, setDim] = useState<DimensionId | 'todas'>(priorities[0] ?? 'todas');
  const list = templates.filter((t) => dim === 'todas' || t.dimension === dim);
  return (
    <Sheet title="Biblioteca de hábitos" onClose={onClose}>
      <p className="hint" style={{ marginTop: -6 }}>Son puntos de partida, no recetas: cada uno se ajusta a vos antes de activarlo.</p>
      <div className="wchips" role="group" aria-label="Dimensión">
        <button aria-pressed={dim === 'todas'} onClick={() => setDim('todas')}>Todas</button>
        {dimensions.map((d) => <button key={d.id} aria-pressed={dim === d.id} onClick={() => setDim(d.id)}>{d.label}</button>)}
      </div>
      {list.length ? (
        <div className="wlist">
          {list.map((t) => (
            <button className="wrow link" key={t.id} onClick={() => onPick(t)}>
              <span><b>{t.name}</b><small>{dim === 'todas' ? `${dimLabel(dimensions, t.dimension)} · ` : ''}{goalText(t)} · {scheduleText(t)}</small></span>{Icon.chev}
            </button>
          ))}
        </div>
      ) : <p className="wempty">No hay plantillas en esta dimensión todavía. Podés crear el tuyo.</p>}
      <div className="actions"><button className="btn wide" onClick={onFree}>{Icon.plus} Crear uno desde cero</button></div>
    </Sheet>
  );
}
