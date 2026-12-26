/*
 * Hoy del alumno (propuesta 02): una sola acción principal, los hábitos del día,
 * una novedad de su proceso y la próxima clase. Todo sale de datos que ya existen:
 * la rutina asignada, la agenda, Wellness, los informes y los avances.
 *
 * No se infiere nada: si no hay rutina ni clase, no se inventa descanso ni se
 * asignan ejercicios. Los bloques vacíos no se muestran.
 */
import { useEffect, useState } from 'react';
import {
  addDays, CAP_LABEL, cap, capacityMix, checkableItems, clockText, Completion, DAY2, DAY_LONG_MON, EvalAdvance, FeaturedAdvance, firstName, fmtValue,
  localDateOf, longDate, minText, Modalidad, mondayOf, Occurrence, occurrences, planOn, Profile, RoutinePlan, serverNow, Session, shortDate,
  studentApi, timeAgo, timerSeconds, timerState, todayIso, WEEKDAYS, weekdayMon,
} from './data';
import { Icon } from './ui';
import type { DayStatus, WellnessState, Habit, WeekSummary } from './wellness/api';
import { wellnessApi } from './wellness/api';

const MODALITY: Record<Modalidad, string> = { presencial: 'Presencial', virtual_sinc: 'Virtual, en vivo', virtual_asinc: 'A tu ritmo' };

/** "12 h", "18:30 h". */
export const hourLabel = (t: string | null | undefined): string | null => {
  if (!t) return null;
  const [h, m] = t.split(':');
  return m && m !== '00' ? `${Number(h)}:${m} h` : `${Number(h)} h`;
};
/** "Mié 23 · 12 h", "Hoy · 12 h". */
export function classLabel(o: Occurrence, long = false): string {
  const t = todayIso();
  const day = o.date === t ? 'Hoy' : o.date === addDays(t, 1) ? 'Mañana'
    : long ? cap(longDate(o.date).replace(/ de \w+( de \d+)?$/, '')) : `${WEEKDAYS[new Date(`${o.date}T12:00:00`).getDay()]} ${Number(o.date.slice(8))}`;
  const h = hourLabel(o.time);
  return h ? `${day} · ${h}` : day;
}

/** Sesión hecha: la marcó el profe o la terminó el alumno; anuladas y ausencias no cuentan. */
export function isDone(profile: Profile, s: Session): boolean {
  if (profile.void_ids?.includes(s.id)) return false;
  return s.status === 'done' || s.completions.some((c) => c.student_id === profile.student.id && Boolean(c.completed_at));
}

/** Título de una rutina: el que le puso el profe o, si no tiene, lo que más trabaja. */
export function routineTitle(s: Session): string {
  if (s.title?.trim()) return s.title.trim();
  const mix = capacityMix(s.routine).slice(0, 2).map((c) => CAP_LABEL[c.id]);
  if (!mix.length) return 'Tu rutina';
  return mix.length === 1 ? mix[0]! : `${mix[0]} y ${mix[1]!.toLowerCase()}`;
}
export function routineMeta(s: Session, viewer: string): string {
  const blocks = s.routine.blocks.filter((b) => b.kind !== 'notes').length;
  const n = checkableItems(s.routine, viewer).length;
  // La duración estimada sólo se muestra si el profe la cargó.
  const est = s.routine.est_min ? ` · ${s.routine.est_min} min estimados` : '';
  return `${blocks === 1 ? '1 bloque' : `${blocks} bloques`} · ${n === 1 ? '1 ejercicio' : `${n} ejercicios`}${est}`;
}

/** El reloj del entrenamiento: tiempo transcurrido menos las pausas. Se mueve solo mientras corre. */
export function Clock({ completion }: { completion: Completion | undefined }) {
  const [, tick] = useState(0);
  const running = timerState(completion) === 'running';
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  return <>{clockText(timerSeconds(completion, serverNow()).active)}</>;
}
/** La consigna del profe para la sesión: el primer renglón de su nota. */
const cue = (s: Session): string | null => {
  const line = (s.routine.note ?? '').split('\n').map((x) => x.trim()).find(Boolean) ?? '';
  return line && line.length <= 160 ? line : null;
};

export type MainKind = 'routine' | 'after' | 'class' | 'next-routine' | 'next-class' | 'none';
export interface MainState {
  kind: MainKind;
  session?: Session;
  /** La rutina ya tiene ejercicios tildados o notas. */
  started?: boolean;
  /** Práctica que el profe dejó para un día sin clase. */
  homework?: boolean;
  /** La sesión de hoy ya tiene algo anotado. */
  recorded?: boolean;
  occurrence?: Occurrence;
  /** Rutina ya asignada para más adelante (se puede mirar antes). */
  upcoming?: Session;
  /** Otras rutinas de hoy sin terminar: si coinciden dos, se ofrecen las dos. */
  others?: Session[];
  /** Rutinas que ya terminó hoy. */
  doneToday?: Session[];
}

/** Qué ofrece Hoy: las rutinas del día (primero la que está en curso), o lo que sigue. */
export function mainState(profile: Profile, today = todayIso()): MainState {
  const me = profile.student.id;
  const own = (s: Session) => s.completions.find((c) => c.student_id === me);
  const pending = profile.sessions.filter((s) => s.status === 'planned' && !own(s)?.completed_at && !profile.void_ids?.includes(s.id));
  // Un entrenamiento con el reloj andando (o con el resumen sin guardar) va primero, sea del día que sea.
  const active = pending.find((s) => timerState(own(s)) !== 'idle');
  const todays = pending.filter((s) => s.date === today);
  // Una rutina suelta que quedó de días anteriores se sigue ofreciendo; las de la programación semanal, sólo en su día.
  const overdue = pending.filter((s) => s.date < today && !s.plan_id).pop();
  const current = active ?? todays[0] ?? overdue;
  const upcoming = pending.find((s) => s.date > today);
  const schedule = profile.student.schedule;
  const hasSchedule = Boolean(schedule && (schedule.weekly.length || schedule.once.some((o) => o.date >= today)));
  const isClassDay = (d: string) => occurrences(schedule, d, d).length > 0;
  const doneToday = profile.sessions.filter((s) => isDone(profile, s)
    && (s.date === today || (own(s)?.completed_at ? localDateOf(own(s)!.completed_at!) === today : false)));
  if (current) {
    const c = own(current);
    return {
      kind: 'routine', session: current, started: Boolean(c && (c.checks.length || Object.values(c.notes).some((v) => v.trim()))),
      homework: hasSchedule && !isClassDay(current.date), others: todays.filter((s) => s.id !== current.id), doneToday,
    };
  }
  const last = doneToday[doneToday.length - 1];
  if (last) {
    const c = own(last);
    return { kind: 'after', session: last, recorded: Boolean(c?.feeling || c?.comment?.trim() || profile.recorded_ids?.includes(last.id)), doneToday };
  }
  const classToday = profile.next_sessions.find((o) => o.date === today);
  if (classToday) return { kind: 'class', occurrence: classToday, upcoming };
  if (upcoming) return { kind: 'next-routine', session: upcoming, homework: hasSchedule && !isClassDay(upcoming.date) };
  if (profile.next_sessions[0]) return { kind: 'next-class', occurrence: profile.next_sessions[0] };
  return { kind: 'none' };
}

// ── calendario: rutinas y hábitos de cada fecha ─────────────────────────────

export interface DayRoutine { session?: Session; plan?: RoutinePlan; title: string; done: boolean }
/** Las rutinas de una fecha: las sesiones que ya existen y, más adelante, las que salen de la programación semanal. */
export function dayRoutines(profile: Profile, date: string): DayRoutine[] {
  const out: DayRoutine[] = profile.sessions
    .filter((s) => s.date === date && !profile.void_ids?.includes(s.id))
    .map((s) => ({ session: s, title: routineTitle(s), done: isDone(profile, s) }));
  if (date > (profile.plans_through ?? '9999')) {
    for (const p of profile.plans ?? []) if (planOn(p, date)) out.push({ plan: p, title: p.title?.trim() || 'Rutina', done: false });
  }
  return out;
}

export interface DayHabit { habit: Habit; kind: 'fixed' | 'weekly'; status: DayStatus; week: WeekSummary | null }
/** Los hábitos de una fecha. Con días fijos, los que tocan; con meta semanal, cualquier día vale y ninguno es una falta. */
export function dayHabits(well: WellnessState | null, date: string): DayHabit[] {
  if (!well) return [];
  const out: DayHabit[] = [];
  for (const h of well.habits) {
    if (date > well.today) {
      const v = h.current;
      if (h.status === 'active' && date >= h.start_on && (!h.end_on || date <= h.end_on) && v.schedule === 'days' && v.days.includes(weekdayMon(date))) {
        out.push({ habit: h, kind: 'fixed', status: 'future', week: null });
      } else if (h.status === 'active' && v.schedule === 'weekly' && h.week?.days.some((d) => d.date === date)) {
        // Meta semanal: en los días que quedan de esta semana se ve el avance (sin marca: son días libres).
        out.push({ habit: h, kind: 'weekly', status: 'future', week: h.week });
      }
      continue;
    }
    const week = h.weeks.find((w) => w.days.some((d) => d.date === date)) ?? null;
    const d = week?.days.find((x) => x.date === date);
    if (!week || !d || d.status === 'off' || d.status === 'future') continue;
    if (h.status !== 'active' && d.status !== 'done' && d.status !== 'partial') continue;
    out.push({ habit: h, kind: week.schedule === 'weekly' ? 'weekly' : 'fixed', status: d.status, week });
  }
  return out;
}
/** «1 de 3 días», «2 de 5 veces». */
export function weekGoalText(h: Habit, w: WeekSummary | null): { text: string; met: boolean } | null {
  if (!w || w.goal == null) return null;
  const units = w.units ?? 0;
  const unit = h.current.kind === 'frequency' ? (w.goal === 1 ? 'vez' : 'veces') : w.goal === 1 ? 'día' : 'días';
  return { text: `${String(units).replace('.', ',')} de ${w.goal} ${unit}`, met: units >= w.goal };
}

const Tick = () => <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.4 4.8 9 10 3.4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** La semana, con una marca por día: cuadrado si hay rutina, círculo si hay hábito, tilde cuando está hecho. */
function Calendar({ profile, well, week, sel, onSel, onWeek }: {
  profile: Profile; well: WellnessState | null; week: string; sel: string; onSel: (d: string) => void; onWeek: (w: string) => void;
}) {
  const today = todayIso();
  const days = DAY2.map((label, i) => {
    const date = addDays(week, i);
    const routines = dayRoutines(profile, date);
    const habits = dayHabits(well, date).filter((x) => x.kind === 'fixed' || x.status === 'done' || x.status === 'partial');
    return {
      label, date, routines, habits,
      rDone: routines.length > 0 && routines.every((r) => r.done),
      hDone: habits.length > 0 && habits.every((x) => x.status === 'done'),
    };
  });
  const monthOf = (iso: string, short: boolean) => cap(new Date(`${iso}T12:00:00`).toLocaleDateString('es-AR', { month: short ? 'short' : 'long', year: 'numeric' }).replace(' de ', ' ').replace('.', ''));
  const last = addDays(week, 6);
  // Una semana a caballo de dos meses los nombra a los dos.
  const month = week.slice(0, 7) === last.slice(0, 7) ? monthOf(week, false) : `${monthOf(week, true)} – ${monthOf(last, true)}`;
  const any = { r: days.some((d) => d.routines.length), h: days.some((d) => d.habits.length), ok: days.some((d) => d.rDone || d.hDone) };
  return (
    <section className="hy-cal" aria-label="Calendario">
      <div className="hy-cal-h">
        <b>{month}</b>
        <div>
          {(week !== mondayOf(today) || sel !== today) && <button className="hy-cal-now" onClick={() => { onWeek(mondayOf(today)); onSel(today); }}>Hoy</button>}
          <button aria-label="Semana anterior" onClick={() => { onWeek(addDays(week, -7)); onSel(addDays(sel, -7)); }}>‹</button>
          <button aria-label="Semana siguiente" onClick={() => { onWeek(addDays(week, 7)); onSel(addDays(sel, 7)); }}>›</button>
        </div>
      </div>
      <div className="hy-week">
        {days.map((d) => {
          const what = [
            d.routines.length ? (d.rDone ? 'rutina hecha' : d.routines.length > 1 ? `${d.routines.length} rutinas` : 'rutina programada') : null,
            d.habits.length ? (d.hDone ? 'hábitos hechos' : d.habits.length > 1 ? `${d.habits.length} hábitos` : 'un hábito') : null,
          ].filter(Boolean).join(', ');
          return (
            <button key={d.date} className={`${d.date === today ? 'today' : ''}${d.date === sel ? ' sel' : ''}`} aria-pressed={d.date === sel}
              aria-label={`${DAY_LONG_MON[weekdayMon(d.date)]} ${Number(d.date.slice(8))}${d.date === today ? ', hoy' : ''}${what ? `: ${what}` : ''}`} onClick={() => onSel(d.date)}>
              <span>{d.label}</span>
              <i>{Number(d.date.slice(8))}</i>
              <span className="hy-marks" aria-hidden="true">
                {d.routines.length > 0 && (d.rDone ? <u className="r ok"><Tick /></u> : <u className="r" />)}
                {d.habits.length > 0 && (d.hDone ? <u className="h ok"><Tick /></u> : <u className="h" />)}
              </span>
            </button>
          );
        })}
      </div>
      {(any.r || any.h) && (
        <div className="hy-legend">
          {any.r && <span><u className="r" />Rutina</span>}
          {any.h && <span><u className="h" />Hábito</span>}
          {any.ok && <span><u className="ok"><Tick /></u>Hecho</span>}
        </div>
      )}
    </section>
  );
}

/** El texto del avance: de dónde a dónde y cuánto más, sin adornos. */
export function advanceText(f: { unit: string; from: { value: number } | null; to: { value: number | null }; delta: number | null; estimated?: boolean }, source: 'rutina' | 'evaluacion'): { range: string; line: string } {
  const u = (f.unit === 's' || f.unit === 'kg' || f.unit === 'reps' ? f.unit : 'reps') as 's' | 'kg' | 'reps';
  const val = (v: number) => (u === 'reps' ? `${v} ${v === 1 ? 'repetición' : 'repeticiones'}` : fmtValue(v, u));
  const range = f.from && f.to.value != null ? `De ${fmtValue(f.from.value, u)} a ${val(f.to.value)}` : f.to.value != null ? val(f.to.value) : '';
  const d = f.delta ?? 0;
  const more = u === 's' ? (d >= 60 ? fmtValue(d, 's') : `${d} ${d === 1 ? 'segundo' : 'segundos'}`) : u === 'kg' ? `${String(d).replace('.', ',')} kg` : `${d} ${d === 1 ? 'repetición' : 'repeticiones'}`;
  const line = source === 'evaluacion'
    ? (u === 's' ? `Sostuviste ${more} más en tu evaluación.` : u === 'kg' ? `Moviste ${more} más en tu evaluación.` : `Hiciste ${more} más en tu evaluación.`)
    : f.estimated
      ? `${cap(more)} más, según lo indicado en tu rutina.`
      : u === 's' ? `Sostuviste la posición ${more} más.` : u === 'kg' ? `Moviste ${more} más.` : `Hiciste ${more} más.`;
  return { range, line };
}

export interface ProcessNews { title: string; text: string; target: 'proceso' | 'avances' }

/** Una sola novedad: la devolución sin leer o, si no hay, el avance comparable que se destaca. */
export function processNews(profile: Profile, featured: FeaturedAdvance | null, evalAdvances: EvalAdvance[]): ProcessNews | null {
  const unseen = (profile.reports ?? []).find((r) => !r.seen_at);
  if (unseen) return { title: 'Nueva devolución de tu profe', text: `Semanas ${unseen.data.week_from} a ${unseen.data.week_to} · ${shortDate(unseen.published_at.slice(0, 10))}`, target: 'proceso' };
  const ev = evalAdvances.find((a) => a.current);
  if (ev) {
    const t = advanceText({ unit: ev.unit, from: ev.from, to: ev.to, delta: ev.delta }, 'evaluacion');
    return { title: `${ev.name} · ${t.range}`, text: t.line, target: 'avances' };
  }
  if (featured?.kind === 'mejora') {
    const t = advanceText(featured, 'rutina');
    return { title: `${featured.name} · ${t.range}`, text: featured.recent ? t.line : `${t.line.replace(/\.$/, '')} (${shortDate(featured.to.date)}).`, target: 'avances' };
  }
  return null;
}

export function TodayHome({ profile, well, onWell, coachName, featured, evalAdvances, starting, onOpenRoutine, onStart, onPreviewPlan, onRecord, onProgress, onWellness, toast }: {
  profile: Profile;
  well: WellnessState | null; onWell: (s: WellnessState) => void;
  coachName: string | null;
  featured: FeaturedAdvance | null; evalAdvances: EvalAdvance[];
  /** Sesión que se está iniciando (el botón queda esperando: dos toques no crean dos inicios). */
  starting: string | null;
  /** Abrir la rutina: vista previa si no empezó; la rutina en curso si ya empezó. */
  onOpenRoutine: (s: Session) => void;
  /** «Comenzar entrenamiento»: arranca el reloj y abre la rutina. */
  onStart: (s: Session) => void;
  /** Mirar la rutina de una fecha que todavía no tiene su sesión. */
  onPreviewPlan: (p: RoutinePlan, date: string) => void;
  /** «Ver registro»: lo anotado de la sesión. */
  onRecord: (s: Session) => void;
  onProgress: (section: 'proceso' | 'avances') => void;
  onWellness: () => void;
  toast: (m: string) => void;
}) {
  const viewer = firstName(profile.student.name);
  const today = todayIso();
  const me = profile.student.id;
  const own = (x: Session) => x.completions.find((c) => c.student_id === me);
  const main = mainState(profile, today);
  const coach = coachName ? firstName(coachName) : 'Tu profe';
  const news = processNews(profile, featured, evalAdvances);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [sel, setSel] = useState(today);
  const [week, setWeek] = useState(() => mondayOf(today));

  // Devolución del profe sobre una rutina terminada: a la vista hasta que la lee (después queda en su Historial).
  const [fbRead, setFbRead] = useState<Set<string>>(() => new Set());
  const fb = [...profile.sessions].reverse().find((x) => own(x)?.coach_feedback && !own(x)?.feedback_seen_at && !fbRead.has(x.id));
  const fbC = fb ? own(fb) : undefined;
  const feedback = fb && fbC ? (
    <section className="hy-fb" aria-label="Devolución de tu profe">
      <div className="hy-k"><span>Devolución de {coach === 'Tu profe' ? 'tu profe' : coach}</span><span>{fbC.coach_feedback_at ? timeAgo(fbC.coach_feedback_at) : ''}</span></div>
      <p>{fbC.coach_feedback}</p>
      <small>Sobre {fb.title ?? 'tu rutina'} · {cap(longDate(fb.date)).replace(/ de \d{4}$/, '')}</small>
      <button onClick={() => { setFbRead((r) => new Set(r).add(fb.id)); studentApi.feedbackSeen(fb.id).catch(() => undefined); }}>Listo, la leí</button>
    </section>
  ) : null;

  const toggle = async (h: Habit, date: string, done: boolean) => {
    if (!well || busy[h.id]) return;
    setBusy((b) => ({ ...b, [h.id]: true }));
    try {
      onWell(done ? await wellnessApi.unlog(h.id, date) : await wellnessApi.log(h.id, date, { state: 'done' }));
    } catch { toast('No se pudo guardar. Probá de nuevo.'); }
    finally { setBusy((b) => ({ ...b, [h.id]: false })); }
  };

  // Hay un entrenamiento abierto (reloj andando, en pausa o con el resumen sin guardar): no se empieza otro a la vez.
  const activeId = profile.sessions.find((x) => x.status === 'planned' && !own(x)?.completed_at && timerState(own(x)) !== 'idle')?.id ?? null;
  const counts = (x: Session) => {
    const total = checkableItems(x.routine, viewer).length;
    return { total, done: Math.min(own(x)?.checks.length ?? 0, total) };
  };

  /** Tarjeta de una rutina sin terminar: comenzar, volver a la rutina o guardar el resumen. */
  const routineCard = (x: Session, first: boolean) => {
    const c = own(x);
    const st = timerState(c);
    const { total, done } = counts(x);
    const homework = Boolean(main.homework);
    const blocked = activeId != null && activeId !== x.id;
    const state = st === 'running' ? 'En entrenamiento' : st === 'paused' ? 'En pausa' : st === 'stopped' ? 'Sin guardar'
      : done > 0 ? `En curso · ${done} de ${total}` : x.date < today ? `Para el ${longDate(x.date).replace(/ de \w+( de \d+)?$/, '')}` : homework ? 'Día sin clase' : 'Rutina asignada';
    return (
      <section className="hy-main" aria-label="Tu práctica" key={x.id}>
        <div className="hy-k"><span>Tu práctica</span><span>{state}</span></div>
        <h2>{routineTitle(x)}</h2>
        {st === 'idle' ? (
          <>
            <p className="hy-meta">{homework ? 'Práctica para casa · ' : ''}{routineMeta(x, viewer)}</p>
            {cue(x) ? <p className="hy-cue">{cue(x)}</p> : homework && first ? <p className="hy-cue">{coach} te dejó una práctica para hacer en casa.</p> : null}
            {blocked ? <p className="hy-cue">Terminá primero el entrenamiento que tenés abierto.</p> : (
              <button className="hy-go" disabled={starting != null} onClick={() => onStart(x)}>
                {starting === x.id ? 'Empezando…' : done > 0 ? 'Continuar entrenamiento' : 'Comenzar entrenamiento'}
              </button>
            )}
            <button className="hy-2nd" onClick={() => onOpenRoutine(x)}>Ver rutina</button>
          </>
        ) : st === 'stopped' ? (
          <>
            <p className="hy-meta">{minText(Math.round(timerSeconds(c, serverNow()).active / 60))} sin pausas · {done} de {total} ejercicios</p>
            <p className="hy-cue">Te falta guardar el entrenamiento.</p>
            <button className="hy-go" onClick={() => onOpenRoutine(x)}>Ver resumen y guardar</button>
          </>
        ) : (
          <>
            <p className="hy-clock" aria-label="Tiempo de entrenamiento"><Clock completion={c} /></p>
            <p className="hy-meta">{done} de {total} ejercicios</p>
            <button className="hy-go" onClick={() => onOpenRoutine(x)}>Volver a la rutina</button>
          </>
        )}
      </section>
    );
  };
  /** Tarjeta de una sesión ya hecha hoy. */
  const doneCard = (x: Session) => {
    const c = own(x);
    const { total, done } = counts(x);
    const min = profile.minutes?.[x.id];
    const incomplete = Boolean(c?.completed_at) && total > 0 && done < total;
    const meta = [min ? `${minText(min)} sin pausas` : null, c?.completed_at && total ? `${done} de ${total} ejercicios` : null].filter(Boolean).join(' · ');
    return (
      <section className="hy-main done" aria-label="Tu práctica" key={x.id}>
        <div className="hy-k"><span>Tu práctica</span><span>{incomplete ? 'Incompleta' : 'Completada'}</span></div>
        <h2>{routineTitle(x)}</h2>
        <p className="hy-meta">{meta || cap(longDate(x.date).replace(/ de \w+( de \d+)?$/, ''))}</p>
        <button className="hy-link" onClick={() => onRecord(x)}>Ver registro</button>
      </section>
    );
  };

  const s = main.session;
  const mod = profile.modality ? MODALITY[profile.modality] : null;
  const cards: JSX.Element[] = [];
  if (main.kind === 'routine' && s) {
    cards.push(routineCard(s, true));
    for (const o of main.others ?? []) cards.push(routineCard(o, false));
    for (const d of main.doneToday ?? []) cards.push(doneCard(d));
  } else if (main.kind === 'after') {
    for (const d of main.doneToday ?? []) cards.push(doneCard(d));
  } else if (main.kind === 'class' && main.occurrence) {
    const o = main.occurrence;
    cards.push(
      <section className="hy-main" aria-label="Tu práctica" key="class">
        <div className="hy-k"><span>Tu práctica</span><span>Clase de hoy</span></div>
        <h2>{hourLabel(o.time) ? `Hoy a las ${hourLabel(o.time)}` : 'Hoy tenés clase'}</h2>
        {(mod || o.note) && <p className="hy-meta">{[mod, o.note].filter(Boolean).join(' · ')}</p>}
        {main.upcoming && (
          <button className="hy-go" onClick={() => onOpenRoutine(main.upcoming!)}>Ver rutina del {longDate(main.upcoming.date).replace(/ de \w+( de \d+)?$/, '')} <span aria-hidden="true">→</span></button>
        )}
      </section>,
    );
  } else if (main.kind === 'next-routine' && s) {
    cards.push(
      <section className="hy-main" aria-label="Tu práctica" key="next">
        <div className="hy-k"><span>Tu práctica</span><span>Para el {longDate(s.date).replace(/ de \w+( de \d+)?$/, '')}</span></div>
        <h2>{routineTitle(s)}</h2>
        <p className="hy-meta">{main.homework ? 'Práctica para casa · ' : ''}{routineMeta(s, viewer)}</p>
        {cue(s) && <p className="hy-cue">{cue(s)}</p>}
        <button className="hy-go" onClick={() => onOpenRoutine(s)}>{main.homework ? 'Ver práctica' : 'Ver rutina'} <span aria-hidden="true">→</span></button>
      </section>,
    );
  } else if (main.kind === 'next-class' && main.occurrence) {
    const o = main.occurrence;
    cards.push(
      <section className="hy-main" aria-label="Tu práctica" key="nclass">
        <div className="hy-k"><span>Tu práctica</span><span>Próxima clase</span></div>
        <h2>{classLabel(o, true)}</h2>
        {(mod || o.note) && <p className="hy-meta">{[mod, o.note].filter(Boolean).join(' · ')}</p>}
      </section>,
    );
  }

  // Próxima clase, si no está ya dicha arriba.
  const shown = main.occurrence;
  const next = main.kind === 'next-class' ? undefined
    : profile.next_sessions.find((o) => !(shown && o.date === shown.date && o.time === shown.time) && !(main.kind === 'after' && o.date === today));

  const habits = dayHabits(well, today).filter((x) => x.habit.status === 'active');
  const nDone = habits.filter((x) => x.status === 'done').length;
  const nothing = !cards.length && !habits.length && !news && !next;
  // Recién llega: todavía no tiene ninguna sesión ni rutina asignada.
  const fresh = profile.sessions.length === 0 && !(profile.plans?.length);

  // Después de guardar: lo previsto y lo hecho, sin pausas.
  const last = main.kind === 'after' ? main.session : undefined;
  const lastMin = last ? profile.minutes?.[last.id] : undefined;

  const calendar = <Calendar profile={profile} well={well} week={week} sel={sel} onSel={setSel} onWeek={setWeek} />;

  if (sel !== today) {
    const routines = dayRoutines(profile, sel);
    const hs = dayHabits(well, sel);
    const past = sel < today;
    return (
      <div className="hy">
        {feedback}
        {calendar}
        <section className="hy-day" aria-label={longDate(sel)}>
          <div className="hy-day-k">{cap(longDate(sel).replace(/ de \d{4}$/, ''))}</div>
          {routines.map((r, i) => {
            const x = r.session;
            const open = x && !r.done && x.status === 'planned';
            return (
              <div className="hy-drow" key={x?.id ?? `p${i}`}>
                <div>
                  <small>Rutina{r.done ? ' · completada' : past ? ' · sin hacer' : ''}</small>
                  <b>{r.title}</b>
                  {x && profile.minutes?.[x.id] ? <span>{minText(profile.minutes[x.id]!)} sin pausas</span> : null}
                </div>
                {x && r.done ? <button onClick={() => onRecord(x)}>Ver registro</button>
                  : x && open ? <button onClick={() => onOpenRoutine(x)}>Ver rutina</button>
                  : r.plan ? <button onClick={() => onPreviewPlan(r.plan!, sel)}>Ver rutina</button> : null}
              </div>
            );
          })}
          {hs.map(({ habit: h, kind, status, week: w }) => {
            const on = status === 'done';
            const goal = kind === 'weekly' ? weekGoalText(h, w) : null;
            return (
              <div className="hy-drow" key={h.id}>
                <div>
                  <small>{kind === 'weekly' ? (goal ? (goal.met ? 'Meta cumplida' : `Meta semanal · ${goal.text}`) : 'Meta semanal') : 'Hábito del día'}</small>
                  <b>{h.name}</b>
                </div>
                {status === 'future' ? <em>{kind === 'weekly' ? (goal?.met ? '' : 'Esta semana') : 'Programado'}</em>
                  : h.status !== 'active' ? <em>{on ? 'Hecho' : ''}</em>
                  : <button className={on ? 'on' : undefined} disabled={busy[h.id]} aria-pressed={on} onClick={() => toggle(h, sel, on)}>{on ? 'Hecho ✓' : kind === 'weekly' ? 'Registrar' : 'Marcar hecho'}</button>}
              </div>
            );
          })}
          {!routines.length && !hs.length && <p className="hy-day-empty">No hay nada programado para este día.</p>}
        </section>
      </div>
    );
  }

  return (
    <div className="hy">
      {feedback}
      {calendar}
      {cards}
      {nothing && (
        fresh ? (
          <section className="hy-empty" data-testid="hoy-preparando">
            <b><i>Estamos preparando tu planificación.</i></b>
            <p>Tu programa de entrenamiento se encuentra en preparación. Pronto vas a poder acceder a tus primeras actividades.</p>
          </section>
        ) : (
          <section className="hy-empty">
            <b>Hoy no tenés actividades programadas</b>
            <p>Cuando {coach === 'Tu profe' ? 'tu profe' : coach} te deje una rutina o agende una clase, aparece acá.</p>
          </section>
        )
      )}
      {habits.length > 0 && (
        <section className="hy-card" aria-label="Tus hábitos">
          <button className="hy-h" onClick={onWellness} aria-label={`Tus hábitos: ${nDone} de ${habits.length}. Abrir Wellness`}>
            <b>Tus hábitos</b><span>{nDone} de {habits.length}</span>
          </button>
          {habits.map(({ habit: h, kind, status, week: w }) => {
            const on = status === 'done';
            const goal = kind === 'weekly' ? weekGoalText(h, w) : null;
            return (
              <button key={h.id} className={`hy-hab${on ? ' on' : ''}`} role="checkbox" aria-checked={on} disabled={busy[h.id]} onClick={() => toggle(h, today, on)}>
                <i aria-hidden="true">{on && Icon.check}</i>
                <span>{h.name}{goal && <small className={goal.met ? 'met' : undefined}>{goal.met ? 'Meta cumplida' : `Meta semanal · ${goal.text}`}</small>}</span>
              </button>
            );
          })}
        </section>
      )}
      {last && lastMin ? (
        <section className="hy-card hy-time" aria-label="Tu proceso">
          <div className="hy-h"><b>Tu proceso</b></div>
          {last.routine.est_min ? <div className="hy-trow"><span>Tiempo previsto</span><b>{minText(last.routine.est_min)}</b></div> : null}
          <div className="hy-trow"><span>Tiempo sin pausas</span><b>{minText(lastMin)}</b></div>
        </section>
      ) : null}
      {news && (
        <button className="hy-proc" onClick={() => onProgress(news.target)}>
          <span className="hy-pk">{last && lastMin ? 'Novedad' : 'Tu proceso'} <span aria-hidden="true">›</span></span>
          <b>{news.title}</b>
          <span>{news.text}</span>
        </button>
      )}
      {next && (
        <div className="hy-next"><span>Próxima clase</span><b>{classLabel(next)}</b></div>
      )}
    </div>
  );
}
