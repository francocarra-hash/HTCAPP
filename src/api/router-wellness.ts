/**
 * Wellness (PRD "Wellness Operating System" v1.0).
 *   /api/me/wellness/*        → el alumno: sus hábitos, registros, reflexión y devoluciones
 *   /api/training/wellness/*  → el profe: sólo lo que cada alumno compartió
 *
 * La privacidad se resuelve acá, no en las pantallas: toda consulta del profe pasa por
 * `sharedOnly`, y un hábito privado no existe para él (ni su nombre ni sus registros).
 */
import { randomUUID } from 'crypto';
import { Request, Response, Router } from 'express';
import { z, ZodError } from 'zod';
import { authMiddleware, studentMiddleware } from './auth';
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

const same = (a: object, b: object): boolean => JSON.stringify(a) === JSON.stringify(b);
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

// ── alumno ──────────────────────────────────────────────────────────────────

export function createStudentWellnessRouter(repo: TrainingRepository, w: WellnessRepository): Router {
  const router = Router();
  router.use(studentMiddleware);

  const me = async (res: Response): Promise<Student | undefined> => {
    const student = await repo.getStudent(res.locals.studentId as string);
    if (!student) fail(res, 401, 'UNAUTHORIZED', 'El alumno ya no existe.');
    return student;
  };
  /** El hábito, sólo si es del alumno que pregunta. */
  const own = async (res: Response, id: string): Promise<Habit | undefined> => {
    const h = z.string().uuid().safeParse(id).success ? await w.getHabit(id) : undefined;
    if (!h || h.student_id !== res.locals.studentId) { fail(res, 404, 'NOT_FOUND', 'No encontramos ese hábito.'); return undefined; }
    return h;
  };

  const state = async (studentId: string) => {
    const today = localNow().date;
    const [habits, assessments, allTemplates, reflections, reviews, coach] = await Promise.all([
      w.listHabits(studentId), w.listAssessments(studentId), w.listTemplates(), w.listReflections(studentId), w.listReviews(studentId), coachProfile(repo),
    ]);
    const templates = allTemplates.filter((t) => !t.archived);
    const assessment = assessments[assessments.length - 1] ?? null;
    const completed = [...assessments].reverse().find((a) => a.completed_at);
    const sent = reviews.filter((r) => r.sent_at);
    return {
      today, week: weekStart(today), reflection_week: reflectionWeek(today), dimensions: DIMENSIONS, recommended_max: RECOMMENDED_MAX,
      coach: { name: coach.name },
      assessment,
      /** Pasaron 4 semanas del último cuestionario: se ofrece rehacerlo, sin obligar. */
      reassess: Boolean(completed && assessment?.completed_at && addDays(completed.completed_at!.slice(0, 10), REASSESS_DAYS) <= today),
      templates, suggested: suggested(completed, templates, habits),
      habits: await viewsFor(w, habits.filter((h) => h.status !== 'rejected'), today),
      reflections: reflections.slice(-HISTORY_WEEKS),
      reviews: sent.slice(-HISTORY_WEEKS),
      /** Lo que espera al alumno: propuestas del profe y devoluciones sin leer. */
      pending: habits.filter((h) => h.status === 'proposed').length + sent.filter((r) => !r.read_at || r.proposal_status === 'pending').length,
    };
  };
  const send = async (res: Response) => { res.json(await state(res.locals.studentId as string)); };

  router.get('/', handle(async (_req, res) => { if (await me(res)) await send(res); }));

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
    const r = (await w.listReviews(res.locals.studentId as string)).find((x) => x.id === id && x.sent_at);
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

  return router;
}

// ── profe ───────────────────────────────────────────────────────────────────

/** Lo único del alumno que el profe puede ver. */
const sharedOnly = (habits: Habit[]): Habit[] => habits.filter((h) => h.shared);
const VISIBLE: HabitStatus[] = ['proposed', 'active', 'paused', 'integrated'];

export function createCoachWellnessRouter(repo: TrainingRepository, w: WellnessRepository): Router {
  const router = Router();
  router.use(authMiddleware);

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
