/**
 * Alumnos, rutinas y progreso.
 *   /api/login, /api/session  → login con rol (coach o alumno)
 *   /api/training/*           → panel del coach (mismo guard que el resto de la API)
 *   /api/me/*                 → vista del alumno (sólo su propio perfil)
 *
 * No toca el motor de evaluación: las evaluaciones sólo se vinculan por id.
 */
import { Request, Response, Router } from 'express';
import { z, ZodError } from 'zod';
import {
  authEnabled, authMiddleware, bearer, checkPassword, clearLoginFailures, coachUsername, generatePassword,
  hashPassword, issueStudentToken, issueToken, loginBlocked, readToken, recordLoginFailure, renewToken,
  verifyPassword,
} from './auth';
import { accessOf } from '../access/repository';
import { accessView, InviteResult, noteLogin, sendInvite, sessionAllowed, studentGuard, update as updateAccess } from '../access/service';
import { resolveGreeting } from '../access/greeting';
import { CAPACITIES, CapacityId, isCapacity } from '../training/capacities';
import { exerciseName, firstName, fold, parseBody, splitSessions } from '../training/parser';
import { ProcessSchema } from '../training/process';
import { buildProgress, ExerciseInfo, exerciseKey, itemKey } from '../training/progress';
import { exerciseGroups, itemText, Routine, routineFromParsed, RoutineItem, RoutineSchema } from '../training/routine';
import { localNow, nextSessions, ScheduleSchema } from '../training/schedule';
import { Charge, Completion, ExerciseMeta, NewSession, RoutinePlan, StoredSession, Student, TrainingRepository } from '../training/repository';
import { endPlan, PLAN_AHEAD_DAYS, addDaysIso, reschedulePlan, syncPlans } from '../training/routineplan';
import { applyTimer, clampEnd, timerMinutes, timerState } from '../training/timer';
import { buildTimeStats } from '../training/timestats';
import { AttendanceInput, BillingSchema } from '../training/billing';
import {
  ChargeInput, chargeLabel, ChargeUpdate, existingPeriod, PaymentInput, periodKey, ResolveInput, reviewLegacy, ReviewStudent,
} from '../training/charges';
import {
  dataQuality, Execution, prescribedOf, RecordInput, SessionResponse, Source,
} from '../training/execution';
import { buildMonitoring, responseContext, routineDiff } from '../training/monitoring';
import { classAt, ClassHistory, Classification, MUSCLES, PATTERNS, sameClass, StoredClass } from '../training/classify';
import { buildLibrary, classView } from '../training/library';
import { buildAdvances } from '../training/advances';
import { buildLines, buildLoad, lineSummary, Load, LoadInput, loadLines, PERIOD_KINDS, PeriodKind } from '../training/load';
import { doseText, setsFromPlan, trackingOf } from '../training/derive';
import { buildReport, cycleOf, CYCLE_DAYS, ReportInput } from '../training/report';
import { calendarFeed } from './router-calendar';
import { replaceAutoCopies, syncAutoSessions } from '../training/autosession';
import { autoStatus, buildBackup, mailConfig, sendBackup } from '../training/backup';
import { classMinutes } from '../training/calendar';

export interface RoutineItemView extends RoutineItem { capacity: CapacityId | null; video: string | null; /** Explicación de la biblioteca para el alumno. */ purpose: string | null }
export interface SessionView extends Omit<StoredSession, 'routine'> {
  routine: Routine;
  /** Lo que hicieron los alumnos con la sesión (el alumno sólo ve lo suyo). */
  completions: Completion[];
}

const USERNAME = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,30}$/, 'El usuario lleva 3 a 30 caracteres: letras, números, punto, guion o guion bajo.');
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Sex = z.enum(['MALE', 'FEMALE']);
const Status = z.enum(['planned', 'done']);
const opt = <T extends z.ZodTypeAny>(t: T) => t.nullable().optional();
/** Texto de una sesión comparable entre pegados (espacios, guiones y mayúsculas no cuentan). */
const bodyKey = (b: string): string =>
  b.replace(/[–—]/g, '-').replace(/->/g, '→').replace(/\s+/g, ' ').trim().toLowerCase();

const StudentInput = z.object({
  name: z.string().trim().min(1).max(80),
  username: USERNAME.optional(),
  password: z.string().min(6).max(100).optional(),
  age: opt(z.number().int().min(5).max(110)),
  sex: opt(Sex),
  goal: opt(z.string().trim().max(500)),
  notes: opt(z.string().trim().max(10_000)),
});
export const EMAIL = z.string().trim().toLowerCase().email('Ese correo no parece válido.').max(254);
export const GREETING = z.enum(['m', 'f', 'n']);
/** Alta: además de los datos del alumno, su correo y si se le manda la bienvenida. */
const StudentCreateInput = StudentInput.extend({
  email: opt(EMAIL),
  greeting: opt(GREETING),
  /** Mandar el correo de bienvenida y activación al crear. */
  invite: z.boolean().optional(),
});
const StudentPatchInput = StudentInput.omit({ password: true }).partial().extend({
  schedule: ScheduleSchema.nullable().optional(),
  process: ProcessSchema.nullable().optional(),
  billing: BillingSchema.nullable().optional(),
});
export const QUALITY_ASPECTS = ['organizacion', 'transferencia', 'sensibilidad', 'control', 'respiracion', 'rom'] as const;
const QualityInput = z.object({
  exercise_name: z.string().trim().min(1).max(600),
  day: DATE,
  score: z.number().int().min(1).max(5),
  aspects: z.array(z.enum(QUALITY_ASPECTS)).max(6).default([]),
  note: z.string().trim().max(500).nullable().optional(),
});
const ReportPublishInput = z.object({
  start: DATE,
  message: z.string().trim().max(2000).nullable().optional(),
  next_goal: z.string().trim().max(1000).nullable().optional(),
});
const ImportInput = z.object({
  text: z.string().min(1).max(200_000),
  student_ids: z.array(z.string().uuid()).min(1),
  default_date: DATE.optional(),
});
const RoutineSessionInput = z.object({
  date: DATE,
  title: z.string().trim().max(200).nullable().optional(),
  status: Status.default('planned'),
  participant_ids: z.array(z.string().uuid()).min(1),
  routine: RoutineSchema,
});
const SessionPatchInput = z.object({
  date: DATE.optional(),
  title: z.string().trim().max(200).nullable().optional(),
  body: z.string().max(20_000).optional(),
  status: Status.optional(),
  routine: RoutineSchema.optional(),
  participant_ids: z.array(z.string().uuid()).min(1).optional(),
  /** Por qué se modificó la programación (opcional; queda en el registro de cambios). */
  change_category: z.enum(['progresar', 'mantener', 'reducir', 'cambiar_ejercicios', 'adaptar']).nullable().optional(),
  change_reason: z.string().trim().max(300).nullable().optional(),
});
const VideoUrl = z.string().trim().max(500).regex(/^https?:\/\/\S+$/, 'El video tiene que ser un link que empiece con http.');
/** Músculos de un ejercicio: un mismo músculo no puede ser principal y secundario a la vez. */
const MusclesInput = z.object({
  main: z.array(z.string().trim().min(1).max(40)).max(6),
  secondary: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
}).refine((m) => !m.main.some((x) => m.secondary.includes(x)), 'Un mismo músculo no puede ser principal y secundario a la vez.');
const ExerciseInput = z.object({
  name: z.string().trim().min(1).max(140),
  video_url: VideoUrl.nullable().optional().or(z.literal('').transform(() => null)),
  capacity: z.string().nullable().optional().refine((v) => v == null || isCapacity(v), 'Capacidad inválida'),
  description: z.string().trim().max(1000).nullable().optional(),
  purpose: z.string().trim().max(400, 'La explicación para el alumno no puede pasar los 400 caracteres.').nullable().optional(),
  easier_key: z.string().trim().max(200).nullable().optional(),
  // Carga: patrón principal (uno de la lista o uno propio), lateralidad, músculos y equivalencias.
  pattern: z.string().trim().min(1).max(60).nullable().optional(),
  laterality: z.enum(['bilateral', 'unilateral']).nullable().optional(),
  muscles: MusclesInput.nullable().optional(),
  contacts_per_rep: z.number().min(0.5).max(20).nullable().optional(),
  applies: z.boolean().optional(),
  /** Desde cuándo vale un cambio de clasificación: siempre (corrige lo anterior) o desde hoy. */
  scope: z.enum(['siempre', 'desde_hoy']).optional(),
  /** El profe revisó la clasificación y la confirma: queda validada (no se vuelve a pedir ni se pisa con sugerencias). */
  validate: z.boolean().optional(),
});
/** Ejercicios de una rutina recién guardada, para ver cuáles faltan validar. */
const ReviewInput = z.object({ routine: RoutineSchema });
/** Confirmación del profe desde la ventana de revisión: capacidad, patrón y músculos de cada ejercicio. */
const ValidateInput = z.object({
  items: z.array(z.object({
    key: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(140),
    capacity: z.string().nullable().refine((v) => v == null || isCapacity(v), 'Capacidad inválida'),
    pattern: z.string().trim().min(1).max(60).nullable(),
    muscles: MusclesInput.nullable(),
  })).min(1).max(200),
});
const ProgressInput = z.object({
  checks: z.array(z.string().max(60)).max(400).optional(),
  notes: z.record(z.string().max(60), z.string().max(600)).optional(),
});
const CompleteInput = ProgressInput.extend({
  feeling: z.number().int().min(1).max(5).nullable().optional(),
  comment: z.string().trim().max(1000).nullable().optional(),
  /** Con cronómetro: la hora de fin (corregida por el alumno si se olvidó de frenarlo) y el esfuerzo, opcional. */
  ended_at: z.string().datetime().optional(),
  srpe: z.number().int().min(0).max(10).nullable().optional(),
});
const TimerInput = z.object({ action: z.enum(['start', 'pause', 'resume', 'stop', 'reopen']) });
const Weekdays = z.array(z.number().int().min(0).max(6)).min(1, 'Elegí al menos un día.').max(7).transform((d) => [...new Set(d)].sort((a, b) => a - b));
const PlanInput = z.object({
  student_ids: z.array(z.string().uuid()).min(1),
  title: z.string().trim().max(200).nullable().optional(),
  routine: RoutineSchema,
  weekdays: Weekdays,
  start_on: DATE,
  end_on: DATE.nullable().optional(),
}).refine((p) => !p.end_on || p.end_on >= p.start_on, 'La fecha de fin no puede ser anterior al inicio.');
const PlanPatchInput = z.object({ weekdays: Weekdays.optional(), start_on: DATE.optional(), end_on: DATE.nullable().optional() });

function slugUsername(name: string): string {
  return fold(firstName(name)).replace(/[^a-z0-9]/g, '').slice(0, 20) || 'alumno';
}

const fail = (res: Response, status: number, error: string, message: string): void => {
  res.status(status).json({ error, message });
};

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response): void => {
    fn(req, res).catch((err: unknown) => {
      if (err instanceof ZodError) {
        res.status(400).json({ error: 'INVALID_INPUT', message: err.issues.map((i) => i.message).join('; '), issues: err.issues });
        return;
      }
      if (err instanceof Error && err.message === 'USERNAME_TAKEN') {
        fail(res, 409, 'USERNAME_TAKEN', 'Ese usuario ya existe.');
        return;
      }
      console.error('[training]', err);
      fail(res, 500, 'SYSTEM_ERROR', err instanceof Error ? err.message : 'unknown');
    });
  };
}

// ── biblioteca / capacidades ────────────────────────────────────────────────

/** Patrones y músculos disponibles: los de la lista y los que el profe ya haya creado en la biblioteca. */
function classOptions(meta: StoredClass[]) {
  const used = (pick: (m: StoredClass) => Array<string | null | undefined>, base: ReadonlyArray<{ id: string; label: string }>) => {
    const ids = new Set(base.map((x) => x.id));
    const extra = [...new Set(meta.flatMap((m) => pick(m)).filter((x): x is string => Boolean(x) && !ids.has(x!)))].sort((a, b) => a.localeCompare(b));
    return [...base, ...extra.map((x) => ({ id: x, label: x }))];
  };
  return {
    patterns: used((m) => [m.pattern], PATTERNS),
    muscles: used((m) => [...(m.muscles?.main ?? []), ...(m.muscles?.secondary ?? [])], MUSCLES),
  };
}

async function exerciseInfo(repo: TrainingRepository): Promise<ExerciseInfo> {
  const lib = buildLibrary(await repo.listExerciseMeta());
  const hist = new Map<string, ClassHistory[]>();
  for (const h of await repo.listExerciseHistory()) hist.set(h.key, [...(hist.get(h.key) ?? []), h]);
  return (key, name, day) => {
    const m = lib.meta.get(key);
    // Validado por el profe: rige lo guardado. Pendiente: lo guardado y, donde falta, lo sugerido.
    const cur = lib.resolve(key, name);
    // La clasificación que regía ese día (un cambio «desde hoy» no toca lo anterior).
    const c = classAt(cur, hist.get(key), day);
    return {
      name: m?.name, capacity: c.capacity, video: m?.video_url ?? null, easier: m?.easier_key ?? null, purpose: m?.purpose ?? null,
      pattern: c.pattern, laterality: c.laterality, muscles: c.muscles, contacts_per_rep: c.contacts_per_rep, applies: c.applies,
      muscles_auto: c === cur && cur.auto.muscles,
    };
  };
}

/** Rutina guardada o, si la sesión se cargó como texto, derivada del texto. */
function routineOf(s: StoredSession, students: Map<string, Student>): Routine {
  if (s.routine) return s.routine;
  const participants = s.participant_ids
    .map((id) => students.get(id))
    .filter((x): x is Student => Boolean(x))
    .map((x) => ({ id: x.id, name: x.name, username: x.username }));
  return routineFromParsed(parseBody(s.body, participants));
}

/** Agrega la capacidad de cada ejercicio (para los colores y los beneficios). */
function withCapacities(r: Routine, info: ExerciseInfo): Routine {
  return {
    ...r,
    blocks: r.blocks.map((b) => ({
      ...b,
      groups: b.groups.map((g) => ({
        ...g,
        items: g.items.map((it): RoutineItemView => {
          const meta = b.kind === 'notes' ? null : info(itemKey(it), it.name);
          return { ...it, capacity: it.who ? null : meta?.capacity ?? null, video: meta?.video ?? null, purpose: meta?.purpose ?? null };
        }),
      })),
    })),
  };
}

async function sessionViews(repo: TrainingRepository, list: StoredSession[], onlyStudent?: string): Promise<SessionView[]> {
  const students = new Map((await repo.listStudents()).map((s) => [s.id, s]));
  const info = await exerciseInfo(repo);
  const completions = await repo.listCompletions({ sessionIds: list.map((s) => s.id), ...(onlyStudent ? { studentId: onlyStudent } : {}) });
  return list.map((s) => ({
    ...s,
    routine: withCapacities(routineOf(s, students), info),
    completions: completions.filter((c) => c.session_id === s.id),
  }));
}

/** Programaciones vigentes de un alumno, con la rutina lista para mostrar. */
async function planViews(repo: TrainingRepository, studentId: string) {
  const info = await exerciseInfo(repo);
  return (await repo.listRoutinePlans({ studentId, active: true })).map((p) => ({ ...p, routine: withCapacities(p.routine, info) }));
}

/** Tiempos de entrenamiento de un alumno (semana, mes, promedio, previsto, horarios e historial). */
async function timeStatsFor(repo: TrainingRepository, student: Student) {
  const [sessions, completions, responses, attendance] = await Promise.all([
    repo.listSessions(student.id), repo.listCompletions({ studentId: student.id }), repo.listResponses({ studentId: student.id }), repo.listAttendance(student.id),
  ]);
  const all = new Map((await repo.listStudents()).map((x) => [x.id, x]));
  const own = new Map(completions.map((c) => [c.session_id, c]));
  const resp = new Map(responses.map((r) => [r.session_id, r]));
  const away = new Set(attendance.filter((a) => a.mark === 'a' || a.mark === 'e').map((a) => a.day));
  const mine = firstName(student.name);
  return buildTimeStats(sessions.map((s) => {
    const c = own.get(s.id);
    const r = resp.get(s.id);
    const routine = routineOf(s, all);
    const finished = Boolean(c?.completed_at);
    const total = routine.blocks.filter((b) => b.kind !== 'notes').flatMap((b) => b.groups.flatMap((g) => g.items))
      .filter((it) => !it.who || fold(it.who) === fold(mine)).length;
    return {
      id: s.id, date: s.date, title: s.title,
      done: r?.status !== 'anulada' && (finished || (s.status === 'done' && !away.has(s.date))),
      minutes: r?.duration_min ?? null, est_min: routine.est_min ?? null,
      // El reloj sólo vale si la sesión se guardó: un entrenamiento en curso es un borrador.
      started_at: finished ? c!.started_at : null, ended_at: finished ? c!.ended_at : null, pauses: c?.pauses ?? [],
      checks: finished ? c!.checks.length : null, total: finished ? total : null,
    };
  }), localNow().date, (iso) => localNow(new Date(iso)).time);
}

async function studentProfile(repo: TrainingRepository, student: Student, onlyOwnCompletions: boolean, skip?: Set<string>) {
  await syncPlans(repo, localNow().date, student.id);
  const sessions = await sessionViews(repo, await repo.listSessions(student.id), onlyOwnCompletions ? student.id : undefined);
  // El progreso cuenta lo realizado: sesiones hechas o asignadas que el alumno terminó.
  const done = sessions.filter((s) => !skip?.has(s.id) && (s.status === 'done' || s.completions.some((c) => c.student_id === student.id && c.completed_at)));
  const progress = buildProgress(student.name, done, await exerciseInfo(repo));
  const all = new Map((await repo.listStudents()).map((s) => [s.id, s]));
  const partnerCount = new Map<string, number>();
  for (const s of sessions) {
    for (const p of s.participant_ids) if (p !== student.id) partnerCount.set(p, (partnerCount.get(p) ?? 0) + 1);
  }
  const partners = [...partnerCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, shared]) => ({ id, name: all.get(id)?.name ?? '—', shared }));
  return {
    student, sessions, progress, partners, next_sessions: nextSessions(student.schedule, 3),
    quality: await repo.listQuality(student.id),
  };
}

/**
 * Lo que quedó registrado de un alumno en cada sesión (series por ejercicio, esfuerzo y minutos),
 * para que el profe lo lea al lado de lo que indicó. No incluye lo tomado de la planificación.
 */
async function doneFor(repo: TrainingRepository, studentId: string, sessionId?: string) {
  const filter = { studentId, ...(sessionId ? { sessionId } : {}) };
  const [executions, responses] = await Promise.all([repo.listExecutions(filter), repo.listResponses(filter)]);
  type Done = { items: Record<string, { sets: Execution['sets']; notes: string | null; source: Source }>; srpe: number | null; minutes: number | null; note: string | null };
  const out: Record<string, Done> = {};
  const at = (id: string): Done => (out[id] ??= { items: {}, srpe: null, minutes: null, note: null });
  for (const e of executions) {
    if (e.origin === 'plan') continue;
    at(e.session_id).items[e.item_id] = { sets: e.sets, notes: e.notes, source: e.source };
  }
  for (const r of responses) {
    if (r.srpe == null && r.duration_min == null && !r.note) continue;
    Object.assign(at(r.session_id), { srpe: r.srpe, minutes: r.duration_min, note: r.note });
  }
  return out;
}

// ── lo realizado: registro por serie y respuesta a la sesión ────────────────

type RecordBody = ReturnType<typeof RecordInput.parse>;

/** JSON con las claves ordenadas: Postgres (jsonb) devuelve los objetos con otro orden de claves. */
const stableJson = (v: unknown): string => JSON.stringify(v, (_k, x) =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
    : x);

/**
 * Guarda lo realizado por un alumno en una sesión. Cada ejercicio queda con la
 * foto de lo indicado en ese momento; corregir algo ya registrado sube la
 * versión y deja la anterior en el registro de cambios. El alumno no pisa lo
 * que registró el profe.
 */
async function saveRecord(
  repo: TrainingRepository, session: StoredSession, student: Student, body: RecordBody, source: Source,
): Promise<{ executions: Execution[]; response: SessionResponse | null; skipped: string[] }> {
  const students = new Map((await repo.listStudents()).map((x) => [x.id, x]));
  let routine = routineOf(session, students);
  // Sesión cargada como texto: se fija la rutina derivada para que los ids de los ejercicios no cambien.
  if (!session.routine) {
    const fixed = await repo.updateSession(session.id, { routine });
    routine = fixed?.routine ?? routine;
  }
  const info = await exerciseInfo(repo);
  const items = new Map<string, { it: RoutineItem; block: { title: string; rounds: number | null } }>();
  for (const b of routine.blocks) {
    if (b.kind === 'notes') continue;
    for (const g of b.groups) for (const it of g.items) items.set(it.id, { it, block: { title: b.title, rounds: b.rounds } });
  }
  const existing = new Map((await repo.listExecutions({ sessionId: session.id, studentId: student.id })).map((e) => [e.item_id, e]));
  const actor = source === 'coach' ? 'coach' : `client:${student.id}`;
  const reason = body.reason || null;
  const skipped: string[] = [];
  for (const d of body.executions) {
    const found = items.get(d.item_id);
    if (!found) { skipped.push(d.item_id); continue; }
    const prev = existing.get(d.item_id);
    if (source === 'client' && prev?.source === 'coach') { skipped.push(d.item_id); continue; }
    const empty = !d.sets.length && !d.notes;
    if (empty) {
      if (prev) {
        const gone = await repo.deleteExecution(session.id, student.id, d.item_id);
        if (gone) await repo.addChange({ entity: 'execution', entity_id: gone.id, student_id: student.id, session_id: session.id, action: 'delete', actor, category: null, reason, before: gone, after: null });
      }
      continue;
    }
    const name = info(itemKey(found.it), found.it.name).name ?? found.it.name;
    const sets = [...d.sets].sort((a, b) => a.n - b.n || (a.side ?? '').localeCompare(b.side ?? ''));
    const draft = {
      session_id: session.id, student_id: student.id, item_id: d.item_id, day: session.date,
      exercise_key: itemKey(found.it), exercise_name: name || found.it.name, variant: d.variant, tracking: d.tracking,
      load_config: d.load_config, assistance: d.assistance, body_mass_kg: d.body_mass_kg,
      // La foto de lo indicado se toma la primera vez y no se reescribe.
      prescribed: prev?.prescribed ?? prescribedOf(found.it, found.block),
      sets, notes: d.notes, source, data_quality: dataQuality(d.tracking, d.load_config, sets),
    };
    if (prev && stableJson({ ...prev, id: 0, version: 0, created_at: 0, updated_at: 0 }) === stableJson({ ...prev, ...draft, id: 0, version: 0, created_at: 0, updated_at: 0 })) continue;
    const { execution, before } = await repo.saveExecution(draft);
    await repo.addChange({
      entity: 'execution', entity_id: execution.id, student_id: student.id, session_id: session.id,
      action: before ? 'update' : 'create', actor, category: null, reason: before ? reason : null, before, after: execution,
    });
  }
  let response: SessionResponse | null = (await repo.listResponses({ sessionId: session.id, studentId: student.id }))[0] ?? null;
  if (body.response) {
    // Anular una sesión es una decisión del profe.
    const r = source === 'client' && body.response.status === 'anulada' ? { ...body.response, status: null } : body.response;
    const prev = response;
    // El alumno no pisa la respuesta que registró el profe.
    const blocked = source === 'client' && prev?.source === 'coach';
    const same = blocked || prev && (['srpe', 'duration_min', 'status', 'fatigue', 'soreness', 'pain', 'pain_area', 'recovery', 'note'] as const).every((k) => prev[k] === r[k]);
    if (!same) {
      const saved = await repo.saveResponse({ session_id: session.id, student_id: student.id, ...r, source });
      response = saved.response;
      await repo.addChange({
        entity: 'response', entity_id: `${session.id}:${student.id}`, student_id: student.id, session_id: session.id,
        action: saved.before ? 'update' : 'create', actor, category: null, reason: saved.before ? reason : null, before: saved.before, after: saved.response,
      });
    }
  }
  return { executions: await repo.listExecutions({ sessionId: session.id, studentId: student.id }), response, skipped };
}

async function monitoringFor(repo: TrainingRepository, student: Student) {
  const sessions = await sessionViews(repo, await repo.listSessions(student.id), student.id);
  return buildMonitoring({
    today: localNow().date,
    studentName: student.name,
    studentId: student.id,
    sessions: sessions.map((x) => {
      const c = x.completions.find((y) => y.student_id === student.id);
      return { id: x.id, date: x.date, status: x.status, routine: x.routine, checks: c ? c.checks : null, completed_at: c?.completed_at ?? null };
    }),
    executions: await repo.listExecutions({ studentId: student.id }),
    responses: await repo.listResponses({ studentId: student.id }),
    attendance: (await repo.listAttendance(student.id)).map((a) => ({ day: a.day, mark: a.mark })),
    changes: await repo.listChanges({ studentId: student.id }),
    info: await exerciseInfo(repo),
  });
}

/** Todo lo que necesita el cálculo de carga de un alumno. */
async function loadInputFor(repo: TrainingRepository, student: Student): Promise<LoadInput> {
  const sessions = await sessionViews(repo, await repo.listSessions(student.id), student.id);
  return {
    today: localNow().date,
    studentId: student.id,
    studentName: student.name,
    sessions: sessions.map((x) => {
      const c = x.completions.find((y) => y.student_id === student.id);
      return { id: x.id, date: x.date, status: x.status, title: x.title, routine: x.routine, checks: c ? c.checks : null, completed_at: c?.completed_at ?? null };
    }),
    executions: await repo.listExecutions({ studentId: student.id }),
    responses: await repo.listResponses({ studentId: student.id }),
    attendance: (await repo.listAttendance(student.id)).map((a) => ({ day: a.day, mark: a.mark })),
    info: await exerciseInfo(repo),
    quality: await repo.listQuality(student.id),
  };
}

const periodQuery = (q: Request['query']): { kind: PeriodKind; anchor: string | null } => ({
  kind: PERIOD_KINDS.includes(q.period as PeriodKind) ? (q.period as PeriodKind) : 'semana',
  anchor: typeof q.anchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.anchor) ? q.anchor : null,
});

/**
 * Para anotar sin escribir de más: las series que salen de lo indicado en cada
 * ejercicio (lo mismo que usa la carga como estimación) y lo último que hizo el
 * alumno en ese ejercicio, con su peso.
 */
async function recordContext(repo: TrainingRepository, session: StoredSession, student: Student) {
  const input = await loadInputFor(repo, student);
  const { lines } = buildLines(input);
  const mine = input.sessions.find((x) => x.id === session.id);
  const plan: Record<string, { tracking: string; sets: ReturnType<typeof setsFromPlan> }> = {};
  const last: Record<string, { day: string; text: string; load_kg: number | null }> = {};
  for (const b of mine?.routine.blocks ?? []) {
    if (b.kind === 'notes') continue;
    for (const g of b.groups) {
      for (const it of g.items) {
        const key = itemKey(it);
        if (!key) continue;
        const dose = doseText(it);
        const sets = setsFromPlan(dose, b.rounds);
        plan[it.id] = { tracking: trackingOf(input.info(key, it.name, session.date).capacity, dose, sets), sets };
        const prev = lines.filter((l) => l.exercise_key === key && l.done && l.done.sets > 0 && l.session_id !== session.id && l.day <= session.date).pop();
        if (prev) {
          const live = prev.rounds.filter((r) => r.done !== 'no');
          const loads = live.map((r) => r.load_kg).filter((v): v is number => v != null);
          const reps = live.map((r) => (r.reps != null ? `${r.reps}` : r.secs != null ? `${r.secs} s` : '—'));
          last[it.id] = {
            day: prev.day, load_kg: loads.length ? Math.max(...loads) : null,
            text: `${new Set(reps).size === 1 ? `${live.length}×${reps[0]}` : reps.join(' · ')}${loads.length ? ` · ${Math.max(...loads)} kg` : ''}`,
          };
        }
      }
    }
  }
  return { plan, last };
}

// ── informes de 4 semanas ───────────────────────────────────────────────────

const isRealized = (s: SessionView, studentId: string): boolean =>
  s.status === 'done' || s.completions.some((c) => c.student_id === studentId && c.completed_at);

async function reportInput(repo: TrainingRepository, student: Student): Promise<ReportInput & { firstDate: string | null }> {
  const sessions = await sessionViews(repo, await repo.listSessions(student.id), student.id);
  const done = sessions.filter((s) => isRealized(s, student.id));
  return {
    studentName: student.name,
    sessions: done,
    completions: sessions.flatMap((s) => s.completions.filter((c) => c.student_id === student.id).map((c) => ({ ...c, date: s.date }))),
    attendance: await repo.listAttendance(student.id),
    schedule: student.schedule,
    info: await exerciseInfo(repo),
    quality: await repo.listQuality(student.id),
    firstDate: done[0]?.date ?? null,
  };
}

/** Ciclo en curso y el último terminado (el que toca entregar). */
function cyclesFor(firstDate: string | null) {
  if (!firstDate) return { current: null, last_complete: null };
  const today = localNow().date;
  const current = cycleOf(firstDate, today);
  const prevEnd = new Date(`${current.start}T12:00:00Z`);
  prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);
  const last = current.n > 1 ? cycleOf(firstDate, prevEnd.toISOString().slice(0, 10)) : null;
  return { current, last_complete: last };
}

// ── login ───────────────────────────────────────────────────────────────────

export function createAuthRouter(repo: TrainingRepository): Router {
  const router = Router();

  router.post('/login', handle(async (req, res) => {
    const { username, password } = (req.body ?? {}) as { username?: string; password?: string };
    const user = (username ?? '').trim().toLowerCase();
    const key = `${req.ip}:${user}`;
    if (loginBlocked(key)) {
      fail(res, 429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos. Esperá 15 minutos.');
      return;
    }
    if (!user || user === coachUsername()) {
      if (!authEnabled()) {
        res.json({ token: null, auth_enabled: false, role: 'coach' });
        return;
      }
      if (!password || !verifyPassword(password)) {
        recordLoginFailure(key);
        fail(res, 401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos.');
        return;
      }
      clearLoginFailures(key);
      res.json({ token: issueToken(), auth_enabled: true, role: 'coach' });
      return;
    }
    // El alumno entra con su usuario o con su correo.
    const access = accessOf(repo);
    let found = await repo.findByUsername(user);
    if (!found && user.includes('@')) {
      const byMail = await access.findByEmail(user);
      const hash = byMail && (await repo.getPasswordHash(byMail.student_id));
      if (byMail && hash) found = { id: byMail.student_id, password_hash: hash };
    }
    if (!found || !password || !checkPassword(password, found.password_hash)) {
      recordLoginFailure(key);
      fail(res, 401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos.');
      return;
    }
    clearLoginFailures(key);
    // Recién con la contraseña correcta se dice que el acceso está suspendido: no revela nada a quien prueba usuarios.
    if ((await access.get(found.id)).suspended_at) {
      fail(res, 403, 'ACCESS_SUSPENDED', 'Tu acceso está suspendido. Hablá con tu profe.');
      return;
    }
    await noteLogin(access, found.id);
    const student = await repo.getStudent(found.id);
    res.json({ token: issueStudentToken(found.id), auth_enabled: authEnabled(), role: 'student', name: student?.name });
  }));

  /** Quién es el dueño del token (para que el front arranque en la vista correcta). */
  router.get('/session', handle(async (req, res) => {
    const p = readToken(bearer(req));
    if (p?.sub === 'student' && p.sid) {
      const s = await repo.getStudent(p.sid);
      if (!s) {
        fail(res, 401, 'UNAUTHORIZED', 'El alumno ya no existe.');
        return;
      }
      // Acceso suspendido, o sesión anterior a un cambio de contraseña: hay que volver a entrar.
      if (!(await sessionAllowed(accessOf(repo), p))) {
        fail(res, 401, 'UNAUTHORIZED', 'Login required.');
        return;
      }
      // Abrir la app con la sesión ya iniciada también cuenta como ingreso (a lo sumo una vez por hora).
      await noteLogin(accessOf(repo), s.id, { minGapMs: 3_600_000 });
      res.json({ role: 'student', auth_enabled: authEnabled(), student: { id: s.id, name: s.name }, token: renewToken(p) });
      return;
    }
    if (p?.sub === 'coach' || !authEnabled()) {
      res.json({ role: 'coach', auth_enabled: authEnabled(), coach_user: coachUsername(), token: p ? renewToken(p) : null });
      return;
    }
    fail(res, 401, 'UNAUTHORIZED', 'Login required.');
  }));

  return router;
}

// ── panel del coach ─────────────────────────────────────────────────────────

export function createTrainingRouter(repo: TrainingRepository): Router {
  const router = Router();
  router.use(authMiddleware);

  router.get('/students', handle(async (_req, res) => {
    await syncPlans(repo, localNow().date);
    const [students, sessions, completions] = await Promise.all([
      repo.listStudents(), repo.listSessions(), repo.listCompletions({}),
    ]);
    const names = new Map(students.map((s) => [s.id, s.name]));
    const today = localNow().date;
    res.json({
      students: students.map((s) => {
        const mine = sessions.filter((x) => x.participant_ids.includes(s.id));
        const own = completions.filter((c) => c.student_id === s.id);
        const doneIds = new Set(own.filter((c) => c.completed_at).map((c) => c.session_id));
        const realized = mine.filter((x) => x.status === 'done' || doneIds.has(x.id));
        const lastCompleted = own.map((c) => c.completed_at).filter(Boolean).sort().pop() ?? null;
        const partners = new Set(mine.flatMap((x) => x.participant_ids).filter((p) => p !== s.id));
        return {
          ...s,
          sessions_count: realized.length,
          first_date: realized[0]?.date ?? null,
          last_date: realized[realized.length - 1]?.date ?? null,
          pending_count: mine.filter((x) => x.status === 'planned' && !doneIds.has(x.id) && x.date >= today).length,
          last_completed_at: lastCompleted,
          // Notas o comentario que dejó al terminar una rutina en la última semana: el profe lo ve en la lista.
          notes_recent: own.filter((c) => c.completed_at && c.completed_at.slice(0, 10) >= addDaysIso(today, -7))
            .reduce((n, c) => n + Object.values(c.notes).filter((v) => v.trim()).length + (c.comment ? 1 : 0), 0),
          next_session: nextSessions(s.schedule, 1)[0] ?? null,
          partners: [...partners].map((p) => names.get(p) ?? '—'),
        };
      }),
    });
  }));

  router.post('/students', handle(async (req, res) => {
    const input = StudentCreateInput.parse(req.body);
    const access = accessOf(repo);
    if (input.invite && !input.email) {
      fail(res, 400, 'EMAIL_REQUIRED', 'Para mandar la bienvenida hace falta el correo del alumno.');
      return;
    }
    if (input.email && (await access.findByEmail(input.email))) {
      fail(res, 409, 'EMAIL_TAKEN', 'Ese correo ya lo usa otro alumno.');
      return;
    }
    let username = input.username ?? slugUsername(input.name);
    if (username === coachUsername()) {
      fail(res, 409, 'USERNAME_TAKEN', 'Ese usuario está reservado para el profe.');
      return;
    }
    if (!input.username) {
      // Usuario automático: nombre, y si ya existe, nombre2, nombre3…
      const base = username;
      for (let n = 2; await repo.findByUsername(username); n++) username = `${base}${n}`;
    }
    const password = input.password ?? generatePassword(firstName(input.name));
    const student = await repo.createStudent({
      name: input.name, username, password_hash: hashPassword(password),
      age: input.age ?? null, sex: input.sex ?? null, goal: input.goal ?? null, notes: input.notes ?? null,
    });
    // El alumno queda creado pase lo que pase con el correo: si el envío falla, el profe lo ve y reintenta.
    let invite: InviteResult | null = null;
    try {
      await updateAccess(access, student.id, { email: input.email ?? null, greeting: input.greeting ?? null });
      if (input.invite) invite = await sendInvite(repo, student);
    } catch (e) {
      console.error('[acceso] el alumno se creó, pero falló el alta de su acceso:', e instanceof Error ? e.message : e);
      invite = input.invite ? { ok: false, status: 'failed', error: 'El alumno se creó, pero no se pudo mandar la invitación. Reintentá desde su perfil.' } : null;
    }
    res.status(201).json({ student, password, invite, access: accessView(await access.get(student.id), student) });
  }));

  router.get('/students/:id', handle(async (req, res) => {
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const profile = await studentProfile(repo, student, false);
    res.json({
      ...profile, assessment_ids: await repo.listAssessmentLinks(student.id), plans: await planViews(repo, student.id),
      done: await doneFor(repo, student.id),
    });
  }));

  router.get('/students/:id/time', handle(async (req, res) => {
    const student = await repo.getStudent(req.params.id!);
    if (!student) { fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.'); return; }
    res.json(await timeStatsFor(repo, student));
  }));

  // ── asignación semanal de rutinas ──
  /** Asignar una rutina para ciertos días de la semana: una programación por alumno. */
  router.post('/plans', handle(async (req, res) => {
    const input = PlanInput.parse(req.body);
    const found = await Promise.all(input.student_ids.map((id) => repo.getStudent(id)));
    if (found.some((s) => !s)) { fail(res, 400, 'INVALID_INPUT', 'Hay alumnos inexistentes.'); return; }
    const plans: RoutinePlan[] = [];
    for (const id of [...new Set(input.student_ids)]) {
      plans.push(await repo.createRoutinePlan({
        student_id: id, title: input.title ?? null, routine: input.routine as Routine, weekdays: input.weekdays,
        start_on: input.start_on, end_on: input.end_on ?? null,
      }));
    }
    await syncPlans(repo, localNow().date);
    res.status(201).json({ plans });
  }));
  router.patch('/plans/:id', handle(async (req, res) => {
    const patch = PlanPatchInput.parse(req.body);
    const plan = await repo.getRoutinePlan(req.params.id!);
    if (!plan || plan.ended_at) { fail(res, 404, 'NOT_FOUND', 'Esa programación ya no existe.'); return; }
    const start = patch.start_on ?? plan.start_on;
    const end = patch.end_on === undefined ? plan.end_on : patch.end_on;
    if (end && end < start) { fail(res, 400, 'INVALID_INPUT', 'La fecha de fin no puede ser anterior al inicio.'); return; }
    res.json({ plan: await reschedulePlan(repo, plan, patch, localNow().date) });
  }));
  /** Baja: deja de repetirse. El historial queda como está. */
  router.post('/plans/:id/end', handle(async (req, res) => {
    const plan = await repo.getRoutinePlan(req.params.id!);
    if (!plan) { fail(res, 404, 'NOT_FOUND', 'Esa programación ya no existe.'); return; }
    res.json({ plan: plan.ended_at ? plan : await endPlan(repo, plan, localNow().date) });
  }));

  router.patch('/students/:id', handle(async (req, res) => {
    const patch = StudentPatchInput.parse(req.body);
    if (patch.username === coachUsername()) {
      fail(res, 409, 'USERNAME_TAKEN', 'Ese usuario está reservado para el profe.');
      return;
    }
    // La fecha del link de pago la pone el servidor (se compara con la de los pagos registrados).
    if (patch.billing?.pago_link) {
      const prev = (await repo.getStudent(req.params.id!))?.billing?.pago_link;
      const l = patch.billing.pago_link;
      const same = prev && prev.url === l.url && prev.monto === l.monto && prev.moneda === l.moneda && prev.detalle === l.detalle;
      patch.billing = { ...patch.billing, pago_link: { ...l, creado: same ? prev.creado : new Date().toISOString() } };
    }
    const student = await repo.updateStudent(req.params.id!, patch);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    res.json({ student, next_sessions: nextSessions(student.schedule, 3) });
  }));

  router.post('/students/:id/password', handle(async (req, res) => {
    const { password: given } = z.object({ password: z.string().min(6).max(100).optional() }).parse(req.body ?? {});
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const password = given ?? generatePassword(firstName(student.name));
    await repo.setPasswordHash(student.id, hashPassword(password));
    // La contraseña anterior deja de servir: también las sesiones abiertas con ella y los enlaces pendientes.
    const access = accessOf(repo);
    await access.revokeTokens(student.id);
    await updateAccess(access, student.id, { sessions_from: new Date().toISOString() });
    res.json({ username: student.username, password });
  }));

  router.delete('/students/:id', handle(async (req, res) => {
    const ok = await repo.deleteStudent(req.params.id!);
    if (!ok) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    res.json({ ok: true });
  }));

  // ── biblioteca de ejercicios ──
  router.get('/exercises', handle(async (_req, res) => {
    const [sessions, students, meta] = await Promise.all([repo.listSessions(), repo.listStudents(), repo.listExerciseMeta()]);
    const byId = new Map(students.map((s) => [s.id, s]));
    interface Agg { names: Map<string, number>; uses: number; students: Set<string>; last_date: string; last_text: string }
    const agg = new Map<string, Agg>();
    for (const s of sessions) {
      for (const g of exerciseGroups(routineOf(s, byId))) {
        for (const it of g) {
          if (it.who) continue;
          const display = exerciseName(itemText(it));
          if (!display) continue;
          const key = itemKey(it);
          const a = agg.get(key) ?? { names: new Map(), uses: 0, students: new Set(), last_date: '', last_text: '' };
          a.names.set(it.name, (a.names.get(it.name) ?? 0) + 1);
          a.uses++;
          s.participant_ids.forEach((p) => a.students.add(p));
          if (s.date >= a.last_date) { a.last_date = s.date; a.last_text = itemText(it); }
          agg.set(key, a);
        }
      }
    }
    const lib = buildLibrary(meta);
    const keys = new Set([...agg.keys(), ...lib.meta.keys()]);
    const exercises = [...keys].map((key) => {
      const a = agg.get(key);
      const m = lib.meta.get(key);
      const top = a ? [...a.names.entries()].sort((x, y) => y[1] - x[1])[0]![0] : '';
      const name = m?.name ?? top.charAt(0).toUpperCase() + top.slice(1);
      return {
        key, name,
        ...classView(lib.resolve(key, name)),
        description: m?.description ?? null,
        purpose: m?.purpose ?? null,
        video_url: m?.video_url ?? null,
        easier_key: m?.easier_key ?? null,
        custom: m?.custom ?? false,
        uses: a?.uses ?? 0,
        students: a ? [...a.students].map((id) => byId.get(id)?.name ?? '—') : [],
        last_date: a?.last_date || null,
        last_text: a?.last_text || null,
      };
    }).sort((x, y) => y.uses - x.uses || x.name.localeCompare(y.name));
    // Cuánto de la biblioteca ya revisó el profe: por ejercicios y por lo que de verdad se programa.
    const sum = (list: typeof exercises) => list.reduce((n, e) => n + e.uses, 0);
    const validated = exercises.filter((e) => e.validated);
    res.json({
      exercises, capacities: CAPACITIES, ...classOptions(meta),
      validation: {
        total: exercises.length, validated: validated.length, pending: exercises.length - validated.length,
        incomplete: exercises.filter((e) => e.incomplete).length,
        uses_total: sum(exercises), uses_validated: sum(validated),
      },
    });
  }));

  // Ejercicios de una rutina que el profe todavía no validó, con la clasificación sugerida.
  router.post('/exercises/review', handle(async (req, res) => {
    const { routine } = ReviewInput.parse(req.body);
    const meta = await repo.listExerciseMeta();
    const lib = buildLibrary(meta);
    const seen = new Set<string>();
    const pending: Array<{ key: string; name: string } & ReturnType<typeof classView>> = [];
    for (const g of exerciseGroups(routine as Routine)) {
      for (const it of g) {
        const display = exerciseName(itemText(it));
        if (!display) continue;
        const key = itemKey(it);
        if (seen.has(key)) continue;
        seen.add(key);
        const m = lib.meta.get(key);
        const name = m?.name ?? display.charAt(0).toUpperCase() + display.slice(1);
        const cls = lib.resolve(key, name);
        // Lo que el profe marcó como «No aplica» no cuenta en la carga: no hay nada que validar.
        if (cls.validated || !cls.applies) continue;
        pending.push({ key, name, ...classView(cls) });
      }
    }
    res.json({ pending, total: seen.size, capacities: CAPACITIES, ...classOptions(meta) });
  }));

  // El profe confirma la clasificación: queda validada y rige para todos los alumnos y todo el historial.
  router.post('/exercises/validate', handle(async (req, res) => {
    const { items } = ValidateInput.parse(req.body);
    const meta = await repo.listExerciseMeta();
    const lib = buildLibrary(meta);
    const { patterns, muscles } = classOptions(meta);
    const okPattern = new Set(patterns.map((x) => x.id));
    const okMuscle = new Set(muscles.map((x) => x.id));
    for (const it of items) {
      const bad = [...(it.muscles?.main ?? []), ...(it.muscles?.secondary ?? [])].find((x) => !okMuscle.has(x));
      if ((it.pattern && !okPattern.has(it.pattern)) || bad) {
        fail(res, 400, 'INVALID_INPUT', `«${it.name}»: el patrón y los músculos tienen que ser de la lista de la plataforma.`);
        return;
      }
    }
    const now = new Date().toISOString();
    const saved: ExerciseMeta[] = [];
    for (const it of items) {
      const prev = lib.meta.get(it.key);
      // Lo que la ventana no muestra (por lado, contactos, no aplica) queda como estaba.
      const cur = lib.resolve(it.key, prev?.name ?? it.name);
      saved.push(await repo.upsertExerciseMeta({
        key: it.key, name: prev?.name ?? it.name, capacity: (it.capacity as CapacityId | null) ?? null,
        description: prev?.description ?? null, purpose: prev?.purpose ?? null, video_url: prev?.video_url ?? null,
        easier_key: prev?.easier_key ?? null, custom: prev?.custom ?? false,
        pattern: it.pattern, laterality: cur.laterality,
        muscles: it.muscles && (it.muscles.main.length || it.muscles.secondary.length) ? it.muscles : null,
        contacts_per_rep: cur.contacts_per_rep, applies: cur.applies,
        validated_at: prev?.validated_at ?? now,
      }));
      // La corrección vale también para lo ya hecho: no queda ninguna versión anterior «hasta tal día».
      await repo.clearExerciseHistory(it.key);
    }
    res.json({ validated: saved.length, exercises: saved });
  }));

  router.post('/exercises', handle(async (req, res) => {
    const input = ExerciseInput.parse(req.body);
    const key = exerciseKey(exerciseName(input.name) || input.name);
    const saved = await repo.upsertExerciseMeta({
      key, name: input.name, capacity: (input.capacity as CapacityId | null | undefined) ?? null,
      description: input.description ?? null, purpose: input.purpose || null, video_url: input.video_url ?? null, custom: true,
      easier_key: input.easier_key && input.easier_key !== key ? input.easier_key : null,
      pattern: input.pattern ?? null, laterality: input.laterality ?? null, muscles: input.muscles ?? null,
      contacts_per_rep: input.contacts_per_rep ?? null, applies: input.applies ?? true,
      validated_at: input.validate ? new Date().toISOString() : null,
    });
    res.status(201).json({ exercise: saved });
  }));

  router.put('/exercises/:key', handle(async (req, res) => {
    const input = ExerciseInput.parse(req.body);
    const all = await repo.listExerciseMeta();
    const lib = buildLibrary(all);
    const prev = lib.meta.get(req.params.key!);
    const saved = await repo.upsertExerciseMeta({
      key: req.params.key!, name: input.name, capacity: (input.capacity as CapacityId | null | undefined) ?? null,
      description: input.description ?? prev?.description ?? null,
      purpose: input.purpose !== undefined ? input.purpose || null : prev?.purpose ?? null,
      video_url: input.video_url !== undefined ? input.video_url : prev?.video_url ?? null,
      easier_key: input.easier_key !== undefined ? (input.easier_key && input.easier_key !== req.params.key ? input.easier_key : null) : prev?.easier_key ?? null,
      custom: prev?.custom ?? false,
      pattern: input.pattern !== undefined ? input.pattern : prev?.pattern ?? null,
      laterality: input.laterality !== undefined ? input.laterality : prev?.laterality ?? null,
      muscles: input.muscles !== undefined ? input.muscles : prev?.muscles ?? null,
      contacts_per_rep: input.contacts_per_rep !== undefined ? input.contacts_per_rep : prev?.contacts_per_rep ?? null,
      applies: input.applies ?? prev?.applies ?? true,
      // Validar es para siempre: una edición posterior desde la biblioteca la mantiene validada.
      validated_at: prev?.validated_at ?? (input.validate ? new Date().toISOString() : null),
    });
    // Un cambio de clasificación «desde hoy» deja guardada la anterior para las sesiones ya hechas;
    // «siempre» corrige también lo anterior.
    const plain = ({ capacity, pattern, laterality, muscles, contacts_per_rep, applies }: Classification): Classification =>
      ({ capacity, pattern, laterality, muscles, contacts_per_rep, applies });
    const before = plain(lib.resolve(req.params.key!, prev?.name ?? input.name));
    const after = plain(buildLibrary([...all.filter((m) => m.key !== saved.key), saved]).resolve(saved.key, saved.name));
    if (!sameClass(before, after)) {
      const today = localNow().date;
      if (input.scope === 'desde_hoy') {
        const mine = (await repo.listExerciseHistory()).filter((h) => h.key === saved.key);
        if (!mine.some((h) => h.valid_until === today)) await repo.addExerciseHistory({ key: saved.key, valid_until: today, classification: before });
      } else await repo.clearExerciseHistory(saved.key);
    }
    res.json({ exercise: saved });
  }));

  router.delete('/exercises/:key', handle(async (req, res) => {
    await repo.deleteExerciseMeta(req.params.key!);
    res.json({ ok: true });
  }));

  // ── sesiones ──
  const buildImport = async (body: unknown) => {
    const input = ImportInput.parse(body);
    const students = await Promise.all(input.student_ids.map((id) => repo.getStudent(id)));
    const missing = input.student_ids.filter((_id, i) => !students[i]);
    if (missing.length) return { error: `Alumnos inexistentes: ${missing.join(', ')}` } as const;
    const participants = (students as Student[]).map((s) => ({ id: s.id, name: s.name, username: s.username }));
    const { sessions, warnings } = splitSessions(input.text, participants, input.default_date ?? localNow().date);
    // Sesiones que ya están cargadas (mismo texto y misma fecha, corregida o como se escribió):
    // así se puede volver a pegar la nota entera y sólo entran las nuevas.
    const loaded = new Set<string>();
    for (const p of participants) {
      for (const s of await repo.listSessions(p.id)) {
        if (!s.body) continue;
        loaded.add(`${s.date}|${bodyKey(s.body)}`);
        if (s.date_raw) loaded.add(`${s.date_raw}|${bodyKey(s.body)}`);
      }
    }
    const drafts: NewSession[] = [];
    const existing: boolean[] = [];
    sessions.forEach((s, i) => {
      if (!s.date) {
        warnings.push(`Sesión ${i + 1} sin fecha válida (${s.dateRaw ?? '—'}): no se carga.`);
        return;
      }
      if (!s.body) {
        warnings.push(`La sesión del ${s.dateRaw ?? s.date} está vacía: no se carga.`);
        return;
      }
      drafts.push({
        date: s.date, date_raw: s.dateRaw, date_note: s.dateNote, title: s.title, body: s.body, seq: i,
        status: 'done', routine: null,
        participant_ids: s.onlyFor ? [s.onlyFor] : participants.map((p) => p.id),
      });
      const k = bodyKey(s.body);
      existing.push(loaded.has(`${s.date}|${k}`) || Boolean(s.dateRaw && loaded.has(`${s.dateRaw}|${k}`)));
    });
    return { drafts, existing, warnings, participants } as const;
  };

  router.post('/sessions/preview', handle(async (req, res) => {
    const r = await buildImport(req.body);
    if ('error' in r) {
      fail(res, 400, 'INVALID_INPUT', r.error!);
      return;
    }
    const info = await exerciseInfo(repo);
    res.json({
      sessions: r.drafts.map((d, i) => ({
        ...d,
        existing: r.existing[i],
        routine: withCapacities(
          routineFromParsed(parseBody(d.body, r.participants.filter((p) => d.participant_ids.includes(p.id)))), info),
      })),
      warnings: r.warnings,
    });
  }));

  router.post('/sessions', handle(async (req, res) => {
    const r = await buildImport(req.body);
    if ('error' in r) {
      fail(res, 400, 'INVALID_INPUT', r.error!);
      return;
    }
    if (!r.drafts.length) {
      fail(res, 400, 'NOTHING_TO_SAVE', r.warnings.join(' ') || 'No se encontró ninguna sesión en el texto.');
      return;
    }
    const fresh = r.drafts.filter((_d, i) => !r.existing[i]);
    const skipped = r.drafts.length - fresh.length;
    if (!fresh.length) {
      fail(res, 400, 'NOTHING_TO_SAVE', `Las ${skipped} sesiones ya estaban cargadas.`);
      return;
    }
    // La sesión de verdad reemplaza a la que se guardó sola al marcar presente.
    for (const d of fresh) await replaceAutoCopies(repo, d.participant_ids, d.date);
    const saved = await repo.createSessions(fresh);
    res.status(201).json({ sessions: await sessionViews(repo, saved), skipped, warnings: r.warnings });
  }));

  /** Sesión armada en el editor de bloques. */
  router.post('/sessions/routine', handle(async (req, res) => {
    const input = RoutineSessionInput.parse(req.body);
    const found = await Promise.all(input.participant_ids.map((id) => repo.getStudent(id)));
    if (found.some((s) => !s)) {
      fail(res, 400, 'INVALID_INPUT', 'Hay alumnos inexistentes en la sesión.');
      return;
    }
    // La sesión de verdad reemplaza a la que se guardó sola al marcar presente.
    if (input.status === 'done') await replaceAutoCopies(repo, input.participant_ids, input.date);
    const [saved] = await repo.createSessions([{
      date: input.date, date_raw: null, date_note: null, title: input.title ?? null, body: '', seq: 0,
      status: input.status, routine: input.routine as Routine, participant_ids: input.participant_ids,
    }]);
    res.status(201).json({ session: (await sessionViews(repo, [saved!]))[0] });
  }));

  router.patch('/sessions/:id', handle(async (req, res) => {
    const patch = SessionPatchInput.parse(req.body);
    if (patch.participant_ids) {
      const found = await Promise.all(patch.participant_ids.map((id) => repo.getStudent(id)));
      if (found.some((s) => !s)) {
        fail(res, 400, 'INVALID_INPUT', 'Hay alumnos inexistentes en la sesión.');
        return;
      }
    }
    const prevSession = await repo.getSession(req.params.id!);
    if (!prevSession) {
      fail(res, 404, 'NOT_FOUND', 'Sesión inexistente.');
      return;
    }
    const students = new Map((await repo.listStudents()).map((x) => [x.id, x]));
    const beforeRoutine = routineOf(prevSession, students);
    const { change_category, change_reason, ...rest } = patch;
    // Si el coach corrige la fecha, la nota de "fecha fuera de orden" ya no aplica.
    // La editó el profe: deja de ser la sesión que se guardó sola (ya no se deshace al sacar el presente).
    const update = {
      ...rest, routine: rest.routine as Routine | undefined, ...(rest.date ? { date_note: null } : {}), auto_from: null,
      // Si el profe la mueve de fecha, deja de ser «la de ese día» de la programación semanal.
      ...(rest.date && rest.date !== prevSession.date && prevSession.plan_id ? { plan_id: null } : {}),
    };
    if (update.routine === undefined) delete update.routine;
    const session = await repo.updateSession(req.params.id!, update);
    if (!session) {
      fail(res, 404, 'NOT_FOUND', 'Sesión inexistente.');
      return;
    }
    // Registro de cambios de la programación: antes, después, qué cambió y por qué.
    const lines = update.routine ? routineDiff(beforeRoutine, update.routine) : [];
    if (rest.date && rest.date !== prevSession.date) lines.push(`Fecha: ${prevSession.date} → ${rest.date}`);
    if (lines.length) {
      for (const sid of new Set([...prevSession.participant_ids, ...session.participant_ids])) {
        const last = (await repo.listResponses({ studentId: sid })).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
        await repo.addChange({
          entity: 'session', entity_id: session.id, student_id: sid, session_id: session.id, action: 'update', actor: 'coach',
          category: change_category ?? null, reason: change_reason || null,
          before: { date: prevSession.date, title: prevSession.title, routine: beforeRoutine },
          after: { date: session.date, title: session.title, routine: update.routine ?? beforeRoutine, lines, context: responseContext(last, undefined) },
        });
      }
    }
    res.json({ session: (await sessionViews(repo, [session]))[0] });
  }));

  router.delete('/sessions/:id', handle(async (req, res) => {
    const prev = await repo.getSession(req.params.id!);
    if (prev) {
      const students = new Map((await repo.listStudents()).map((x) => [x.id, x]));
      const execs = await repo.listExecutions({ sessionId: prev.id });
      for (const sid of prev.participant_ids) {
        await repo.addChange({
          entity: 'session', entity_id: prev.id, student_id: sid, session_id: prev.id, action: 'delete', actor: 'coach',
          category: null, reason: null,
          before: { date: prev.date, title: prev.title, routine: routineOf(prev, students), executions: execs.filter((e) => e.student_id === sid) },
          after: null,
        });
      }
    }
    const ok = await repo.deleteSession(req.params.id!);
    if (!ok) {
      fail(res, 404, 'NOT_FOUND', 'Sesión inexistente.');
      return;
    }
    res.json({ ok: true });
  }));

  // ── actividad: sesiones terminadas por los alumnos ──
  router.get('/activity', handle(async (req, res) => {
    const limit = Math.min(100, Number(req.query.limit ?? 30) || 30);
    const items = await repo.listActivity(limit);
    const students = new Map((await repo.listStudents()).map((s) => [s.id, s]));
    const sessions = new Map<string, StoredSession>();
    for (const id of new Set(items.map((i) => i.session_id))) {
      const s = await repo.getSession(id);
      if (s) sessions.set(id, s);
    }
    res.json({
      unseen: items.filter((i) => !i.coach_seen_at).length,
      items: items.map((c) => {
        const s = sessions.get(c.session_id);
        const routine = s ? routineOf(s, students) : { blocks: [] };
        const byItem = new Map(routine.blocks.flatMap((b) => b.groups.flatMap((g) => g.items)).map((it) => [it.id, it]));
        return {
          session_id: c.session_id,
          student_id: c.student_id,
          student_name: students.get(c.student_id)?.name ?? '—',
          session_date: s?.date ?? null,
          session_title: s?.title ?? null,
          completed_at: c.completed_at,
          feeling: c.feeling,
          comment: c.comment,
          checks: c.checks.length,
          total: s ? exerciseGroups(routine).reduce((a, g) => a + g.filter((i) => !i.who).length, 0) : 0,
          notes: Object.entries(c.notes).filter(([, v]) => v.trim()).map(([id, note]) => ({
            item: byItem.get(id) ? itemText(byItem.get(id)!) : 'Ejercicio', note,
          })),
          seen: Boolean(c.coach_seen_at),
          feedback: c.coach_feedback,
        };
      }),
    });
  }));

  // ── finanzas y asistencia ──
  /** Todo lo que necesita el panel de pagos y asistencia, en una sola llamada. */
  router.get('/finance', handle(async (_req, res) => {
    await syncPlans(repo, localNow().date);
    const [students, sessions, completions, payments, attendance, reports, charges] = await Promise.all([
      repo.listStudents(), repo.listSessions(), repo.listCompletions({}), repo.listPayments(), repo.listAttendance(), repo.listReports(),
      repo.listCharges(),
    ]);
    const completedBy = new Map<string, Set<string>>();
    for (const c of completions) if (c.completed_at) completedBy.set(c.session_id, (completedBy.get(c.session_id) ?? new Set()).add(c.student_id));
    res.json({
      today: localNow().date,
      students: students.map((st) => {
        const mine = sessions.filter((x) => x.participant_ids.includes(st.id));
        const realized = mine.filter((x) => x.status === 'done' || completedBy.get(x.id)?.has(st.id));
        return {
          id: st.id, name: st.name, username: st.username, billing: st.billing, schedule: st.schedule, created_at: st.created_at,
          first_date: realized[0]?.date ?? null,
          last_date: realized[realized.length - 1]?.date ?? null,
          /** Días con sesión realizada: cuentan como presente si no hay otra marca. */
          session_days: [...new Set(realized.map((x) => x.date))],
          // Las fechas de una rutina programada por días van aparte: son práctica del alumno, no una clase en la Agenda.
          planned_days: [...new Set(mine.filter((x) => x.status === 'planned' && !x.plan_id && !completedBy.get(x.id)?.has(st.id)).map((x) => x.date))],
          plan_days: [...new Set(mine.filter((x) => x.status === 'planned' && x.plan_id && !completedBy.get(x.id)?.has(st.id)).map((x) => x.date))],
          last_report_start: reports.find((r) => r.student_id === st.id)?.period_start ?? null,
        };
      }),
      payments,
      charges,
      attendance,
    });
  }));

  // ── períodos (lo que se cobra) ──
  /** Crear un período (paquete, mes o programación) es aparte del pago. Si ya existe, no se duplica. */
  router.post('/charges', handle(async (req, res) => {
    const c = ChargeInput.parse(req.body);
    if (!(await repo.getStudent(c.student_id))) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    if (c.kind === 'paquete' && !c.sessions) {
      fail(res, 400, 'INVALID_INPUT', 'Indicá cuántas clases incluye el paquete.');
      return;
    }
    const startsOn = c.kind === 'mes' ? `${c.starts_on.slice(0, 7)}-01` : c.starts_on;
    const mine = await repo.listCharges(c.student_id);
    const dup = existingPeriod(c.kind, startsOn, mine);
    if (dup) {
      res.status(409).json({ error: 'PERIOD_EXISTS', message: `Ese período ya existe (${chargeLabel(dup)}). Asigná el pago a ese período.`, charge: dup });
      return;
    }
    const charge = await repo.createCharge({
      student_id: c.student_id, kind: c.kind, period_key: periodKey(c.kind, startsOn, mine), starts_on: startsOn,
      sessions: c.kind === 'paquete' ? c.sessions! : null, amount: c.amount, note: c.note || null,
    });
    if (!charge) {
      fail(res, 409, 'PERIOD_EXISTS', 'Ese período ya existe.');
      return;
    }
    await repo.addChange({
      entity: 'charge', entity_id: charge.id, student_id: charge.student_id, session_id: null, action: 'create', actor: 'coach',
      category: null, reason: null, before: null, after: charge,
    });
    res.status(201).json({ charge });
  }));

  /** Cambios explícitos a un período (por ejemplo, incorporar clases adicionales), con motivo. */
  router.patch('/charges/:id', handle(async (req, res) => {
    const u = ChargeUpdate.parse(req.body);
    const prev = await repo.getCharge(req.params.id!);
    if (!prev) {
      fail(res, 404, 'NOT_FOUND', 'Período inexistente.');
      return;
    }
    if (u.sessions !== undefined && prev.kind !== 'paquete') {
      fail(res, 400, 'INVALID_INPUT', 'Sólo los paquetes tienen clases incluidas.');
      return;
    }
    if (u.starts_on !== undefined && prev.kind === 'mes') {
      fail(res, 400, 'INVALID_INPUT', 'Para otro mes, creá ese período.');
      return;
    }
    if (u.starts_on !== undefined && u.starts_on !== prev.starts_on) {
      const dup = existingPeriod(prev.kind, u.starts_on, (await repo.listCharges(prev.student_id)).filter((c) => c.id !== prev.id));
      if (dup) {
        fail(res, 409, 'PERIOD_EXISTS', `Ya hay un período que empieza ese día (${chargeLabel(dup)}).`);
        return;
      }
    }
    const charge = await repo.updateCharge(prev.id, {
      sessions: u.sessions, amount: u.amount, starts_on: u.starts_on, note: u.note === undefined ? undefined : u.note || null,
    });
    await repo.addChange({
      entity: 'charge', entity_id: prev.id, student_id: prev.student_id, session_id: null, action: 'update', actor: 'coach',
      category: null, reason: u.reason || null, before: prev, after: charge,
    });
    res.json({ charge });
  }));

  router.delete('/charges/:id', handle(async (req, res) => {
    const prev = await repo.getCharge(req.params.id!);
    if (!prev) {
      fail(res, 404, 'NOT_FOUND', 'Período inexistente.');
      return;
    }
    if ((await repo.listPayments(prev.student_id)).some((p) => p.charge_id === prev.id)) {
      fail(res, 409, 'HAS_PAYMENTS', 'El período tiene pagos asignados: no se puede borrar.');
      return;
    }
    await repo.deleteCharge(prev.id);
    await repo.addChange({
      entity: 'charge', entity_id: prev.id, student_id: prev.student_id, session_id: null, action: 'delete', actor: 'coach',
      category: null, reason: null, before: prev, after: null,
    });
    res.json({ ok: true });
  }));

  /** Registros viejos con sesiones posiblemente duplicadas por el pago. No corrige nada. */
  router.get('/charges/review', handle(async (_req, res) => {
    const [students, sessions, completions, payments, attendance, charges] = await Promise.all([
      repo.listStudents(), repo.listSessions(), repo.listCompletions({}), repo.listPayments(), repo.listAttendance(), repo.listCharges(),
    ]);
    const completedBy = new Map<string, Set<string>>();
    for (const c of completions) if (c.completed_at) completedBy.set(c.session_id, (completedBy.get(c.session_id) ?? new Set()).add(c.student_id));
    const review: ReviewStudent[] = students.map((st) => {
      const days = new Set(sessions
        .filter((x) => x.participant_ids.includes(st.id) && (x.status === 'done' || completedBy.get(x.id)?.has(st.id)))
        .map((x) => x.date));
      for (const a of attendance) if (a.student_id === st.id) days.add(a.day);
      return { id: st.id, name: st.name, billing: st.billing, weekly: st.schedule?.weekly.length ?? 0, marks: [...days].sort() };
    });
    res.json({ items: reviewLegacy({ today: localNow().date, students: review, charges, payments }) });
  }));

  /** Corrige (o da por bueno) un período señalado en la revisión. Asistencias y pagos no se borran. */
  router.post('/charges/:id/resolve', handle(async (req, res) => {
    const r = ResolveInput.parse(req.body);
    const charge = await repo.getCharge(req.params.id!);
    if (!charge) {
      fail(res, 404, 'NOT_FOUND', 'Período inexistente.');
      return;
    }
    const now = new Date().toISOString();
    if (r.action === 'merge') {
      const into = await repo.getCharge(r.into);
      if (!into || into.id === charge.id || into.student_id !== charge.student_id || into.kind !== charge.kind) {
        fail(res, 400, 'INVALID_INPUT', 'El período destino tiene que ser otro período del mismo alumno.');
        return;
      }
      const moved = await repo.movePayments(charge.id, into.id);
      await repo.deleteCharge(charge.id);
      await repo.addChange({
        entity: 'charge', entity_id: charge.id, student_id: charge.student_id, session_id: null, action: 'delete', actor: 'coach',
        category: null, reason: `Sesiones duplicadas por el pago: se unió con ${chargeLabel(into)} (${moved} pago${moved === 1 ? '' : 's'} reasignado${moved === 1 ? '' : 's'}).`,
        before: charge, after: { merged_into: into.id },
      });
      res.json({ ok: true, charge: await repo.getCharge(into.id) });
      return;
    }
    const patch = r.action === 'opening' ? { in_opening: true, reviewed_at: now } : { reviewed_at: now };
    const updated = await repo.updateCharge(charge.id, patch);
    await repo.addChange({
      entity: 'charge', entity_id: charge.id, student_id: charge.student_id, session_id: null, action: 'update', actor: 'coach',
      category: null,
      reason: r.action === 'opening'
        ? 'Sesiones duplicadas por el pago: el paquete ya estaba contado en el saldo inicial.'
        : 'Revisado: está bien así.',
      before: charge, after: updated,
    });
    res.json({ ok: true, charge: updated });
  }));

  // ── pagos ──
  /** Registra un pago de un período. No crea ni modifica sesiones: sólo cambia lo abonado y el saldo del período. */
  router.post('/payments', handle(async (req, res) => {
    const p = PaymentInput.parse(req.body);
    if (!(await repo.getStudent(p.student_id))) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const charge = await repo.getCharge(p.charge_id);
    if (!charge || charge.student_id !== p.student_id) {
      fail(res, 400, 'INVALID_INPUT', 'Ese período no es de este alumno.');
      return;
    }
    const payment = await repo.createPayment({
      student_id: p.student_id, charge_id: charge.id, paid_on: p.paid_on, amount: p.amount,
      classes: null, period: charge.kind === 'mes' ? charge.period_key : null, note: p.note || null,
    });
    await repo.addChange({
      entity: 'payment', entity_id: payment.id, student_id: payment.student_id, session_id: null, action: 'create', actor: 'coach',
      category: null, reason: null, before: null, after: payment,
    });
    res.status(201).json({ payment });
  }));

  router.delete('/payments/:id', handle(async (req, res) => {
    const prev = await repo.getPayment(req.params.id!);
    if (!prev || !(await repo.deletePayment(prev.id))) {
      fail(res, 404, 'NOT_FOUND', 'Pago inexistente.');
      return;
    }
    await repo.addChange({
      entity: 'payment', entity_id: prev.id, student_id: prev.student_id, session_id: null, action: 'delete', actor: 'coach',
      category: null, reason: null, before: prev, after: null,
    });
    res.json({ ok: true });
  }));

  router.put('/attendance', handle(async (req, res) => {
    const a = AttendanceInput.parse(req.body);
    await repo.setAttendance(a.student_ids, a.day, a.mark);
    for (const sid of a.student_ids) await syncPlans(repo, localNow().date, sid);
    // Presente: si ese día no tiene sesión cargada, se guarda sola (y se deshace si se saca el presente).
    const sessions = await syncAutoSessions(repo, a.student_ids, a.day, a.mark, localNow().date);
    res.json({ ok: true, sessions });
  }));

  // ── informes de 4 semanas ──
  router.get('/students/:id/reports', handle(async (req, res) => {
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const input = await reportInput(repo, student);
    res.json({ first_date: input.firstDate, cycle_days: CYCLE_DAYS, ...cyclesFor(input.firstDate), reports: await repo.listReports(student.id) });
  }));

  router.get('/students/:id/reports/preview', handle(async (req, res) => {
    const start = DATE.parse(req.query.start);
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const input = await reportInput(repo, student);
    if (!input.firstDate) {
      fail(res, 400, 'NO_SESSIONS', 'Todavía no tiene sesiones para armar un informe.');
      return;
    }
    res.json({ report: buildReport(input, cycleOf(input.firstDate, start), input.firstDate) });
  }));

  router.post('/students/:id/reports', handle(async (req, res) => {
    const body = ReportPublishInput.parse(req.body);
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const input = await reportInput(repo, student);
    if (!input.firstDate) {
      fail(res, 400, 'NO_SESSIONS', 'Todavía no tiene sesiones para armar un informe.');
      return;
    }
    const cycle = cycleOf(input.firstDate, body.start);
    const report = await repo.saveReport({
      student_id: student.id, period_start: cycle.start, period_end: cycle.end,
      data: buildReport(input, cycle, input.firstDate), message: body.message || null, next_goal: body.next_goal || null,
    });
    res.status(201).json({ report });
  }));

  // ── calidad del movimiento ──
  router.post('/students/:id/quality', handle(async (req, res) => {
    const q = QualityInput.parse(req.body);
    if (!(await repo.getStudent(req.params.id!))) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const entry = await repo.createQuality({
      student_id: req.params.id!, exercise_key: exerciseKey(exerciseName(q.exercise_name) || q.exercise_name),
      exercise_name: q.exercise_name, day: q.day, score: q.score, aspects: q.aspects, note: q.note || null,
    });
    res.status(201).json({ entry });
  }));

  router.delete('/quality/:id', handle(async (req, res) => {
    if (!(await repo.deleteQuality(req.params.id!))) {
      fail(res, 404, 'NOT_FOUND', 'Registro inexistente.');
      return;
    }
    res.json({ ok: true });
  }));

  router.delete('/reports/:id', handle(async (req, res) => {
    if (!(await repo.deleteReport(req.params.id!))) {
      fail(res, 404, 'NOT_FOUND', 'Informe inexistente.');
      return;
    }
    res.json({ ok: true });
  }));

  // ── lo realizado y monitoreo de carga ──
  router.get('/students/:id/monitoring', handle(async (req, res) => {
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    res.json({ monitoring: await monitoringFor(repo, student) });
  }));

  /** Carga: trabajo por capacidad y patrón en un período (semana, 7 días, 28 días, mes o todo). */
  router.get('/students/:id/load', handle(async (req, res) => {
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const { kind, anchor } = periodQuery(req.query);
    res.json({ load: buildLoad(await loadInputFor(repo, student), kind, anchor) });
  }));

  /** Carga: las series detrás de un número (una capacidad, un patrón, un músculo, un ejercicio o una sesión). */
  router.get('/students/:id/load/lines', handle(async (req, res) => {
    const student = await repo.getStudent(req.params.id!);
    if (!student) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const { kind, anchor } = periodQuery(req.query);
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length <= 200 ? v : undefined);
    res.json(loadLines(await loadInputFor(repo, student), kind, anchor, {
      capacity: str(req.query.capacity) || undefined, pattern: str(req.query.pattern), muscle: str(req.query.muscle) || undefined,
      exercise: str(req.query.exercise) || undefined, session: str(req.query.session) || undefined,
    }));
  }));

  router.get('/sessions/:id/record/:studentId', handle(async (req, res) => {
    const session = await repo.getSession(req.params.id!);
    const student = await repo.getStudent(req.params.studentId!);
    if (!session || !student || !session.participant_ids.includes(req.params.studentId!)) {
      fail(res, 404, 'NOT_FOUND', 'Sesión inexistente.');
      return;
    }
    res.json({
      ...(await recordContext(repo, session, student)),
      executions: await repo.listExecutions({ sessionId: session.id, studentId: req.params.studentId! }),
      response: (await repo.listResponses({ sessionId: session.id, studentId: req.params.studentId! }))[0] ?? null,
      changes: (await repo.listChanges({ sessionId: session.id, studentId: req.params.studentId! })).filter((c) => c.entity !== 'session'),
    });
  }));

  router.put('/sessions/:id/record/:studentId', handle(async (req, res) => {
    const body = RecordInput.parse(req.body);
    const session = await repo.getSession(req.params.id!);
    const student = await repo.getStudent(req.params.studentId!);
    if (!session || !student || !session.participant_ids.includes(student.id)) {
      fail(res, 404, 'NOT_FOUND', 'Sesión inexistente.');
      return;
    }
    res.json(await saveRecord(repo, session, student, body, 'coach'));
  }));

  /** Últimos alumnos abiertos en Planificar (del profe, se conservan entre sesiones y dispositivos). */
  router.get('/prefs/plan-recent', handle(async (_req, res) => {
    const ids = (await repo.getSetting<string[]>('plan_recent')) ?? [];
    res.json({ ids });
  }));
  router.put('/prefs/plan-recent', handle(async (req, res) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.body);
    if (!(await repo.getStudent(id))) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    const prev = (await repo.getSetting<string[]>('plan_recent')) ?? [];
    const ids = [id, ...prev.filter((x) => x !== id)].slice(0, 12);
    await repo.setSetting('plan_recent', ids);
    res.json({ ids });
  }));

  /**
   * Copia de seguridad: todos los datos del profe en un archivo (alumnos, sesiones con su rutina,
   * asistencia, pagos, períodos, informes, lo realizado y el registro de cambios). Sin contraseñas.
   */
  router.get('/backup', handle(async (_req, res) => {
    const b = await buildBackup(repo);
    await repo.setSetting('last_backup', b.exported_at);
    res.set('Cache-Control', 'no-store');
    res.json(b);
  }));
  /** Cuándo se bajó la última copia y cómo anda el envío automático de los viernes. */
  router.get('/backup/last', handle(async (_req, res) => {
    const cfg = mailConfig();
    res.json({
      last: (await repo.getSetting<string>('last_backup')) ?? null,
      auto: { configured: Boolean(cfg), to: cfg?.to ?? null, status: await autoStatus(repo) },
    });
  }));
  /** Mandar la copia por mail ahora (para probar que el envío funciona). */
  router.post('/backup/send', handle(async (_req, res) => {
    const cfg = mailConfig();
    if (!cfg) {
      fail(res, 400, 'NOT_CONFIGURED', 'El envío por mail no está configurado.');
      return;
    }
    res.json({ status: await sendBackup(repo, cfg) });
  }));

  /** Enlace para ver las clases en el calendario del teléfono (suscripción, un solo sentido). */
  router.get('/calendar-link', handle(async (_req, res) => {
    res.json({ ...(await calendarFeed(repo)), minutes: classMinutes() });
  }));
  /** Enlace nuevo: el anterior deja de funcionar. */
  router.post('/calendar-link/reset', handle(async (_req, res) => {
    res.json({ ...(await calendarFeed(repo, true)), minutes: classMinutes() });
  }));

  /** Sin cuerpo marca todo como visto; con sesión y alumno, sólo ese aviso. */
  router.post('/activity/seen', handle(async (req, res) => {
    const one = z.object({ session_id: z.string().uuid(), student_id: z.string().uuid() }).optional().parse(
      req.body && Object.keys(req.body).length ? req.body : undefined,
    );
    await repo.markActivitySeen(one);
    res.json({ ok: true });
  }));

  /** Lo que hizo un alumno en una sesión: la rutina, sus tildes y notas, y lo que registró en cada ejercicio. */
  router.get('/sessions/:id/done/:studentId', handle(async (req, res) => {
    const session = await repo.getSession(req.params.id!);
    const student = await repo.getStudent(req.params.studentId!);
    if (!session || !student || !session.participant_ids.includes(student.id)) {
      fail(res, 404, 'NOT_FOUND', 'Sesión inexistente.');
      return;
    }
    const [view] = await sessionViews(repo, [session], student.id);
    res.json({
      session: view, student: { id: student.id, name: student.name },
      done: (await doneFor(repo, student.id, session.id))[session.id] ?? null,
    });
  }));

  /** Devolución del profe sobre una sesión que el alumno terminó. Vacía = la borra. */
  router.put('/sessions/:id/feedback/:studentId', handle(async (req, res) => {
    const { text } = z.object({ text: z.string().max(1000) }).parse(req.body);
    const completion = await repo.saveFeedback({ session_id: req.params.id!, student_id: req.params.studentId!, text: text.trim() || null });
    if (!completion) {
      fail(res, 409, 'NOT_COMPLETED', 'La devolución se deja cuando el alumno ya terminó la sesión.');
      return;
    }
    res.json({ completion });
  }));

  router.post('/students/:id/assessments', handle(async (req, res) => {
    const { assessment_id } = z.object({ assessment_id: z.string().uuid() }).parse(req.body);
    if (!(await repo.getStudent(req.params.id!))) {
      fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
      return;
    }
    await repo.linkAssessment(req.params.id!, assessment_id);
    res.status(201).json({ assessment_ids: await repo.listAssessmentLinks(req.params.id!) });
  }));

  router.delete('/students/:id/assessments/:aid', handle(async (req, res) => {
    await repo.unlinkAssessment(req.params.id!, req.params.aid!);
    res.json({ assessment_ids: await repo.listAssessmentLinks(req.params.id!) });
  }));

  return router;
}

// ── vista del alumno ────────────────────────────────────────────────────────

/** Carga, como la puede ver el alumno: capacidades con algo realizado y de dónde sale cada número. */
function studentLoad(load: Load) {
  return {
    today: load.today,
    period: { kind: load.period.kind, from: load.period.from, to: load.period.to, cut: load.period.cut },
    sessions: load.sessions.list.filter((x) => x.state === 'hecha').map((x) => ({ id: x.id, date: x.date, title: x.title })),
    capacities: load.capacities.filter((c) => c.id !== 'sin_clasificar' && c.lines.done > 0).map((c) => ({
      id: c.id, label: c.label,
      /** Renglones que salen de lo indicado (la sesión se hizo, pero nadie anotó ese ejercicio). */
      lines: { done: c.lines.done, from_plan: c.lines.from_plan },
      metrics: c.metrics.filter((m) => m.done != null && m.done > 0)
        .map((m) => ({ id: m.id, label: m.label, unit: m.unit, done: m.done as number, from_plan: m.from_plan, coverage: m.coverage && m.coverage.have < m.coverage.of ? m.coverage : null })),
      patterns: c.patterns?.filter((p) => p.done > 0).map((p) => ({ id: p.id, label: p.label, done: p.done, from_plan: p.from_plan })) ?? null,
      // Aporte por músculo: directo y estimado van aparte; no se suman como series totales.
      muscles: c.muscles?.filter((m) => m.direct > 0 || m.estimated > 0).map((m) => ({ id: m.id, label: m.label, direct: m.direct, estimated: m.estimated })) ?? null,
      muscles_suggested: c.muscles_suggested,
      exercises: c.exercises.filter((e) => e.sessions > 0).map((e) => ({ key: e.key, name: e.name, done: e.done, sessions: e.sessions, last_day: e.last_day, last: e.last, from_plan: e.from_plan })),
    })),
  };
}

export function createStudentRouter(repo: TrainingRepository): Router {
  const router = Router();
  router.use(studentGuard(repo));

  const me = async (res: Response): Promise<Student | undefined> => {
    const student = await repo.getStudent(res.locals.studentId as string);
    if (!student) fail(res, 401, 'UNAUTHORIZED', 'El alumno ya no existe.');
    return student;
  };

  router.get('/', handle(async (_req, res) => {
    const student = await me(res);
    if (!student) return;
    const [executions, responses, attendance, sessions] = await Promise.all([
      repo.listExecutions({ studentId: student.id }), repo.listResponses({ studentId: student.id }), repo.listAttendance(student.id),
      repo.listSessions(student.id),
    ]);
    // Constancia: una sesión anulada o con ausencia marcada no es una sesión hecha (igual que en Carga).
    const annulled = new Set(responses.filter((r) => r.status === 'anulada').map((r) => r.session_id));
    const away = new Set(attendance.filter((a) => a.mark === 'a' || a.mark === 'e').map((a) => a.day));
    const completions = await repo.listCompletions({ studentId: student.id });
    const finished = new Set(completions.filter((c) => c.completed_at).map((c) => c.session_id));
    const voided = new Set(sessions.filter((x) => annulled.has(x.id) || (x.status === 'done' && away.has(x.date) && !finished.has(x.id))).map((x) => x.id));
    // Las notas y los honorarios son del coach: el alumno ve su objetivo y sus informes.
    const profile = await studentProfile(repo, { ...student, notes: null, billing: null }, true, voided);
    // Sesiones donde ya quedó algo anotado (series o cómo le fue): Hoy ofrece «Ver sesión» en vez de «Registrar sesión».
    const recorded = new Set([
      ...executions.filter((e) => e.origin !== 'plan').map((e) => e.session_id),
      ...responses.filter((r) => r.srpe != null || r.duration_min != null || r.note || r.fatigue != null || r.soreness != null || r.pain != null || r.recovery != null).map((r) => r.session_id),
    ]);
    // Su WhatsApp sí lo ve (lo puede editar); el resto de los honorarios, no. La modalidad sólo dice cómo es la clase.
    const today = localNow().date;
    const acc = await accessOf(repo).get(student.id);
    res.json({
      ...profile, reports: await repo.listReports(student.id), phone: student.billing?.telefono ?? null,
      // Primer ingreso: la bienvenida se muestra una sola vez, en cualquier dispositivo.
      welcome: { pending: !acc.welcomed_at, legacy: acc.legacy, greeting: resolveGreeting(acc.greeting, student.sex, student.name) },
      modality: student.billing?.modalidad ?? null, recorded_ids: [...recorded], void_ids: [...voided],
      // Calendario: las programaciones vigentes (para las fechas que todavía no tienen su sesión generada).
      plans: await planViews(repo, student.id), plans_through: addDaysIso(today, PLAN_AHEAD_DAYS),
      // Minutos sin pausas guardados por sesión, y la hora del servidor para que el reloj no dependa del celular.
      minutes: Object.fromEntries(responses.filter((r) => r.duration_min != null).map((r) => [r.session_id, r.duration_min])),
      now: new Date().toISOString(),
    });
  }));

  /** Tiempos de entrenamiento: totales, promedio, previsto, frecuencia, horarios e historial. */
  router.get('/time', handle(async (_req, res) => {
    const student = await me(res);
    if (!student) return;
    res.json(await timeStatsFor(repo, student));
  }));

  /** Avances: las marcas del alumno y la mejora que se destaca. Sale de lo mismo que Carga. */
  router.get('/advances', handle(async (_req, res) => {
    const student = await me(res);
    if (!student) return;
    res.json(buildAdvances(await loadInputFor(repo, student)));
  }));

  /**
   * Entrenamiento: lo trabajado por capacidad en la semana o en los últimos 28 días.
   * Es el cálculo de Carga, recortado a lo que el alumno puede ver: sólo lo realizado,
   * sin lo previsto, sin notas del profe y sin la conciliación interna.
   */
  const studentPeriod = (q: Request['query']): PeriodKind => (q.period === '28d' ? '28d' : 'semana');
  router.get('/load', handle(async (req, res) => {
    const student = await me(res);
    if (!student) return;
    res.json(studentLoad(buildLoad(await loadInputFor(repo, student), studentPeriod(req.query))));
  }));
  router.get('/load/lines', handle(async (req, res) => {
    const student = await me(res);
    if (!student) return;
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length <= 200 ? v : undefined);
    const capacity = str(req.query.capacity);
    if (!capacity || !isCapacity(capacity)) { fail(res, 400, 'VALIDATION_ERROR', 'Falta la capacidad.'); return; }
    const out = loadLines(await loadInputFor(repo, student), studentPeriod(req.query), null, {
      capacity, pattern: str(req.query.pattern), muscle: str(req.query.muscle) || undefined, exercise: str(req.query.exercise) || undefined,
    });
    res.json({
      lines: out.lines.filter((l) => l.done && l.day <= out.period.cut).map((l) => ({
        session_id: l.session_id, day: l.day, exercise_key: l.exercise_key, name: l.name, text: lineSummary(l),
        sets: l.done!.sets, estimated: l.origin === 'plan',
      })),
    });
  }));

  /** El alumno edita sus datos: nombre, edad, WhatsApp y lo que quiere que su profe sepa. */
  router.patch('/', handle(async (req, res) => {
    const input = z.object({
      name: z.string().trim().min(1).max(80).optional(),
      age: z.number().int().min(5).max(110).nullable().optional(),
      phone: z.string().trim().max(30).nullable().optional(),
      about: z.string().trim().max(1000).nullable().optional(),
    }).parse(req.body);
    const student = await me(res);
    if (!student) return;
    const patch: Parameters<TrainingRepository['updateStudent']>[1] = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.age !== undefined) patch.age = input.age;
    if (input.about !== undefined) patch.about = input.about || null;
    if (input.phone !== undefined) patch.billing = BillingSchema.parse({ ...(student.billing ?? {}), telefono: input.phone || null });
    const updated = await repo.updateStudent(student.id, patch);
    res.json({ student: { ...updated!, notes: null, billing: null }, phone: updated?.billing?.telefono ?? null });
  }));

  router.post('/reports/:id/seen', handle(async (req, res) => {
    await repo.markReportSeen(req.params.id!, res.locals.studentId as string);
    res.json({ ok: true });
  }));

  /** Sesión del alumno (sólo si participa). */
  const ownSession = async (req: Request, res: Response): Promise<StoredSession | undefined> => {
    const s = await repo.getSession(req.params.id!);
    if (!s || !s.participant_ids.includes(res.locals.studentId as string)) {
      fail(res, 404, 'NOT_FOUND', 'Sesión inexistente.');
      return undefined;
    }
    return s;
  };

  /** Guardado automático de checks y notas mientras hace la rutina. */
  router.put('/sessions/:id/progress', handle(async (req, res) => {
    const input = ProgressInput.parse(req.body);
    if (!(await ownSession(req, res))) return;
    const c = await repo.saveCompletion({ session_id: req.params.id!, student_id: res.locals.studentId as string, ...input });
    res.json({ completion: c });
  }));

  /**
   * Cronómetro: comenzar, pausar, reanudar, finalizar (provisional) o volver a la rutina.
   * Repetir una acción no cambia nada: dos toques en «Comenzar» son un solo inicio.
   */
  router.post('/sessions/:id/timer', handle(async (req, res) => {
    const { action } = TimerInput.parse(req.body);
    if (!(await ownSession(req, res))) return;
    const sid = res.locals.studentId as string;
    const prev = (await repo.listCompletions({ sessionIds: [req.params.id!], studentId: sid }))[0];
    const now = new Date().toISOString();
    if (prev?.completed_at) { res.json({ completion: prev, now }); return; }
    const before = { started_at: prev?.started_at ?? null, ended_at: prev?.ended_at ?? null, pauses: prev?.pauses ?? [] };
    const next = applyTimer(before, action, now);
    if (!next.started_at) { fail(res, 409, 'NOT_STARTED', 'Ese entrenamiento todavía no empezó.'); return; }
    const completion = next === before ? prev! : await repo.saveTimer({ session_id: req.params.id!, student_id: sid, started_at: next.started_at, ended_at: next.ended_at, pauses: next.pauses });
    res.json({ completion, now });
  }));

  /**
   * Guardar el entrenamiento. Es un solo registro por sesión: repetir el pedido (por ejemplo,
   * al reintentar sin conexión) no crea otro. Con cronómetro, el tiempo sin pausas queda como
   * la duración de la sesión; la hora de fin se puede corregir si se olvidó de frenar el reloj.
   */
  router.post('/sessions/:id/complete', handle(async (req, res) => {
    const { ended_at, srpe, ...input } = CompleteInput.parse(req.body ?? {});
    const session = await ownSession(req, res);
    if (!session) return;
    const sid = res.locals.studentId as string;
    const prev = (await repo.listCompletions({ sessionIds: [session.id], studentId: sid }))[0];
    let minutes: number | null = null;
    if (prev?.started_at) {
      const now = new Date().toISOString();
      const t = { started_at: prev.started_at, ended_at: prev.ended_at, pauses: prev.pauses };
      const end = clampEnd(t, ended_at ?? prev.ended_at ?? now, now);
      const saved = await repo.saveTimer({ session_id: session.id, student_id: sid, started_at: prev.started_at, ended_at: end, pauses: prev.pauses });
      minutes = Math.min(600, Math.max(1, timerMinutes({ started_at: saved.started_at, ended_at: saved.ended_at, pauses: saved.pauses }, end).active));
    }
    const c = await repo.saveCompletion({ session_id: session.id, student_id: sid, complete: true, ...input });
    // La hizo en otro día que el indicado: queda en el día en que entrenó. Sólo con el reloj (así se sabe
    // qué día fue) y en las rutinas propias, sin compañeros.
    const trained = prev?.started_at ? localNow(new Date(prev.started_at)).date : null;
    const moved = trained && !prev?.completed_at && session.status === 'planned' && session.participant_ids.length === 1 && session.date !== trained
      ? await repo.moveSessionDay(session.id, trained) : undefined;
    if (minutes != null || srpe != null) {
      const student = await me(res);
      if (!student) return;
      const last = (await repo.listResponses({ sessionId: session.id, studentId: sid }))[0];
      await saveRecord(repo, moved ?? session, student, {
        executions: [],
        response: {
          srpe: srpe ?? last?.srpe ?? null, duration_min: minutes ?? last?.duration_min ?? null, status: last?.status ?? null,
          fatigue: last?.fatigue ?? null, soreness: last?.soreness ?? null, pain: last?.pain ?? null, pain_area: last?.pain_area ?? null,
          recovery: last?.recovery ?? null, note: last?.note ?? null,
        },
      } as z.infer<typeof RecordInput>, 'client');
    }
    res.json({ completion: c, minutes, state: timerState({ started_at: c.started_at, ended_at: c.ended_at, pauses: c.pauses }) });
  }));

  /** El alumno leyó la devolución del profe. */
  router.post('/sessions/:id/feedback-seen', handle(async (req, res) => {
    if (!(await ownSession(req, res))) return;
    await repo.markFeedbackSeen(req.params.id!, res.locals.studentId as string);
    res.json({ ok: true });
  }));

  /** Lo realizado en una sesión propia: series, esfuerzo y respuesta. */
  router.get('/sessions/:id/record', handle(async (req, res) => {
    const s = await ownSession(req, res);
    if (!s) return;
    const sid = res.locals.studentId as string;
    const student = await me(res);
    if (!student) return;
    res.json({
      ...(await recordContext(repo, s, student)),
      executions: await repo.listExecutions({ sessionId: s.id, studentId: sid }),
      response: (await repo.listResponses({ sessionId: s.id, studentId: sid }))[0] ?? null,
    });
  }));
  router.put('/sessions/:id/record', handle(async (req, res) => {
    const body = RecordInput.parse(req.body);
    const s = await ownSession(req, res);
    if (!s) return;
    const student = await me(res);
    if (!student) return;
    res.json(await saveRecord(repo, s, student, body, 'client'));
  }));

  /**
   * Mi plan y pagos: lo mismo que usa Finanzas, sólo del alumno y sin datos
   * internos del profe (enfoque, notas de los pagos, rehabilitación).
   */
  router.get('/plan', handle(async (_req, res) => {
    const student = await me(res);
    if (!student) return;
    const [sessions, completions, payments, attendance, charges] = await Promise.all([
      repo.listSessions(student.id), repo.listCompletions({ studentId: student.id }), repo.listPayments(student.id), repo.listAttendance(student.id),
      repo.listCharges(student.id),
    ]);
    const done = new Set(completions.filter((c) => c.completed_at).map((c) => c.session_id));
    const realized = sessions.filter((x) => x.status === 'done' || done.has(x.id));
    const b = student.billing ? BillingSchema.parse(student.billing) : null;
    const billing = b ? { ...b, enfoque: null, rehab: false, telefono: null } : null;
    // El link sólo vale para la cuota que sigue: si ya hay un pago cargado después, no se muestra.
    const lastPay = payments.map((p) => p.created_at).sort().pop() ?? '';
    if (billing?.pago_link && lastPay && billing.pago_link.creado <= lastPay) billing.pago_link = null;
    if (billing?.pago_avisado && lastPay && billing.pago_avisado <= lastPay) billing.pago_avisado = null;
    res.json({
      today: localNow().date,
      students: [{
        id: student.id, name: student.name, username: student.username, billing, schedule: student.schedule, created_at: student.created_at,
        first_date: realized[0]?.date ?? null,
        last_date: realized[realized.length - 1]?.date ?? null,
        session_days: [...new Set(realized.map((x) => x.date))],
        planned_days: [...new Set(sessions.filter((x) => x.status === 'planned' && !x.plan_id && !done.has(x.id)).map((x) => x.date))],
        plan_days: [...new Set(sessions.filter((x) => x.status === 'planned' && x.plan_id && !done.has(x.id)).map((x) => x.date))],
        last_report_start: null,
      }],
      payments: payments.map((p) => ({ ...p, note: null })),
      charges: charges.map((c): Charge => ({ ...c, note: null, migrated_from: null })),
      attendance,
    });
  }));

  /** El alumno avisa que pagó: el profe lo ve "a confirmar". No marca la cuota como pagada. */
  router.post('/plan/aviso', handle(async (_req, res) => {
    const student = await me(res);
    if (!student) return;
    const billing = BillingSchema.parse({ ...(student.billing ?? {}), pago_avisado: new Date().toISOString() });
    await repo.updateStudent(student.id, { billing });
    res.json({ ok: true, pago_avisado: billing.pago_avisado });
  }));

  router.post('/password', handle(async (req, res) => {
    const { current, next } = z
      .object({ current: z.string().min(1), next: z.string().min(6, 'La contraseña nueva lleva al menos 6 caracteres.').max(100) })
      .parse(req.body);
    const id = res.locals.studentId as string;
    const hash = await repo.getPasswordHash(id);
    if (!hash || !checkPassword(current, hash)) {
      // 400 y no 401: el front cierra la sesión ante un 401.
      fail(res, 400, 'INVALID_CREDENTIALS', 'La contraseña actual no es correcta.');
      return;
    }
    await repo.setPasswordHash(id, hashPassword(next));
    res.json({ ok: true });
  }));

  return router;
}
