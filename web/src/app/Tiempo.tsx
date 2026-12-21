/*
 * Tiempo de entrenamiento: lo que midió el cronómetro, sin pausas. Totales de la
 * semana y del mes, promedio por sesión, previsto contra hecho, frecuencia,
 * horario habitual e historial. Las sesiones sin guardar no entran.
 * Lo usan Progreso del alumno (Constancia) y la ficha del profe.
 */
import { useEffect, useState } from 'react';
import { cap, coachApi, minText, shortDate, studentApi, TimeStats, WEEKDAYS } from './data';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const n = (v: number, one: string, many: string) => `${String(v).replace('.', ',')} ${v === 1 ? one : many}`;
const day = (d: string) => `${WEEKDAYS[new Date(`${d}T12:00:00`).getDay()]} ${shortDate(d)}`;

export function TimeStatsView({ stats: t, coach }: { stats: TimeStats; coach?: boolean }) {
  const month = cap(MONTHS[Number(t.today.slice(5, 7)) - 1]!);
  if (!t.history.length) {
    return <p className="pg-p">{coach ? 'Todavía no guardó entrenamientos con tiempo.' : 'Cuando guardes un entrenamiento con el reloj, acá vas a ver tus tiempos.'}</p>;
  }
  const partial = (b: { sessions: number; with_time: number }) => (b.with_time < b.sessions ? ` · ${b.with_time} de ${b.sessions} con tiempo` : '');
  return (
    <div className="tst">
      <div className="tst-grid">
        <div><b>{minText(t.week.minutes)}</b><span>Esta semana · {n(t.week.sessions, 'sesión', 'sesiones')}{partial(t.week)}</span></div>
        <div><b>{minText(t.month.minutes)}</b><span>{month} · {n(t.month.sessions, 'sesión', 'sesiones')}{partial(t.month)}</span></div>
        <div><b>{t.avg_min != null ? minText(t.avg_min) : '—'}</b><span>Promedio por sesión</span></div>
        <div><b>{String(t.per_week).replace('.', ',')}</b><span>Sesiones por semana (últimas 4)</span></div>
      </div>
      {t.compare && (
        <p className="pg-p">
          Previsto <b>{minText(t.compare.planned)}</b> · hecho <b>{minText(t.compare.done)}</b>
          {' '}en {n(t.compare.sessions, 'sesión', 'sesiones')} con duración estimada (últimos 28 días).
        </p>
      )}
      {t.usual_start && (
        <p className="pg-p">{coach ? 'Suele empezar' : 'Solés empezar'} cerca de las <b>{t.usual_start.hour} h</b> ({t.usual_start.sessions} de {n(t.usual_start.of, 'sesión', 'sesiones')} con reloj).</p>
      )}
      <details className="tst-hist">
        <summary>Historial de tiempos</summary>
        {t.history.map((h) => (
          <div key={h.session_id} className="tst-row">
            <div>
              <b>{cap(day(h.date))}{h.title ? ` · ${h.title}` : ''}</b>
              <span>
                {h.start && h.end ? `${h.start} a ${h.end}` : 'Tiempo anotado a mano'}
                {h.pause_min ? ` · ${minText(h.pause_min)} de pausa` : ''}{h.est_min ? ` · previsto ${minText(h.est_min)}` : ''}{h.incomplete ? ' · incompleta' : ''}
              </span>
            </div>
            <em>{minText(h.minutes)}</em>
          </div>
        ))}
      </details>
      <p className="pg-p muted">Tiempo sin pausas. Los entrenamientos sin guardar no cuentan.</p>
    </div>
  );
}

/** Carga los tiempos del alumno que mira (o, para el profe, los de `studentId`). */
export function TimeStatsBlock({ studentId, version }: { studentId?: string; version?: unknown }) {
  const [stats, setStats] = useState<TimeStats | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    (studentId ? coachApi.studentTime(studentId) : studentApi.time())
      .then((r) => { if (live) { setStats(r); setErr(false); } }).catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [studentId, version]);
  if (err) return <p className="pg-p">No se pudieron cargar los tiempos.</p>;
  if (!stats) return null;
  return <TimeStatsView stats={stats} coach={Boolean(studentId)} />;
}
