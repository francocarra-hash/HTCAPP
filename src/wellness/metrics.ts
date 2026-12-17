/**
 * Cuentas de Wellness (PRD §05 y §09). Todo se calcula por hábito y por semana; no hay
 * puntaje global.
 *
 *   Días fijos:   adherencia confirmada = completos / oportunidades transcurridas
 *                 cobertura             = con respuesta / oportunidades transcurridas
 *                 Un día sin registro es «sin dato», nunca «no realizado».
 *   Cuota semanal: avance = unidades válidas / meta, con tope en 100 % y el exceso aparte.
 *                 No se inventan días obligatorios.
 *
 * Un día futuro, uno no programado o uno en pausa no es una oportunidad.
 */
import { Habit, HabitError, HabitLog, HabitVersion, LogState, ScheduleKind } from './model';

export const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** 0 = lunes … 6 = domingo. */
export const weekdayMon = (iso: string): number => (new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7;
export const weekStart = (iso: string): string => addDays(iso, -weekdayMon(iso));

export function versionAt(h: Habit, date: string): HabitVersion {
  let v = h.versions[0]!;
  for (const x of h.versions) if (x.from <= date) v = x;
  return v;
}
export const currentVersion = (h: Habit): HabitVersion => h.versions[h.versions.length - 1]!;

const LIVE = new Set(['active', 'paused', 'integrated', 'archived']);
/** El hábito existía y no estaba en pausa ese día. */
export function inLife(h: Habit, date: string): boolean {
  if (!LIVE.has(h.status)) return false;
  if (date < h.start_on || (h.end_on && date > h.end_on)) return false;
  return !h.pauses.some((p) => date >= p.from && (p.to == null || date <= p.to));
}
/** Con días fijos, ¿ese día tocaba? (Con cuota semanal cualquier día en vida sirve, ninguno es obligatorio.) */
export function isScheduled(h: Habit, date: string): boolean {
  if (!inLife(h, date)) return false;
  const v = versionAt(h, date);
  return v.schedule === 'weekly' || v.days.includes(weekdayMon(date));
}

// ── registro de un día ──────────────────────────────────────────────────────

export interface LogRequest { state?: 'done' | 'missed'; value?: number; add?: number; minimum?: boolean }

/** Qué queda guardado a partir de lo que mandó el alumno, según el tipo de hábito. */
export function resolveLog(v: HabitVersion, input: LogRequest, prev?: HabitLog): { value: number | null; state: LogState; minimum: boolean } {
  if (v.kind === 'binary') {
    if (input.minimum) return { value: null, state: 'partial', minimum: true };
    if (!input.state) throw new HabitError('Falta decir si lo hiciste o no.');
    return { value: null, state: input.state, minimum: false };
  }
  if (input.state === 'missed') return { value: 0, state: 'missed', minimum: false };
  // En frecuencia con meta semanal no hay meta por día: un día con al menos un evento cuenta.
  const dayTarget = v.kind === 'frequency' && v.schedule === 'weekly' ? 1 : v.target ?? 1;
  let value = input.add != null ? (prev?.value ?? 0) + input.add : input.value;
  if (value == null && input.state === 'done') value = dayTarget;
  if (value == null) {
    if (input.minimum) return { value: null, state: 'partial', minimum: true };
    throw new HabitError('Falta el valor.');
  }
  if (v.kind === 'frequency' && !Number.isInteger(value)) throw new HabitError('Las veces se cuentan en números enteros.');
  value = Math.round(value * 100) / 100;
  const state: LogState = value >= dayTarget ? 'done' : value > 0 ? 'partial' : 'missed';
  return { value, state, minimum: Boolean(input.minimum) && state === 'partial' };
}

// ── semana ──────────────────────────────────────────────────────────────────

export type DayStatus = 'done' | 'partial' | 'missed' | 'pending' | 'open' | 'off' | 'future';
export interface DayView {
  date: string;
  /** pending: tocaba y no hay dato · open: cuota semanal, día disponible sin registro · off: no programado, en pausa o fuera de fechas. */
  status: DayStatus;
  value: number | null;
  minimum: boolean;
  /** Registro en un día que no estaba programado: se muestra, no entra en la adherencia. */
  extra: boolean;
}
export interface WeekSummary {
  week: string;
  /** La semana ya terminó. Las reglas de decisión sólo miran semanas cerradas. */
  closed: boolean;
  /** El hábito estuvo vigente los siete días (sin pausa ni alta a mitad de semana). */
  full: boolean;
  schedule: ScheduleKind;
  days: DayView[];
  scheduled: number;
  done: number;
  partial: number;
  missed: number;
  no_data: number;
  /** % de oportunidades transcurridas completadas (días fijos) o avance sobre la cuota (semanal). null = sin oportunidades. */
  adherence: number | null;
  /** % de oportunidades transcurridas con respuesta. Sólo con días fijos. */
  coverage: number | null;
  goal: number | null;
  units: number | null;
  excess: number;
  extra: number;
}

const pct = (a: number, b: number): number => Math.round((a / b) * 100);

export function weekSummary(h: Habit, logs: Map<string, HabitLog>, week: string, today: string): WeekSummary {
  const end = addDays(week, 6);
  const ref = versionAt(h, end < today ? end : today);
  const fixed = ref.schedule === 'days';
  const days: DayView[] = [];
  let scheduled = 0, done = 0, partial = 0, missed = 0, extra = 0, units = 0, alive = 0;
  for (let i = 0; i < 7; i++) {
    const date = addDays(week, i);
    const log = logs.get(date);
    const live = inLife(h, date);
    if (live) alive++;
    if (date > today) { days.push({ date, status: 'future', value: null, minimum: false, extra: false }); continue; }
    const v = versionAt(h, date);
    const due = live && (fixed ? (v.schedule === 'days' ? v.days : ref.days).includes(weekdayMon(date)) : true);
    if (log && live) {
      if (fixed && !due) { if (log.state === 'done') extra++; } else if (log.state === 'done') done++; else if (log.state === 'partial') partial++; else missed++;
      if (!fixed) units += ref.kind === 'frequency' ? log.value ?? 0 : log.state === 'done' ? 1 : 0;
      days.push({ date, status: log.state, value: log.value, minimum: log.minimum, extra: fixed && !due });
    } else {
      days.push({ date, status: !due ? 'off' : fixed ? 'pending' : 'open', value: null, minimum: false, extra: false });
    }
    if (fixed && due) scheduled++;
  }
  const base = { week, closed: end < today, full: alive === 7, schedule: ref.schedule, days, extra };
  if (fixed) {
    const answered = done + partial + missed;
    return {
      ...base, scheduled, done, partial, missed, no_data: scheduled - answered,
      adherence: scheduled ? pct(done, scheduled) : null, coverage: scheduled ? pct(answered, scheduled) : null,
      goal: null, units: null, excess: 0,
    };
  }
  const goal = ref.kind === 'frequency' ? ref.target : ref.quota;
  const has = alive > 0 && goal != null && goal > 0;
  return {
    ...base, scheduled: 0, done, partial, missed, no_data: 0,
    adherence: has ? Math.min(100, pct(units, goal!)) : null, coverage: null,
    goal: has ? goal : null, units: has ? units : null, excess: has ? Math.max(0, Math.round((units - goal!) * 100) / 100) : 0,
  };
}

/** Las últimas `count` semanas (la más vieja primero), desde que existe el hábito. */
export function recentWeeks(h: Habit, logs: Map<string, HabitLog>, today: string, count = 8): WeekSummary[] {
  const out: WeekSummary[] = [];
  const first = weekStart(h.start_on);
  for (let w = weekStart(today), i = 0; i < count && w >= first; w = addDays(w, -7), i++) out.unshift(weekSummary(h, logs, w, today));
  return out;
}

// ── reglas de decisión (sugerencias; nunca un cambio automático) ────────────

/** «PRD: pendiente» — hipótesis de conducta estable: 4 semanas cerradas y completas seguidas con 80 % o más. */
export const STABLE_WEEKS = 4;
export function isStable(weeks: WeekSummary[]): boolean {
  const closed = weeks.filter((w) => w.closed && w.full && w.adherence != null);
  if (closed.length < STABLE_WEEKS) return false;
  return closed.slice(-STABLE_WEEKS).every((w) => (w.adherence ?? 0) >= 80);
}

export type SuggestionCode = 'registro' | 'integrar' | 'proposito' | 'barreras' | 'ajustar' | 'mantener' | 'mantener_progresion';
export interface Suggestion { code: SuggestionCode; text: string }
const TEXT: Record<SuggestionCode, string> = {
  registro: 'Pocos días con registro: consultar si registrar le resulta difícil. No alcanza para hablar de adherencia real.',
  integrar: 'Conducta estable y autónoma: proponer integrarlo y confirmar con el alumno.',
  proposito: 'Lo percibe poco útil: revisar el propósito, aunque el cumplimiento sea alto.',
  barreras: 'Adherencia baja con registro suficiente: explorar barreras (capacidad, oportunidad, motivación) y simplificar o cambiar la señal.',
  ajustar: 'Adherencia intermedia: mantener o ajustar según la dificultad y la utilidad que reporta.',
  mantener: 'Va bien: mantener.',
  mantener_progresion: 'Va bien y le resulta fácil: mantener; progresar sólo si el alumno lo quiere.',
};

/**
 * Sugerencias para una semana cerrada (umbrales iniciales del PRD §09, a calibrar con uso real).
 * Dificultad y utilidad sin respuesta son «desconocido»: no disparan ninguna regla.
 */
export function suggest(w: WeekSummary, rating: { difficulty: number | null; utility: number | null } | undefined, stable: boolean): Suggestion[] {
  if (!w.closed || w.adherence == null) return [];
  const out: SuggestionCode[] = [];
  const lowCoverage = w.coverage != null && w.coverage < 70;
  if (lowCoverage) out.push('registro');
  if (stable) out.push('integrar');
  if (rating?.utility != null && rating.utility <= 2) out.push('proposito');
  if (!lowCoverage && !stable) {
    if (w.adherence < 60) out.push('barreras');
    else if (w.adherence < 80) out.push('ajustar');
    else out.push(rating?.difficulty != null && rating.difficulty <= 2 ? 'mantener_progresion' : 'mantener');
  }
  return out.map((code) => ({ code, text: TEXT[code] }));
}
