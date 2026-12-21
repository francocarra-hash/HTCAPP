/**
 * Cronómetro del entrenamiento. Se guarda el inicio, el fin y cada intervalo de
 * pausa; el reloj es siempre una cuenta: tiempo transcurrido menos las pausas.
 * Así, cerrar la app o bloquear el celular no pierde nada.
 */
export interface Pause { from: string; to: string | null }
export interface TimerFields { started_at: string | null; ended_at: string | null; pauses: Pause[] }
export type TimerAction = 'start' | 'pause' | 'resume' | 'stop' | 'reopen';
export type TimerState = 'idle' | 'running' | 'paused' | 'stopped';

const ms = (iso: string): number => new Date(iso).getTime();

export function timerState(t: TimerFields): TimerState {
  if (!t.started_at) return 'idle';
  if (t.ended_at) return 'stopped';
  return t.pauses.some((p) => p.to == null) ? 'paused' : 'running';
}

/** Segundos: total (inicio → fin o ahora), en pausa y sin pausas. Las pausas se recortan al tramo de la sesión. */
export function timerTotals(t: TimerFields, now: string): { total_s: number; pause_s: number; active_s: number } {
  if (!t.started_at) return { total_s: 0, pause_s: 0, active_s: 0 };
  const start = ms(t.started_at);
  const end = Math.max(start, ms(t.ended_at ?? now));
  let paused = 0;
  let cursor = start;
  for (const p of [...t.pauses].sort((a, b) => ms(a.from) - ms(b.from))) {
    const from = Math.max(cursor, Math.min(end, ms(p.from)));
    const to = Math.max(from, Math.min(end, p.to == null ? end : ms(p.to)));
    paused += to - from;
    cursor = to;
  }
  const total = end - start;
  return { total_s: Math.round(total / 1000), pause_s: Math.round(paused / 1000), active_s: Math.round((total - paused) / 1000) };
}

/** Minutos para mostrar y guardar: total, sin pausas y, como diferencia, las pausas (para que siempre cierren). */
export function timerMinutes(t: TimerFields, now: string): { total: number; active: number; pauses: number } {
  const s = timerTotals(t, now);
  const total = Math.round(s.total_s / 60);
  const active = Math.min(total, Math.round(s.active_s / 60));
  return { total, active, pauses: total - active };
}

/**
 * Aplica una acción. Repetirla no cambia nada (dos toques en «Comenzar» son un solo inicio).
 * «stop» es provisional: frena el reloj para mostrar el resumen; «reopen» vuelve a la rutina
 * tal como estaba (en pausa si lo estaba) y el rato del resumen no cuenta como entrenamiento.
 */
export function applyTimer(t: TimerFields, action: TimerAction, now: string): TimerFields {
  const state = timerState(t);
  const pauses = t.pauses.map((p) => ({ ...p }));
  switch (action) {
    case 'start':
      return state === 'idle' ? { started_at: now, ended_at: null, pauses: [] } : t;
    case 'pause':
      return state === 'running' ? { ...t, pauses: [...pauses, { from: now, to: null }] } : t;
    case 'resume':
      return state === 'paused' ? { ...t, pauses: pauses.map((p) => (p.to == null ? { ...p, to: now } : p)) } : t;
    case 'stop':
      return state === 'running' || state === 'paused' ? { ...t, ended_at: now } : t;
    case 'reopen': {
      if (state !== 'stopped') return t;
      // Estaba en pausa al finalizar: sigue en pausa. Si corría, el rato del resumen queda como pausa.
      if (pauses.some((p) => p.to == null)) return { ...t, ended_at: null, pauses };
      return { ...t, ended_at: null, pauses: [...pauses, { from: t.ended_at!, to: now }] };
    }
  }
}

/** Hora de fin corregida por el alumno: nunca antes del inicio ni después de ahora. */
export function clampEnd(t: TimerFields, end: string, now: string): string {
  if (!t.started_at) return end;
  const v = Math.min(ms(now), Math.max(ms(t.started_at), ms(end)));
  return new Date(v).toISOString();
}
