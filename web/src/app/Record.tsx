import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import {
  checkableItems, coachApi, emptyResponse, emptySet, ExecSet, Execution, ExecutionDraft, firstName, LOAD_CONFIGS, LoadConfig,
  RecordData, ResponseDraft, RoutineItem, Session, shortDate, SRPE_LABEL, studentApi, Tracking, TRACKINGS, timeAgo,
  minText, timerMinutes,
} from './data';
import { Icon, Sheet, Skeleton } from './ui';

// ── tipo de registro por defecto (si el servidor no lo mandó) ──

function secsIn(t: string): number | null {
  const mmss = /(\d+)\s*:\s*(\d{2})/.exec(t);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  const min = /(\d+(?:[.,]\d+)?)\s*(?:min|mins|minutos|m)\b/i.exec(t);
  if (min) return Math.round(Number(min[1]!.replace(',', '.')) * 60);
  const s = /(\d+(?:[.,]\d+)?)\s*(?:seg|segs|sec|s)\b/i.exec(t);
  return s ? Number(s[1]!.replace(',', '.')) : null;
}

export function inferTracking(it: RoutineItem): Tracking {
  const c = it.capacity ?? null;
  if (c === 'resistencia') return 'aerobica';
  if (c === 'reactividad') return 'pliometria';
  if (c === 'movilidad') return 'movilidad';
  if (c === 'control_motor') return 'control_motor';
  const d = it.dose || '';
  return secsIn(d) != null && !/\d\s*[x×]\s*\d|\d+\s*(?:reps?|r)\b/i.test(d) ? 'isometrica' : 'dinamica';
}

// ── anotar fácil: las series ya vienen cargadas con lo indicado ──

export type QField = 'reps' | 'load' | 'secs' | 'min' | 'zone';
export const QLABEL: Record<QField, string> = { reps: 'Reps', load: 'Kg', secs: 'Seg.', min: 'Min', zone: 'Zona' };
const QSTEP: Record<QField, number> = { reps: 1, load: 2.5, secs: 5, min: 1, zone: 1 };

/** Qué se anota en cada serie, según el tipo de ejercicio y lo que estaba indicado. */
export function quickFields(tracking: Tracking, sets: ExecSet[]): QField[] {
  const anyReps = sets.some((x) => x.reps != null);
  const anySecs = sets.some((x) => x.secs != null);
  if (tracking === 'aerobica') return ['min', 'zone'];
  if (tracking === 'pliometria') return ['reps'];
  if (tracking === 'isometrica') return [...(anyReps ? ['reps' as const] : []), 'secs', 'load'];
  if (tracking === 'dinamica') return ['reps', ...(anySecs ? ['secs' as const] : []), 'load'];
  return anyReps && !anySecs ? ['reps'] : anyReps ? ['reps', 'secs'] : ['secs'];
}

export const qGet = (x: ExecSet, f: QField): number | null =>
  f === 'min' ? (x.secs == null ? null : Math.round((x.secs / 60) * 10) / 10) : f === 'zone' ? x.zone ?? null : x[f];
export const qSet = (f: QField, v: number | null): Partial<ExecSet> =>
  f === 'min' ? { secs: v == null ? null : Math.round(v * 60) } : f === 'zone' ? { zone: v == null ? null : Math.max(1, Math.min(5, Math.round(v))) } : { [f]: v };

function Stepper({ value, onChange, step, label, placeholder }: {
  value: number | null; onChange: (v: number | null) => void; step: number; label: string; placeholder?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const bump = (d: number) => {
    const base = value ?? (placeholder ? Number(placeholder) : 0);
    // Con el valor sugerido (lo último que hizo), el primer toque lo toma tal cual.
    onChange(value == null && placeholder ? base : Math.max(0, Math.round((base + d) * 100) / 100));
    setText(null);
  };
  return (
    <div className="qn">
      <button type="button" aria-label={`Menos ${label}`} onClick={() => bump(-step)}>−</button>
      <input inputMode="decimal" aria-label={label} placeholder={placeholder ?? '—'} value={text ?? (value == null ? '' : String(value))}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const t = e.target.value.replace(/[^0-9.,]/g, '');
          setText(t);
          const n = t.trim() === '' ? null : Number(t.replace(',', '.'));
          if (n == null || !Number.isNaN(n)) onChange(n);
        }}
        onBlur={() => setText(null)} />
      <button type="button" aria-label={`Más ${label}`} onClick={() => bump(step)}>+</button>
    </div>
  );
}

/**
 * Series de un ejercicio, una por renglón. Cambiar un número en una serie lo
 * cambia también en las siguientes que tenían el mismo (lo más común es hacer
 * todas iguales); quitar una serie es un toque.
 */
export function QuickSets({ tracking, sets, onChange, lastLoad }: {
  tracking: Tracking; sets: ExecSet[]; onChange: (s: ExecSet[]) => void; lastLoad?: number | null;
}) {
  const fields = quickFields(tracking, sets);
  // Cada renglón es una serie; si venía anotada por lado, se muestra el lado.
  const upd = (i: number, f: QField, v: number | null) => {
    const old = qGet(sets[i]!, f);
    onChange(sets.map((x, k) => (k === i || (k > i && qGet(x, f) === old) ? { ...x, ...qSet(f, v) } : x)));
  };
  const add = () => {
    const last = sets[sets.length - 1];
    const n = (last?.n ?? 0) + 1;
    onChange([...sets, { ...(last ?? emptySet(n)), n, side: null, done: 'completa', note: null }]);
  };
  const remove = (i: number) => onChange(sets.filter((_, k) => k !== i));
  return (
    <div className="qs" style={{ ['--qf' as string]: fields.length }}>
      {sets.length > 0 && (
        <div className="qrow qhead" aria-hidden="true">
          <span />
          {fields.map((f) => <span key={f}>{tracking === 'pliometria' && f === 'reps' ? 'Contactos' : QLABEL[f]}</span>)}
          <span />
        </div>
      )}
      {sets.map((x, i) => (
        <div className="qrow" key={`${x.n}-${x.side ?? ''}-${i}`}>
          <span className="qi">{x.n}{x.side ? <small>{x.side === 'L' ? 'Izq' : 'Der'}</small> : null}</span>
          {fields.map((f) => (
            <Stepper key={f} label={`${QLABEL[f]} de la serie ${x.n}`} step={QSTEP[f]} value={qGet(x, f)}
              placeholder={f === 'load' && lastLoad != null ? String(lastLoad) : undefined}
              onChange={(v) => upd(i, f, v)} />
          ))}
          <button type="button" className="xbtn" aria-label={`Quitar la serie ${x.n}`} onClick={() => remove(i)}>{Icon.x}</button>
        </div>
      ))}
      <button type="button" className="btn sm" onClick={add}>{Icon.plus} {tracking === 'aerobica' ? 'Otro tramo' : sets.length ? 'Otra serie' : 'Agregar una serie'}</button>
    </div>
  );
}

const liveSets = (sets: ExecSet[]) => sets.filter((x) => x.done !== 'no');
export const skipped = (sets: ExecSet[]): boolean => sets.length > 0 && liveSets(sets).length === 0;

/** "3×10 · 20 kg", "2 series", "No lo hice". */
export function setsSummary(sets: ExecSet[]): string {
  if (skipped(sets)) return 'No lo hice';
  const live = liveSets(sets);
  if (!live.length) return 'Sin series';
  const n = new Set(live.map((x) => x.n)).size;
  const one = (x: ExecSet): string => [x.reps != null ? `${x.reps}` : null, x.secs != null ? (x.secs >= 120 && x.secs % 60 === 0 ? `${x.secs / 60} min` : `${x.secs} s`) : null].filter(Boolean).join(' + ');
  const parts = live.map(one);
  const loads = [...new Set(live.map((x) => x.load).filter((v): v is number => v != null))];
  const body = parts.every((p) => p === parts[0]) ? (parts[0] ? `${n}×${parts[0]}` : `${n} ${n === 1 ? 'serie' : 'series'}`) : parts.join(' · ');
  return `${body}${loads.length === 1 ? ` · ${loads[0]} ${live.find((x) => x.load != null)?.unit ?? 'kg'}` : loads.length > 1 ? ` · ${Math.min(...loads)}–${Math.max(...loads)} kg` : ''}`;
}

/** Las series de partida de un ejercicio: lo indicado (del servidor) o una serie vacía. */
export const planSetsOf = (data: RecordData | null, itemId: string): ExecSet[] =>
  (data?.plan?.[itemId]?.sets?.length ? data.plan[itemId]!.sets : [emptySet(1)]).map((x) => ({ ...emptySet(x.n), ...x }));

/** Marca todas las series como no hechas (cero explícito) o las devuelve a hechas. */
export const markSkipped = (sets: ExecSet[], skip: boolean): ExecSet[] =>
  (sets.length ? sets : [emptySet(1)]).map((x) => ({ ...x, done: skip ? 'no' as const : 'completa' as const }));

/**
 * Anotar un ejercicio en la misma rutina del alumno, sin abrir otra pantalla:
 * series cargadas con lo indicado, se corrige lo que cambió y listo.
 */
export function QuickLog({ item, data, onSave, onCancel }: {
  item: RoutineItem; data: RecordData | null;
  onSave: (draft: ExecutionDraft) => Promise<void>; onCancel: () => void;
}) {
  const existing = data?.executions.find((e) => e.item_id === item.id);
  const tracking = existing?.tracking ?? data?.plan?.[item.id]?.tracking ?? inferTracking(item);
  const [sets, setSets] = useState<ExecSet[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (data && !sets) setSets(existing && !skipped(existing.sets) ? existing.sets : planSetsOf(data, item.id));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = data?.last?.[item.id];
  if (!data || !sets) return <div className="qlog"><Skeleton /></div>;
  if (existing?.source === 'coach') {
    return <div className="qlog"><p className="hint" style={{ margin: 0 }}>Lo anotó tu profe: {setsSummary(existing.sets)}.</p></div>;
  }
  const send = async (list: ExecSet[]) => {
    setBusy(true); setErr('');
    try {
      await onSave({
        item_id: item.id, tracking, variant: existing?.variant ?? null, load_config: existing?.load_config ?? null,
        assistance: existing?.assistance ?? null, body_mass_kg: existing?.body_mass_kg ?? null, sets: list, notes: existing?.notes ?? null,
      });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="qlog">
      <p className="hint" style={{ margin: 0 }}>
        Dejá lo que hiciste de verdad: cambiá los números o sacá una serie con la ✕.
        {last ? ` La última vez (${shortDate(last.day)}): ${last.text}.` : ''}
      </p>
      <QuickSets tracking={tracking} sets={sets} onChange={setSets} lastLoad={last?.load_kg} />
      {err && <p className="err">{err}</p>}
      <div className="qacts">
        <button type="button" className="btn ghost" disabled={busy} onClick={() => send(markSkipped(planSetsOf(data, item.id), true))}>No lo hice</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Cerrar</button>
        <button type="button" className="btn primary" disabled={busy || !sets.length} onClick={() => send(markSkipped(sets, false))}>{busy ? 'Guardando…' : <>{Icon.check} Listo</>}</button>
      </div>
    </div>
  );
}

// ── campos por tipo de registro ──

type Field = 'reps' | 'load' | 'secs' | 'dist_m' | 'height_cm' | 'hr' | 'rpe' | 'rir' | 'pain' | 'rest_s' | 'velocity' | 'power';
const MAIN: Record<Tracking, Array<[Field, string]>> = {
  dinamica: [['reps', 'Reps'], ['load', 'Carga']],
  isometrica: [['secs', 'Seg.'], ['load', 'Carga']],
  movilidad: [['reps', 'Reps'], ['secs', 'Seg.']],
  pliometria: [['reps', 'Contactos'], ['height_cm', 'Altura cm'], ['dist_m', 'Dist. m']],
  aerobica: [['secs', 'Min'], ['dist_m', 'Dist. m'], ['hr', 'FC']],
  control_motor: [['reps', 'Reps'], ['secs', 'Seg.']],
};
const EXTRA: Record<Tracking, Array<[Field, string]>> = {
  dinamica: [['rir', 'RIR'], ['rpe', 'RPE'], ['pain', 'Dolor'], ['rest_s', 'Desc. s'], ['velocity', 'm/s'], ['power', 'W']],
  isometrica: [['rpe', 'RPE'], ['pain', 'Dolor'], ['rest_s', 'Desc. s']],
  movilidad: [['pain', 'Dolor'], ['rpe', 'RPE']],
  pliometria: [['rpe', 'RPE'], ['pain', 'Dolor'], ['rest_s', 'Desc. s']],
  aerobica: [['rpe', 'RPE'], ['power', 'W'], ['pain', 'Dolor']],
  control_motor: [['rpe', 'RPE'], ['pain', 'Dolor']],
};

const numOrNull = (v: string): number | null => (v.trim() === '' ? null : Number(v.replace(',', '.')));

function NumIn({ value, onChange, label, minutes }: { value: number | null; onChange: (v: number | null) => void; label: string; minutes?: boolean }) {
  const shown = value == null ? '' : minutes ? String(Math.round((value / 60) * 100) / 100) : String(value);
  return (
    <label className="sv">
      <span>{label}</span>
      <input type="number" inputMode="decimal" min={0} step="any" value={shown}
        onChange={(e) => { const n = numOrNull(e.target.value); onChange(n == null || Number.isNaN(n) ? null : minutes ? Math.round(n * 60) : n); }} />
    </label>
  );
}

function SetRows({ tracking, sets, onChange, unilateral, more }: {
  tracking: Tracking; sets: ExecSet[]; onChange: (s: ExecSet[]) => void; unilateral: boolean; more: boolean;
}) {
  const upd = (i: number, p: Partial<ExecSet>) => onChange(sets.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const addSet = () => {
    const last = sets[sets.length - 1];
    if (unilateral) {
      const n = (last?.n ?? 0) + 1;
      onChange([...sets, { ...(last ?? emptySet(n)), n, side: 'L', done: 'completa', note: null }, { ...(last ?? emptySet(n)), n, side: 'R', done: 'completa', note: null }]);
    } else {
      const n = (last?.n ?? 0) + 1;
      onChange([...sets, { ...(last ?? emptySet(n)), n, side: null, done: 'completa', note: null }]);
    }
  };
  return (
    <div className="sets">
      {sets.map((x, i) => (
        <div key={`${x.n}-${x.side ?? ''}-${i}`} className={`setrow${x.done !== 'completa' ? ` ${x.done}` : ''}`}>
          <span className="sn">{x.n}{x.side ? <small>{x.side === 'L' ? 'Izq' : 'Der'}</small> : null}</span>
          <div className="svs">
            {MAIN[tracking].map(([k, l]) => (
              k === 'load'
                ? (
                  <label key={k} className="sv">
                    <span>{l} <button type="button" className="unit" onClick={() => upd(i, { unit: x.unit === 'kg' ? 'lb' : 'kg' })}>{x.unit}</button></span>
                    <input type="number" inputMode="decimal" min={0} step="any" value={x.load ?? ''} onChange={(e) => upd(i, { load: numOrNull(e.target.value) })} />
                  </label>
                )
                : <NumIn key={k} label={l} value={x[k] as number | null} minutes={tracking === 'aerobica' && k === 'secs'} onChange={(v) => upd(i, { [k]: v } as Partial<ExecSet>)} />
            ))}
            {more && EXTRA[tracking].map(([k, l]) => (
              <NumIn key={k} label={l} value={x[k] as number | null} onChange={(v) => upd(i, { [k]: v } as Partial<ExecSet>)} />
            ))}
            {more && (
              <>
                <label className="sv wide"><span>ROM / posición</span><input value={x.rom ?? ''} maxLength={40} onChange={(e) => upd(i, { rom: e.target.value || null })} /></label>
                {tracking === 'dinamica' && <label className="sv"><span>Tempo</span><input value={x.tempo ?? ''} maxLength={20} placeholder="3-1-1" onChange={(e) => upd(i, { tempo: e.target.value || null })} /></label>}
              </>
            )}
          </div>
          <div className="sacts">
            <select aria-label={`Serie ${x.n}: cómo salió`} value={x.done} onChange={(e) => upd(i, { done: e.target.value as ExecSet['done'] })}>
              <option value="completa">Hecha</option><option value="parcial">Parcial</option><option value="no">No la hizo</option>
            </select>
            <button type="button" className="xbtn" aria-label={`Quitar serie ${x.n}`} onClick={() => onChange(sets.filter((_, k) => k !== i))}>{Icon.x}</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn sm" onClick={addSet}>{Icon.plus} Serie</button>
    </div>
  );
}

interface ItemCtx { it: RoutineItem; rounds: number | null; block: string }
/** plan: sin anotar (vale lo indicado) · edit: hay algo anotado o cambiado. */
interface Draft extends ExecutionDraft { state: 'plan' | 'edit'; dirty: boolean }

function ExerciseRecord({ ctx, draft, onChange, locked, coach, planSets, last }: {
  ctx: ItemCtx; draft: Draft; onChange: (d: Draft) => void; locked?: string; coach: boolean;
  planSets: ExecSet[]; last?: { day: string; text: string; load_kg: number | null };
}) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(draft.sets.some((s) => s.side || s.rpe != null || s.rir != null || s.pain != null || s.rom));
  const [more, setMore] = useState(draft.sets.some((s) => s.rpe != null || s.rir != null || s.pain != null || s.rom));
  const unilateral = draft.sets.some((s) => s.side);
  const set = (p: Partial<Draft>) => onChange({ ...draft, ...p, state: 'edit', dirty: true });
  const toggleSides = () => {
    if (unilateral) set({ sets: draft.sets.filter((s) => s.side !== 'R').map((s) => ({ ...s, side: null })) });
    else set({ sets: draft.sets.flatMap((s) => [{ ...s, side: 'L' as const }, { ...s, side: 'R' as const }]) });
  };
  const isSkipped = draft.state === 'edit' && skipped(draft.sets);
  const n = new Set(liveSets(draft.sets).map((s) => s.n)).size;
  return (
    <div className={`xrec${open ? ' open' : ''}`}>
      <button type="button" className="xrec-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="fw">
          <b>{ctx.it.who ? `${ctx.it.who}: ` : ''}{ctx.it.name}</b>
          <small>Indicado: {ctx.it.dose || '—'}{ctx.rounds ? ` · ${ctx.rounds} vueltas` : ''}</small>
          {draft.state === 'edit' && !isSkipped && <small className="did">Anotado: {setsSummary(draft.sets)}</small>}
        </span>
        <span className={`pill${draft.state === 'plan' ? '' : isSkipped ? ' low' : ' ok'}`}>
          {draft.state === 'plan' ? 'Según lo indicado' : isSkipped ? (coach ? 'No lo hizo' : 'No lo hice') : `${n} ${n === 1 ? 'serie' : 'series'}`}
        </span>
      </button>
      {open && locked && <p className="hint" style={{ margin: '0 12px 12px' }}>{locked}</p>}
      {open && !locked && (
        <div className="xrec-b">
          {last && <p className="hint" style={{ margin: 0 }}>La última vez ({shortDate(last.day)}): {last.text}.</p>}
          {isSkipped ? (
            <p className="hint" style={{ margin: 0 }}>Queda anotado que no se hizo: cuenta como cero, no como lo indicado.</p>
          ) : detail ? (
            <>
              <div className="xrec-opts">
                <select aria-label="Tipo de registro" value={draft.tracking} onChange={(e) => set({ tracking: e.target.value as Tracking })}>
                  {TRACKINGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <select aria-label="Equipamiento" value={draft.load_config ?? ''} onChange={(e) => set({ load_config: (e.target.value || null) as LoadConfig | null })}>
                  <option value="">Equipamiento…</option>
                  {LOAD_CONFIGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <input aria-label="Variante" placeholder="Variante (opcional)" value={draft.variant ?? ''} maxLength={80} onChange={(e) => set({ variant: e.target.value || null })} />
              </div>
              {draft.tracking === 'control_motor' && (
                <input className="full" aria-label="Asistencia" placeholder="Asistencia (ej.: con apoyo de una mano)" value={draft.assistance ?? ''} maxLength={80}
                  onChange={(e) => set({ assistance: e.target.value || null })} />
              )}
              <div className="xrec-tools">
                <label className="chk-inline"><input type="checkbox" checked={unilateral} onChange={toggleSides} /> Cada lado por separado</label>
                <label className="chk-inline"><input type="checkbox" checked={more} onChange={() => setMore(!more)} /> Esfuerzo (RIR), dolor y más</label>
              </div>
              <SetRows tracking={draft.tracking} sets={draft.sets} unilateral={unilateral} more={more} onChange={(sets) => set({ sets })} />
            </>
          ) : (
            <QuickSets tracking={draft.tracking} sets={draft.sets} lastLoad={last?.load_kg} onChange={(sets) => set({ sets })} />
          )}
          <div className="xrec-tools">
            <button type="button" className="btn sm" onClick={() => set({ sets: markSkipped(isSkipped ? draft.sets : planSets, !isSkipped) })}>
              {isSkipped ? (coach ? 'Sí lo hizo' : 'Sí lo hice') : coach ? 'No lo hizo' : 'No lo hice'}
            </button>
            {draft.state === 'edit' && (
              <button type="button" className="btn sm ghost" onClick={() => onChange({ ...draft, sets: planSets, notes: null, state: 'plan', dirty: true })}>Volver a lo indicado</button>
            )}
            {coach && !isSkipped && <label className="chk-inline"><input type="checkbox" checked={detail} onChange={() => setDetail(!detail)} /> Más detalle</label>}
          </div>
          <textarea rows={2} className="full" placeholder={draft.tracking === 'control_motor' ? 'Tarea, criterios de ejecución, observaciones' : 'Nota (opcional)'}
            value={draft.notes ?? ''} maxLength={500} onChange={(e) => set({ notes: e.target.value || null })} />
        </div>
      )}
    </div>
  );
}

// ── respuesta a la sesión ──

function Scale({ value, onChange, label, low, high }: { value: number | null; onChange: (v: number | null) => void; label: string; low: string; high: string }) {
  return (
    <div className="field full">
      <span className="lab">{label}</span>
      <div className="scale" role="radiogroup" aria-label={label}>
        {Array.from({ length: 11 }, (_, n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(value === n ? null : n)}>{n}</button>
        ))}
      </div>
      <div className="scale-ends"><span>0 · {low}</span><span>10 · {high}</span></div>
    </div>
  );
}

export function ResponseFields({ value, onChange, you }: { value: ResponseDraft; onChange: (r: ResponseDraft) => void; you: boolean }) {
  const [more, setMore] = useState(value.fatigue != null || value.soreness != null || value.pain != null || value.recovery != null || Boolean(value.pain_area));
  const set = (p: Partial<ResponseDraft>) => onChange({ ...value, ...p });
  return (
    <div className="fields" style={{ marginTop: 0 }}>
      <div className="field full">
        <span className="lab">{you ? '¿Qué tan intensa fue la sesión en general?' : 'Esfuerzo de la sesión (sRPE)'}</span>
        <div className="srpe" role="radiogroup" aria-label="Esfuerzo de la sesión, de 0 a 10">
          {SRPE_LABEL.map((l, n) => (
            <button key={n} type="button" role="radio" aria-checked={value.srpe === n} onClick={() => set({ srpe: value.srpe === n ? null : n })}>
              <b>{n}</b>{l && <small>{l}</small>}
            </button>
          ))}
        </div>
        <small>Pensando en toda la sesión, no en el último ejercicio. Escala 0–10 (CR-10).</small>
      </div>
      <div className="field">
        <label htmlFor="r-min">Duración (minutos)</label>
        <input id="r-min" type="number" inputMode="numeric" min={1} max={600} value={value.duration_min ?? ''}
          onChange={(e) => set({ duration_min: e.target.value === '' ? null : Math.max(1, Math.round(Number(e.target.value))) })} />
      </div>
      <div className="field">
        <label htmlFor="r-st">¿Cómo quedó?</label>
        <select id="r-st" value={value.status ?? ''} onChange={(e) => set({ status: (e.target.value || null) as ResponseDraft['status'] })}>
          <option value="">Sin indicar</option><option value="completa">Completa</option><option value="parcial">Parcial</option><option value="modificada">Modificada</option>
          {!you && <option value="anulada">No la hizo (anular)</option>}
        </select>
        {value.status === 'anulada' && <small>La sesión deja de contar como hecha para este alumno. La rutina y lo previsto no se borran.</small>}
      </div>
      <div className="field full">
        <label className="chk-inline"><input type="checkbox" checked={more} onChange={() => setMore(!more)} /> Fatiga, dolor y recuperación</label>
      </div>
      {more && (
        <>
          <Scale label="Dolor o molestia" value={value.pain} onChange={(v) => set({ pain: v })} low="sin dolor" high="el peor imaginable" />
          <div className="field full">
            <label htmlFor="r-pa">¿Dónde?</label>
            <input id="r-pa" value={value.pain_area ?? ''} maxLength={120} placeholder="Ej.: rodilla derecha al bajar" onChange={(e) => set({ pain_area: e.target.value || null })} />
          </div>
          <Scale label="Fatiga" value={value.fatigue} onChange={(v) => set({ fatigue: v })} low="nada" high="máxima" />
          <Scale label="Dolor muscular" value={value.soreness} onChange={(v) => set({ soreness: v })} low="nada" high="máximo" />
          <Scale label="Recuperación antes de la sesión" value={value.recovery} onChange={(v) => set({ recovery: v })} low="nada recuperado" high="totalmente recuperado" />
        </>
      )}
      <div className="field full">
        <label htmlFor="r-note">Nota</label>
        <textarea id="r-note" rows={2} value={value.note ?? ''} maxLength={500} onChange={(e) => set({ note: e.target.value || null })} />
      </div>
    </div>
  );
}

// ── hoja completa: lo realizado en una sesión ──

const toDraft = (e: Execution): Draft => ({
  item_id: e.item_id, tracking: e.tracking, variant: e.variant, load_config: e.load_config, assistance: e.assistance,
  body_mass_kg: e.body_mass_kg, sets: e.sets, notes: e.notes, state: 'edit', dirty: false,
});

export function RecordSheet({ session, studentId, studentName, mode, onClose, onSaved, toast, only }: {
  session: Session; studentId: string; studentName: string; mode: 'coach' | 'client';
  onClose: () => void; onSaved?: () => void; toast: (m: string) => void;
  /** Sólo un ejercicio (desde la rutina del alumno). */
  only?: string;
}) {
  const [data, setData] = useState<RecordData | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [resp, setResp] = useState<ResponseDraft>(emptyResponse());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const items = useMemo<ItemCtx[]>(() => {
    const own = new Set(checkableItems(session.routine, firstName(studentName)).map((i) => i.id));
    return session.routine.blocks.flatMap((b) => (b.kind === 'notes' ? [] : b.groups.flatMap((g) => g.items
      .filter((it) => own.has(it.id) && (!only || it.id === only))
      .map((it) => ({ it, rounds: b.rounds, block: b.title })))));
  }, [session.routine, studentName, only]);

  useEffect(() => {
    const load = mode === 'coach' ? coachApi.record(session.id, studentId) : studentApi.record(session.id);
    load.then((r) => {
      setData(r);
      const by = new Map(r.executions.map((e) => [e.item_id, e]));
      // Sin registro, cada ejercicio arranca con las series de lo indicado: sólo se toca lo que cambió.
      setDrafts(Object.fromEntries(items.map(({ it }): [string, Draft] => [it.id, by.get(it.id) ? toDraft(by.get(it.id)!) : {
        item_id: it.id, tracking: r.plan?.[it.id]?.tracking ?? inferTracking(it), variant: null, load_config: null, assistance: null, body_mass_kg: null,
        sets: planSetsOf(r, it.id), notes: null, state: 'plan', dirty: false,
      }])));
      if (r.response) {
        const { srpe, duration_min, status, fatigue, soreness, pain, pain_area, recovery, note } = r.response;
        setResp({ srpe, duration_min, status, fatigue, soreness, pain, pain_area, recovery, note });
      }
    }).catch((e: Error) => setErr(e.message));
  }, [session.id, studentId, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sesión hecha con el reloj: el tiempo guardado va arriba del registro.
  const own = only ? undefined : session.completions.find((c) => c.student_id === studentId && c.completed_at && c.started_at && c.ended_at);
  const clock = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const timed = own ? { m: timerMinutes(own, Date.parse(own.ended_at!)), from: clock(own.started_at!), to: clock(own.ended_at!) } : null;
  const existing = new Map((data?.executions ?? []).map((e) => [e.item_id, e]));
  const editingOld = (data?.executions.length ?? 0) > 0 || Boolean(data?.response);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      // Sólo viaja lo que se tocó. «Volver a lo indicado» borra el registro de ese ejercicio.
      const executions: ExecutionDraft[] = Object.values(drafts).filter((d) => d.dirty && (d.state === 'edit' || existing.has(d.item_id)))
        .filter((d) => !(mode === 'client' && existing.get(d.item_id)?.source === 'coach'))
        .map(({ state, dirty: _dirty, ...d }) => (state === 'plan' ? { ...d, sets: [], notes: null } : d));
      const body = { executions, response: only ? undefined : resp, reason: reason.trim() || null };
      const r = mode === 'coach' ? await coachApi.saveRecord(session.id, studentId, body) : await studentApi.saveRecord(session.id, body);
      toast(r.skipped?.length ? 'Guardado. Lo que registró tu profe no se cambió.' : 'Registro guardado');
      onSaved?.();
      onClose();
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };

  return (
    <Sheet title={only ? 'Anotar lo que hiciste' : mode === 'coach' ? `Lo realizado · ${firstName(studentName)}` : 'Lo que hiciste'} onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>
        {shortDate(session.date)}{session.title ? ` · ${session.title}` : ''}. {mode === 'coach'
          ? 'No hace falta completar esto: la carga ya se toma de lo indicado. Tocá sólo el ejercicio que salió distinto: cambiá los números, sacá una serie o marcá que no se hizo.'
          : 'Cada ejercicio ya viene con lo indicado. Tocá sólo los que hiciste distinto: cambiá los números, sacá una serie con la ✕ o marcá «No lo hice».'}
      </p>
      {timed && (
        <p className="rec-time">
          <b>{minText(Math.max(1, timed.m.active))} sin pausas</b>
          <span>De {timed.from} a {timed.to}{timed.m.pauses > 0 ? ` · ${minText(timed.m.pauses)} de pausa` : ''}</span>
        </p>
      )}
      {!data && !err ? <Skeleton /> : (
        <>
          <div className="xrecs">
            {items.map((c) => drafts[c.it.id] && (
              <ExerciseRecord key={c.it.id} ctx={c} draft={drafts[c.it.id]!} coach={mode === 'coach'}
                planSets={planSetsOf(data, c.it.id)} last={data?.last?.[c.it.id]}
                locked={mode === 'client' && existing.get(c.it.id)?.source === 'coach' ? 'Lo registró tu profe.' : undefined}
                onChange={(d) => setDrafts((p) => ({ ...p, [c.it.id]: d }))} />
            ))}
            {!items.length && <p className="hint">Esta sesión no tiene ejercicios para registrar.</p>}
          </div>
          {!only && (
            <section className="card" style={{ marginTop: 12 }}>
              <h2>{mode === 'coach' ? 'Respuesta a la sesión' : 'Cómo te fue'}</h2>
              <ResponseFields value={resp} onChange={setResp} you={mode === 'client'} />
            </section>
          )}
          {editingOld && (
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="rec-why">Si estás corrigiendo algo, ¿por qué? (opcional)</label>
              <input id="rec-why" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: eran 10 repeticiones, no 8" />
              <small>La versión anterior queda guardada en el registro de cambios.</small>
            </div>
          )}
          {data?.changes && data.changes.length > 0 && (
            <details className="chlog">
              <summary>Historial de este registro ({data.changes.length})</summary>
              {[...data.changes].reverse().map((c) => (
                <div key={c.id} className="hint" style={{ margin: '4px 0' }}>
                  {timeAgo(c.at)} · {c.action === 'create' ? 'Creado' : c.action === 'update' ? 'Corregido' : 'Borrado'}
                  {' '}por {c.actor === 'coach' ? 'el profe' : 'el alumno'}{c.reason ? ` · “${c.reason}”` : ''}
                </div>
              ))}
            </details>
          )}
          {err && <p className="err">{err}</p>}
          <button className="btn primary wide" style={{ marginTop: 12 }} disabled={busy || !data} onClick={save}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </>
      )}
    </Sheet>
  );
}
