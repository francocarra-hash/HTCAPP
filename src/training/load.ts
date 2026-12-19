/**
 * Carga v2: el trabajo de un alumno por capacidad y patrón, en un período.
 *
 * Cada capacidad se cuenta en su unidad y nunca se suman entre sí:
 *   fuerza → series de trabajo · movilidad → minutos y días · estabilidad →
 *   segundos de sostén y series dinámicas · control motor → sesiones ·
 *   reactividad → contactos · potencia → repeticiones explosivas ·
 *   aeróbico → minutos y zonas.
 *
 * El plan y lo realizado van separados. Cada renglón dice de dónde sale:
 *   confirmado → hay un registro (del profe o del alumno): vale lo registrado,
 *                campo por campo, incluido el cero explícito;
 *   plan       → la sesión se hizo y no hay registro: se toma lo indicado como
 *                estimación, identificada como tal;
 *   previsto   → sesiones futuras, pendientes, con ausencia o anuladas, y
 *                ejercicios que el alumno no tildó: sólo cuentan para el plan.
 * Las entradas en calor y los renglones «No aplica» no suman al volumen.
 */
import { CAPACITIES, CapacityId } from './capacities';
import { muscleLabel, patternLabel, SECONDARY_FACTOR } from './classify';
import { doseText, setsFromPlan, trackingOf } from './derive';
import { ExecSet, Execution, SessionResponse, Tracking } from './execution';
import { firstName } from './parser';
import { ExerciseInfo, itemKey, ownItems } from './progress';
import { isWarmup, Routine } from './routine';

export type LoadClass = CapacityId | 'sin_clasificar';
export type Origin = 'confirmado' | 'plan' | 'previsto';
export type SessionState = 'hecha' | 'futura' | 'pendiente' | 'ausente' | 'anulada';
export type PeriodKind = 'semana' | '7d' | '28d' | 'mes' | 'todo';
export const PERIOD_KINDS: PeriodKind[] = ['semana', '7d', '28d', 'mes', 'todo'];

export interface LoadSession {
  id: string; date: string; status: 'planned' | 'done'; title?: string | null; routine: Routine;
  checks: string[] | null; completed_at: string | null;
}

export interface LoadInput {
  today: string;
  studentId: string;
  studentName: string;
  sessions: LoadSession[];
  /** Registros guardados (no los que se derivan del plan). */
  executions: Execution[];
  responses: SessionResponse[];
  attendance: Array<{ day: string; mark: 'p' | 'a' | 'e' }>;
  info: ExerciseInfo;
  /** Última valoración de calidad por ejercicio (para control motor). */
  quality?: Array<{ exercise_key: string; day: string; score: number; note: string | null }>;
}

/** Lo que aporta un renglón, en todas las unidades (cada capacidad lee la suya). */
export interface Units {
  sets: number;
  /** Rondas unilaterales con un solo lado registrado. */
  partial: number;
  reps: number;
  /** Segundos (sostén, tiempo de movilidad o tiempo aeróbico, según la capacidad). */
  secs: number;
  /** Series con repeticiones y sin tiempo. */
  dyn_sets: number;
  /** Series con tiempo registrado. */
  timed_sets: number;
  /** null = no se pueden contar (sin equivalencia definida). */
  contacts: number | null;
  volume_kg: number;
  /** Segundos por zona; "0" es sin zona. */
  zone_s: Record<string, number>;
}

export interface Round {
  n: number;
  reps: number | null; load_kg: number | null; secs: number | null; rir: number | null; rpe: number | null; zone: number | null;
  /** Unilateral registrado por lado. */
  sides: { L?: { reps: number | null; load_kg: number | null; secs: number | null }; R?: { reps: number | null; load_kg: number | null; secs: number | null } } | null;
  /** Sólo se registró un lado. */
  partial: boolean;
  done: 'completa' | 'parcial' | 'no';
}

export interface LoadLine {
  /** Identificador estable de la ejecución: el del registro o plan:<sesión>:<ítem>. */
  id: string;
  session_id: string; day: string; item_id: string; exercise_key: string; name: string; block: string; dose: string;
  cls: LoadClass; pattern: string | null; laterality: string | null; muscles: { main: string[]; secondary: string[] } | null;
  muscles_auto: boolean;
  tracking: Tracking;
  origin: Origin;
  /** Por qué sólo cuenta para el plan. */
  why: 'futura' | 'pendiente' | 'ausente' | 'anulada' | 'omitido' | null;
  /** No suma al volumen. */
  excluded: 'calentamiento' | 'no_aplica' | null;
  planned: Units;
  /** null = no realizado (sólo previsto). */
  done: Units | null;
  rounds: Round[];
  source: 'coach' | 'client' | null;
  notes: string | null;
}

export type MetricId = 'sets' | 'min' | 'days' | 'hold_s' | 'dyn_sets' | 'sessions' | 'contacts' | 'reps';
export interface Metric {
  id: MetricId; label: string; unit: string;
  /** null = sin datos (falta el dato para contarlo); 0 = no se hizo. */
  done: number | null;
  /** null = sin plan en esa unidad. */
  planned: number | null;
  confirmed: number; from_plan: number;
  /** Mismo tramo del período anterior. null = sin base previa. */
  prev: number | null;
  /** "3 de 4 con tiempo". */
  coverage: { have: number; of: number; what: string } | null;
}

export interface PatternRow {
  id: string; label: string; done: number; planned: number; confirmed: number; from_plan: number; partial: number;
}
export interface MuscleRow { id: string; label: string; direct: number; estimated: number }
export interface ExerciseRow {
  key: string; name: string; pattern: string | null; pattern_label: string | null;
  done: number; planned: number; confirmed: number; from_plan: number; sessions: number; last_day: string; last: string;
  /** false: todavía no se hizo en el período; `last` es lo previsto. */
  last_done: boolean;
}

export interface CapacityLoad {
  id: LoadClass; label: string;
  metrics: Metric[];
  /** Renglones realizados y previstos. */
  lines: { done: number; planned: number; confirmed: number; from_plan: number };
  volume_kg: number;
  zones: Array<{ zone: number; min: number }> | null;
  patterns: PatternRow[] | null;
  muscles: MuscleRow[] | null;
  /** Renglones con músculos sugeridos por el nombre (sin confirmar en la biblioteca). */
  muscles_suggested: number;
  exercises: ExerciseRow[];
}

export interface Work { sets: number; reps: number; hold_s: number; aerobic_s: number; volume_kg: number }
export interface TableRow {
  key: string; from: string; to: string; days: string[]; sessions: number;
  /** Trabajo por capacidad; "todas" suma los renglones que cuentan. */
  work: Record<string, Work>;
  minutes: number | null; srpe_load: number | null;
}
export interface EvoPoint { key: string; from: string; to: string; value: number | null; sessions: Array<{ id: string; day: string }> }
export interface EvoMetric { id: string; label: string; unit: string; weekly: EvoPoint[]; monthly: EvoPoint[] }

export interface Period {
  kind: PeriodKind; from: string; to: string;
  /** Hasta dónde se cuenta lo realizado (hoy, si el período no terminó). */
  cut: string;
  prev: { from: string; to: string } | null;
  prev_anchor: string | null; next_anchor: string | null;
}

export interface SessionRow {
  id: string; date: string; title: string | null; state: SessionState;
  lines: number; confirmed: number; from_plan: number;
}

export interface Load {
  today: string;
  period: Period;
  sessions: {
    done: number; with_plan: number; with_records: number; planned_only: number; annulled: number;
    list: SessionRow[];
  };
  capacities: CapacityLoad[];
  /** Conciliación: todo lo que hay en el período y por qué algo no suma. */
  reconcile: {
    lines: number; sets: number; exercises: number;
    in_capacities: { lines: number; sets: number };
    unclassified: { lines: number; sets: number; names: string[] };
    not_applicable: { lines: number; sets: number; names: string[] };
    warmup: { lines: number; sets: number };
  };
  table: { sessions: TableRow[]; weeks: TableRow[]; months: TableRow[] };
  evolution: { global: EvoMetric[]; by_capacity: Record<string, EvoMetric[]>; by_pattern: Record<string, EvoMetric[]> };
  secondary_factor: number;
}

// ── fechas ──────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const addDays = (d: string, n: number): string => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const diffDays = (a: string, b: string): number => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
export const weekStart = (d: string): string => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const monthStart = (d: string): string => `${d.slice(0, 7)}-01`;
const monthEnd = (d: string): string => {
  const [y, m] = [Number(d.slice(0, 4)), Number(d.slice(5, 7))];
  return new Date(Date.UTC(y, m, 0, 12)).toISOString().slice(0, 10);
};
const min = (a: string, b: string): string => (a < b ? a : b);

/**
 * Período pedido. La semana va de lunes a domingo y el mes es el calendario.
 * El anterior equivalente llega hasta el mismo día de corte: si esta semana va
 * por el jueves, se compara con lunes a jueves de la anterior.
 */
export function periodOf(kind: PeriodKind, anchor: string | null, today: string, first: string | null): Period {
  if (kind === 'semana') {
    const from = weekStart(anchor && anchor <= today ? anchor : today);
    const to = addDays(from, 6);
    const cut = min(to, today);
    const pf = addDays(from, -7);
    return { kind, from, to, cut, prev: { from: pf, to: addDays(pf, diffDays(from, cut)) }, prev_anchor: pf, next_anchor: to < today ? addDays(from, 7) : null };
  }
  if (kind === 'mes') {
    const from = monthStart(anchor && anchor <= today ? anchor : today);
    const to = monthEnd(from);
    const cut = min(to, today);
    const pf = monthStart(addDays(from, -1));
    return { kind, from, to, cut, prev: { from: pf, to: min(addDays(pf, diffDays(from, cut)), monthEnd(pf)) }, prev_anchor: pf, next_anchor: to < today ? addDays(to, 1) : null };
  }
  if (kind === '7d' || kind === '28d') {
    const n = kind === '7d' ? 7 : 28;
    const from = addDays(today, -(n - 1));
    return { kind, from, to: today, cut: today, prev: { from: addDays(from, -n), to: addDays(from, -1) }, prev_anchor: null, next_anchor: null };
  }
  return { kind: 'todo', from: first ?? today, to: today, cut: today, prev: null, prev_anchor: null, next_anchor: null };
}

// ── unidades ────────────────────────────────────────────────────────────────

const ZERO: Units = { sets: 0, partial: 0, reps: 0, secs: 0, dyn_sets: 0, timed_sets: 0, contacts: 0, volume_kg: 0, zone_s: {} };
const kg = (x: ExecSet): number | null => (x.load == null ? null : Math.round(x.load * (x.unit === 'lb' ? 0.4536 : 1) * 10) / 10);
const r1 = (v: number): number => Math.round(v * 10) / 10;

/** Agrupa las series por ronda: en un unilateral, izquierda y derecha de la misma ronda son una serie. */
function roundsOf(sets: ExecSet[]): Round[] {
  const by = new Map<number, ExecSet[]>();
  for (const x of sets) by.set(x.n, [...(by.get(x.n) ?? []), x]);
  return [...by.entries()].sort((a, b) => a[0] - b[0]).flatMap(([n, list]) => {
    const sided = list.filter((x) => x.side);
    // Sin lado (o datos viejos ambiguos): cada serie cuenta por sí sola, no se empareja.
    if (!sided.length) {
      return list.map((x): Round => ({
        n, reps: x.reps, load_kg: kg(x), secs: x.secs, rir: x.rir, rpe: x.rpe, zone: x.zone ?? null, sides: null, partial: false, done: x.done,
      }));
    }
    const live = sided.filter((x) => x.done !== 'no');
    const side = (s: 'L' | 'R') => {
      const x = live.find((y) => y.side === s);
      return x ? { reps: x.reps, load_kg: kg(x), secs: x.secs } : undefined;
    };
    const L = side('L'); const R = side('R');
    const ref = live[0] ?? sided[0]!;
    const maxOf = (xs: Array<number | null | undefined>): number | null => {
      const v = xs.filter((y): y is number => y != null);
      return v.length ? Math.max(...v) : null;
    };
    return [{
      n, reps: maxOf([L?.reps, R?.reps]), load_kg: maxOf([L?.load_kg, R?.load_kg]), secs: maxOf([L?.secs, R?.secs]),
      rir: ref.rir, rpe: ref.rpe, zone: ref.zone ?? null, sides: { ...(L ? { L } : {}), ...(R ? { R } : {}) },
      partial: live.length > 0 && (!L || !R),
      done: !live.length ? 'no' : live.some((x) => x.done === 'parcial') ? 'parcial' : 'completa',
    }];
  });
}

/**
 * Unidades de un conjunto de series. `repsAreContacts`: en un registro
 * pliométrico lo anotado ya son contactos; en lo tomado del plan, las
 * repeticiones sólo se convierten si el ejercicio tiene la equivalencia.
 */
function unitsOf(sets: ExecSet[], tracking: Tracking, contactsPerRep: number | null, repsAreContacts: boolean): Units {
  const live = sets.filter((x) => x.done !== 'no');
  const rounds = roundsOf(sets).filter((r) => r.done !== 'no');
  const reps = live.reduce((a, x) => a + (x.reps ?? 0), 0);
  const zone_s: Record<string, number> = {};
  if (tracking === 'aerobica') for (const x of live) if (x.secs) zone_s[String(x.zone ?? 0)] = (zone_s[String(x.zone ?? 0)] ?? 0) + x.secs;
  return {
    sets: rounds.length,
    partial: rounds.filter((r) => r.partial).length,
    reps,
    secs: live.reduce((a, x) => a + (x.secs ?? 0), 0),
    dyn_sets: rounds.filter((r) => r.reps != null && r.secs == null).length,
    timed_sets: rounds.filter((r) => r.secs != null && r.secs > 0).length,
    contacts: repsAreContacts ? reps : contactsPerRep != null ? r1(reps * contactsPerRep) : null,
    volume_kg: r1(live.reduce((a, x) => a + (x.load != null && x.reps != null ? (kg(x) ?? 0) * x.reps : 0), 0)),
    zone_s,
  };
}

// ── renglones ───────────────────────────────────────────────────────────────

export interface SessionInfo { state: SessionState; mark: 'p' | 'a' | 'e' | null; response: SessionResponse | null }

/**
 * Estado de una sesión para un alumno. Hecha: la marcó el profe (y el alumno no
 * figura ausente ese día), la terminó el alumno o tiene series registradas.
 */
export function sessionState(
  s: Pick<LoadSession, 'date' | 'status' | 'completed_at'>, today: string, mark: 'p' | 'a' | 'e' | null, annulled: boolean, hasRecords: boolean,
): SessionState {
  if (annulled) return 'anulada';
  if (s.completed_at || hasRecords) return 'hecha';
  const away = mark === 'a' || mark === 'e';
  if (s.status === 'done') return away ? 'ausente' : 'hecha';
  if (s.date >= today) return 'futura';
  return away ? 'ausente' : 'pendiente';
}

interface Built { lines: LoadLine[]; sessions: Map<string, SessionInfo>; ordered: LoadSession[] }

/** Todos los renglones del historial del alumno, con su origen y su clasificación de ese día. */
export function buildLines(input: LoadInput): Built {
  const who = firstName(input.studentName);
  const ordered = [...input.sessions].sort((a, b) => a.date.localeCompare(b.date));
  const manual = input.executions.filter((e) => e.origin !== 'plan');
  const execBy = new Map(manual.map((e) => [`${e.session_id}|${e.item_id}`, e]));
  const respBy = new Map(input.responses.map((r) => [r.session_id, r]));
  const marks = new Map(input.attendance.map((a) => [a.day, a.mark]));
  const withSets = new Set(manual.filter((e) => e.sets.some((x) => x.done !== 'no')).map((e) => e.session_id));
  const sessions = new Map<string, SessionInfo>();
  const lines: LoadLine[] = [];

  for (const s of ordered) {
    const response = respBy.get(s.id) ?? null;
    const mark = marks.get(s.date) ?? null;
    const state = sessionState(s, input.today, mark, response?.status === 'anulada', withSets.has(s.id));
    sessions.set(s.id, { state, mark, response });
    const own = new Set(ownItems(s.routine, who).map((it) => it.id));
    // Rutina asignada que terminó el alumno: cuentan los ejercicios que tildó (todos, si no tildó ninguno).
    const checks = s.status !== 'done' && s.completed_at && s.checks?.length ? new Set(s.checks) : null;
    for (const b of s.routine.blocks) {
      if (b.kind === 'notes') continue;
      const warm = isWarmup(b);
      for (const g of b.groups) {
        for (const it of g.items) {
          if (!own.has(it.id)) continue;
          const key = itemKey(it);
          if (!key) continue;
          const meta = input.info(key, it.name, s.date);
          const dose = doseText(it);
          const plannedSets = setsFromPlan(dose, b.rounds);
          const planTracking = trackingOf(meta.capacity, dose, plannedSets);
          const cpr = meta.contacts_per_rep ?? null;
          const planned = unitsOf(plannedSets, planTracking, cpr, false);
          const ex = execBy.get(`${s.id}|${it.id}`);
          let origin: Origin = 'previsto';
          let why: LoadLine['why'] = null;
          let done: Units | null = null;
          let rounds = roundsOf(plannedSets);
          let tracking = planTracking;
          if (state === 'anulada') why = 'anulada';
          else if (ex) {
            origin = 'confirmado';
            tracking = ex.tracking;
            done = unitsOf(ex.sets, ex.tracking, cpr, ex.tracking === 'pliometria');
            rounds = roundsOf(ex.sets);
          } else if (state === 'hecha') {
            if (checks && !checks.has(it.id)) why = 'omitido';
            else { origin = 'plan'; done = planned; }
          } else why = state;
          lines.push({
            id: ex?.id ?? `plan:${s.id}:${it.id}`, session_id: s.id, day: s.date, item_id: it.id, exercise_key: key,
            name: meta.name ?? it.name, block: b.title, dose: it.dose || dose,
            cls: meta.capacity ?? 'sin_clasificar', pattern: meta.pattern ?? null, laterality: meta.laterality ?? null,
            muscles: meta.muscles ?? null, muscles_auto: Boolean(meta.muscles_auto), tracking, origin, why,
            excluded: meta.applies === false ? 'no_aplica' : warm ? 'calentamiento' : null,
            planned, done, rounds, source: ex?.source ?? null, notes: ex?.notes ?? null,
          });
        }
      }
    }
  }
  return { lines, sessions, ordered };
}

// ── medidas por capacidad ───────────────────────────────────────────────────

const LABEL: Record<LoadClass, string> = {
  ...(Object.fromEntries(CAPACITIES.map((c) => [c.id, c.label])) as Record<CapacityId, string>),
  resistencia: 'Aeróbico',
  sin_clasificar: 'Sin clasificar',
};
export const loadLabel = (c: LoadClass): string => LABEL[c];

interface MetricDef { id: MetricId; label: string; unit: string; of: (lines: Array<{ day: string; session_id: string; u: Units }>) => number | null; cover?: { what: string; has: (u: Units) => boolean } }
const sum = (f: (u: Units) => number) => (ls: Array<{ u: Units }>): number => r1(ls.reduce((a, l) => a + f(l.u), 0));
const SETS: MetricDef = { id: 'sets', label: 'Series', unit: 'series', of: sum((u) => u.sets) };
const minutes = (what: string): MetricDef => ({
  id: 'min', label: 'Minutos', unit: 'min',
  // Sin ningún tiempo cargado no hay minutos que mostrar: «sin datos», no cero.
  of: (ls) => (ls.some((l) => l.u.secs > 0) ? r1(ls.reduce((a, l) => a + l.u.secs, 0) / 60) : ls.length ? null : 0),
  cover: { what, has: (u) => u.secs > 0 },
});
const METRICS: Record<LoadClass, MetricDef[]> = {
  fuerza: [SETS],
  potencia: [{ id: 'reps', label: 'Repeticiones explosivas', unit: 'reps', of: sum((u) => u.reps) }],
  reactividad: [{
    id: 'contacts', label: 'Contactos', unit: 'contactos',
    of: (ls) => (ls.some((l) => l.u.contacts != null) ? r1(ls.reduce((a, l) => a + (l.u.contacts ?? 0), 0)) : ls.length ? null : 0),
    cover: { what: 'con contactos', has: (u) => u.contacts != null },
  }, SETS],
  movilidad: [minutes('con tiempo'), { id: 'days', label: 'Días', unit: 'días', of: (ls) => new Set(ls.filter((l) => l.u.sets > 0).map((l) => l.day)).size }],
  estabilidad: [
    { id: 'hold_s', label: 'Sostén', unit: 's', of: sum((u) => u.secs) },
    { id: 'dyn_sets', label: 'Series dinámicas', unit: 'series', of: sum((u) => u.dyn_sets) },
  ],
  control_motor: [{ id: 'sessions', label: 'Sesiones', unit: 'sesiones', of: (ls) => new Set(ls.filter((l) => l.u.sets > 0).map((l) => l.session_id)).size }],
  resistencia: [minutes('con tiempo')],
  sin_clasificar: [SETS],
};

/** 30 s, 90 s, 2 min, 20 min: los tiempos largos se leen en minutos. */
const duration = (s: number): string => (s >= 120 && s % 30 === 0 ? `${String(s / 60).replace('.', ',')} min` : `${s} s`);
export const lineSummary = (l: LoadLine): string => {
  const live = l.rounds.filter((r) => r.done !== 'no');
  if (!live.length) return l.done ? 'No lo hizo' : l.dose || '—';
  const same = <T>(f: (r: Round) => T): T | undefined => (live.every((r) => f(r) === f(live[0]!)) ? f(live[0]!) : undefined);
  const reps = same((r) => r.reps); const secs = same((r) => r.secs); const load = same((r) => r.load_kg);
  const part = (r: Round): string => [r.reps != null ? `${r.reps}` : null, r.secs != null ? duration(r.secs) : null].filter(Boolean).join(' + ') || '—';
  const head = reps !== undefined && secs !== undefined ? `${live.length}×${part(live[0]!)}` : live.map(part).join(' · ');
  return `${head}${load != null ? ` · ${load} kg` : load === undefined && live.some((r) => r.load_kg != null) ? ' · carga variable' : ''}`;
};

// ── armado ──────────────────────────────────────────────────────────────────

const inRange = (d: string, from: string, to: string): boolean => d >= from && d <= to;
const counts = (l: LoadLine): boolean => !l.excluded;
const zero = (): Work => ({ sets: 0, reps: 0, hold_s: 0, aerobic_s: 0, volume_kg: 0 });
function addWork(w: Work, l: LoadLine): void {
  const u = l.done!;
  w.sets += u.sets; w.reps += u.reps; w.volume_kg = r1(w.volume_kg + u.volume_kg);
  if (l.tracking === 'aerobica') w.aerobic_s += u.secs; else w.hold_s += u.secs;
}

export function buildLoad(input: LoadInput, kind: PeriodKind = 'semana', anchor: string | null = null): Load {
  const { today } = input;
  const { lines, sessions, ordered } = buildLines(input);
  const realizedDays = ordered.filter((s) => sessions.get(s.id)!.state === 'hecha').map((s) => s.date);
  const period = periodOf(kind, anchor, today, realizedDays[0] ?? ordered[0]?.date ?? null);
  const { from, to, cut, prev } = period;

  const inPeriod = lines.filter((l) => inRange(l.day, from, to));
  const live = inPeriod.filter(counts);
  const doneOf = (ls: LoadLine[], a: string, b: string) => ls.filter((l) => l.done && inRange(l.day, a, b));
  const hasPrev = Boolean(prev && realizedDays.some((d) => inRange(d, prev.from, prev.to)));
  const asU = (ls: LoadLine[], which: 'done' | 'planned') => ls.map((l) => ({ day: l.day, session_id: l.session_id, u: which === 'done' ? l.done! : l.planned }));

  const classes: LoadClass[] = [...CAPACITIES.map((c) => c.id as LoadClass), 'sin_clasificar'];
  const capacities: CapacityLoad[] = classes.flatMap((id) => {
    const all = live.filter((l) => l.cls === id);
    if (!all.length) return [];
    const done = doneOf(all, from, cut);
    const before = prev && hasPrev ? doneOf(lines.filter((l) => counts(l) && l.cls === id), prev.from, prev.to) : null;
    const metrics: Metric[] = METRICS[id].map((m) => {
      const planned = m.of(asU(all, 'planned'));
      return {
        id: m.id, label: m.label, unit: m.unit,
        done: m.of(asU(done, 'done')),
        planned: all.length ? planned : null,
        confirmed: m.of(asU(done.filter((l) => l.origin === 'confirmado'), 'done')) ?? 0,
        from_plan: m.of(asU(done.filter((l) => l.origin === 'plan'), 'done')) ?? 0,
        prev: before ? m.of(asU(before, 'done')) : null,
        coverage: m.cover ? { have: done.filter((l) => m.cover!.has(l.done!)).length, of: done.length, what: m.cover.what } : null,
      };
    });
    // En reactividad sin ninguna equivalencia, las series pasan a ser la medida visible.
    const zoneS: Record<string, number> = {};
    for (const l of done) for (const [z, s] of Object.entries(l.done!.zone_s)) zoneS[z] = (zoneS[z] ?? 0) + s;
    const group = <K extends string>(keyOf: (l: LoadLine) => K) => {
      const m = new Map<K, LoadLine[]>();
      for (const l of all) m.set(keyOf(l), [...(m.get(keyOf(l)) ?? []), l]);
      return m;
    };
    const setsRow = (ls: LoadLine[]) => {
      const d = doneOf(ls, from, cut);
      return {
        done: d.reduce((a, l) => a + l.done!.sets, 0),
        planned: ls.reduce((a, l) => a + l.planned.sets, 0),
        confirmed: d.filter((l) => l.origin === 'confirmado').reduce((a, l) => a + l.done!.sets, 0),
        from_plan: d.filter((l) => l.origin === 'plan').reduce((a, l) => a + l.done!.sets, 0),
        partial: d.reduce((a, l) => a + l.done!.partial, 0),
      };
    };
    const patterns: PatternRow[] | null = id === 'fuerza'
      ? [...group((l) => l.pattern ?? '').entries()].map(([p, ls]) => ({ id: p, label: p ? patternLabel(p) : 'Sin patrón', ...setsRow(ls) }))
        .sort((a, b) => Number(!a.id) - Number(!b.id) || b.planned - a.planned || a.label.localeCompare(b.label))
      : null;
    let muscles: MuscleRow[] | null = null;
    if (id === 'fuerza') {
      const m = new Map<string, { direct: number; sec: number }>();
      for (const l of done) {
        for (const x of l.muscles?.main ?? []) m.set(x, { direct: (m.get(x)?.direct ?? 0) + l.done!.sets, sec: m.get(x)?.sec ?? 0 });
        for (const x of l.muscles?.secondary ?? []) m.set(x, { direct: m.get(x)?.direct ?? 0, sec: (m.get(x)?.sec ?? 0) + l.done!.sets });
      }
      muscles = [...m.entries()].map(([x, v]) => ({ id: x, label: muscleLabel(x), direct: v.direct, estimated: r1(v.direct + v.sec * SECONDARY_FACTOR) }))
        .sort((a, b) => b.estimated - a.estimated || a.label.localeCompare(b.label));
    }
    const main = METRICS[id].find((m) => m.id === 'sets') ?? METRICS[id][0]!;
    const exercises: ExerciseRow[] = [...group((l) => l.exercise_key).entries()].map(([key, ls]) => {
      const d = doneOf(ls, from, cut);
      const byDay = [...ls].sort((a, b) => a.day.localeCompare(b.day));
      const last = [...byDay].reverse().find((x) => x.done) ?? byDay[byDay.length - 1]!;
      return {
        key, name: last.name, pattern: last.pattern, pattern_label: last.pattern ? patternLabel(last.pattern) : null,
        done: main.of(asU(d, 'done')) ?? 0, planned: main.of(asU(ls, 'planned')) ?? 0,
        confirmed: d.filter((l) => l.origin === 'confirmado').length, from_plan: d.filter((l) => l.origin === 'plan').length,
        sessions: new Set(d.map((l) => l.session_id)).size, last_day: last.day, last: lineSummary(last), last_done: Boolean(last.done),
      };
    }).sort((a, b) => b.planned - a.planned || b.done - a.done || a.name.localeCompare(b.name));
    return [{
      id, label: LABEL[id], metrics,
      lines: { done: done.length, planned: all.length, confirmed: done.filter((l) => l.origin === 'confirmado').length, from_plan: done.filter((l) => l.origin === 'plan').length },
      volume_kg: r1(done.reduce((a, l) => a + l.done!.volume_kg, 0)),
      zones: id === 'resistencia' ? Object.entries(zoneS).map(([z, s]) => ({ zone: Number(z), min: r1(s / 60) })).sort((a, b) => a.zone - b.zone) : null,
      patterns, muscles,
      muscles_suggested: id === 'fuerza' ? done.filter((l) => l.muscles_auto).length : 0,
      exercises,
    }];
  });

  // Sesiones del período.
  const inP = ordered.filter((s) => inRange(s.date, from, to));
  const list: SessionRow[] = inP.map((s) => {
    const ls = inPeriod.filter((l) => l.session_id === s.id && counts(l));
    return {
      id: s.id, date: s.date, title: s.title ?? null, state: sessions.get(s.id)!.state, lines: ls.length,
      confirmed: ls.filter((l) => l.origin === 'confirmado').length, from_plan: ls.filter((l) => l.origin === 'plan').length,
    };
  });
  const doneRows = list.filter((x) => x.state === 'hecha');

  // Conciliación de todo lo realizado en el período.
  const allDone = doneOf(inPeriod, from, cut);
  const part = (ls: LoadLine[]) => ({ lines: ls.length, sets: ls.reduce((a, l) => a + l.done!.sets, 0) });
  const names = (ls: LoadLine[]) => [...new Set(ls.map((l) => l.name))].sort((a, b) => a.localeCompare(b));
  const unc = allDone.filter((l) => !l.excluded && l.cls === 'sin_clasificar');
  const na = allDone.filter((l) => l.excluded === 'no_aplica');
  const reconcile: Load['reconcile'] = {
    ...part(allDone), exercises: allDone.length,
    in_capacities: part(allDone.filter((l) => !l.excluded && l.cls !== 'sin_clasificar')),
    unclassified: { ...part(unc), names: names(unc) },
    not_applicable: { ...part(na), names: names(na) },
    warmup: part(allDone.filter((l) => l.excluded === 'calentamiento')),
  };

  // Registro detallado: por sesión, semana y mes, dentro del período.
  const respOf = (id: string) => sessions.get(id)?.response ?? null;
  const row = (key: string, a: string, b: string): TableRow => {
    const ls = doneOf(live, a, min(b, cut));
    const ses = doneRows.filter((x) => inRange(x.date, a, b));
    const work: Record<string, Work> = { todas: zero() };
    for (const l of ls) {
      addWork(work.todas!, l);
      addWork((work[l.cls] ??= zero()), l);
    }
    const rs = ses.map((x) => respOf(x.id)).filter((r): r is SessionResponse => Boolean(r));
    const withMin = rs.filter((r) => r.duration_min != null);
    const withLoad = rs.filter((r) => r.srpe != null && r.duration_min != null);
    return {
      key, from: a, to: b, days: [...new Set(ses.map((x) => x.date))].sort(), sessions: ses.length, work,
      minutes: withMin.length ? withMin.reduce((x, r) => x + r.duration_min!, 0) : null,
      srpe_load: withLoad.length ? withLoad.reduce((x, r) => x + r.srpe! * r.duration_min!, 0) : null,
    };
  };
  const spans = (start: (d: string) => string, end: (d: string) => string): TableRow[] => {
    const out: TableRow[] = [];
    if (!doneRows.length) return out;
    for (let a = start(doneRows[0]!.date), guard = 0; a <= cut && guard < 400; guard++) {
      const b = end(a);
      const r = row(a, a < from ? from : a, b > to ? to : b);
      if (r.sessions) out.push(r);
      a = addDays(b, 1);
    }
    return out;
  };
  const table: Load['table'] = {
    sessions: doneRows.slice(-80).map((x) => ({ ...row(x.id, x.date, x.date), key: x.id })),
    weeks: spans(weekStart, (a) => addDays(a, 6)),
    months: spans(monthStart, monthEnd),
  };
  // Por sesión, el trabajo es el de esa sesión (puede haber dos el mismo día).
  for (const r of table.sessions) {
    const work: Record<string, Work> = { todas: zero() };
    for (const l of live.filter((x) => x.session_id === r.key && x.done)) { addWork(work.todas!, l); addWork((work[l.cls] ??= zero()), l); }
    const resp = respOf(r.key);
    r.work = work; r.sessions = 1;
    r.minutes = resp?.duration_min ?? null;
    r.srpe_load = resp?.srpe != null && resp?.duration_min != null ? resp.srpe * resp.duration_min : null;
  }

  // Evolución: todo el historial, por semana (últimas 16) y por mes (últimos 12).
  const allLive = lines.filter((l) => counts(l) && l.done && l.day <= today);
  const firstDay = realizedDays[0] ?? today;
  const buckets = (weekly: boolean): Array<{ key: string; from: string; to: string }> => {
    const out: Array<{ key: string; from: string; to: string }> = [];
    let a = weekly ? weekStart(today) : monthStart(today);
    for (let i = 0; i < (weekly ? 16 : 12); i++) {
      const b = weekly ? addDays(a, 6) : monthEnd(a);
      if (b < firstDay) break;
      out.unshift({ key: a, from: a, to: b });
      a = weekly ? addDays(a, -7) : monthStart(addDays(a, -1));
    }
    return out;
  };
  const series = (ls: LoadLine[], m: MetricDef): Pick<EvoMetric, 'weekly' | 'monthly'> => {
    const run = (weekly: boolean): EvoPoint[] => buckets(weekly).map((b) => {
      const inB = ls.filter((l) => inRange(l.day, b.from, b.to));
      const seen = new Map<string, string>();
      for (const l of inB) seen.set(l.session_id, l.day);
      return { ...b, value: inB.length ? m.of(asU(inB, 'done')) : 0, sessions: [...seen.entries()].map(([id, day]) => ({ id, day })).sort((x, y) => x.day.localeCompare(y.day)) };
    });
    return { weekly: run(true), monthly: run(false) };
  };
  const evoOf = (ls: LoadLine[], defs: MetricDef[]): EvoMetric[] => defs.map((m) => ({ id: m.id, label: m.label, unit: m.unit, ...series(ls, m) }));
  const by_capacity: Record<string, EvoMetric[]> = {};
  for (const c of capacities) by_capacity[c.id] = evoOf(allLive.filter((l) => l.cls === c.id), METRICS[c.id]);
  const by_pattern: Record<string, EvoMetric[]> = {};
  for (const p of capacities.find((c) => c.id === 'fuerza')?.patterns ?? []) {
    by_pattern[p.id] = evoOf(allLive.filter((l) => l.cls === 'fuerza' && (l.pattern ?? '') === p.id), [SETS]);
  }
  // Global: sesiones y carga interna (minutos × esfuerzo). La carga interna es de la sesión entera:
  // no se reparte por capacidad ni por patrón.
  const doneSessions = ordered.filter((s) => sessions.get(s.id)!.state === 'hecha' && s.date <= today);
  const globalRun = (weekly: boolean, value: (ss: LoadSession[]) => number | null): EvoPoint[] => buckets(weekly).map((b) => {
    const ss = doneSessions.filter((s) => inRange(s.date, b.from, b.to));
    return { ...b, value: value(ss), sessions: ss.map((s) => ({ id: s.id, day: s.date })) };
  });
  const srpe = (ss: LoadSession[]): number | null => {
    const v = ss.map((s) => respOf(s.id)).filter((r): r is SessionResponse => r?.srpe != null && r.duration_min != null);
    return v.length ? v.reduce((a, r) => a + r.srpe! * r.duration_min!, 0) : null;
  };
  const global: EvoMetric[] = [
    { id: 'sessions', label: 'Sesiones', unit: 'sesiones', weekly: globalRun(true, (ss) => ss.length), monthly: globalRun(false, (ss) => ss.length) },
  ];
  if (input.responses.some((r) => r.srpe != null && r.duration_min != null)) {
    global.push({ id: 'srpe', label: 'Carga interna', unit: 'UA', weekly: globalRun(true, srpe), monthly: globalRun(false, srpe) });
  }

  return {
    today, period,
    sessions: {
      done: doneRows.length,
      with_plan: doneRows.filter((x) => x.from_plan > 0).length,
      with_records: doneRows.filter((x) => x.confirmed > 0).length,
      planned_only: list.filter((x) => x.state === 'futura' || x.state === 'pendiente' || x.state === 'ausente').length,
      annulled: list.filter((x) => x.state === 'anulada').length,
      list,
    },
    capacities, reconcile, table,
    evolution: { global, by_capacity, by_pattern },
    secondary_factor: SECONDARY_FACTOR,
  };
}

export interface LineFilter { capacity?: string; pattern?: string; muscle?: string; exercise?: string; session?: string }

/** Renglones para abrir el detalle: las series de un patrón, un músculo, un ejercicio o una sesión. */
export function loadLines(input: LoadInput, kind: PeriodKind, anchor: string | null, f: LineFilter): { period: Period; lines: LoadLine[]; quality: Record<string, { day: string; score: number; note: string | null }> } {
  const { lines, sessions, ordered } = buildLines(input);
  const first = ordered.find((s) => sessions.get(s.id)!.state === 'hecha')?.date ?? ordered[0]?.date ?? null;
  const period = periodOf(kind, anchor, input.today, first);
  const out = lines.filter((l) => (f.session ? l.session_id === f.session : inRange(l.day, period.from, period.to))
    && (f.session || !l.excluded)
    && (!f.capacity || l.cls === f.capacity)
    && (f.pattern === undefined || (l.pattern ?? '') === f.pattern)
    && (!f.muscle || Boolean(l.muscles?.main.includes(f.muscle) || l.muscles?.secondary.includes(f.muscle)))
    && (!f.exercise || l.exercise_key === f.exercise));
  // Control motor: la última valoración fechada de cada tarea.
  const quality: Record<string, { day: string; score: number; note: string | null }> = {};
  for (const q of input.quality ?? []) {
    if (!out.some((l) => l.exercise_key === q.exercise_key)) continue;
    if (!quality[q.exercise_key] || quality[q.exercise_key]!.day <= q.day) quality[q.exercise_key] = { day: q.day, score: q.score, note: q.note };
  }
  return { period, lines: out, quality };
}
