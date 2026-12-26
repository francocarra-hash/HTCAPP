/*
 * Hoy del alumno: el saludo, la semana, el bloque principal con lo que toca hoy, los hábitos
 * del día, un dato de su proceso y la próxima clase. Todo sale de datos que ya existen: la
 * rutina asignada, la agenda, Wellness, los informes y los avances.
 *
 * No se inventa nada: un día sin práctica es «descanso» sólo si hay una práctica asignada más
 * adelante; si todavía no hay planificación, se dice eso. Las secciones sin datos no se muestran.
 * El aspecto (identidad nueva) está en identidad.css.
 */
import { ReactNode, useEffect, useState } from 'react';
import {
  addDays, CAP_LABEL, cap, capacityMix, checkableItems, clockText, Completion, DAY2, DAY_LONG_MON, EvalAdvance, FeaturedAdvance, firstName, fmtValue,
  localDateOf, longDate, minText, Modalidad, mondayOf, Occurrence, occurrences, planOn, Profile, Routine, RoutinePlan, serverNow, Session, shortDate,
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
export function routineMetaOf(routine: Routine, viewer: string): string {
  const blocks = routine.blocks.filter((b) => b.kind !== 'notes').length;
  const n = checkableItems(routine, viewer).length;
  // La duración estimada sólo se muestra si el profe la cargó.
  const est = routine.est_min ? ` · ${routine.est_min} min` : '';
  return `${blocks === 1 ? '1 bloque' : `${blocks} bloques`} · ${n === 1 ? '1 ejercicio' : `${n} ejercicios`}${est}`;
}
export const routineMeta = (s: Session, viewer: string): string => routineMetaOf(s.routine, viewer);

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

const Tick = () => <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.4 4.8 9 10 3.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const Arrow = () => <svg className="au-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h15.5M13.5 6l6 6-6 6" /></svg>;
const ArrowUp = () => <svg className="au-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" /></svg>;

/**
 * Líneas curvas finas, de adorno, sobre el lado derecho del bloque principal: el recorrido de un
 * movimiento. Son estáticas y no llevan información.
 */
const FLOW = Array.from({ length: 13 }, (_, i) => {
  const a = 96 + i * 27;
  return `M ${a + 70} -14 C ${a - 84 + i * 5} ${72 + i * 4}, ${a + 132 - i * 9} ${188 - i * 3}, ${a - 22 + i * 2} 334`;
});
function Flow() {
  return (
    <svg className="au-flow" viewBox="0 0 440 320" preserveAspectRatio="xMaxYMid slice" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
      {FLOW.map((d, i) => <path key={i} d={d} vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

/** Título editorial: si el nombre une dos ideas («Fuerza y estabilidad», «Fuerza A · Tren inferior»), la segunda va en cursiva. */
export function editorial(title: string): ReactNode {
  const m = title.match(/^(.+?\s(?:·|—|–|-|:)\s)(\S.*)$/) ?? title.match(/^(.+?\s(?:y|e|&|\+)\s)(\S.*)$/i);
  return m ? <>{m[1]}<em>{m[2]}</em></> : title;
}

/** «miércoles 30» (sin mes ni año). */
const dayText = (iso: string): string => longDate(iso).replace(/ de \w+( de \d+)?$/, '');
/** «Lunes 28 de diciembre». */
const dateText = (iso: string): string => cap(longDate(iso).replace(/ de \d{4}$/, ''));

/** La próxima fecha con una rutina asignada: la sesión ya creada o lo que marca la programación semanal. */
export function nextPractice(profile: Profile, today = todayIso()): { date: string; routine: DayRoutine } | null {
  for (let i = 1; i <= 28; i++) {
    const date = addDays(today, i);
    const routine = dayRoutines(profile, date).find((r) => !r.done);
    if (routine) return { date, routine };
  }
  return null;
}

/** La semana: siete días a lo ancho, el elegido dentro de un círculo y una marca por día con actividad. */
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
    <section className="hoy-cal" aria-label="Calendario">
      <div className="hoy-cal-h">
        <b>{month}</b>
        <div>
          {(week !== mondayOf(today) || sel !== today) && <button className="now" onClick={() => { onWeek(mondayOf(today)); onSel(today); }}>Hoy</button>}
          <button aria-label="Semana anterior" onClick={() => { onWeek(addDays(week, -7)); onSel(addDays(sel, -7)); }}>{Icon.back}</button>
          <button className="fwd" aria-label="Semana siguiente" onClick={() => { onWeek(addDays(week, 7)); onSel(addDays(sel, 7)); }}>{Icon.back}</button>
        </div>
      </div>
      <div className="hoy-week">
        {days.map((d) => {
          const what = [
            d.routines.length ? (d.rDone ? 'rutina hecha' : d.routines.length > 1 ? `${d.routines.length} rutinas` : 'rutina programada') : null,
            d.habits.length ? (d.hDone ? 'hábitos hechos' : d.habits.length > 1 ? `${d.habits.length} hábitos` : 'un hábito') : null,
          ].filter(Boolean).join(', ');
          return (
            <button key={d.date} className={`${d.date === today ? 'today' : ''}${d.date === sel ? ' sel' : ''}`} aria-pressed={d.date === sel}
              aria-label={`${DAY_LONG_MON[weekdayMon(d.date)]} ${Number(d.date.slice(8))}${d.date === today ? ', hoy' : ''}${what ? `: ${what}` : ''}`} onClick={() => onSel(d.date)}>
              <span>{d.label.charAt(0)}</span>
              <i>{Number(d.date.slice(8))}</i>
              <span className="hoy-marks" aria-hidden="true">
                {d.routines.length > 0 && (d.rDone ? <u className="r ok"><Tick /></u> : <u className="r" />)}
                {d.habits.length > 0 && (d.hDone ? <u className="h ok"><Tick /></u> : <u className="h" />)}
              </span>
            </button>
          );
        })}
      </div>
      {(any.r || any.h) && (
        <div className="hoy-legend">
          {any.r && <span><u className="r" />Rutina</span>}
          {any.h && <span><u className="h" />Hábito</span>}
          {any.ok && <span><u className="ok"><Tick /></u>Hecho</span>}
        </div>
      )}
    </section>
  );
}

/** El texto del avance: de dónde a dónde y cuánto más, sin adornos. */
export function advanceText(f: { unit: string; from: { value: number } | null; to: { value: number | null }; delta: number | null; estimated?: boolean }, source: 'rutina' | 'evaluacion'): { range: string; line: string; more: string } {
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
  return { range, line, more };
}

export interface ProcessNews { head: string; detail: string; target: 'proceso' | 'avances' | 'constancia' }

/**
 * Un solo dato del proceso, siempre real: la devolución sin leer; si no, el avance comparable
 * que se destaca (evaluación o rutina); si no, las prácticas hechas este mes. Sin datos, nada.
 */
export function processNews(profile: Profile, featured: FeaturedAdvance | null, evalAdvances: EvalAdvance[]): ProcessNews | null {
  const unseen = (profile.reports ?? []).find((r) => !r.seen_at);
  if (unseen) return { head: 'Nueva devolución de tu profe.', detail: `Semanas ${unseen.data.week_from} a ${unseen.data.week_to} · ${shortDate(unseen.published_at.slice(0, 10))}`, target: 'proceso' };
  const ev = evalAdvances.find((a) => a.current);
  if (ev) {
    const t = advanceText({ unit: ev.unit, from: ev.from, to: ev.to, delta: ev.delta }, 'evaluacion');
    return { head: `${cap(t.more)} más.`, detail: `${ev.name} · ${t.range}, en tu evaluación.`, target: 'avances' };
  }
  if (featured?.kind === 'mejora') {
    const t = advanceText(featured, 'rutina');
    const how = featured.estimated ? ', según lo indicado en tu rutina' : '';
    return { head: `${cap(t.more)} más.`, detail: `${featured.name} · ${t.range}${how}${featured.recent ? '' : ` (${shortDate(featured.to.date)})`}.`, target: 'avances' };
  }
  const st = profile.progress.stats;
  if (st.this_month > 0) {
    // El detalle sólo si agrega algo al número del mes.
    const detail = [
      st.sessions > st.this_month ? `${st.sessions} en total desde que empezaste` : null,
      st.streak_weeks >= 2 ? `${st.streak_weeks} semanas seguidas` : null,
    ].filter(Boolean).join(' · ');
    return { head: `${st.this_month} ${st.this_month === 1 ? 'práctica' : 'prácticas'} este mes.`, detail: detail ? `${detail}.` : '', target: 'constancia' };
  }
  return null;
}

export function TodayHome({ profile, well, onWell, coachName, featured, evalAdvances, starting, onOpenRoutine, onStart, onPreviewPlan, onRecord, onProgress, onWellness, onClass, toast }: {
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
  /** «Ver resumen»: lo anotado de la sesión. */
  onRecord: (s: Session) => void;
  onProgress: (section: ProcessNews['target']) => void;
  onWellness: () => void;
  /** «Ver detalles» de una clase de la agenda. */
  onClass: (o: Occurrence) => void;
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
    <section className="hoy-fb" aria-label="Devolución de tu profe">
      <p className="au-kicker"><span>Devolución de {coach === 'Tu profe' ? 'tu profe' : coach}</span>{fbC.coach_feedback_at ? <span>{timeAgo(fbC.coach_feedback_at)}</span> : null}</p>
      <p className="hoy-fb-t">{fbC.coach_feedback}</p>
      <small>Sobre {fb.title ?? 'tu rutina'} · {dateText(fb.date)}</small>
      <button className="au-link" onClick={() => { setFbRead((r) => new Set(r).add(fb.id)); studentApi.feedbackSeen(fb.id).catch(() => undefined); }}>Listo, la leí</button>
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

  /** Encabezado de un bloque: la etiqueta y, si suma, el estado a la derecha. */
  const head = (label: string, state?: string | null) => (
    <div className="au-block-k"><span>{label}</span>{state ? <span>{state}</span> : null}</div>
  );

  /** Bloque de una rutina sin terminar: comenzar, continuar o guardar el resumen. */
  const routineCard = (x: Session, first: boolean) => {
    const c = own(x);
    const st = timerState(c);
    const { total, done } = counts(x);
    const homework = Boolean(main.homework);
    const blocked = activeId != null && activeId !== x.id;
    const state = st === 'running' ? 'En entrenamiento' : st === 'paused' ? 'En pausa' : st === 'stopped' ? 'Sin guardar'
      : done > 0 ? `En curso · ${done} de ${total}` : x.date < today ? `Para el ${dayText(x.date)}` : homework ? 'Día sin clase' : null;
    return (
      <section className={`au-block${first ? '' : ' compact'}`} aria-label="Tu práctica" data-testid="hoy-practica" key={x.id}>
        {first && <Flow />}
        {head(x.date === today ? 'Tu práctica de hoy' : 'Tu práctica', state)}
        <h2 className="au-block-t">{editorial(routineTitle(x))}</h2>
        {st === 'idle' ? (
          <>
            <p className="au-meta">{homework ? 'Práctica para casa · ' : ''}{routineMeta(x, viewer)}</p>
            {cue(x) ? <p className="au-cue">{cue(x)}</p> : homework && first ? <p className="au-cue">{coach} te dejó una práctica para hacer en casa.</p> : null}
            {blocked ? <p className="au-cue">Terminá primero el entrenamiento que tenés abierto.</p> : (
              <button className="au-btn" disabled={starting != null} onClick={() => onStart(x)}>
                {starting === x.id ? 'Empezando…' : done > 0 ? 'Continuar entrenamiento' : 'Comenzar entrenamiento'}<Arrow />
              </button>
            )}
            <button className="au-link" onClick={() => onOpenRoutine(x)}>Ver rutina</button>
          </>
        ) : st === 'stopped' ? (
          <>
            <p className="au-meta">{minText(Math.round(timerSeconds(c, serverNow()).active / 60))} sin pausas · {done} de {total} ejercicios</p>
            <p className="au-cue">Te falta guardar el entrenamiento.</p>
            <button className="au-btn" onClick={() => onOpenRoutine(x)}>Ver resumen y guardar<Arrow /></button>
          </>
        ) : (
          <>
            <p className="au-clock" aria-label="Tiempo de entrenamiento"><Clock completion={c} /></p>
            <p className="au-meta">{done} de {total} ejercicios</p>
            <button className="au-btn" onClick={() => onOpenRoutine(x)}>Continuar entrenamiento<Arrow /></button>
          </>
        )}
      </section>
    );
  };
  /** Bloque de una sesión ya hecha: duración real, ejercicios y el resumen. */
  const doneCard = (x: Session) => {
    const c = own(x);
    const { total, done } = counts(x);
    const min = profile.minutes?.[x.id];
    const incomplete = Boolean(c?.completed_at) && total > 0 && done < total;
    const meta = [min ? `${minText(min)} sin pausas` : null, c?.completed_at && total ? `${done} de ${total} ejercicios` : null].filter(Boolean).join(' · ');
    return (
      <section className="au-block calm" aria-label="Tu práctica" data-testid="hoy-hecha" key={x.id}>
        {head(incomplete ? 'Práctica incompleta' : 'Práctica completada')}
        <h2 className="au-block-t">{editorial(routineTitle(x))}</h2>
        <p className="au-cue">{incomplete ? 'Entrenamiento guardado.' : 'Entrenamiento finalizado.'}</p>
        <p className="au-meta">{meta || dateText(x.date)}{min && x.routine.est_min ? ` · previsto: ${minText(x.routine.est_min)}` : ''}</p>
        <button className="au-btn" onClick={() => onRecord(x)}>Ver resumen<Arrow /></button>
      </section>
    );
  };

  const s = main.session;
  const mod = profile.modality ? MODALITY[profile.modality] : null;
  // Recién llega: todavía no tiene ninguna sesión ni rutina asignada.
  const fresh = profile.sessions.length === 0 && !(profile.plans?.length);
  // Hoy no hay práctica ni clase, pero la planificación sigue: es un día de descanso.
  const resting = main.kind === 'next-routine' || main.kind === 'next-class' || main.kind === 'none';
  const coming = !resting ? null
    : nextPractice(profile, today) ?? (main.kind === 'next-routine' && s ? { date: s.date, routine: { session: s, title: routineTitle(s), done: false } } : null);

  const cards: JSX.Element[] = [];
  if (main.kind === 'routine' && s) {
    cards.push(routineCard(s, true));
    for (const o of main.others ?? []) cards.push(routineCard(o, false));
    for (const d of main.doneToday ?? []) cards.push(doneCard(d));
  } else if (main.kind === 'after') {
    for (const d of main.doneToday ?? []) cards.push(doneCard(d));
  } else if (main.kind === 'class' && main.occurrence) {
    const o = main.occurrence;
    const h = hourLabel(o.time);
    cards.push(
      <section className="au-block" aria-label="Tu clase" data-testid="hoy-clase" key="class">
        <Flow />
        {head('Tu clase de hoy', mod)}
        <h2 className="au-block-t">{h ? <>Hoy a las <em>{h}</em></> : <>Hoy tenés <em>clase</em></>}</h2>
        {o.note && <p className="au-cue">{o.note}</p>}
        <button className="au-btn" onClick={() => onClass(o)}>Ver detalles<Arrow /></button>
        {main.upcoming && <button className="au-link" onClick={() => onOpenRoutine(main.upcoming!)}>Ver rutina del {dayText(main.upcoming.date)}</button>}
      </section>,
    );
  } else if (coming) {
    const when = coming.date === addDays(today, 1) ? 'mañana' : `el ${dayText(coming.date)}`;
    cards.push(
      <section className="au-block calm" aria-label="Día de descanso" data-testid="hoy-descanso" key="rest">
        {head('Hoy')}
        <h2 className="au-block-t">Día de <em>descanso</em></h2>
        <p className="au-meta">Tu próxima práctica es {when}: {coming.routine.title}.{coming.routine.session && activeId == null ? ' Si querés, la podés hacer hoy.' : ''}</p>
        <button className="au-btn" onClick={() => { setWeek(mondayOf(coming.date)); setSel(coming.date); }}>Ver actividades disponibles<Arrow /></button>
        {coming.routine.session && activeId == null && <button className="au-link" data-testid="hoy-adelantar" onClick={() => onOpenRoutine(coming.routine.session!)}>Hacerla hoy</button>}
      </section>,
    );
  } else if (main.kind === 'next-class' && main.occurrence) {
    const o = main.occurrence;
    cards.push(
      <section className="au-block calm" aria-label="Próxima clase" data-testid="hoy-proxima" key="nclass">
        {head('Próxima clase', mod)}
        <h2 className="au-block-t">{classLabel(o, true)}</h2>
        {o.note && <p className="au-cue">{o.note}</p>}
        <button className="au-btn" onClick={() => onClass(o)}>Ver detalles<Arrow /></button>
      </section>,
    );
  } else if (fresh) {
    cards.push(
      <section className="au-block calm" data-testid="hoy-preparando" key="prep">
        {head('Tu práctica')}
        <h2 className="au-block-t">Tu planificación está <em>en preparación.</em></h2>
        <p className="au-meta">Pronto vas a poder acceder a tus próximas actividades.</p>
      </section>,
    );
  } else {
    cards.push(
      <section className="au-block calm" data-testid="hoy-sin-actividades" key="none">
        {head('Hoy')}
        <h2 className="au-block-t">No tenés actividades <em>programadas.</em></h2>
        <p className="au-meta">Cuando {coach === 'Tu profe' ? 'tu profe' : coach} te deje una rutina o agende una clase, aparece acá.</p>
      </section>,
    );
  }

  // Próxima clase, si no está ya dicha en el bloque principal.
  const shown = main.kind === 'class' || (main.kind === 'next-class' && !coming) ? main.occurrence : undefined;
  const next = profile.next_sessions.find((o) => !(shown && o.date === shown.date && o.time === shown.time) && !(main.kind === 'after' && o.date === today));

  /** Las rutinas de otro día: lo que se hizo, lo que quedó sin hacer o lo que viene. */
  const dayCards = (): JSX.Element[] => {
    const past = sel < today;
    const out = dayRoutines(profile, sel).map((r, i) => {
      const x = r.session;
      const open = Boolean(x && !r.done && x.status === 'planned');
      const min = x ? profile.minutes?.[x.id] : undefined;
      const meta = r.done ? (min ? `${minText(min)} sin pausas` : null) : x ? routineMeta(x, viewer) : r.plan ? routineMetaOf(r.plan.routine, viewer) : null;
      // Una rutina asignada se puede hacer cualquier día: desde acá se abre y se empieza.
      const st = x ? timerState(own(x)) : 'idle';
      const blocked = activeId != null && activeId !== x?.id;
      return (
        <section className={`au-block${r.done || past ? ' calm' : ''}${i ? ' compact' : ''}`} aria-label="Práctica" data-testid="hoy-dia" key={x?.id ?? `p${i}`}>
          {!r.done && !past && !i && <Flow />}
          {head(r.done ? 'Práctica completada' : past ? 'Práctica sin hacer' : 'Práctica programada', open && !blocked ? 'Podés hacerla hoy' : null)}
          <h2 className="au-block-t">{editorial(r.title)}</h2>
          {meta && <p className="au-meta">{meta}</p>}
          {!r.done && !past && x && cue(x) ? <p className="au-cue">{cue(x)}</p> : null}
          {x && r.done ? <button className="au-btn" onClick={() => onRecord(x)}>Ver resumen<Arrow /></button>
            : x && open ? <button className="au-btn" onClick={() => onOpenRoutine(x)}>{st !== 'idle' ? 'Continuar entrenamiento' : blocked ? 'Ver rutina' : 'Hacerla hoy'}<Arrow /></button>
            : r.plan ? <button className="au-btn" onClick={() => onPreviewPlan(r.plan!, sel)}>Ver planificación<Arrow /></button> : null}
        </section>
      );
    });
    if (!out.length) {
      out.push(
        <section className="au-block calm" data-testid="hoy-dia-libre" key="free">
          {head(past ? 'Sin registro' : 'Sin práctica')}
          <h2 className="au-block-t">No hay nada <em>programado</em> para este día.</h2>
        </section>,
      );
    }
    return out;
  };

  // Hábitos del día elegido. En el de hoy, sólo los vigentes; en otro, también lo que quedó registrado.
  const habits = dayHabits(well, sel).filter((x) => sel !== today || x.habit.status === 'active');
  const nDone = habits.filter((x) => x.status === 'done').length;
  const habitRow = ({ habit: h, kind, status, week: w }: DayHabit) => {
    const on = status === 'done';
    const goal = kind === 'weekly' ? weekGoalText(h, w) : null;
    const note = [
      goal ? (goal.met ? 'Meta cumplida' : `Meta semanal · ${goal.text}`) : kind === 'weekly' ? 'Meta semanal' : null,
      status !== 'future' ? null : kind === 'weekly' ? (goal?.met ? null : 'Esta semana') : 'Programado',
    ].filter(Boolean).join(' · ');
    const inner = (
      <>
        <i aria-hidden="true">{on && Icon.check}</i>
        <span>{h.name}{note && <small className={goal?.met ? 'met' : undefined}>{note}</small>}</span>
      </>
    );
    // Los días que todavía no llegaron y los hábitos ya cerrados se muestran, pero no se tildan.
    return status === 'future' || h.status !== 'active'
      ? <div key={h.id} className={`hoy-hab still${on ? ' on' : ''}`}>{inner}</div>
      : <button key={h.id} className={`hoy-hab${on ? ' on' : ''}`} role="checkbox" aria-checked={on} disabled={busy[h.id]} onClick={() => toggle(h, sel, on)}>{inner}</button>;
  };

  const side = habits.length > 0 || news || next;
  return (
    <div className="hoy" data-testid="hoy">
      <header className="au-head">
        <p className="au-kicker">{dateText(today)}</p>
        <h1 className="au-title">Hola, <em>{viewer}.</em></h1>
      </header>
      <div className={`hoy-grid${side ? '' : ' solo'}`}>
        <div className="hoy-main">
          {feedback}
          <Calendar profile={profile} well={well} week={week} sel={sel} onSel={setSel} onWeek={setWeek} />
          <div className="hoy-day" key={sel}>
            {sel !== today && <p className="au-kicker hoy-day-k">{dateText(sel)}</p>}
            {sel === today ? cards : dayCards()}
          </div>
        </div>
        {side && (
          <aside className="hoy-side" aria-label="Tu día y tu proceso">
            {habits.length > 0 && (
              <section className="hoy-habits" aria-label="Tus hábitos" key={sel}>
                <button className="au-sec-h" onClick={onWellness} aria-label={`Tus hábitos${sel <= today ? `: ${nDone} de ${habits.length}` : ''}. Abrir Wellness`}>
                  <b>Tus hábitos</b>{sel <= today && <span>{nDone} de {habits.length}</span>}
                </button>
                {habits.map(habitRow)}
              </section>
            )}
            {news && (
              <button className="au-proc" data-testid="hoy-proceso" onClick={() => onProgress(news.target)}>
                <span className="au-kicker"><span>Tu proceso</span><ArrowUp /></span>
                <b>{news.head}</b>
                {news.detail && <span>{news.detail}</span>}
              </button>
            )}
            {next && (
              <button className="au-row" data-testid="hoy-proxima-clase" onClick={() => onClass(next)}>
                <span>{shown && main.kind === 'next-class' ? 'La siguiente' : 'Próxima clase'}</span><b>{classLabel(next, true)}<Arrow /></b>
              </button>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
