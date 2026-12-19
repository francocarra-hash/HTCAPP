/*
 * Hoy del alumno (propuesta 02): una sola acción principal, los hábitos del día,
 * una novedad de su proceso y la próxima clase. Todo sale de datos que ya existen:
 * la rutina asignada, la agenda, Wellness, los informes y los avances.
 *
 * No se infiere nada: si no hay rutina ni clase, no se inventa descanso ni se
 * asignan ejercicios. Los bloques vacíos no se muestran.
 */
import { useState } from 'react';
import {
  addDays, CAP_LABEL, cap, capacityMix, checkableItems, EvalAdvance, FeaturedAdvance, firstName, fmtValue, localDateOf, longDate,
  Modalidad, Occurrence, occurrences, Profile, Session, shortDate, todayIso, WEEKDAYS,
} from './data';
import { Icon } from './ui';
import type { WellnessState, Habit } from './wellness/api';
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
  return `${blocks === 1 ? '1 bloque' : `${blocks} bloques`} · ${n === 1 ? '1 ejercicio' : `${n} ejercicios`}`;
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
}

/** Qué ofrece la tarjeta principal. Una sola acción, según lo que hay cargado. */
export function mainState(profile: Profile, today = todayIso()): MainState {
  const me = profile.student.id;
  const own = (s: Session) => s.completions.find((c) => c.student_id === me);
  const pending = profile.sessions.filter((s) => s.status === 'planned' && !own(s)?.completed_at && !profile.void_ids?.includes(s.id));
  const current = pending.filter((s) => s.date <= today).pop();
  const upcoming = pending.find((s) => s.date > today);
  const schedule = profile.student.schedule;
  const hasSchedule = Boolean(schedule && (schedule.weekly.length || schedule.once.some((o) => o.date >= today)));
  const isClassDay = (d: string) => occurrences(schedule, d, d).length > 0;
  if (current) {
    const c = own(current);
    return {
      kind: 'routine', session: current, started: Boolean(c && (c.checks.length || Object.values(c.notes).some((v) => v.trim()))),
      homework: hasSchedule && !isClassDay(current.date),
    };
  }
  const doneToday = profile.sessions.filter((s) => isDone(profile, s)
    && (s.date === today || (own(s)?.completed_at ? localDateOf(own(s)!.completed_at!) === today : false))).pop();
  if (doneToday) {
    const c = own(doneToday);
    return { kind: 'after', session: doneToday, recorded: Boolean(c?.feeling || c?.comment?.trim() || profile.recorded_ids?.includes(doneToday.id)) };
  }
  const classToday = profile.next_sessions.find((o) => o.date === today);
  if (classToday) return { kind: 'class', occurrence: classToday, upcoming };
  if (upcoming) return { kind: 'next-routine', session: upcoming, homework: hasSchedule && !isClassDay(upcoming.date) };
  if (profile.next_sessions[0]) return { kind: 'next-class', occurrence: profile.next_sessions[0] };
  return { kind: 'none' };
}

const DAY_LETTER = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

/** La semana en curso: hoy resaltado y un punto en los días con sesión hecha. */
function WeekRow({ profile }: { profile: Profile }) {
  const today = todayIso();
  const monday = addDays(today, -((new Date(`${today}T12:00:00`).getDay() + 6) % 7));
  const trained = new Set(profile.sessions.filter((s) => isDone(profile, s)).map((s) => s.date));
  const days = DAY_LETTER.map((letter, i) => {
    const date = addDays(monday, i);
    return { letter, date, done: trained.has(date), today: date === today };
  });
  const n = days.filter((d) => d.done).length;
  return (
    <div className="hy-week" role="img" aria-label={`Tu semana: ${n === 0 ? 'todavía sin sesiones' : n === 1 ? '1 sesión hecha' : `${n} sesiones hechas`}`}>
      {days.map((d) => (
        <div key={d.date} className={`${d.today ? 'today' : ''}${d.done ? ' done' : ''}`}>
          <span>{d.letter}</span>
          <i>{Number(d.date.slice(8))}</i>
          <u aria-hidden="true" />
        </div>
      ))}
    </div>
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

export function TodayHome({ profile, well, onWell, coachName, featured, evalAdvances, onOpenRoutine, onRecord, onSeeSession, onProgress, onWellness, toast }: {
  profile: Profile;
  well: WellnessState | null; onWell: (s: WellnessState) => void;
  coachName: string | null;
  featured: FeaturedAdvance | null; evalAdvances: EvalAdvance[];
  onOpenRoutine: (s: Session) => void;
  onRecord: (s: Session) => void;
  onSeeSession: (s: Session) => void;
  onProgress: (section: 'proceso' | 'avances') => void;
  onWellness: () => void;
  toast: (m: string) => void;
}) {
  const viewer = firstName(profile.student.name);
  const today = todayIso();
  const main = mainState(profile, today);
  const coach = coachName ? firstName(coachName) : 'Tu profe';
  const habits = (well?.habits ?? []).filter((h) => h.status === 'active' && h.today.scheduled);
  const news = processNews(profile, featured, evalAdvances);
  const [busy, setBusy] = useState<Record<string, boolean>>({});

  // Próxima clase, si no está ya dicha arriba.
  const shown = main.occurrence;
  const next = main.kind === 'next-class' ? undefined
    : profile.next_sessions.find((o) => !(shown && o.date === shown.date && o.time === shown.time) && !(main.kind === 'after' && o.date === today));

  const toggle = async (h: Habit) => {
    if (!well || busy[h.id]) return;
    setBusy((b) => ({ ...b, [h.id]: true }));
    try {
      onWell(h.today.status === 'done' ? await wellnessApi.unlog(h.id, well.today) : await wellnessApi.log(h.id, well.today, { state: 'done' }));
    } catch { toast('No se pudo guardar. Probá de nuevo.'); }
    finally { setBusy((b) => ({ ...b, [h.id]: false })); }
  };

  const s = main.session;
  const mod = profile.modality ? MODALITY[profile.modality] : null;
  let card: JSX.Element | null = null;
  if (main.kind === 'routine' && s) {
    const total = checkableItems(s.routine, viewer).length;
    const done = s.completions.find((c) => c.student_id === profile.student.id)?.checks.length ?? 0;
    const noClassToday = main.homework && s.date <= today;
    card = (
      <section className="hy-main" aria-label="Tu práctica">
        <div className="hy-k"><span>Tu práctica</span><span>{main.started ? `En curso · ${Math.min(done, total)} de ${total}` : noClassToday ? 'Día sin clase' : 'Rutina asignada'}</span></div>
        <h2>{routineTitle(s)}</h2>
        <p className="hy-meta">{s.date < today ? `Para el ${longDate(s.date)} · ` : ''}{main.homework ? 'Práctica para casa · ' : ''}{routineMeta(s, viewer)}</p>
        {cue(s) ? <p className="hy-cue">{cue(s)}</p> : main.homework ? <p className="hy-cue">{coach} te dejó una práctica para hacer en casa.</p> : null}
        <button className="hy-go" onClick={() => onOpenRoutine(s)}>{main.started ? 'Continuar' : main.homework ? 'Ver práctica' : 'Ver rutina'} <span aria-hidden="true">→</span></button>
      </section>
    );
  } else if (main.kind === 'after' && s) {
    card = (
      <section className="hy-main" aria-label="Tu práctica">
        <div className="hy-k"><span>Tu práctica</span><span>Sesión completada</span></div>
        <h2>{main.recorded ? 'Sesión registrada' : '¿Cómo te fue?'}</h2>
        <p className="hy-meta">{routineTitle(s)} · {cap(longDate(s.date).replace(/ de \w+( de \d+)?$/, ''))}</p>
        <p className="hy-cue">{main.recorded ? 'Ya quedó anotado cómo te fue. Podés verla o corregirla en Historial.' : 'Anotá cómo te sentiste y qué cambiaste.'}</p>
        {main.recorded
          ? <button className="hy-go" onClick={() => onSeeSession(s)}>Ver sesión <span aria-hidden="true">→</span></button>
          : <button className="hy-go" onClick={() => onRecord(s)}>Registrar sesión <span aria-hidden="true">→</span></button>}
      </section>
    );
  } else if (main.kind === 'class' && main.occurrence) {
    const o = main.occurrence;
    card = (
      <section className="hy-main" aria-label="Tu práctica">
        <div className="hy-k"><span>Tu práctica</span><span>Clase de hoy</span></div>
        <h2>{hourLabel(o.time) ? `Hoy a las ${hourLabel(o.time)}` : 'Hoy tenés clase'}</h2>
        {(mod || o.note) && <p className="hy-meta">{[mod, o.note].filter(Boolean).join(' · ')}</p>}
        {main.upcoming && (
          <button className="hy-go" onClick={() => onOpenRoutine(main.upcoming!)}>Ver rutina del {longDate(main.upcoming.date).replace(/ de \w+( de \d+)?$/, '')} <span aria-hidden="true">→</span></button>
        )}
      </section>
    );
  } else if (main.kind === 'next-routine' && s) {
    card = (
      <section className="hy-main" aria-label="Tu práctica">
        <div className="hy-k"><span>Tu práctica</span><span>Para el {longDate(s.date).replace(/ de \w+( de \d+)?$/, '')}</span></div>
        <h2>{routineTitle(s)}</h2>
        <p className="hy-meta">{main.homework ? 'Práctica para casa · ' : ''}{routineMeta(s, viewer)}</p>
        {cue(s) && <p className="hy-cue">{cue(s)}</p>}
        <button className="hy-go" onClick={() => onOpenRoutine(s)}>{main.homework ? 'Ver práctica' : 'Ver rutina'} <span aria-hidden="true">→</span></button>
      </section>
    );
  } else if (main.kind === 'next-class' && main.occurrence) {
    const o = main.occurrence;
    card = (
      <section className="hy-main" aria-label="Tu práctica">
        <div className="hy-k"><span>Tu práctica</span><span>Próxima clase</span></div>
        <h2>{classLabel(o, true)}</h2>
        {(mod || o.note) && <p className="hy-meta">{[mod, o.note].filter(Boolean).join(' · ')}</p>}
      </section>
    );
  }

  const nothing = !card && !habits.length && !news && !next;
  const nDone = habits.filter((h) => h.today.status === 'done').length;

  return (
    <div className="hy">
      <WeekRow profile={profile} />
      {card}
      {nothing && (
        <section className="hy-empty">
          <b>Hoy no tenés actividades programadas</b>
          <p>Cuando {coach === 'Tu profe' ? 'tu profe' : coach} te deje una rutina o agende una clase, aparece acá.</p>
        </section>
      )}
      {habits.length > 0 && (
        <section className="hy-card" aria-label="Tus hábitos">
          <button className="hy-h" onClick={onWellness} aria-label={`Tus hábitos: ${nDone} de ${habits.length}. Abrir Wellness`}>
            <b>Tus hábitos</b><span>{nDone} de {habits.length}</span>
          </button>
          {habits.map((h) => {
            const on = h.today.status === 'done';
            return (
              <button key={h.id} className={`hy-hab${on ? ' on' : ''}`} role="checkbox" aria-checked={on} disabled={busy[h.id]} onClick={() => toggle(h)}>
                <i aria-hidden="true">{on && Icon.check}</i>
                <span>{h.name}</span>
              </button>
            );
          })}
        </section>
      )}
      {news && (
        <button className="hy-proc" onClick={() => onProgress(news.target)}>
          <span className="hy-pk">Tu proceso <span aria-hidden="true">›</span></span>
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
