/**
 * Tiempo de entrenamiento: totales de la semana y del mes, promedio por sesión,
 * comparación con lo previsto, frecuencia, horarios e historial.
 *
 * Cuenta el tiempo sin pausas de las sesiones guardadas. Una sesión en curso o
 * con el resumen sin guardar es un borrador y no entra.
 */
import { addDaysIso, weekdayMon } from './routineplan';
import { timerMinutes } from './timer';

export interface TimeSession {
  id: string; date: string; title: string | null;
  /** Hecha (por el profe o terminada por el alumno) y no anulada. */
  done: boolean;
  /** Minutos sin pausas guardados (duración de la sesión). */
  minutes: number | null;
  /** Duración que previó el profe. */
  est_min: number | null;
  started_at: string | null; ended_at: string | null; pauses: Array<{ from: string; to: string | null }>;
  /** Ejercicios tildados sobre el total; null si no se sabe. */
  checks: number | null; total: number | null;
}
export interface TimeBucket { from: string; to: string; sessions: number; with_time: number; minutes: number }
export interface TimeEntry {
  session_id: string; date: string; title: string | null; start: string | null; end: string | null;
  minutes: number; total_min: number | null; pause_min: number | null; est_min: number | null; incomplete: boolean;
}
export interface TimeStats {
  today: string;
  week: TimeBucket; month: TimeBucket;
  /** Promedio por sesión, de las que tienen tiempo en los últimos 28 días. */
  avg_min: number | null;
  /** Lo previsto y lo hecho, sólo de las sesiones que tienen las dos cosas (últimos 28 días). */
  compare: { sessions: number; planned: number; done: number } | null;
  /** Sesiones por semana, en las últimas 4 semanas. */
  per_week: number;
  /** A qué hora suele empezar (de las sesiones con reloj). */
  usual_start: { hour: number; sessions: number; of: number } | null;
  history: TimeEntry[];
}

export function buildTimeStats(sessions: TimeSession[], today: string, clock: (iso: string) => string): TimeStats {
  const done = sessions.filter((s) => s.done && s.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  const timed = done.filter((s) => s.minutes != null && s.minutes > 0);
  const bucket = (from: string, to: string): TimeBucket => {
    const all = done.filter((s) => s.date >= from && s.date <= to);
    const t = all.filter((s) => s.minutes != null && s.minutes > 0);
    return { from, to, sessions: all.length, with_time: t.length, minutes: t.reduce((a, s) => a + s.minutes!, 0) };
  };
  const monday = addDaysIso(today, -weekdayMon(today));
  const since = addDaysIso(today, -27);
  const recent = timed.filter((s) => s.date >= since);
  const paired = recent.filter((s) => s.est_min != null);
  const entry = (s: TimeSession): TimeEntry => {
    const clocked = Boolean(s.started_at && s.ended_at);
    const m = clocked ? timerMinutes({ started_at: s.started_at, ended_at: s.ended_at, pauses: s.pauses }, s.ended_at!) : null;
    return {
      session_id: s.id, date: s.date, title: s.title, start: s.started_at ? clock(s.started_at) : null, end: clocked ? clock(s.ended_at!) : null,
      minutes: s.minutes!, total_min: m?.total ?? null, pause_min: m?.pauses ?? null, est_min: s.est_min,
      incomplete: s.checks != null && s.total != null && s.total > 0 && s.checks < s.total,
    };
  };
  // Horario habitual: la hora de inicio que más se repite entre las sesiones con reloj.
  const starts = timed.filter((s) => s.started_at && s.date >= addDaysIso(today, -55)).map((s) => Number(clock(s.started_at!).slice(0, 2)));
  const byHour = new Map<number, number>();
  for (const h of starts) byHour.set(h, (byHour.get(h) ?? 0) + 1);
  const top = [...byHour.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return {
    today,
    week: bucket(monday, addDaysIso(monday, 6)),
    month: bucket(`${today.slice(0, 8)}01`, today),
    avg_min: recent.length ? Math.round(recent.reduce((a, s) => a + s.minutes!, 0) / recent.length) : null,
    compare: paired.length ? { sessions: paired.length, planned: paired.reduce((a, s) => a + s.est_min!, 0), done: paired.reduce((a, s) => a + s.minutes!, 0) } : null,
    per_week: Math.round((done.filter((s) => s.date >= since).length / 4) * 10) / 10,
    usual_start: top && starts.length >= 2 ? { hour: top[0], sessions: top[1], of: starts.length } : null,
    history: timed.slice(-12).reverse().map(entry),
  };
}
