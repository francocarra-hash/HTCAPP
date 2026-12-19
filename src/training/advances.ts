/**
 * Avances del alumno: qué marca tiene en cada ejercicio y cuándo se puede decir
 * que mejoró. Sale de los mismos renglones que usa Carga, así que no hay una
 * segunda base de datos ni una segunda definición de «sesión hecha».
 *
 * Reglas (documento «Progreso del alumno», v2.0):
 *  - Sólo cuenta lo realizado: una prescripción sola (rutina futura, pendiente,
 *    ausente, anulada o un ejercicio que el alumno no tildó) nunca genera una marca.
 *  - Lo anotado o corregido vale tal cual; si la sesión se hizo y nadie anotó el
 *    ejercicio, el valor sale de lo indicado y se muestra como «Según el plan».
 *  - Dos registros se comparan sólo con la misma tarea, variante, unidad, lado y
 *    condiciones (carga y asistencia incluidas).
 *  - Hay mejora sólo donde la métrica tiene un sentido claro: sostener más tiempo
 *    o hacer más repeticiones en las mismas condiciones, o mover más kilos. En
 *    movilidad, aeróbico, pliometría y control motor se guardan los registros
 *    sin anunciar progreso: más repeticiones de un estiramiento es más práctica.
 *  - Corregir una sesión recalcula sin duplicar: hay un registro por sesión.
 */
import { CapacityId } from './capacities';
import type { Execution, Tracking } from './execution';
import { buildLines, lineSummary, LoadInput, LoadLine } from './load';
import { fold } from './parser';

export type MarkUnit = 's' | 'reps' | 'kg';
export type MarkSide = 'both' | 'L' | 'R';
export type MarkOrigin = 'confirmado' | 'plan';

export interface MarkRecord {
  date: string;
  session_id: string;
  /** Valor comparable (segundos, repeticiones o kilos). null: el registro no trae la unidad de la serie. */
  value: number | null;
  /** Lo hecho, como se lee: "3×40 s", "2×10 · 25 kg". */
  text: string;
  origin: MarkOrigin;
}

export interface MarkSeries {
  id: string;
  key: string;
  name: string;
  capacity: CapacityId | null;
  unit: MarkUnit;
  side: MarkSide;
  /** Variante, carga y asistencia con las que se hizo. null: las condiciones habituales. */
  conditions: string | null;
  /** 'mas': un valor más alto es una mejora. null: se guardan los registros sin afirmar progreso. */
  sense: 'mas' | null;
  /** Por qué no se anuncia progreso en esta serie. */
  caveat: string | null;
  /** Del más viejo al más nuevo, uno por sesión. */
  records: MarkRecord[];
  /** Mejor marca (sólo donde hay criterio de mejora). */
  best: MarkRecord | null;
  last: MarkRecord;
  /** La última vez que superó su mejor marca anterior. */
  improvement: { from: MarkRecord; to: MarkRecord; delta: number } | null;
  /** Cuántos registros incluyen duración, cuando no la traen todos. */
  timed: { have: number; of: number } | null;
}

export interface Featured {
  kind: 'mejora' | 'referencia' | 'partida';
  series_id: string;
  name: string;
  capacity: CapacityId | null;
  unit: MarkUnit;
  side: MarkSide;
  conditions: string | null;
  from: { date: string; value: number } | null;
  to: { date: string; value: number | null; text: string };
  delta: number | null;
  /** Dentro de los últimos 28 días. Si no, la fecha va también en el resumen. */
  recent: boolean;
  /** Alguno de los dos valores sale de lo indicado, no de lo anotado. */
  estimated: boolean;
}

export interface Advances {
  today: string;
  featured: Featured | null;
  series: MarkSeries[];
}

const DAY = 86_400_000;
const daysAgo = (today: string, d: string): number => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / DAY);

const CONFIG_LABEL: Record<string, string> = {
  mancuerna: 'una mancuerna', dos_mancuernas: 'dos mancuernas', kettlebell: 'kettlebell', barra: 'barra', maquina: 'máquina',
  polea: 'polea', banda: 'banda', lastre: 'lastre', asistida: 'con asistencia',
};

const CAVEAT: Partial<Record<Tracking, string>> = {
  movilidad: 'Más repeticiones o más tiempo indican más práctica, no más movilidad.',
  aerobica: 'Acá se guarda lo que hiciste. El avance lo mira tu profe con una evaluación.',
  pliometria: 'Más saltos indican más práctica. El avance lo mira tu profe con una evaluación.',
  control_motor: 'En este ejercicio el avance está en la calidad del movimiento, no en el número.',
};

interface Sample { reps: number | null; secs: number | null; load: number | null }
const maxOf = (xs: Array<number | null>): number | null => {
  const v = xs.filter((x): x is number => x != null && x > 0);
  return v.length ? Math.max(...v) : null;
};
const num = (v: number): string => String(Math.round(v * 10) / 10).replace('.', ',');

/** Lo que aporta un renglón realizado: a qué serie va, por lado, y con qué valor. */
function recordsOf(l: LoadLine, ex: Execution | undefined): Array<{ group: string; side: MarkSide; unit: MarkUnit; sense: 'mas' | null; conditions: string | null; value: number | null; hasSecs: boolean }> {
  const live = l.rounds.filter((r) => r.done !== 'no');
  if (!live.length) return [];
  const sides: Record<MarkSide, Sample[]> = { both: [], L: [], R: [] };
  for (const r of live) {
    if (r.sides && (r.sides.L || r.sides.R)) {
      if (r.sides.L) sides.L.push({ reps: r.sides.L.reps, secs: r.sides.L.secs, load: r.sides.L.load_kg });
      if (r.sides.R) sides.R.push({ reps: r.sides.R.reps, secs: r.sides.R.secs, load: r.sides.R.load_kg });
    } else sides.both.push({ reps: r.reps, secs: r.secs, load: r.load_kg });
  }
  const all = [...sides.both, ...sides.L, ...sides.R];
  const load = maxOf(all.map((x) => x.load));
  const anyReps = all.some((x) => x.reps != null && x.reps > 0);
  const anySecs = all.some((x) => x.secs != null && x.secs > 0);
  const variant = ex?.variant?.trim() || null;
  const assistance = ex?.assistance?.trim() || (ex?.load_config === 'asistida' ? 'con asistencia' : null);
  const config = ex?.load_config && CONFIG_LABEL[ex.load_config] && ex.load_config !== 'asistida' ? CONFIG_LABEL[ex.load_config]! : null;

  let unit: MarkUnit; let sense: 'mas' | null; let cond: Array<string | null>;
  const iso = l.tracking === 'isometrica' || (l.tracking === 'dinamica' && !anyReps && anySecs);
  if (iso) {
    unit = 's'; sense = 'mas';
    cond = [variant, load != null ? `${num(load)} kg` : null, assistance ? `asistencia: ${assistance}` : null];
  } else if (l.tracking === 'dinamica') {
    if (load != null) { unit = 'kg'; sense = 'mas'; cond = [variant, config, assistance ? `asistencia: ${assistance}` : null]; }
    else { unit = 'reps'; sense = 'mas'; cond = [variant, assistance ? `asistencia: ${assistance}` : null]; }
  } else {
    // Exposición: una sola serie por ejercicio y variante, sin criterio de mejora.
    unit = anyReps || !anySecs ? 'reps' : 's'; sense = null;
    cond = [variant];
  }
  const conditions = cond.filter(Boolean).join(' · ') || null;
  const group = [l.exercise_key, sense ? unit : 'exp', fold(conditions ?? '')].join('|');
  const valueOf = (xs: Sample[]): number | null =>
    unit === 'kg' ? maxOf(xs.map((x) => x.load)) : unit === 's' ? maxOf(xs.map((x) => x.secs)) : maxOf(xs.map((x) => x.reps));
  const out: ReturnType<typeof recordsOf> = [];
  for (const side of ['both', 'L', 'R'] as MarkSide[]) {
    if (!sides[side].length) continue;
    out.push({ group, side, unit, sense, conditions, value: valueOf(sides[side]), hasSecs: sides[side].some((x) => x.secs != null && x.secs > 0) });
  }
  return out;
}

export function buildAdvances(input: LoadInput): Advances {
  const { today } = input;
  const { lines } = buildLines(input);
  const execs = new Map(input.executions.map((e) => [e.id, e]));

  interface Raw extends MarkRecord { hasSecs: boolean }
  interface Acc {
    group: string; key: string; name: string; capacity: CapacityId | null; unit: MarkUnit; sense: 'mas' | null; conditions: string | null;
    tracking: Tracking; sides: Record<MarkSide, Map<string, Raw>>;
  }
  const groups = new Map<string, Acc>();
  // Del más viejo al más nuevo: el nombre que queda es el último con el que se lo llamó.
  for (const l of [...lines].sort((a, b) => a.day.localeCompare(b.day))) {
    // Sólo lo realizado; «no aplica» son indicaciones, no ejercicios.
    if (!l.done || l.excluded === 'no_aplica') continue;
    const origin: MarkOrigin = l.origin === 'confirmado' ? 'confirmado' : 'plan';
    for (const r of recordsOf(l, execs.get(l.id))) {
      let g = groups.get(r.group);
      if (!g) {
        g = {
          group: r.group, key: l.exercise_key, name: l.name, capacity: l.cls === 'sin_clasificar' ? null : l.cls, unit: r.unit, sense: r.sense,
          conditions: r.conditions, tracking: l.tracking, sides: { both: new Map(), L: new Map(), R: new Map() },
        };
        groups.set(r.group, g);
      }
      g.name = l.name;
      const rec: Raw = { date: l.day, session_id: l.session_id, value: r.value, text: lineSummary(l), origin, hasSecs: r.hasSecs };
      // Un registro por sesión: el mismo ejercicio dos veces en una sesión deja el mejor.
      const prev = g.sides[r.side].get(l.session_id);
      if (!prev || (rec.value ?? -1) > (prev.value ?? -1)) g.sides[r.side].set(l.session_id, rec);
    }
  }

  const series: MarkSeries[] = [];
  for (const g of groups.values()) {
    const sorted = (m: Map<string, Raw>): Raw[] => [...m.values()].sort((a, b) => a.date.localeCompare(b.date) || a.session_id.localeCompare(b.session_id));
    const both = sorted(g.sides.both);
    const sided = g.sides.L.size > 0 || g.sides.R.size > 0;
    // Con algún registro por lado, lo que no trae lado («6 por lado») vale para los dos.
    const build = (side: MarkSide, rows: Raw[]): void => {
      if (!rows.length) return;
      const records: MarkRecord[] = rows.map(({ hasSecs: _h, ...r }) => r);
      let best: MarkRecord | null = null;
      let improvement: MarkSeries['improvement'] = null;
      if (g.sense) {
        for (const r of records) {
          if (r.value == null) continue;
          if (best && best.value != null && r.value > best.value) improvement = { from: best, to: r, delta: Math.round((r.value - best.value) * 10) / 10 };
          if (!best || best.value == null || r.value > best.value) best = r;
          // La misma marca, ahora anotada: vale más como referencia que la estimada por el plan.
          else if (r.value === best.value && best.origin === 'plan' && r.origin === 'confirmado') best = r;
        }
      }
      const withSecs = rows.filter((r) => r.hasSecs).length;
      series.push({
        id: `${g.group}|${side}`, key: g.key, name: g.name, capacity: g.capacity, unit: g.unit, side, conditions: g.conditions,
        sense: g.sense, caveat: g.sense ? null : CAVEAT[g.tracking] ?? 'Acá se guarda lo que hiciste, sin compararlo.',
        records, best, last: records[records.length - 1]!, improvement,
        timed: !g.sense && withSecs > 0 && withSecs < rows.length ? { have: withSecs, of: rows.length } : null,
      });
    };
    if (!sided) { build('both', both); continue; }
    const merge = (side: 'L' | 'R'): Raw[] => {
      const m = new Map(g.sides.both);
      for (const [k, v] of g.sides[side]) m.set(k, v);
      return sorted(m);
    };
    const L = merge('L'); const R = merge('R');
    const same = L.length === R.length && L.every((x, i) => x.session_id === R[i]!.session_id && x.value === R[i]!.value);
    if (same) build('both', L);
    else { build('R', R); build('L', L); }
  }
  series.sort((a, b) => b.last.date.localeCompare(a.last.date) || a.name.localeCompare(b.name) || a.side.localeCompare(b.side));

  return { today, featured: pickFeatured(series, today), series };
}

/**
 * El avance que se destaca: la mejora comparable más reciente de los últimos 28
 * días (primero lo anotado, después lo que sale del plan); si no hay, la última
 * mejora anterior, con su fecha; sin mejoras, el último registro como referencia.
 */
export function pickFeatured(series: MarkSeries[], today: string): Featured | null {
  const base = (s: MarkSeries) => ({ series_id: s.id, name: s.name, capacity: s.capacity, unit: s.unit, side: s.side, conditions: s.conditions });
  const improved = series.filter((s) => s.improvement).map((s) => {
    const { from, to, delta } = s.improvement!;
    return { s, from, to, delta, recent: daysAgo(today, to.date) <= 28, estimated: from.origin === 'plan' || to.origin === 'plan' };
  });
  const byDate = (a: typeof improved[number], b: typeof improved[number]) =>
    b.to.date.localeCompare(a.to.date) || Number(a.estimated) - Number(b.estimated) || a.s.name.localeCompare(b.s.name);
  const pick = improved.filter((x) => x.recent && !x.estimated).sort(byDate)[0]
    ?? improved.filter((x) => x.recent).sort(byDate)[0]
    ?? [...improved].sort(byDate)[0];
  if (pick) {
    return {
      kind: 'mejora', ...base(pick.s), from: { date: pick.from.date, value: pick.from.value! },
      to: { date: pick.to.date, value: pick.to.value, text: pick.to.text }, delta: pick.delta, recent: pick.recent, estimated: pick.estimated,
    };
  }
  // Sin mejora: el último registro por fecha (primero lo anotado y lo que tiene criterio de mejora).
  const last = [...series].sort((a, b) => b.last.date.localeCompare(a.last.date)
    || Number(b.last.origin === 'confirmado') - Number(a.last.origin === 'confirmado')
    || Number(Boolean(b.sense)) - Number(Boolean(a.sense)) || a.name.localeCompare(b.name))[0];
  if (!last) return null;
  return {
    kind: last.records.length === 1 ? 'partida' : 'referencia', ...base(last), from: null,
    to: { date: last.last.date, value: last.last.value, text: last.last.text }, delta: null,
    recent: daysAgo(today, last.last.date) <= 28, estimated: last.last.origin === 'plan',
  };
}
