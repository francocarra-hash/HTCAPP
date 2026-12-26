/**
 * Wellness (PRD "Wellness Operating System" v1.0 + ampliación v1.1).
 *   /api/me/wellness/*            → el alumno: sus hábitos, registros, reflexión, devoluciones y prácticas colectivas
 *   /api/training/wellness/me/*   → lo mismo para el profe como practicante (su espacio personal, aparte de los alumnos)
 *   /api/training/wellness/*      → el profe: sólo lo que cada alumno compartió, y la gestión de prácticas colectivas
 *
 * La privacidad se resuelve acá, no en las pantallas: toda consulta del profe pasa por
 * `sharedOnly`, y un hábito privado no existe para él (ni su nombre ni sus registros).
 */
import { randomUUID } from 'crypto';
import { Request, Response, Router } from 'express';
import { z, ZodError } from 'zod';
import { authMiddleware } from './auth';
import { studentGuard } from '../access/service';
import { coachProfile } from './router-social';
import { Student, TrainingRepository } from '../training/repository';
import { localNow } from '../training/schedule';
import {
  Assessment, AssessmentInput, DATE, DecisionInput, DimensionId, DIMENSIONS, Habit, HabitError, HabitInput, HabitLog, HabitPatch,
  HabitStatus, HabitTemplate, HabitVersion, LogInput, normalizeVersion, Reflection, ReflectionInput, Review, ReviewInput, StatusInput,
  TemplateInput, VersionInput,
} from '../wellness/model';
import {
  addDays, currentVersion, DayView, inLife, isScheduled, isStable, recentWeeks, resolveLog, suggest, Suggestion, versionAt, weekdayMon,
  weekStart, weekSummary, WeekSummary,
} from '../wellness/metrics';
import { WellnessRepository } from '../wellness/repository';
import {
  CancelInput, Challenge, challengeFields, ChallengeInput, COACH_OWNER, endOn, EnrollInput, Enrollment, FinalReflectionInput, isOpen, LeaveInput,
  MessageInput, MIN_GROUP, Phase, phaseOf, PRACTICE_IDEAS, practiceOf, timeOf, VisibilityInput, windowOf,
} from '../wellness/challenges';

const fail = (res: Response, status: number, error: string, message: string): void => {
  res.status(status).json({ error, message });
};
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response): void => {
    fn(req, res).catch((err: unknown) => {
      if (err instanceof ZodError) { fail(res, 400, 'INVALID_INPUT', err.issues.map((i) => i.message).join('; ')); return; }
      if (err instanceof HabitError) { fail(res, 400, 'INVALID_INPUT', err.message); return; }
      console.error('[wellness]', err);
      fail(res, 500, 'SYSTEM_ERROR', err instanceof Error ? err.message : 'unknown');
    });
  };
}

const HISTORY_WEEKS = 8;
/** «PRD: pendiente» — máximo recomendado de hábitos activos a la vez. Es una recomendación, no un límite. */
export const RECOMMENDED_MAX = 3;
/** «PRD: pendiente» — reevaluación opcional del cuestionario. */
const REASSESS_DAYS = 28;

export interface HabitView extends Habit {
  current: HabitVersion;
  today: DayView & { scheduled: boolean };
  week: WeekSummary;
  weeks: WeekSummary[];
  stable: boolean;
  /** La práctica colectiva a la que está vinculado (vigente). */
  challenge?: { id: string; name: string } | null;
}

const byHabit = (logs: HabitLog[]): Map<string, Map<string, HabitLog>> => {
  const out = new Map<string, Map<string, HabitLog>>();
  for (const l of logs) (out.get(l.habit_id) ?? out.set(l.habit_id, new Map()).get(l.habit_id)!).set(l.date, l);
  return out;
};

function habitView(h: Habit, logs: Map<string, HabitLog> | undefined, today: string): HabitView {
  const map = logs ?? new Map<string, HabitLog>();
  const weeks = recentWeeks(h, map, today, HISTORY_WEEKS);
  const week = weeks[weeks.length - 1] ?? weekSummary(h, map, weekStart(today), today);
  const day = week.days.find((d) => d.date === today) ?? { date: today, status: 'off' as const, value: null, minimum: false, extra: false };
  return { ...h, current: currentVersion(h), today: { ...day, scheduled: isScheduled(h, today) }, week, weeks, stable: isStable(weeks) };
}

async function viewsFor(w: WellnessRepository, habits: Habit[], today: string): Promise<HabitView[]> {
  const logs = byHabit(await w.listLogs(habits.map((h) => h.id), addDays(weekStart(today), -7 * HISTORY_WEEKS)));
  return habits.map((h) => habitView(h, logs.get(h.id), today));
}

/** La semana sobre la que toca reflexionar: de viernes a domingo, la que termina; el resto, la anterior. */
const reflectionWeek = (today: string): string => (weekdayMon(today) >= 4 ? weekStart(today) : addDays(weekStart(today), -7));

/** Hasta tres hábitos de la biblioteca, uno por prioridad, en el orden en que el alumno las eligió. */
function suggested(a: Assessment | undefined, templates: HabitTemplate[], habits: Habit[]): string[] {
  if (!a?.priorities.length) return [];
  const used = new Set(habits.filter((h) => h.status !== 'rejected' && h.status !== 'archived').map((h) => h.template_id));
  const out: string[] = [];
  for (const dim of a.priorities) {
    const t = templates.find((x) => x.dimension === dim && !used.has(x.id) && !out.includes(x.id));
    if (t) out.push(t.id);
    if (out.length === RECOMMENDED_MAX) break;
  }
  return out;
}

// ── cambios sobre un hábito ─────────────────────────────────────────────────

/** Mismos campos con los mismos valores, sin importar el orden de las claves (lo guardado en la base vuelve en otro orden). */
const same = (a: object, b: object): boolean => {
  const norm = (o: object): string => JSON.stringify(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  return norm(a) === norm(b);
};
const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Un cambio de meta, calendario o señal rige hacia adelante: lo ya registrado no se toca. */
function changeVersion(h: Habit, change: Partial<VersionInput>, today: string, loggedToday: boolean): void {
  const cur = currentVersion(h);
  const { n, from, ...fields } = cur;
  const next = normalizeVersion({ ...fields, ...defined(change), kind: cur.kind } as VersionInput);
  if (same(fields, next)) return;
  const start = loggedToday ? addDays(today, 1) : today;
  if (h.status === 'draft' || h.status === 'proposed' || from >= start) h.versions[h.versions.length - 1] = { n, from, ...next };
  else h.versions.push({ n: n + 1, from: start, ...next });
}

const ALLOWED: Record<HabitStatus, HabitStatus[]> = {
  draft: ['active'], proposed: ['active', 'rejected'], active: ['paused', 'integrated', 'archived'],
  paused: ['active', 'integrated', 'archived'], integrated: ['active', 'archived'], archived: ['active'], rejected: [],
};

function changeStatus(h: Habit, to: HabitStatus, today: string, loggedToday: boolean): void {
  if (!ALLOWED[h.status].includes(to)) throw new HabitError('Ese cambio de estado no es posible desde donde está el hábito.');
  const yesterday = addDays(today, -1);
  const open = h.pauses.find((p) => p.to == null);
  if (to === 'active') {
    if (h.status === 'draft' || h.status === 'proposed') {
      h.start_on = today;
      h.versions = [{ ...currentVersion(h), n: 1, from: today }];
    } else if (h.status === 'paused' && open) {
      if (open.from > yesterday) h.pauses = h.pauses.filter((p) => p !== open); else open.to = yesterday;
    } else if (h.status === 'integrated' || h.status === 'archived') {
      // Reactivar abre una versión nueva; el tiempo que estuvo fuera no cuenta como oportunidad.
      const gapFrom = h.end_on ? addDays(h.end_on, 1) : today;
      if (open) open.to = yesterday; else if (gapFrom <= yesterday) h.pauses.push({ from: gapFrom, to: yesterday });
      h.end_on = null;
      const cur = currentVersion(h);
      if (cur.from < today) h.versions.push({ ...cur, n: cur.n + 1, from: today });
    }
  } else if (to === 'paused') {
    h.pauses.push({ from: loggedToday ? addDays(today, 1) : today, to: null });
  } else if ((to === 'integrated' || to === 'archived') && (h.status === 'active' || h.status === 'paused')) {
    if (open) { h.end_on = addDays(open.from, -1); h.pauses = h.pauses.filter((p) => p !== open); } else h.end_on = loggedToday ? today : yesterday;
  }
  h.status = to;
}

function newHabit(studentId: string, by: 'student' | 'coach', input: z.infer<typeof HabitInput>, status: HabitStatus, today: string): Habit {
  const now = new Date().toISOString();
  const start = by === 'student' && status === 'active' && input.start_on && input.start_on > today ? input.start_on : today;
  return {
    id: randomUUID(), student_id: studentId, created_by: by, status, shared: by === 'coach' ? true : input.shared ?? false,
    dimension: input.dimension, name: input.name, purpose: input.purpose ?? null, template_id: input.template_id ?? null,
    start_on: start, end_on: null, pauses: [], review_on: input.review_on ?? null,
    versions: [{ n: 1, from: start, ...normalizeVersion(input) }], created_at: now, updated_at: now,
  };
}

// ── prácticas colectivas ────────────────────────────────────────────────────

/** Quien usa Wellness como practicante: un alumno o el profe. */
interface Owner { id: string; name: string; coach: boolean }

interface BoardItem {
  c: Challenge;
  phase: Phase;
  enrollments: Enrollment[];
  /** Inscriptos vigentes. */
  participants: Enrollment[];
  /** Suma del grupo. null si el grupo es muy chico: la suma delataría lo que registró otra persona. */
  collective: { done: number; partial: number } | null;
  practice: (e: Enrollment) => ReturnType<typeof practiceOf>;
  nameOf: (ownerId: string) => string | null;
}

/** Todas las prácticas con sus inscripciones y sumas. Lo individual no sale de acá salvo para su dueño. */
async function challengeBoard(repo: TrainingRepository, w: WellnessRepository, today: string): Promise<{ items: BoardItem[]; guide: string }> {
  const [challenges, enrollments, students, coach] = await Promise.all([w.listChallenges(), w.listEnrollments(), repo.listStudents(), coachProfile(repo)]);
  const live = enrollments.filter((e) => e.status !== 'cancelled' && e.habit_id);
  const ids = [...new Set(live.map((e) => e.habit_id!))];
  const starts = challenges.map((c) => c.start_on).filter((d): d is string => Boolean(d)).sort();
  const [habits, logs] = ids.length ? await Promise.all([w.listHabits(), w.listLogs(ids, starts[0])]) : [[], []];
  const habitById = new Map(habits.map((h) => [h.id, h]));
  const logsBy = byHabit(logs);
  const names = new Map<string, string>([[COACH_OWNER, coach.name], ...students.map((s) => [s.id, s.name.trim().split(/\s+/)[0] ?? s.name] as [string, string])]);
  const items = challenges.map((c): BoardItem => {
    const mine = enrollments.filter((e) => e.challenge_id === c.id);
    const participants = mine.filter((e) => e.status === 'active');
    const practice = (e: Enrollment) => practiceOf(e.habit_id ? habitById.get(e.habit_id) : undefined, e.habit_id ? logsBy.get(e.habit_id) : undefined, windowOf(c, e, today));
    let collective: BoardItem['collective'] = null;
    if (participants.length >= MIN_GROUP) {
      collective = { done: 0, partial: 0 };
      for (const e of mine) if (e.status !== 'cancelled') { const p = practice(e); collective.done += p.done; collective.partial += p.partial; }
    }
    return { c, phase: phaseOf(c, today), enrollments: mine, participants, collective, practice, nameOf: (id) => names.get(id) ?? null };
  });
  return { items, guide: coach.name };
}

/** Lo que ve una persona de una práctica: datos públicos, sumas del grupo y lo suyo. */
function challengeView(b: BoardItem, ownerId: string, guide: string, today: string) {
  const { c } = b;
  const e = b.enrollments.find((x) => x.owner_id === ownerId && x.status !== 'cancelled');
  const visible = b.participants.filter((x) => x.show_name).map((x) => b.nameOf(x.owner_id)).filter((n): n is string => Boolean(n));
  return {
    id: c.id, name: c.name, dimension: c.dimension, purpose: c.purpose, description: c.description, instructions: c.instructions, video_url: c.video_url,
    habit_name: c.habit_name, habit: c.habit, start_on: c.start_on, end_on: endOn(c), days: c.days, phase: b.phase, guide,
    open: isOpen(c, today), enrolled: b.participants.length, names: visible, time: b.phase === 'active' || b.phase === 'finished' ? timeOf(c, today) : null,
    collective: b.collective, min_group: MIN_GROUP, messages: c.messages, cancel_note: c.cancel_note,
    mine: e ? {
      status: e.status, show_name: e.show_name, habit_id: e.habit_id, habit_created: e.habit_created, joined_on: e.joined_on, left_on: e.left_on,
      reflection: e.reflection, practice: b.practice(e),
    } : null,
  };
}
/** Borradores nunca; canceladas, sólo a quien estaba inscripto (es el aviso). */
const listedFor = (b: BoardItem, ownerId: string): boolean =>
  b.phase !== 'draft' && (b.phase !== 'cancelled' || b.enrollments.some((e) => e.owner_id === ownerId && e.status === 'active'));

// ── alumno ──────────────────────────────────────────────────────────────────

/**
 * Wellness de una persona como practicante. Lo usan igual el alumno y el profe: lo único que
 * cambia es de quién son los datos (`resolve`).
 */
function ownerRouter(repo: TrainingRepository, w: WellnessRepository, resolve: (res: Response) => Promise<Owner | undefined>): Router {
  const router = Router();
  router.use((_req, res, next) => {
    resolve(res).then((o) => { if (o) { res.locals.owner = o; next(); } }).catch(next);
  });
  const who = (res: Response): Owner => res.locals.owner as Owner;
  const me = async (res: Response): Promise<Owner> => who(res);
  /** El hábito, sólo si es del alumno que pregunta. */
  const own = async (res: Response, id: string): Promise<Habit | undefined> => {
    const h = z.string().uuid().safeParse(id).success ? await w.getHabit(id) : undefined;
    if (!h || h.student_id !== who(res).id) { fail(res, 404, 'NOT_FOUND', 'No encontramos ese hábito.'); return undefined; }
    return h;
  };

  const state = async (owner: Owner) => {
    const studentId = owner.id;
    const today = localNow().date;
    const [habits, assessments, allTemplates, reflections, reviews, coach, board] = await Promise.all([
      w.listHabits(studentId), w.listAssessments(studentId), w.listTemplates(), w.listReflections(studentId),
      owner.coach ? Promise.resolve([]) : w.listReviews(studentId), coachProfile(repo), challengeBoard(repo, w, today),
    ]);
    const challenges = board.items.filter((b) => listedFor(b, studentId)).map((b) => challengeView(b, studentId, board.guide, today));
    // Hábitos vinculados a una práctica vigente: se etiquetan, y el registro sigue siendo uno solo.
    const linked = new Map<string, { id: string; name: string }>();
    for (const c of challenges) {
      if (c.mine?.status === 'active' && c.mine.habit_id && c.phase !== 'cancelled' && !c.mine.reflection) linked.set(c.mine.habit_id, { id: c.id, name: c.name });
    }
    const toClose = challenges.filter((c) => c.phase === 'finished' && c.mine?.status === 'active' && !c.mine.reflection).length;
    const templates = allTemplates.filter((t) => !t.archived);
    const assessment = assessments[assessments.length - 1] ?? null;
    const completed = [...assessments].reverse().find((a) => a.completed_at);
    const sent = reviews.filter((r) => r.sent_at);
    return {
      today, week: weekStart(today), reflection_week: reflectionWeek(today), dimensions: DIMENSIONS, recommended_max: RECOMMENDED_MAX,
      coach: { name: coach.name },
      /** El profe en su espacio personal: no hay a quién compartirle ni devoluciones. */
      self: owner.coach,
      assessment,
      /** Pasaron 4 semanas del último cuestionario: se ofrece rehacerlo, sin obligar. */
      reassess: Boolean(completed && assessment?.completed_at && addDays(completed.completed_at!.slice(0, 10), REASSESS_DAYS) <= today),
      templates, suggested: suggested(completed, templates, habits),
      habits: (await viewsFor(w, habits.filter((h) => h.status !== 'rejected'), today)).map((h) => ({ ...h, challenge: linked.get(h.id) ?? null })),
      reflections: reflections.slice(-HISTORY_WEEKS),
      reviews: sent.slice(-HISTORY_WEEKS),
      challenges,
      /** Lo que espera al alumno: propuestas del profe, devoluciones sin leer y prácticas terminadas sin cerrar. */
      pending: habits.filter((h) => h.status === 'proposed').length + sent.filter((r) => !r.read_at || r.proposal_status === 'pending').length + toClose,
    };
  };
  const send = async (res: Response) => { res.json(await state(who(res))); };

  router.get('/', handle(async (_req, res) => { await send(res); }));

  /** Cuestionario: se puede guardar a medias; al cerrarlo queda fechado y la próxima edición abre una versión nueva. */
  router.put('/assessment', handle(async (req, res) => {
    const student = await me(res);
    if (!student) return;
    const input = AssessmentInput.parse(req.body);
    const list = await w.listAssessments(student.id);
    const last = list[list.length - 1];
    const now = new Date().toISOString();
    const base: Assessment = last && !last.completed_at
      ? last
      : { id: randomUUID(), student_id: student.id, version: (last?.version ?? 0) + 1, answers: {}, priorities: [], change_first: null, obstacles: null, time_available: null, shared: false, completed_at: null, created_at: now, updated_at: now };
    const answers: Assessment['answers'] = {};
    for (const [dim, a] of Object.entries(input.answers)) {
      answers[dim as DimensionId] = { satisfaction: a?.satisfaction ?? null, importance: a?.importance ?? null, current: a?.current ?? null };
    }
    await w.saveAssessment({
      ...base, answers, priorities: [...new Set(input.priorities)], change_first: input.change_first ?? null, obstacles: input.obstacles ?? null,
      time_available: input.time_available ?? null, shared: input.shared, completed_at: input.complete ? now : null, updated_at: now,
    });
    await send(res);
  }));

  router.post('/habits', handle(async (req, res) => {
    const student = await me(res);
    if (!student) return;
    const input = HabitInput.parse(req.body);
    const today = localNow().date;
    await w.saveHabit(newHabit(student.id, 'student', input, input.draft ? 'draft' : 'active', today));
    await send(res);
  }));

  router.patch('/habits/:id', handle(async (req, res) => {
    const h = await own(res, req.params.id!);
    if (!h) return;
    if (h.status === 'rejected') { fail(res, 400, 'INVALID_INPUT', 'Esa propuesta ya fue rechazada.'); return; }
    const { name, dimension, purpose, shared, review_on, ...version } = HabitPatch.parse(req.body);
    const today = localNow().date;
    if (name !== undefined) h.name = name;
    if (dimension !== undefined) h.dimension = dimension;
    if (purpose !== undefined) h.purpose = purpose ?? null;
    if (shared !== undefined) h.shared = shared;
    if (review_on !== undefined) h.review_on = review_on;
    const logs = await w.listLogs([h.id], today);
    changeVersion(h, version, today, logs.some((l) => l.date === today));
    await w.saveHabit(h);
    await send(res);
  }));

  router.post('/habits/:id/status', handle(async (req, res) => {
    const h = await own(res, req.params.id!);
    if (!h) return;
    const { status } = StatusInput.parse(req.body);
    const today = localNow().date;
    const logs = await w.listLogs([h.id], today);
    changeStatus(h, status, today, logs.some((l) => l.date === today));
    await w.saveHabit(h);
    await send(res);
  }));

  /** Borrar del todo (con su historial) sólo lo que ya no está en uso. Lo activo se pausa, integra o archiva. */
  router.delete('/habits/:id', handle(async (req, res) => {
    const h = await own(res, req.params.id!);
    if (!h) return;
    if (!['draft', 'archived', 'integrated'].includes(h.status)) { fail(res, 400, 'INVALID_INPUT', 'Primero archivá el hábito.'); return; }
    await w.deleteHabit(h.id);
    await send(res);
  }));

  router.put('/habits/:id/logs/:date', handle(async (req, res) => {
    const h = await own(res, req.params.id!);
    if (!h) return;
    const date = DATE.parse(req.params.date);
    const input = LogInput.parse(req.body);
    const today = localNow().date;
    if (date > today) { fail(res, 400, 'INVALID_INPUT', 'Todavía no se puede registrar un día que no llegó.'); return; }
    if (!inLife(h, date)) { fail(res, 400, 'INVALID_INPUT', 'Ese día el hábito no estaba activo.'); return; }
    const v = versionAt(h, date);
    const prev = (await w.listLogs([h.id], date)).find((l) => l.date === date);
    await w.putLog({ habit_id: h.id, date, version: v.n, ...resolveLog(v, input, prev), updated_at: new Date().toISOString() });
    await send(res);
  }));

  /** Deshacer: el día vuelve a «sin registro». */
  router.delete('/habits/:id/logs/:date', handle(async (req, res) => {
    const h = await own(res, req.params.id!);
    if (!h) return;
    await w.deleteLog(h.id, DATE.parse(req.params.date));
    await send(res);
  }));

  router.put('/reflections/:week', handle(async (req, res) => {
    const student = await me(res);
    if (!student) return;
    const week = DATE.parse(req.params.week);
    const today = localNow().date;
    if (week !== weekStart(week) || week > weekStart(today)) { fail(res, 400, 'INVALID_INPUT', 'Esa semana no es válida.'); return; }
    const input = ReflectionInput.parse(req.body);
    const mine = new Set((await w.listHabits(student.id)).map((h) => h.id));
    const prev = (await w.listReflections(student.id)).find((r) => r.week === week);
    const now = new Date().toISOString();
    const habits: Reflection['habits'] = {};
    for (const [id, r] of Object.entries(input.habits)) if (mine.has(id) && r) habits[id] = { difficulty: r.difficulty ?? null, utility: r.utility ?? null };
    // Una vez compartida sigue compartida: el profe puede haberla leído ya.
    const shared = Boolean(prev?.shared) || input.share;
    await w.saveReflection({
      student_id: student.id, week, helped: input.helped ?? null, barriers: input.barriers, barrier_other: input.barrier_other ?? null,
      habits, next: input.next ?? null, shared, shared_at: shared ? prev?.shared_at ?? now : null, updated_at: now,
    });
    await send(res);
  }));

  const ownReview = async (res: Response, id: string): Promise<Review | undefined> => {
    const r = (await w.listReviews(who(res).id)).find((x) => x.id === id && x.sent_at);
    if (!r) fail(res, 404, 'NOT_FOUND', 'No encontramos esa devolución.');
    return r;
  };

  router.post('/reviews/:id/read', handle(async (req, res) => {
    const r = await ownReview(res, req.params.id!);
    if (!r) return;
    if (!r.read_at) await w.saveReview({ ...r, read_at: new Date().toISOString() });
    await send(res);
  }));

  /** La propuesta del profe nunca se aplica sola: el alumno la acepta, la modifica o la rechaza. */
  router.post('/reviews/:id/decision', handle(async (req, res) => {
    const r = await ownReview(res, req.params.id!);
    if (!r) return;
    if (r.proposal_status !== 'pending') { fail(res, 400, 'INVALID_INPUT', 'Esa propuesta ya fue respondida.'); return; }
    const input = DecisionInput.parse(req.body);
    const today = localNow().date;
    const change = input.decision === 'accepted' ? r.proposal?.change : input.decision === 'modified' ? input.change : null;
    if (change && r.proposal?.habit_id) {
      const h = await w.getHabit(r.proposal.habit_id);
      if (h && h.student_id === r.student_id && h.status !== 'rejected') {
        const logs = await w.listLogs([h.id], today);
        changeVersion(h, change, today, logs.some((l) => l.date === today));
        await w.saveHabit(h);
      }
    }
    const now = new Date().toISOString();
    await w.saveReview({ ...r, proposal_status: input.decision, decided_at: now, read_at: r.read_at ?? now });
    await send(res);
  }));

  // ── prácticas colectivas: sumarse, dejar, cerrar ──

  /** La práctica (publicada o cancelada) y mi inscripción vigente, si la hay. */
  const joined = async (res: Response, id: string): Promise<{ c: Challenge; e: Enrollment | undefined; all: Enrollment[] } | undefined> => {
    const c = z.string().uuid().safeParse(id).success ? await w.getChallenge(id) : undefined;
    if (!c || c.status === 'draft') { fail(res, 404, 'NOT_FOUND', 'No encontramos esa práctica.'); return undefined; }
    const all = await w.listEnrollments({ owner: who(res).id });
    return { c, e: all.find((x) => x.challenge_id === c.id), all };
  };

  /** Sumarse: crea el hábito personal de la práctica o vincula uno que ya existe. Nunca los dos. */
  router.post('/challenges/:id/enroll', handle(async (req, res) => {
    const j = await joined(res, req.params.id!);
    if (!j) return;
    const { c, e: prev, all } = j;
    const input = EnrollInput.parse(req.body);
    const owner = who(res);
    const today = localNow().date;
    if (prev?.status === 'active') { await send(res); return; }
    if (!isOpen(c, today)) { fail(res, 400, 'INVALID_INPUT', 'La inscripción a esta práctica ya cerró.'); return; }
    let habitId: string;
    if (input.habit_id) {
      const h = await w.getHabit(input.habit_id);
      if (!h || h.student_id !== owner.id || h.status !== 'active') { fail(res, 400, 'INVALID_INPUT', 'Ese hábito no se puede vincular: tiene que ser tuyo y estar activo.'); return; }
      const others = new Map((await w.listChallenges()).map((x) => [x.id, x]));
      const busy = all.some((x) => {
        const other = others.get(x.challenge_id);
        return x.status === 'active' && x.habit_id === h.id && x.challenge_id !== c.id && other && ['upcoming', 'active'].includes(phaseOf(other, today));
      });
      if (busy) { fail(res, 400, 'INVALID_INPUT', 'Ese hábito ya está vinculado a otra práctica.'); return; }
      habitId = h.id;
    } else {
      const h = newHabit(owner.id, 'student', { ...c.habit, name: c.habit_name, dimension: c.dimension, purpose: c.purpose, start_on: c.start_on! }, 'active', today);
      await w.saveHabit(h);
      habitId = h.id;
    }
    await w.saveEnrollment({
      id: prev?.id ?? randomUUID(), challenge_id: c.id, owner_id: owner.id, habit_id: habitId, status: 'active', show_name: input.show_name,
      habit_created: !input.habit_id, joined_on: today, left_on: null, reflection: null, updated_at: new Date().toISOString(),
    });
    await send(res);
  }));

  /** Mostrar o no mi nombre al grupo: se puede cambiar en cualquier momento. */
  router.put('/challenges/:id/enrollment', handle(async (req, res) => {
    const j = await joined(res, req.params.id!);
    if (!j) return;
    if (j.e?.status !== 'active') { fail(res, 404, 'NOT_FOUND', 'No estás en esa práctica.'); return; }
    await w.saveEnrollment({ ...j.e, show_name: VisibilityInput.parse(req.body).show_name, updated_at: new Date().toISOString() });
    await send(res);
  }));

  /** Bajarse antes de empezar o dejarla en curso, sin penalización. Lo registrado no se borra. */
  router.post('/challenges/:id/leave', handle(async (req, res) => {
    const j = await joined(res, req.params.id!);
    if (!j) return;
    const { c, e } = j;
    if (e?.status !== 'active') { fail(res, 404, 'NOT_FOUND', 'No estás en esa práctica.'); return; }
    const { keep_habit } = LeaveInput.parse(req.body);
    const today = localNow().date;
    const phase = phaseOf(c, today);
    if (phase === 'finished') { fail(res, 400, 'INVALID_INPUT', 'La práctica ya terminó: cerrala con la reflexión final.'); return; }
    let habitId = e.habit_id;
    // Sólo se toca el hábito que nació con la práctica; uno que ya existía sigue como estaba.
    if (!keep_habit && e.habit_created && e.habit_id) {
      const h = await w.getHabit(e.habit_id);
      if (h && h.student_id === who(res).id) {
        const logs = await w.listLogs([h.id]);
        if (!logs.length) { await w.deleteHabit(h.id); habitId = null; } else if (h.status === 'active' || h.status === 'paused') {
          changeStatus(h, 'archived', today, logs.some((l) => l.date === today));
          await w.saveHabit(h);
        }
      }
    }
    const before = phase === 'upcoming' && Boolean(c.start_on) && today < c.start_on!;
    await w.saveEnrollment({ ...e, habit_id: habitId, status: before ? 'cancelled' : 'left', left_on: today, updated_at: new Date().toISOString() });
    await send(res);
  }));

  /** Cierre: la reflexión final y qué pasa con el hábito. Terminar la práctica no es haberlo automatizado. */
  router.put('/challenges/:id/reflection', handle(async (req, res) => {
    const j = await joined(res, req.params.id!);
    if (!j) return;
    const { c, e } = j;
    if (e?.status !== 'active') { fail(res, 404, 'NOT_FOUND', 'No estás en esa práctica.'); return; }
    const today = localNow().date;
    if (phaseOf(c, today) !== 'finished') { fail(res, 400, 'INVALID_INPUT', 'La reflexión final se abre cuando termina la práctica.'); return; }
    if (e.reflection) { fail(res, 400, 'INVALID_INPUT', 'Ya cerraste esta práctica.'); return; }
    const input = FinalReflectionInput.parse(req.body);
    if ((input.decision === 'integrate' || input.decision === 'finish') && e.habit_id) {
      const h = await w.getHabit(e.habit_id);
      if (h && h.student_id === who(res).id && (h.status === 'active' || h.status === 'paused')) {
        const logs = await w.listLogs([h.id], today);
        changeStatus(h, input.decision === 'integrate' ? 'integrated' : 'archived', today, logs.some((l) => l.date === today));
        await w.saveHabit(h);
      }
    }
    const now = new Date().toISOString();
    await w.saveEnrollment({
      ...e, reflection: { learned: input.learned ?? null, benefit: input.benefit ?? null, difficulties: input.difficulties ?? null, decision: input.decision, at: now },
      updated_at: now,
    });
    await send(res);
  }));

  return router;
}

export function createStudentWellnessRouter(repo: TrainingRepository, w: WellnessRepository): Router {
  const router = Router();
  router.use(studentGuard(repo));
  router.use(ownerRouter(repo, w, async (res) => {
    const student = await repo.getStudent(res.locals.studentId as string);
    if (!student) { fail(res, 401, 'UNAUTHORIZED', 'El alumno ya no existe.'); return undefined; }
    return { id: student.id, name: student.name, coach: false };
  }));
  return router;
}

// ── profe ───────────────────────────────────────────────────────────────────

/** Lo único del alumno que el profe puede ver. */
const sharedOnly = (habits: Habit[]): Habit[] => habits.filter((h) => h.shared);
const VISIBLE: HabitStatus[] = ['proposed', 'active', 'paused', 'integrated'];

export function createCoachWellnessRouter(repo: TrainingRepository, w: WellnessRepository): Router {
  const router = Router();
  router.use(authMiddleware);
  // «Mi Wellness» del profe: las mismas rutas que el alumno, con sus propios datos. Nunca se mezclan con los de alumnos.
  router.use('/me', ownerRouter(repo, w, async () => ({ id: COACH_OWNER, name: (await coachProfile(repo)).name, coach: true })));

  const student = async (res: Response, id: string): Promise<Student | undefined> => {
    const s = z.string().uuid().safeParse(id).success ? await repo.getStudent(id) : undefined;
    if (!s) fail(res, 404, 'NOT_FOUND', 'No encontramos a ese alumno.');
    return s;
  };

  /** Resumen por alumno, sólo con datos compartidos. Sirve para el panel y para la ficha. */
  const summaries = async (only?: string) => {
    const today = localNow().date;
    const lastWeek = addDays(weekStart(today), -7);
    const [students, habits, reflections, reviews] = await Promise.all([repo.listStudents(), w.listHabits(only), w.listReflections(only), w.listReviews(only)]);
    const shared = sharedOnly(habits);
    const views = await viewsFor(w, shared.filter((h) => h.status === 'active'), today);
    return students.filter((s) => !only || s.id === only).map((s) => {
      const mine = shared.filter((h) => h.student_id === s.id);
      const active = views.filter((h) => h.student_id === s.id);
      const refl = reflections.filter((r) => r.student_id === s.id && r.shared);
      const revs = reviews.filter((r) => r.student_id === s.id);
      // Pendiente: la reflexión compartida más reciente que todavía no tiene devolución ni revisión finalizada.
      const waiting = [...refl].reverse().find((r) => !revs.some((x) => x.week === r.week && (x.sent_at || x.closed_at)));
      const latest = waiting ?? refl[refl.length - 1] ?? null;
      const closedWeeks = active.map((h) => h.weeks.find((x) => x.week === lastWeek)).filter((x): x is WeekSummary => Boolean(x && x.adherence != null));
      const enough = closedWeeks.some((x) => (x.coverage != null ? x.coverage >= 70 : x.done + x.partial + x.missed > 0));
      return {
        id: s.id, name: s.name,
        habits_active: active.length,
        habits_integrated: mine.filter((h) => h.status === 'integrated').length,
        proposals_pending: mine.filter((h) => h.status === 'proposed').length + revs.filter((r) => r.sent_at && r.proposal_status === 'pending').length,
        reflection: latest ? { week: latest.week, shared_at: latest.shared_at } : null,
        /** Compartió una reflexión y todavía no tiene devolución. */
        review_pending: Boolean(waiting),
        /** null: no hay hábitos compartidos activos · false: la semana pasada casi no hay registros (no es un fracaso, es falta de datos). */
        data_enough: active.length ? enough : null,
        last_review_at: [...revs].reverse().find((r) => r.sent_at)?.sent_at ?? null,
        started: mine.length > 0 || refl.length > 0,
      };
    });
  };

  router.get('/', handle(async (_req, res) => {
    const today = localNow().date;
    res.json({ today, week: weekStart(today), dimensions: DIMENSIONS, students: await summaries(), templates: await w.listTemplates() });
  }));

  router.get('/students/:id/summary', handle(async (req, res) => {
    const s = await student(res, req.params.id!);
    if (!s) return;
    const assessments = await w.listAssessments(s.id);
    const a = [...assessments].reverse().find((x) => x.completed_at && x.shared);
    res.json({ ...(await summaries(s.id))[0], priorities: a?.priorities ?? [] });
  }));

  const detail = async (s: Student, weekParam?: string) => {
    const today = localNow().date;
    const [habits, reflections, reviews, assessments] = await Promise.all([w.listHabits(s.id), w.listReflections(s.id), w.listReviews(s.id), w.listAssessments(s.id)]);
    const shared = sharedOnly(habits).filter((h) => VISIBLE.includes(h.status));
    const ids = new Set(shared.map((h) => h.id));
    const refl = reflections.filter((r) => r.shared);
    const unreviewed = [...refl].reverse().find((r) => !reviews.some((x) => x.week === r.week && (x.sent_at || x.closed_at)));
    const week = weekParam ?? unreviewed?.week ?? addDays(weekStart(today), -7);
    const views = await viewsFor(w, shared, today);
    const logs = byHabit(await w.listLogs([...ids], week));
    const reflection = refl.find((r) => r.week === week) ?? null;
    const assessment = [...assessments].reverse().find((x) => x.completed_at && x.shared) ?? null;
    return {
      today, week, student: { id: s.id, name: s.name }, dimensions: DIMENSIONS,
      weeks: [...new Set([...refl.map((r) => r.week), ...reviews.map((r) => r.week), addDays(weekStart(today), -7), weekStart(today)])].sort(),
      habits: views.map((h) => {
        const summary = weekSummary(h, logs.get(h.id) ?? new Map(), week, today);
        const rating = reflection?.habits[h.id];
        const suggestions: Suggestion[] = h.status === 'active' ? suggest(summary, rating, h.stable) : [];
        return { ...h, review_week: summary, rating: rating ?? null, suggestions };
      }),
      // De la reflexión compartida, sólo las valoraciones de hábitos que también compartió.
      reflection: reflection && { ...reflection, habits: Object.fromEntries(Object.entries(reflection.habits).filter(([id]) => ids.has(id))) },
      assessment,
      review: reviews.find((r) => r.week === week) ?? null,
      reviews: reviews.filter((r) => r.sent_at).slice(-HISTORY_WEEKS),
    };
  };

  router.get('/students/:id', handle(async (req, res) => {
    const s = await student(res, req.params.id!);
    if (!s) return;
    const week = req.query.week ? DATE.parse(req.query.week) : undefined;
    res.json(await detail(s, week && weekStart(week)));
  }));

  /** El profe propone un hábito; no se activa hasta que el alumno lo acepta. */
  router.post('/students/:id/habits', handle(async (req, res) => {
    const s = await student(res, req.params.id!);
    if (!s) return;
    await w.saveHabit(newHabit(s.id, 'coach', HabitInput.parse(req.body), 'proposed', localNow().date));
    res.json(await detail(s));
  }));

  /** Retirar una propuesta propia que el alumno todavía no respondió. */
  router.delete('/habits/:id', handle(async (req, res) => {
    const h = z.string().uuid().safeParse(req.params.id).success ? await w.getHabit(req.params.id!) : undefined;
    if (!h || h.created_by !== 'coach' || h.status !== 'proposed') { fail(res, 404, 'NOT_FOUND', 'No hay una propuesta pendiente con ese id.'); return; }
    await w.deleteHabit(h.id);
    res.json({ ok: true });
  }));

  router.put('/students/:id/reviews/:week', handle(async (req, res) => {
    const s = await student(res, req.params.id!);
    if (!s) return;
    const week = weekStart(DATE.parse(req.params.week));
    const input = ReviewInput.parse(req.body);
    const prev = (await w.listReviews(s.id)).find((r) => r.week === week);
    const now = new Date().toISOString();
    let proposal: Review['proposal'] = null;
    if (input.proposal && (input.proposal.text || input.proposal.change)) {
      const habitId = input.proposal.habit_id ?? null;
      if (habitId) {
        const h = await w.getHabit(habitId);
        if (!h || h.student_id !== s.id || !h.shared) { fail(res, 400, 'INVALID_INPUT', 'Ese hábito no está compartido con vos.'); return; }
        if (input.proposal.change) normalizeVersion({ ...currentVersion(h), ...defined(input.proposal.change), kind: currentVersion(h).kind } as VersionInput);
      }
      proposal = { text: input.proposal.text ?? null, habit_id: habitId, change: habitId && input.proposal.change ? defined(input.proposal.change) : null };
    }
    if (input.send && !input.observation && !input.question && !proposal) { fail(res, 400, 'INVALID_INPUT', 'La devolución está vacía.'); return; }
    const decided = prev?.proposal_status && prev.proposal_status !== 'pending';
    const sentAt = prev?.sent_at ?? (input.send ? now : null);
    await w.saveReview({
      id: prev?.id ?? randomUUID(), student_id: s.id, week, author: (await coachProfile(repo)).name,
      observation: input.observation ?? null, question: input.question ?? null,
      // Lo que el alumno ya respondió no se reescribe.
      proposal: decided ? prev!.proposal : proposal,
      proposal_status: decided ? prev!.proposal_status : proposal && sentAt ? 'pending' : null,
      decided_at: decided ? prev!.decided_at : null,
      sent_at: sentAt, read_at: prev?.read_at ?? null, closed_at: input.close ? prev?.closed_at ?? now : null, updated_at: now,
    });
    res.json(await detail(s, week));
  }));

  // ── gestión de prácticas colectivas ──

  /** Lo que ve el profe como organizador: quiénes se sumaron y las sumas del grupo. Nada de registros individuales. */
  const adminList = async () => {
    const today = localNow().date;
    const board = await challengeBoard(repo, w, today);
    return {
      today, guide: board.guide, dimensions: DIMENSIONS, ideas: PRACTICE_IDEAS, min_group: MIN_GROUP,
      challenges: board.items.map((b) => ({
        ...b.c, phase: b.phase, end_on: endOn(b.c), time: b.phase === 'active' || b.phase === 'finished' ? timeOf(b.c, today) : null,
        enrolled: b.participants.length, left: b.enrollments.filter((e) => e.status === 'left').length,
        participants: b.participants.map((e) => ({ name: b.nameOf(e.owner_id) ?? '—', me: e.owner_id === COACH_OWNER, show_name: e.show_name, joined_on: e.joined_on })),
        collective: b.collective, reflections: b.participants.filter((e) => e.reflection).length,
        locked: locked(b.c, b.participants.length, today),
      })).reverse(),
    };
  };
  /** Con inscriptos o ya empezada, el objetivo, la frecuencia y las fechas no se tocan: cambiarían lo que la gente aceptó. */
  const locked = (c: Challenge, participants: number, today: string): boolean =>
    c.status === 'published' && (participants > 0 || Boolean(c.start_on && today >= c.start_on));
  const found = async (res: Response, id: string): Promise<Challenge | undefined> => {
    const c = z.string().uuid().safeParse(id).success ? await w.getChallenge(id) : undefined;
    if (!c) fail(res, 404, 'NOT_FOUND', 'No encontramos esa práctica.');
    return c;
  };
  const participantsOf = async (id: string): Promise<number> => (await w.listEnrollments({ challenge: id })).filter((e) => e.status === 'active').length;
  const ready = (c: Challenge, today: string): string | null =>
    !c.start_on ? 'Falta la fecha de inicio.' : !c.days ? 'Falta la duración.' : c.start_on < today ? 'La fecha de inicio ya pasó.' : null;

  router.get('/challenges', handle(async (_req, res) => { res.json(await adminList()); }));

  router.post('/challenges', handle(async (req, res) => {
    const now = new Date().toISOString();
    await w.saveChallenge({
      id: randomUUID(), status: 'draft', ...challengeFields(ChallengeInput.parse(req.body)), messages: [], cancel_note: null,
      published_at: null, cancelled_at: null, created_at: now, updated_at: now,
    });
    res.json(await adminList());
  }));

  router.put('/challenges/:id', handle(async (req, res) => {
    const c = await found(res, req.params.id!);
    if (!c) return;
    if (c.status === 'cancelled') { fail(res, 400, 'INVALID_INPUT', 'Una práctica cancelada no se edita.'); return; }
    const next = challengeFields(ChallengeInput.parse(req.body));
    const today = localNow().date;
    if (locked(c, await participantsOf(c.id), today)) {
      // Campo por campo: el orden de las claves de un objeto guardado no es el mismo que el de uno recién armado.
      const fixed = (x: Pick<Challenge, 'dimension' | 'habit_name' | 'habit' | 'start_on' | 'days'>) => {
        const h = x.habit;
        return JSON.stringify([x.dimension, x.habit_name, x.start_on, x.days, h.kind, h.target, h.unit, h.schedule, h.days, h.quota, h.action, h.cue, h.minimum, h.if_then, h.environment]);
      };
      if (fixed(next) !== fixed(c)) {
        fail(res, 400, 'INVALID_INPUT', 'Ya hay inscriptos o la práctica empezó: el objetivo, la frecuencia y las fechas no se cambian. Si hay un error, avisales con un mensaje.');
        return;
      }
    } else if (c.status === 'published') {
      const missing = ready({ ...c, ...next }, today);
      if (missing) { fail(res, 400, 'INVALID_INPUT', missing); return; }
    }
    await w.saveChallenge({ ...c, ...next, updated_at: new Date().toISOString() });
    res.json(await adminList());
  }));

  router.post('/challenges/:id/publish', handle(async (req, res) => {
    const c = await found(res, req.params.id!);
    if (!c) return;
    if (c.status !== 'draft') { fail(res, 400, 'INVALID_INPUT', 'Esa práctica ya está publicada.'); return; }
    const missing = ready(c, localNow().date);
    if (missing) { fail(res, 400, 'INVALID_INPUT', missing); return; }
    const now = new Date().toISOString();
    await w.saveChallenge({ ...c, status: 'published', published_at: now, updated_at: now });
    res.json(await adminList());
  }));

  /** Excepcional. Los inscriptos la ven como cancelada, con el aviso; sus hábitos y registros quedan. */
  router.post('/challenges/:id/cancel', handle(async (req, res) => {
    const c = await found(res, req.params.id!);
    if (!c) return;
    const today = localNow().date;
    if (c.status !== 'published' || phaseOf(c, today) === 'finished') { fail(res, 400, 'INVALID_INPUT', 'Sólo se cancela una práctica publicada que todavía no terminó.'); return; }
    const now = new Date().toISOString();
    await w.saveChallenge({ ...c, status: 'cancelled', cancel_note: CancelInput.parse(req.body).note ?? null, cancelled_at: now, updated_at: now });
    res.json(await adminList());
  }));

  router.delete('/challenges/:id', handle(async (req, res) => {
    const c = await found(res, req.params.id!);
    if (!c) return;
    if (c.status !== 'draft' && (await w.listEnrollments({ challenge: c.id })).length) {
      fail(res, 400, 'INVALID_INPUT', 'Tiene inscripciones: no se borra, para no perder el historial.');
      return;
    }
    await w.deleteChallenge(c.id);
    res.json(await adminList());
  }));

  router.post('/challenges/:id/messages', handle(async (req, res) => {
    const c = await found(res, req.params.id!);
    if (!c) return;
    if (c.status !== 'published') { fail(res, 400, 'INVALID_INPUT', 'Los mensajes son para prácticas publicadas.'); return; }
    const now = new Date().toISOString();
    await w.saveChallenge({ ...c, messages: [...c.messages, { id: randomUUID(), at: now, text: MessageInput.parse(req.body).text }].slice(-30), updated_at: now });
    res.json(await adminList());
  }));

  router.delete('/challenges/:id/messages/:mid', handle(async (req, res) => {
    const c = await found(res, req.params.id!);
    if (!c) return;
    await w.saveChallenge({ ...c, messages: c.messages.filter((m) => m.id !== req.params.mid), updated_at: new Date().toISOString() });
    res.json(await adminList());
  }));

  // ── biblioteca editable ──
  router.post('/templates', handle(async (req, res) => {
    const input = TemplateInput.parse(req.body);
    const v = normalizeVersion({ ...input, if_then: null, environment: null });
    const t: HabitTemplate = {
      id: randomUUID(), dimension: input.dimension, name: input.name, purpose: input.purpose ?? null, kind: v.kind, target: v.target, unit: v.unit,
      schedule: v.schedule, days: v.days, quota: v.quota, action: v.action, cue: v.cue, minimum: v.minimum, version: 1, archived: false,
    };
    await w.saveTemplate(t);
    res.json({ templates: await w.listTemplates() });
  }));

  router.put('/templates/:id', handle(async (req, res) => {
    const prev = (await w.listTemplates()).find((t) => t.id === req.params.id);
    if (!prev) { fail(res, 404, 'NOT_FOUND', 'No encontramos esa plantilla.'); return; }
    const input = TemplateInput.parse(req.body);
    const v = normalizeVersion({ ...input, if_then: null, environment: null });
    await w.saveTemplate({
      ...prev, dimension: input.dimension, name: input.name, purpose: input.purpose ?? null, kind: v.kind, target: v.target, unit: v.unit,
      schedule: v.schedule, days: v.days, quota: v.quota, action: v.action, cue: v.cue, minimum: v.minimum, version: prev.version + 1,
    });
    res.json({ templates: await w.listTemplates() });
  }));

  /** Sacar de la biblioteca no toca los hábitos que ya se crearon con esa plantilla. */
  router.delete('/templates/:id', handle(async (req, res) => {
    const prev = (await w.listTemplates()).find((t) => t.id === req.params.id);
    if (prev) await w.saveTemplate({ ...prev, archived: true });
    res.json({ templates: await w.listTemplates() });
  }));

  return router;
}
