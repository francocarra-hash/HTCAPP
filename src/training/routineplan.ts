/**
 * Asignación semanal de rutinas. El profe elige qué días de la semana hace la
 * rutina cada alumno; la app agenda una sesión asignada por fecha.
 *
 * Las sesiones se generan de a poco (hoy y las dos semanas que siguen) y nunca
 * se repiten: hay una sola por programación y fecha. Lo que ya pasó o ya tiene
 * algo anotado no se toca al cambiar los días ni al dar de baja.
 */
import type { Completion, RoutinePlan, StoredSession, TrainingRepository } from './repository';

/** Cuántos días por delante se generan las sesiones. */
export const PLAN_AHEAD_DAYS = 13;

export const addDaysIso = (iso: string, n: number): string => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** 0 = lunes … 6 = domingo. */
export const weekdayMon = (iso: string): number => (new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7;

/** Fechas que le tocan a una programación entre dos días (inclusive). */
export function planDates(p: Pick<RoutinePlan, 'weekdays' | 'start_on' | 'end_on'>, from: string, to: string): string[] {
  const out: string[] = [];
  const first = from > p.start_on ? from : p.start_on;
  const last = p.end_on && p.end_on < to ? p.end_on : to;
  for (let d = first; d <= last; d = addDaysIso(d, 1)) if (p.weekdays.includes(weekdayMon(d))) out.push(d);
  return out;
}

/** La sesión todavía es sólo la que generó la programación: nadie la empezó ni anotó nada. */
function untouched(s: StoredSession, completions: Completion[], recorded: Set<string>): boolean {
  if (s.status !== 'planned' || recorded.has(s.id)) return false;
  return !completions.some((c) => c.session_id === s.id
    && (c.started_at || c.completed_at || c.checks.length || Object.values(c.notes).some((v) => v.trim())));
}

async function context(repo: TrainingRepository, plan: RoutinePlan) {
  const sessions = (await repo.listSessions(plan.student_id)).filter((s) => s.plan_id === plan.id);
  const completions = await repo.listCompletions({ sessionIds: sessions.map((s) => s.id) });
  const recorded = new Set([
    ...(await repo.listExecutions({ studentId: plan.student_id })).map((e) => e.session_id),
    ...(await repo.listResponses({ studentId: plan.student_id })).map((r) => r.session_id),
  ]);
  return { sessions, completions, recorded };
}

/** Genera las sesiones que faltan hasta dos semanas por delante. Se puede llamar las veces que haga falta. */
export async function syncPlans(repo: TrainingRepository, today: string, studentId?: string): Promise<void> {
  const horizon = addDaysIso(today, PLAN_AHEAD_DAYS);
  for (const p of await repo.listRoutinePlans({ studentId, active: true })) {
    if (p.synced_to && p.synced_to >= horizon) continue;
    const from = p.synced_to ? addDaysIso(p.synced_to, 1) : p.start_on;
    const dates = planDates(p, from, horizon);
    if (dates.length) await repo.createPlanSessions(p, dates);
    await repo.updateRoutinePlan(p.id, { synced_to: horizon });
  }
}

/**
 * Cambian los días o las fechas: de hoy en adelante se quitan las sesiones que ya
 * no corresponden (si nadie las empezó) y se agregan las que faltan. El historial queda igual.
 */
export async function reschedulePlan(
  repo: TrainingRepository, plan: RoutinePlan, patch: Partial<Pick<RoutinePlan, 'weekdays' | 'start_on' | 'end_on'>>, today: string,
): Promise<RoutinePlan> {
  const next = (await repo.updateRoutinePlan(plan.id, patch))!;
  const { sessions, completions, recorded } = await context(repo, next);
  const horizon = addDaysIso(today, PLAN_AHEAD_DAYS);
  const wanted = new Set(planDates(next, today, horizon));
  // Las que el alumno ya hizo en otro día no se vuelven a agendar en su fecha original.
  for (const s of sessions) if (s.moved_from) wanted.delete(s.moved_from);
  for (const s of sessions) {
    if (s.date < today || wanted.has(s.date)) continue;
    if (untouched(s, completions, recorded)) await repo.deleteSession(s.id);
  }
  if (wanted.size) await repo.createPlanSessions(next, [...wanted]);
  return (await repo.updateRoutinePlan(next.id, { synced_to: horizon }))!;
}

/** Baja: se deja de repetir. Lo hecho queda; lo que estaba agendado de hoy en adelante y sin empezar, se quita. */
export async function endPlan(repo: TrainingRepository, plan: RoutinePlan, today: string): Promise<RoutinePlan> {
  const { sessions, completions, recorded } = await context(repo, plan);
  for (const s of sessions) {
    if (s.date >= today && untouched(s, completions, recorded)) await repo.deleteSession(s.id);
  }
  return (await repo.updateRoutinePlan(plan.id, { ended_at: new Date().toISOString() }))!;
}
