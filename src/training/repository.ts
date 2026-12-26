/**
 * Persistencia de alumnos, sesiones, biblioteca de ejercicios y sesiones
 * completadas. Misma política que v2/v3: PostgreSQL si hay DATABASE_URL,
 * memoria si no (tests / desarrollo local).
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { CapacityId } from './capacities';
import { ClassHistory, Laterality, MuscleSet } from './classify';
import { ProcessPhase } from './process';
import { Routine } from './routine';
import { Schedule } from './schedule';
import { Billing } from './billing';
import { Execution, SessionResponse } from './execution';
import { ChangeEntry } from './monitoring';

export type Sex = 'MALE' | 'FEMALE';
export type SessionStatus = 'planned' | 'done';

export interface Student {
  id: string;
  name: string;
  username: string;
  age: number | null;
  sex: Sex | null;
  goal: string | null;
  notes: string | null;
  schedule: Schedule | null;
  process: ProcessPhase[] | null;
  billing: Billing | null;
  /** Lo que el alumno quiere que su profe sepa (lo escribe él). */
  about: string | null;
  created_at: string;
}

export type StudentPatch = Partial<Pick<Student, 'name' | 'username' | 'age' | 'sex' | 'goal' | 'notes' | 'schedule' | 'process' | 'billing' | 'about'>>;
type NewStudent = Omit<Student, 'id' | 'created_at' | 'schedule' | 'process' | 'billing' | 'about'> & { password_hash: string };

export interface NewSession {
  date: string;
  date_raw: string | null;
  date_note: string | null;
  title: string | null;
  body: string;
  seq: number;
  status: SessionStatus;
  /** null = se deriva del texto. */
  routine: Routine | null;
  participant_ids: string[];
  /**
   * Guardada sola al marcar presente, mientras el profe no la toque: id de la
   * sesión copiada, el id de la misma sesión si era una asignada que pasó a
   * hecha, o 'none' si no había ninguna anterior para copiar.
   */
  auto_from?: string | null;
  /** Programación semanal que generó esta sesión (null = cargada a mano). */
  plan_id?: string | null;
  /** El alumno la hizo en otro día: para qué fecha estaba indicada. */
  moved_from?: string | null;
}

/** Asignación semanal: una rutina para ciertos días de la semana de un alumno. */
export interface RoutinePlan {
  id: string;
  student_id: string;
  title: string | null;
  routine: Routine;
  /** 0 = lunes … 6 = domingo. */
  weekdays: number[];
  start_on: string;
  /** null = sin fecha de fin. */
  end_on: string | null;
  /** Hasta qué fecha ya se generaron las sesiones. */
  synced_to: string | null;
  /** Dada de baja por el profe. */
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}
export type NewRoutinePlan = Pick<RoutinePlan, 'student_id' | 'title' | 'routine' | 'weekdays' | 'start_on' | 'end_on'>;
export type RoutinePlanPatch = Partial<Pick<RoutinePlan, 'weekdays' | 'start_on' | 'end_on' | 'synced_to' | 'ended_at'>>;

export interface StoredSession extends NewSession {
  id: string;
  created_at: string;
}

export interface ExerciseMeta {
  key: string;
  name: string;
  capacity: CapacityId | null;
  description: string | null;
  /** «¿Para qué lo hacemos?»: explicación pensada para el alumno (opcional). */
  purpose?: string | null;
  /** Link a un video demostrativo. */
  video_url: string | null;
  /** Variante más fácil de este ejercicio (pasar de esa a esta es una progresión). */
  easier_key: string | null;
  custom: boolean;
  updated_at: string;
  /** Carga: patrón principal, lateralidad, músculos, contactos por repetición y si el renglón cuenta. */
  pattern?: string | null;
  laterality?: Laterality | null;
  muscles?: MuscleSet | null;
  contacts_per_rep?: number | null;
  applies?: boolean;
  /** Cuándo validó el profe la clasificación (null = pendiente). */
  validated_at?: string | null;
}

export interface Completion {
  session_id: string;
  student_id: string;
  checks: string[];
  notes: Record<string, string>;
  completed_at: string | null;
  feeling: number | null;
  comment: string | null;
  coach_seen_at: string | null;
  updated_at: string;
  /** Cronómetro: inicio, fin y cada pausa (`to` null = en pausa ahora). */
  started_at: string | null;
  ended_at: string | null;
  pauses: Array<{ from: string; to: string | null }>;
  /** Devolución del profe sobre la sesión terminada, y cuándo la vio el alumno. */
  coach_feedback: string | null;
  coach_feedback_at: string | null;
  feedback_seen_at: string | null;
}

export interface Payment {
  id: string;
  student_id: string;
  paid_on: string;
  amount: number;
  classes: number | null;
  /** Mes que paga (pago mensual), "YYYY-MM". */
  period: string | null;
  /** Período (cargo) al que se asigna. Nunca cambia las sesiones del período. */
  charge_id: string | null;
  note: string | null;
  /** Fecha de registro (cuándo se cargó). paid_on es la fecha efectiva. */
  created_at: string;
}
export type NewPayment = Omit<Payment, 'id' | 'created_at'>;

export type ChargeKind = 'paquete' | 'mes' | 'programacion';
/** Período que se cobra: un paquete de clases, un mes o una programación. */
export interface Charge {
  id: string;
  student_id: string;
  kind: ChargeKind;
  /** paq-N, YYYY-MM o prog-N: no se repite dentro del alumno. */
  period_key: string;
  starts_on: string;
  /** Sesiones incluidas (paquetes). */
  sessions: number | null;
  amount: number;
  /** Sus sesiones ya estaban contadas en el saldo inicial: no se suman. */
  in_opening: boolean;
  migrated_from: string | null;
  reviewed_at: string | null;
  note: string | null;
  created_at: string;
}
export type NewCharge = Pick<Charge, 'student_id' | 'kind' | 'period_key' | 'starts_on' | 'sessions' | 'amount' | 'note'>;
export type ChargePatch = Partial<Pick<Charge, 'sessions' | 'amount' | 'starts_on' | 'note' | 'in_opening' | 'reviewed_at'>>;

export type AttendanceMark = 'p' | 'a' | 'e';
export interface Attendance { student_id: string; day: string; mark: AttendanceMark }

export interface StoredReport {
  id: string;
  student_id: string;
  period_start: string;
  period_end: string;
  data: unknown;
  message: string | null;
  next_goal: string | null;
  published_at: string;
  seen_at: string | null;
}
export type NewReport = Omit<StoredReport, 'id' | 'published_at' | 'seen_at'>;

export interface Avatar { mime: string; data: Buffer; updated_at: string }

export interface Message {
  id: string;
  /** null = el profe. */
  author_id: string | null;
  body: string;
  created_at: string;
}

export interface QualityEntry {
  id: string;
  student_id: string;
  exercise_key: string;
  exercise_name: string;
  day: string;
  score: number;
  aspects: string[];
  note: string | null;
  created_at: string;
}
export type NewQuality = Omit<QualityEntry, 'id' | 'created_at'>;

export interface CompletionUpdate {
  session_id: string;
  student_id: string;
  checks?: string[];
  notes?: Record<string, string>;
  /** true = marca como terminada ahora (si ya lo estaba, conserva la fecha original). */
  complete?: boolean;
  feeling?: number | null;
  comment?: string | null;
}

export type NewExecution = Omit<Execution, 'id' | 'version' | 'created_at' | 'updated_at'>;
export type NewResponse = Omit<SessionResponse, 'version' | 'created_at' | 'updated_at'>;
export type NewChange = Omit<ChangeEntry, 'id' | 'at'>;
export interface RecordFilter { studentId?: string; sessionId?: string }

export interface TrainingRepository {
  listStudents(): Promise<Student[]>;
  getStudent(id: string): Promise<Student | undefined>;
  findByUsername(username: string): Promise<{ id: string; password_hash: string } | undefined>;
  getPasswordHash(id: string): Promise<string | undefined>;
  createStudent(s: NewStudent): Promise<Student>;
  updateStudent(id: string, patch: StudentPatch): Promise<Student | undefined>;
  setPasswordHash(id: string, hash: string): Promise<boolean>;
  /** Borra al alumno y las sesiones que quedan sin participantes. */
  deleteStudent(id: string): Promise<boolean>;

  listSessions(studentId?: string): Promise<StoredSession[]>;
  getSession(id: string): Promise<StoredSession | undefined>;
  createSessions(list: NewSession[]): Promise<StoredSession[]>;
  updateSession(id: string, patch: Partial<NewSession>): Promise<StoredSession | undefined>;
  /**
   * El alumno hizo la rutina en otro día: la sesión (y lo que anotó) pasa a esa fecha y se guarda
   * para cuál estaba indicada. Si ese día ya tiene la sesión de la misma programación: si nadie la tocó,
   * se intercambian las fechas (es como haber hecho la de ese día); si ya tiene algo, no se mueve.
   */
  moveSessionDay(id: string, day: string): Promise<StoredSession | undefined>;
  deleteSession(id: string): Promise<boolean>;

  listAssessmentLinks(studentId: string): Promise<string[]>;
  linkAssessment(studentId: string, assessmentId: string): Promise<void>;
  unlinkAssessment(studentId: string, assessmentId: string): Promise<void>;

  listExerciseMeta(): Promise<ExerciseMeta[]>;
  upsertExerciseMeta(m: Omit<ExerciseMeta, 'updated_at'>): Promise<ExerciseMeta>;
  deleteExerciseMeta(key: string): Promise<boolean>;
  /** Clasificaciones anteriores de los ejercicios (cambios de biblioteca que rigen hacia adelante). */
  listExerciseHistory(): Promise<ClassHistory[]>;
  addExerciseHistory(h: ClassHistory): Promise<void>;
  clearExerciseHistory(key: string): Promise<void>;

  listCompletions(filter: { studentId?: string; sessionIds?: string[] }): Promise<Completion[]>;
  saveCompletion(u: CompletionUpdate): Promise<Completion>;
  /** Guarda el estado del cronómetro. El inicio se fija una sola vez (dos toques no crean dos inicios). */
  saveTimer(u: { session_id: string; student_id: string; started_at: string; ended_at: string | null; pauses: Completion['pauses'] }): Promise<Completion>;

  listRoutinePlans(filter: { studentId?: string; active?: boolean }): Promise<RoutinePlan[]>;
  getRoutinePlan(id: string): Promise<RoutinePlan | undefined>;
  createRoutinePlan(p: NewRoutinePlan): Promise<RoutinePlan>;
  updateRoutinePlan(id: string, patch: RoutinePlanPatch): Promise<RoutinePlan | undefined>;
  /** Una sesión asignada por fecha; si esa fecha ya tiene la suya, no se repite. Devuelve cuántas creó. */
  createPlanSessions(plan: RoutinePlan, dates: string[]): Promise<number>;
  /** Sesiones terminadas por alumnos, más recientes primero. */
  listActivity(limit: number): Promise<Completion[]>;
  /** Marca como vistas por el profe todas las sesiones terminadas, o sólo una. */
  markActivitySeen(one?: { session_id: string; student_id: string }): Promise<void>;
  /** Devolución del profe (null la borra). Sólo sobre una sesión que el alumno ya terminó. */
  saveFeedback(u: { session_id: string; student_id: string; text: string | null }): Promise<Completion | undefined>;
  markFeedbackSeen(session_id: string, student_id: string): Promise<void>;

  listPayments(studentId?: string): Promise<Payment[]>;
  getPayment(id: string): Promise<Payment | null>;
  createPayment(p: NewPayment): Promise<Payment>;
  deletePayment(id: string): Promise<boolean>;
  /** Pasa los pagos de un período a otro (no toca fechas, montos ni sesiones). */
  movePayments(fromChargeId: string, toChargeId: string): Promise<number>;

  listCharges(studentId?: string): Promise<Charge[]>;
  getCharge(id: string): Promise<Charge | null>;
  /** null si el alumno ya tiene ese período (no se duplica). */
  createCharge(c: NewCharge): Promise<Charge | null>;
  updateCharge(id: string, patch: ChargePatch): Promise<Charge | null>;
  deleteCharge(id: string): Promise<boolean>;

  listAttendance(studentId?: string): Promise<Attendance[]>;
  /** mark null = borra la marca de ese día. */
  setAttendance(studentIds: string[], day: string, mark: AttendanceMark | null): Promise<void>;

  listReports(studentId?: string): Promise<StoredReport[]>;
  /** Publica (o vuelve a publicar) el informe de ese período. */
  saveReport(r: NewReport): Promise<StoredReport>;
  deleteReport(id: string): Promise<boolean>;
  markReportSeen(id: string, studentId: string): Promise<void>;

  /** Versión (fecha) de cada foto, para refrescar la caché del navegador. */
  listAvatarVersions(): Promise<Map<string, string>>;
  getAvatar(owner: string): Promise<Avatar | undefined>;
  setAvatar(owner: string, mime: string, data: Buffer): Promise<string>;
  deleteAvatar(owner: string): Promise<void>;

  getSetting<T>(key: string): Promise<T | undefined>;
  setSetting(key: string, value: unknown): Promise<void>;

  listMessages(limit: number): Promise<Message[]>;
  createMessage(authorId: string | null, body: string): Promise<Message>;
  getMessage(id: string): Promise<Message | undefined>;
  deleteMessage(id: string): Promise<boolean>;
  getLastRead(reader: string): Promise<string | null>;
  setLastRead(reader: string, at: string): Promise<void>;

  listQuality(studentId: string): Promise<QualityEntry[]>;
  createQuality(q: NewQuality): Promise<QualityEntry>;
  deleteQuality(id: string): Promise<boolean>;

  /** Lo realizado por ejercicio (uno por sesión, alumno e ítem). */
  listExecutions(filter: RecordFilter): Promise<Execution[]>;
  /** Crea o corrige (versión + 1). Devuelve la versión anterior para el registro de cambios. */
  saveExecution(e: NewExecution): Promise<{ execution: Execution; before: Execution | null }>;
  deleteExecution(sessionId: string, studentId: string, itemId: string): Promise<Execution | null>;
  listResponses(filter: RecordFilter): Promise<SessionResponse[]>;
  saveResponse(r: NewResponse): Promise<{ response: SessionResponse; before: SessionResponse | null }>;
  addChange(c: NewChange): Promise<void>;
  listChanges(filter: RecordFilter): Promise<ChangeEntry[]>;
}

const bySessionOrder = (a: StoredSession, b: StoredSession): number =>
  a.date.localeCompare(b.date) || a.seq - b.seq || a.created_at.localeCompare(b.created_at);

const clone = <T>(v: T): T => (v == null ? v : (JSON.parse(JSON.stringify(v)) as T));

// ── memoria ─────────────────────────────────────────────────────────────────

export class InMemoryTrainingRepository implements TrainingRepository {
  private students = new Map<string, Student & { password_hash: string }>();
  private sessions = new Map<string, StoredSession>();
  private links = new Map<string, Set<string>>();
  private exercises = new Map<string, ExerciseMeta>();
  private exerciseHistory: ClassHistory[] = [];
  private completions = new Map<string, Completion>();
  private plans = new Map<string, RoutinePlan>();
  private payments = new Map<string, Payment>();
  private charges = new Map<string, Charge>();
  private attendance = new Map<string, Attendance>();
  private reports = new Map<string, StoredReport>();
  private avatars = new Map<string, Avatar>();
  private settings = new Map<string, unknown>();
  private messages: Array<Message & { deleted: boolean }> = [];
  private reads = new Map<string, string>();
  private quality = new Map<string, QualityEntry>();
  private executions = new Map<string, Execution>();
  private responses = new Map<string, SessionResponse>();
  private changes: ChangeEntry[] = [];

  private pub(s: Student & { password_hash: string }): Student {
    const { password_hash: _h, ...rest } = s;
    return clone(rest);
  }

  async listStudents(): Promise<Student[]> {
    return [...this.students.values()].map((s) => this.pub(s)).sort((a, b) => a.name.localeCompare(b.name));
  }
  async getStudent(id: string): Promise<Student | undefined> {
    const s = this.students.get(id);
    return s && this.pub(s);
  }
  async findByUsername(username: string): Promise<{ id: string; password_hash: string } | undefined> {
    const s = [...this.students.values()].find((x) => x.username === username);
    return s && { id: s.id, password_hash: s.password_hash };
  }
  async getPasswordHash(id: string): Promise<string | undefined> {
    return this.students.get(id)?.password_hash;
  }
  async createStudent(s: NewStudent): Promise<Student> {
    if ([...this.students.values()].some((x) => x.username === s.username)) throw new Error('USERNAME_TAKEN');
    const full = { ...s, schedule: null, process: null, billing: null, about: null, id: randomUUID(), created_at: new Date().toISOString() };
    this.students.set(full.id, full);
    return this.pub(full);
  }
  async updateStudent(id: string, patch: StudentPatch): Promise<Student | undefined> {
    const s = this.students.get(id);
    if (!s) return undefined;
    if (patch.username && [...this.students.values()].some((x) => x.id !== id && x.username === patch.username)) {
      throw new Error('USERNAME_TAKEN');
    }
    Object.assign(s, clone(patch));
    return this.pub(s);
  }
  async setPasswordHash(id: string, hash: string): Promise<boolean> {
    const s = this.students.get(id);
    if (!s) return false;
    s.password_hash = hash;
    return true;
  }
  async deleteStudent(id: string): Promise<boolean> {
    if (!this.students.delete(id)) return false;
    this.links.delete(id);
    for (const [k, p] of this.plans) if (p.student_id === id) this.plans.delete(k);
    for (const [k, c] of this.completions) if (c.student_id === id) this.completions.delete(k);
    for (const [k, p] of this.payments) if (p.student_id === id) this.payments.delete(k);
    for (const [k, c] of this.charges) if (c.student_id === id) this.charges.delete(k);
    for (const [k, a] of this.attendance) if (a.student_id === id) this.attendance.delete(k);
    for (const [k, r] of this.reports) if (r.student_id === id) this.reports.delete(k);
    for (const [k, q] of this.quality) if (q.student_id === id) this.quality.delete(k);
    for (const [k, e] of this.executions) if (e.student_id === id) this.executions.delete(k);
    for (const [k, r] of this.responses) if (r.student_id === id) this.responses.delete(k);
    this.changes = this.changes.filter((c) => c.student_id !== id);
    this.messages = this.messages.filter((m) => m.author_id !== id);
    this.avatars.delete(id);
    for (const [sid, sess] of this.sessions) {
      sess.participant_ids = sess.participant_ids.filter((p) => p !== id);
      if (!sess.participant_ids.length) this.sessions.delete(sid);
    }
    return true;
  }

  async listSessions(studentId?: string): Promise<StoredSession[]> {
    return [...this.sessions.values()]
      .filter((s) => !studentId || s.participant_ids.includes(studentId))
      .map((s) => clone(s))
      .sort(bySessionOrder);
  }
  async getSession(id: string): Promise<StoredSession | undefined> {
    return clone(this.sessions.get(id));
  }
  async createSessions(list: NewSession[]): Promise<StoredSession[]> {
    const now = new Date().toISOString();
    const out = list.map((n) => ({ ...clone(n), auto_from: n.auto_from ?? null, plan_id: n.plan_id ?? null, id: randomUUID(), created_at: now }));
    for (const s of out) this.sessions.set(s.id, s);
    return out.map((s) => clone(s));
  }
  async updateSession(id: string, patch: Partial<NewSession>): Promise<StoredSession | undefined> {
    const s = this.sessions.get(id);
    if (!s) return undefined;
    Object.assign(s, clone(patch));
    return clone(s);
  }
  async moveSessionDay(id: string, day: string): Promise<StoredSession | undefined> {
    const s = this.sessions.get(id);
    if (!s) return undefined;
    if (s.date === day) return clone(s);
    const other = s.plan_id ? [...this.sessions.values()].find((x) => x.id !== id && x.plan_id === s.plan_id && x.date === day) : undefined;
    if (other) {
      const touched = [...this.completions.values()].some((c) => c.session_id === other.id && (c.started_at || c.completed_at || c.checks.length))
        || [...this.executions.values()].some((e) => e.session_id === other.id)
        || [...this.responses.values()].some((r) => r.session_id === other.id);
      if (touched || other.status !== 'planned') return clone(s);
      other.date = s.date;
    } else s.moved_from = s.moved_from ?? s.date;
    s.date = day;
    for (const e of this.executions.values()) if (e.session_id === id) e.day = day;
    return clone(s);
  }
  async deleteSession(id: string): Promise<boolean> {
    for (const [k, c] of this.completions) if (c.session_id === id) this.completions.delete(k);
    for (const [k, e] of this.executions) if (e.session_id === id) this.executions.delete(k);
    for (const [k, r] of this.responses) if (r.session_id === id) this.responses.delete(k);
    return this.sessions.delete(id);
  }

  async listAssessmentLinks(studentId: string): Promise<string[]> {
    return [...(this.links.get(studentId) ?? [])];
  }
  async linkAssessment(studentId: string, assessmentId: string): Promise<void> {
    const set = this.links.get(studentId) ?? new Set<string>();
    set.add(assessmentId);
    this.links.set(studentId, set);
  }
  async unlinkAssessment(studentId: string, assessmentId: string): Promise<void> {
    this.links.get(studentId)?.delete(assessmentId);
  }

  async listExerciseMeta(): Promise<ExerciseMeta[]> {
    return [...this.exercises.values()].map((e) => clone(e));
  }
  async upsertExerciseMeta(m: Omit<ExerciseMeta, 'updated_at'>): Promise<ExerciseMeta> {
    const full = { ...m, updated_at: new Date().toISOString() };
    this.exercises.set(m.key, full);
    return clone(full);
  }
  async deleteExerciseMeta(key: string): Promise<boolean> {
    this.exerciseHistory = this.exerciseHistory.filter((h) => h.key !== key);
    return this.exercises.delete(key);
  }
  async listExerciseHistory(): Promise<ClassHistory[]> {
    return clone(this.exerciseHistory);
  }
  async addExerciseHistory(h: ClassHistory): Promise<void> {
    this.exerciseHistory.push(clone(h));
  }
  async clearExerciseHistory(key: string): Promise<void> {
    this.exerciseHistory = this.exerciseHistory.filter((h) => h.key !== key);
  }

  async listCompletions(filter: { studentId?: string; sessionIds?: string[] }): Promise<Completion[]> {
    return [...this.completions.values()]
      .filter((c) => (!filter.studentId || c.student_id === filter.studentId)
        && (!filter.sessionIds || filter.sessionIds.includes(c.session_id)))
      .map((c) => clone(c));
  }
  async saveCompletion(u: CompletionUpdate): Promise<Completion> {
    const k = `${u.session_id}:${u.student_id}`;
    const now = new Date().toISOString();
    const prev = this.completions.get(k) ?? {
      session_id: u.session_id, student_id: u.student_id, checks: [], notes: {}, completed_at: null,
      feeling: null, comment: null, coach_seen_at: null, updated_at: now, started_at: null, ended_at: null, pauses: [],
      coach_feedback: null, coach_feedback_at: null, feedback_seen_at: null,
    };
    const next: Completion = {
      ...prev,
      ...(u.checks ? { checks: [...u.checks] } : {}),
      ...(u.notes ? { notes: { ...u.notes } } : {}),
      ...(u.feeling !== undefined ? { feeling: u.feeling } : {}),
      ...(u.comment !== undefined ? { comment: u.comment } : {}),
      completed_at: u.complete ? prev.completed_at ?? now : prev.completed_at,
      coach_seen_at: u.complete && !prev.completed_at ? null : prev.coach_seen_at,
      updated_at: now,
    };
    this.completions.set(k, next);
    return clone(next);
  }
  async saveTimer(u: { session_id: string; student_id: string; started_at: string; ended_at: string | null; pauses: Completion['pauses'] }): Promise<Completion> {
    const k = `${u.session_id}:${u.student_id}`;
    const now = new Date().toISOString();
    const prev = this.completions.get(k) ?? {
      session_id: u.session_id, student_id: u.student_id, checks: [], notes: {}, completed_at: null,
      feeling: null, comment: null, coach_seen_at: null, updated_at: now, started_at: null, ended_at: null, pauses: [],
      coach_feedback: null, coach_feedback_at: null, feedback_seen_at: null,
    };
    const next: Completion = { ...prev, started_at: prev.started_at ?? u.started_at, ended_at: u.ended_at, pauses: clone(u.pauses), updated_at: now };
    this.completions.set(k, next);
    return clone(next);
  }

  async listRoutinePlans(filter: { studentId?: string; active?: boolean }): Promise<RoutinePlan[]> {
    return [...this.plans.values()]
      .filter((p) => (!filter.studentId || p.student_id === filter.studentId) && (!filter.active || !p.ended_at))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((p) => clone(p));
  }
  async getRoutinePlan(id: string): Promise<RoutinePlan | undefined> {
    return clone(this.plans.get(id));
  }
  async createRoutinePlan(n: NewRoutinePlan): Promise<RoutinePlan> {
    const now = new Date().toISOString();
    const p: RoutinePlan = { ...clone(n), id: randomUUID(), synced_to: null, ended_at: null, created_at: now, updated_at: now };
    this.plans.set(p.id, p);
    return clone(p);
  }
  async updateRoutinePlan(id: string, patch: RoutinePlanPatch): Promise<RoutinePlan | undefined> {
    const p = this.plans.get(id);
    if (!p) return undefined;
    Object.assign(p, clone(patch), { updated_at: new Date().toISOString() });
    return clone(p);
  }
  async createPlanSessions(plan: RoutinePlan, dates: string[]): Promise<number> {
    const taken = new Set([...this.sessions.values()].filter((s) => s.plan_id === plan.id).map((s) => s.date));
    const fresh = [...new Set(dates)].filter((d) => !taken.has(d));
    await this.createSessions(fresh.map((date) => ({
      date, date_raw: null, date_note: null, title: plan.title, body: '', seq: 0, status: 'planned' as const,
      routine: plan.routine, participant_ids: [plan.student_id], plan_id: plan.id,
    })));
    return fresh.length;
  }
  async listActivity(limit: number): Promise<Completion[]> {
    return [...this.completions.values()]
      .filter((c) => c.completed_at)
      .sort((a, b) => b.completed_at!.localeCompare(a.completed_at!))
      .slice(0, limit)
      .map((c) => clone(c));
  }
  async markActivitySeen(one?: { session_id: string; student_id: string }): Promise<void> {
    const now = new Date().toISOString();
    for (const c of this.completions.values()) {
      if (one && (c.session_id !== one.session_id || c.student_id !== one.student_id)) continue;
      if (c.completed_at && !c.coach_seen_at) c.coach_seen_at = now;
    }
  }
  async saveFeedback(u: { session_id: string; student_id: string; text: string | null }): Promise<Completion | undefined> {
    const c = this.completions.get(`${u.session_id}:${u.student_id}`);
    if (!c?.completed_at) return undefined;
    const now = new Date().toISOString();
    c.coach_feedback = u.text;
    c.coach_feedback_at = u.text ? now : null;
    c.feedback_seen_at = null;
    c.coach_seen_at = c.coach_seen_at ?? now;
    return clone(c);
  }
  async markFeedbackSeen(session_id: string, student_id: string): Promise<void> {
    const c = this.completions.get(`${session_id}:${student_id}`);
    if (c?.coach_feedback && !c.feedback_seen_at) c.feedback_seen_at = new Date().toISOString();
  }

  async listPayments(studentId?: string): Promise<Payment[]> {
    return [...this.payments.values()]
      .filter((p) => !studentId || p.student_id === studentId)
      .sort((a, b) => a.paid_on.localeCompare(b.paid_on) || a.created_at.localeCompare(b.created_at))
      .map((p) => clone(p));
  }
  async createPayment(p: NewPayment): Promise<Payment> {
    const full = { ...clone(p), id: randomUUID(), created_at: new Date().toISOString() };
    this.payments.set(full.id, full);
    return clone(full);
  }
  async deletePayment(id: string): Promise<boolean> {
    return this.payments.delete(id);
  }
  async getPayment(id: string): Promise<Payment | null> {
    return clone(this.payments.get(id) ?? null);
  }
  async movePayments(fromChargeId: string, toChargeId: string): Promise<number> {
    let n = 0;
    for (const p of this.payments.values()) if (p.charge_id === fromChargeId) { p.charge_id = toChargeId; n++; }
    return n;
  }

  async listCharges(studentId?: string): Promise<Charge[]> {
    return [...this.charges.values()]
      .filter((c) => !studentId || c.student_id === studentId)
      .sort((a, b) => a.starts_on.localeCompare(b.starts_on) || a.created_at.localeCompare(b.created_at))
      .map((c) => clone(c));
  }
  async getCharge(id: string): Promise<Charge | null> {
    return clone(this.charges.get(id) ?? null);
  }
  async createCharge(c: NewCharge): Promise<Charge | null> {
    if ([...this.charges.values()].some((x) => x.student_id === c.student_id && x.period_key === c.period_key)) return null;
    const full: Charge = {
      ...clone(c), id: randomUUID(), in_opening: false, migrated_from: null, reviewed_at: null, created_at: new Date().toISOString(),
    };
    this.charges.set(full.id, full);
    return clone(full);
  }
  /** Sólo para tests: un período como los que crea la migración 010 desde un pago viejo. */
  seedCharge(c: Charge): void {
    this.charges.set(c.id, clone(c));
  }
  /** Sólo para tests: un pago viejo con su fecha de registro. */
  seedPayment(p: Payment): void {
    this.payments.set(p.id, clone(p));
  }
  async updateCharge(id: string, patch: ChargePatch): Promise<Charge | null> {
    const c = this.charges.get(id);
    if (!c) return null;
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (c as unknown as Record<string, unknown>)[k] = v;
    return clone(c);
  }
  async deleteCharge(id: string): Promise<boolean> {
    return this.charges.delete(id);
  }

  async listAttendance(studentId?: string): Promise<Attendance[]> {
    return [...this.attendance.values()]
      .filter((a) => !studentId || a.student_id === studentId)
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((a) => clone(a));
  }
  async setAttendance(studentIds: string[], day: string, mark: AttendanceMark | null): Promise<void> {
    for (const id of studentIds) {
      if (mark) this.attendance.set(`${id}:${day}`, { student_id: id, day, mark });
      else this.attendance.delete(`${id}:${day}`);
    }
  }

  async listReports(studentId?: string): Promise<StoredReport[]> {
    return [...this.reports.values()]
      .filter((r) => !studentId || r.student_id === studentId)
      .sort((a, b) => b.period_start.localeCompare(a.period_start))
      .map((r) => clone(r));
  }
  async saveReport(r: NewReport): Promise<StoredReport> {
    const prev = [...this.reports.values()].find((x) => x.student_id === r.student_id && x.period_start === r.period_start);
    const full: StoredReport = { ...clone(r), id: prev?.id ?? randomUUID(), published_at: new Date().toISOString(), seen_at: null };
    this.reports.set(full.id, full);
    return clone(full);
  }
  async deleteReport(id: string): Promise<boolean> {
    return this.reports.delete(id);
  }
  async markReportSeen(id: string, studentId: string): Promise<void> {
    const r = this.reports.get(id);
    if (r && r.student_id === studentId && !r.seen_at) r.seen_at = new Date().toISOString();
  }

  async listAvatarVersions(): Promise<Map<string, string>> {
    return new Map([...this.avatars].map(([k, v]) => [k, v.updated_at]));
  }
  async getAvatar(owner: string): Promise<Avatar | undefined> {
    return this.avatars.get(owner);
  }
  async setAvatar(owner: string, mime: string, data: Buffer): Promise<string> {
    const updated_at = new Date().toISOString();
    this.avatars.set(owner, { mime, data, updated_at });
    return updated_at;
  }
  async deleteAvatar(owner: string): Promise<void> {
    this.avatars.delete(owner);
  }

  async getSetting<T>(key: string): Promise<T | undefined> {
    return clone(this.settings.get(key) as T | undefined);
  }
  async setSetting(key: string, value: unknown): Promise<void> {
    this.settings.set(key, clone(value));
  }

  async listMessages(limit: number): Promise<Message[]> {
    return this.messages.filter((m) => !m.deleted).slice(-limit).map(({ deleted: _d, ...m }) => clone(m));
  }
  async createMessage(authorId: string | null, body: string): Promise<Message> {
    // Fecha estrictamente creciente: dos mensajes en el mismo milisegundo no se pisan al marcar leídos.
    const last = this.messages[this.messages.length - 1]?.created_at;
    let at = new Date().toISOString();
    if (last && at <= last) at = new Date(Date.parse(last) + 1).toISOString();
    const m = { id: randomUUID(), author_id: authorId, body, created_at: at, deleted: false };
    this.messages.push(m);
    const { deleted: _d, ...out } = m;
    return clone(out);
  }
  async getMessage(id: string): Promise<Message | undefined> {
    const m = this.messages.find((x) => x.id === id && !x.deleted);
    if (!m) return undefined;
    const { deleted: _d, ...out } = m;
    return clone(out);
  }
  async deleteMessage(id: string): Promise<boolean> {
    const m = this.messages.find((x) => x.id === id && !x.deleted);
    if (!m) return false;
    m.deleted = true;
    return true;
  }
  async getLastRead(reader: string): Promise<string | null> {
    return this.reads.get(reader) ?? null;
  }
  async setLastRead(reader: string, at: string): Promise<void> {
    const prev = this.reads.get(reader);
    if (!prev || at > prev) this.reads.set(reader, at);
  }

  async listQuality(studentId: string): Promise<QualityEntry[]> {
    return [...this.quality.values()].filter((q) => q.student_id === studentId)
      .sort((a, b) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at)).map((q) => clone(q));
  }
  async createQuality(q: NewQuality): Promise<QualityEntry> {
    const full = { ...clone(q), id: randomUUID(), created_at: new Date().toISOString() };
    this.quality.set(full.id, full);
    return clone(full);
  }
  async deleteQuality(id: string): Promise<boolean> {
    return this.quality.delete(id);
  }

  async listExecutions(f: RecordFilter): Promise<Execution[]> {
    return [...this.executions.values()]
      .filter((e) => (!f.studentId || e.student_id === f.studentId) && (!f.sessionId || e.session_id === f.sessionId))
      .sort((a, b) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at)).map((e) => clone(e));
  }
  async saveExecution(e: NewExecution): Promise<{ execution: Execution; before: Execution | null }> {
    const k = `${e.session_id}|${e.student_id}|${e.item_id}`;
    const prev = this.executions.get(k) ?? null;
    const now = new Date().toISOString();
    const full: Execution = prev
      ? { ...clone(e), id: prev.id, version: prev.version + 1, created_at: prev.created_at, updated_at: now }
      : { ...clone(e), id: randomUUID(), version: 1, created_at: now, updated_at: now };
    this.executions.set(k, full);
    return { execution: clone(full), before: clone(prev) };
  }
  async deleteExecution(sessionId: string, studentId: string, itemId: string): Promise<Execution | null> {
    const k = `${sessionId}|${studentId}|${itemId}`;
    const prev = this.executions.get(k) ?? null;
    this.executions.delete(k);
    return clone(prev);
  }
  async listResponses(f: RecordFilter): Promise<SessionResponse[]> {
    return [...this.responses.values()]
      .filter((r) => (!f.studentId || r.student_id === f.studentId) && (!f.sessionId || r.session_id === f.sessionId)).map((r) => clone(r));
  }
  async saveResponse(r: NewResponse): Promise<{ response: SessionResponse; before: SessionResponse | null }> {
    const k = `${r.session_id}|${r.student_id}`;
    const prev = this.responses.get(k) ?? null;
    const now = new Date().toISOString();
    const full: SessionResponse = prev
      ? { ...clone(r), version: prev.version + 1, created_at: prev.created_at, updated_at: now }
      : { ...clone(r), version: 1, created_at: now, updated_at: now };
    this.responses.set(k, full);
    return { response: clone(full), before: clone(prev) };
  }
  async addChange(c: NewChange): Promise<void> {
    this.changes.push({ ...clone(c), id: randomUUID(), at: new Date().toISOString() });
  }
  async listChanges(f: RecordFilter): Promise<ChangeEntry[]> {
    return this.changes
      .filter((c) => (!f.studentId || c.student_id === f.studentId) && (!f.sessionId || c.session_id === f.sessionId)).map((c) => clone(c));
  }
}

// ── PostgreSQL ──────────────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any */
const ts = (v: any): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

const toStudent = (r: any): Student => ({
  id: r.id,
  name: r.name,
  username: r.username,
  age: r.age ?? null,
  sex: r.sex ?? null,
  goal: r.goal ?? null,
  notes: r.notes ?? null,
  schedule: r.schedule ?? null,
  process: r.process ?? null,
  billing: r.billing ?? null,
  about: r.about ?? null,
  created_at: ts(r.created_at)!,
});

const toQuality = (r: any): QualityEntry => ({
  id: r.id,
  student_id: r.student_id,
  exercise_key: r.exercise_key,
  exercise_name: r.exercise_name,
  day: r.day,
  score: r.score,
  aspects: r.aspects ?? [],
  note: r.note ?? null,
  created_at: ts(r.created_at)!,
});

const toPayment = (r: any): Payment => ({
  id: r.id,
  student_id: r.student_id,
  paid_on: r.paid_on,
  amount: Number(r.amount),
  classes: r.classes ?? null,
  period: r.period ?? null,
  charge_id: r.charge_id ?? null,
  note: r.note ?? null,
  created_at: ts(r.created_at)!,
});

const toReport = (r: any): StoredReport => ({
  id: r.id,
  student_id: r.student_id,
  period_start: r.period_start,
  period_end: r.period_end,
  data: r.data,
  message: r.message ?? null,
  next_goal: r.next_goal ?? null,
  published_at: ts(r.published_at)!,
  seen_at: ts(r.seen_at),
});

const toSession = (r: any): StoredSession => ({
  id: r.id,
  date: r.date,
  date_raw: r.date_raw ?? null,
  date_note: r.date_note ?? null,
  title: r.title ?? null,
  body: r.body ?? '',
  seq: r.seq,
  status: r.status ?? 'done',
  routine: r.routine ?? null,
  created_at: ts(r.created_at)!,
  participant_ids: (r.participant_ids ?? []) as string[],
  auto_from: r.auto_from ?? null,
  moved_from: r.moved_from ?? null,
  plan_id: r.plan_id ?? null,
});
const PLAN_COLS = `id::text AS id, student_id::text AS student_id, title, routine, weekdays, to_char(start_on, 'YYYY-MM-DD') AS start_on,
  to_char(end_on, 'YYYY-MM-DD') AS end_on, to_char(synced_to, 'YYYY-MM-DD') AS synced_to, ended_at, created_at, updated_at`;
const toPlan = (r: any): RoutinePlan => ({
  id: r.id, student_id: r.student_id, title: r.title ?? null, routine: r.routine, weekdays: (r.weekdays ?? []) as number[],
  start_on: r.start_on, end_on: r.end_on ?? null, synced_to: r.synced_to ?? null, ended_at: ts(r.ended_at),
  created_at: ts(r.created_at)!, updated_at: ts(r.updated_at)!,
});

const toCompletion = (r: any): Completion => ({
  session_id: r.session_id,
  student_id: r.student_id,
  checks: r.checks ?? [],
  notes: r.notes ?? {},
  completed_at: ts(r.completed_at),
  feeling: r.feeling ?? null,
  comment: r.comment ?? null,
  coach_seen_at: ts(r.coach_seen_at),
  updated_at: ts(r.updated_at)!,
  started_at: ts(r.started_at),
  ended_at: ts(r.ended_at),
  pauses: (r.pauses ?? []) as Completion['pauses'],
  coach_feedback: r.coach_feedback ?? null,
  coach_feedback_at: ts(r.coach_feedback_at),
  feedback_seen_at: ts(r.feedback_seen_at),
});

const STUDENT_COLS = 'id, name, username, age, sex, goal, notes, schedule, process, billing, about, created_at';
const QUALITY_COLS = `id::text AS id, student_id::text AS student_id, exercise_key, exercise_name,
  to_char(day, 'YYYY-MM-DD') AS day, score, aspects, note, created_at`;
const PAYMENT_COLS = `id::text AS id, student_id::text AS student_id, to_char(paid_on, 'YYYY-MM-DD') AS paid_on,
  amount, classes, period, charge_id::text AS charge_id, note, created_at`;
const CHARGE_COLS = `id::text AS id, student_id::text AS student_id, kind, period_key, to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
  sessions, amount, in_opening, migrated_from::text AS migrated_from, reviewed_at, note, created_at`;
const toCharge = (r: any): Charge => ({
  id: r.id, student_id: r.student_id, kind: r.kind, period_key: r.period_key, starts_on: r.starts_on,
  sessions: r.sessions ?? null, amount: Number(r.amount), in_opening: Boolean(r.in_opening), migrated_from: r.migrated_from ?? null,
  reviewed_at: ts(r.reviewed_at), note: r.note ?? null, created_at: ts(r.created_at)!,
});
const REPORT_COLS = `id::text AS id, student_id::text AS student_id, to_char(period_start, 'YYYY-MM-DD') AS period_start,
  to_char(period_end, 'YYYY-MM-DD') AS period_end, data, message, next_goal, published_at, seen_at`;
const SESSION_SELECT = `
  SELECT s.id, to_char(s.session_date, 'YYYY-MM-DD') AS date, s.date_raw, s.date_note, s.title, s.body, s.seq,
         s.status, s.routine, s.created_at, s.auto_from, s.plan_id::text AS plan_id, to_char(s.moved_from, 'YYYY-MM-DD') AS moved_from,
         COALESCE(array_agg(p.student_id::text) FILTER (WHERE p.student_id IS NOT NULL), '{}') AS participant_ids
    FROM training_sessions s
    LEFT JOIN training_session_participants p ON p.session_id = s.id`;
const COMPLETION_COLS =
  'session_id::text AS session_id, student_id::text AS student_id, checks, notes, completed_at, feeling, comment, coach_seen_at, updated_at, started_at, ended_at, pauses, coach_feedback, coach_feedback_at, feedback_seen_at';
const json = (v: unknown): string | null => (v == null ? null : JSON.stringify(v));
const numOrNull = (v: any): number | null => (v == null ? null : Number(v));

const EXECUTION_COLS = `id::text AS id, session_id::text AS session_id, student_id::text AS student_id, item_id,
  to_char(day, 'YYYY-MM-DD') AS day, exercise_key, exercise_name, variant, tracking, load_config, assistance, body_mass_kg,
  prescribed, sets, notes, source, data_quality, version, created_at, updated_at`;
const toExecution = (r: any): Execution => ({
  id: r.id, session_id: r.session_id, student_id: r.student_id, item_id: r.item_id, day: r.day,
  exercise_key: r.exercise_key, exercise_name: r.exercise_name, variant: r.variant ?? null, tracking: r.tracking,
  load_config: r.load_config ?? null, assistance: r.assistance ?? null, body_mass_kg: numOrNull(r.body_mass_kg),
  prescribed: r.prescribed, sets: r.sets ?? [], notes: r.notes ?? null, source: r.source, data_quality: r.data_quality,
  version: r.version, created_at: ts(r.created_at)!, updated_at: ts(r.updated_at)!,
});
const EXERCISE_COLS = 'key, name, capacity, description, video_url, easier_key, custom, updated_at, pattern, laterality, muscles, contacts_per_rep, applies, purpose, validated_at';
const toExerciseMeta = (x: any): ExerciseMeta => ({
  key: x.key, name: x.name, capacity: x.capacity ?? null, description: x.description ?? null, video_url: x.video_url ?? null,
  easier_key: x.easier_key ?? null, custom: x.custom, updated_at: ts(x.updated_at)!, pattern: x.pattern ?? null,
  laterality: x.laterality ?? null, muscles: x.muscles ?? null, contacts_per_rep: numOrNull(x.contacts_per_rep), applies: x.applies ?? true,
  purpose: x.purpose ?? null, validated_at: ts(x.validated_at),
});
const RESPONSE_FIELDS = ['srpe', 'duration_min', 'status', 'fatigue', 'soreness', 'pain', 'pain_area', 'recovery', 'note'] as const;
const RESPONSE_COLS = `session_id::text AS session_id, student_id::text AS student_id, ${RESPONSE_FIELDS.join(', ')}, source, version, created_at, updated_at`;
const toResponse = (r: any): SessionResponse => ({
  session_id: r.session_id, student_id: r.student_id, srpe: r.srpe ?? null, duration_min: r.duration_min ?? null,
  status: r.status ?? null, fatigue: r.fatigue ?? null, soreness: r.soreness ?? null, pain: r.pain ?? null,
  pain_area: r.pain_area ?? null, recovery: r.recovery ?? null, note: r.note ?? null, source: r.source,
  version: r.version, created_at: ts(r.created_at)!, updated_at: ts(r.updated_at)!,
});
const CHANGE_COLS = `id::text AS id, entity, entity_id, student_id::text AS student_id, session_id::text AS session_id,
  action, actor, category, reason, before, after, at`;
const toChange = (r: any): ChangeEntry => ({
  id: r.id, entity: r.entity, entity_id: r.entity_id, student_id: r.student_id ?? null, session_id: r.session_id ?? null,
  action: r.action, actor: r.actor, category: r.category ?? null, reason: r.reason ?? null, before: r.before ?? null,
  after: r.after ?? null, at: ts(r.at)!,
});
const filterSql = (f: RecordFilter, params: unknown[]): string => {
  const w: string[] = [];
  if (f.studentId) { params.push(f.studentId); w.push(`student_id = $${params.length}`); }
  if (f.sessionId) { params.push(f.sessionId); w.push(`session_id = $${params.length}`); }
  return w.length ? `WHERE ${w.join(' AND ')}` : '';
};

export class PgTrainingRepository implements TrainingRepository {
  constructor(private pool: Pool) {}

  private async tx<T>(fn: (q: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn((sql, params) => client.query(sql, params as any[]));
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async listStudents(): Promise<Student[]> {
    const r = await this.pool.query(`SELECT ${STUDENT_COLS} FROM training_students ORDER BY name`);
    return r.rows.map(toStudent);
  }
  async getStudent(id: string): Promise<Student | undefined> {
    const r = await this.pool.query(`SELECT ${STUDENT_COLS} FROM training_students WHERE id = $1`, [id]);
    return r.rows[0] ? toStudent(r.rows[0]) : undefined;
  }
  async findByUsername(username: string): Promise<{ id: string; password_hash: string } | undefined> {
    const r = await this.pool.query('SELECT id, password_hash FROM training_students WHERE username = $1', [username]);
    return r.rows[0];
  }
  async getPasswordHash(id: string): Promise<string | undefined> {
    const r = await this.pool.query('SELECT password_hash FROM training_students WHERE id = $1', [id]);
    return r.rows[0]?.password_hash;
  }
  async createStudent(s: NewStudent): Promise<Student> {
    try {
      const r = await this.pool.query(
        `INSERT INTO training_students (id, name, username, password_hash, age, sex, goal, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${STUDENT_COLS}`,
        [randomUUID(), s.name, s.username, s.password_hash, s.age, s.sex, s.goal, s.notes],
      );
      return toStudent(r.rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new Error('USERNAME_TAKEN');
      throw err;
    }
  }
  async updateStudent(id: string, patch: StudentPatch): Promise<Student | undefined> {
    const cols = (['name', 'username', 'age', 'sex', 'goal', 'notes', 'schedule', 'process', 'billing', 'about'] as const).filter((k) => k in patch);
    if (!cols.length) return this.getStudent(id);
    const value = (c: (typeof cols)[number]) =>
      (c === 'schedule' || c === 'process' || c === 'billing' ? json(patch[c]) : patch[c] ?? null);
    try {
      const r = await this.pool.query(
        `UPDATE training_students SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}
          WHERE id = $1 RETURNING ${STUDENT_COLS}`,
        [id, ...cols.map(value)],
      );
      return r.rows[0] ? toStudent(r.rows[0]) : undefined;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new Error('USERNAME_TAKEN');
      throw err;
    }
  }
  async setPasswordHash(id: string, hash: string): Promise<boolean> {
    const r = await this.pool.query('UPDATE training_students SET password_hash = $2 WHERE id = $1 RETURNING id', [id, hash]);
    return r.rows.length > 0;
  }
  async deleteStudent(id: string): Promise<boolean> {
    return this.tx(async (q) => {
      const r = await q('DELETE FROM training_students WHERE id = $1 RETURNING id', [id]);
      await q(`DELETE FROM training_sessions s
                WHERE NOT EXISTS (SELECT 1 FROM training_session_participants p WHERE p.session_id = s.id)`);
      return r.rows.length > 0;
    });
  }

  async listSessions(studentId?: string): Promise<StoredSession[]> {
    const where = studentId
      ? 'WHERE s.id IN (SELECT session_id FROM training_session_participants WHERE student_id = $1)'
      : '';
    const r = await this.pool.query(
      `${SESSION_SELECT} ${where} GROUP BY s.id ORDER BY s.session_date, s.seq, s.created_at`,
      studentId ? [studentId] : [],
    );
    return r.rows.map(toSession);
  }
  async getSession(id: string): Promise<StoredSession | undefined> {
    const r = await this.pool.query(`${SESSION_SELECT} WHERE s.id = $1 GROUP BY s.id`, [id]);
    return r.rows[0] ? toSession(r.rows[0]) : undefined;
  }
  async createSessions(list: NewSession[]): Promise<StoredSession[]> {
    const ids = await this.tx(async (q) => {
      const out: string[] = [];
      for (const n of list) {
        const id = randomUUID();
        await q(
          `INSERT INTO training_sessions (id, session_date, date_raw, date_note, title, body, seq, status, routine, auto_from, plan_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [id, n.date, n.date_raw, n.date_note, n.title, n.body, n.seq, n.status, json(n.routine), n.auto_from ?? null, n.plan_id ?? null],
        );
        for (const sid of n.participant_ids) {
          await q('INSERT INTO training_session_participants (session_id, student_id) VALUES ($1,$2)', [id, sid]);
        }
        out.push(id);
      }
      return out;
    });
    const all = await Promise.all(ids.map((id) => this.getSession(id)));
    return all.filter((s): s is StoredSession => Boolean(s));
  }
  async updateSession(id: string, patch: Partial<NewSession>): Promise<StoredSession | undefined> {
    const map: Record<string, string> = {
      date: 'session_date', date_raw: 'date_raw', date_note: 'date_note', title: 'title', body: 'body', seq: 'seq',
      status: 'status', routine: 'routine', auto_from: 'auto_from', plan_id: 'plan_id',
    };
    const keys = Object.keys(map).filter((k) => k in patch) as Array<keyof NewSession>;
    const value = (k: keyof NewSession) => (k === 'routine' ? json(patch.routine) : patch[k] ?? null);
    const found = await this.tx(async (q) => {
      if (keys.length) {
        const r = await q(
          `UPDATE training_sessions SET ${keys.map((k, i) => `${map[k]} = $${i + 2}`).join(', ')}
            WHERE id = $1 RETURNING id`,
          [id, ...keys.map(value)],
        );
        if (!r.rows.length) return false;
      } else {
        const r = await q('SELECT id FROM training_sessions WHERE id = $1', [id]);
        if (!r.rows.length) return false;
      }
      if (patch.participant_ids) {
        await q('DELETE FROM training_session_participants WHERE session_id = $1', [id]);
        for (const sid of patch.participant_ids) {
          await q('INSERT INTO training_session_participants (session_id, student_id) VALUES ($1,$2)', [id, sid]);
        }
      }
      return true;
    });
    return found ? this.getSession(id) : undefined;
  }
  async moveSessionDay(id: string, day: string): Promise<StoredSession | undefined> {
    await this.tx(async (q) => {
      const cur = (await q(`SELECT plan_id, to_char(session_date, 'YYYY-MM-DD') AS d FROM training_sessions WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur || cur.d === day) return;
      // Hay una sola sesión por programación y fecha (índice único): si ese día ya tiene la suya, se intercambian o no se mueve.
      const other = cur.plan_id
        ? (await q(`SELECT id, status FROM training_sessions WHERE id <> $1 AND plan_id = $2 AND session_date = $3 FOR UPDATE`, [id, cur.plan_id, day])).rows[0]
        : undefined;
      if (other) {
        const touched = (await q(
          `SELECT 1 FROM training_completions WHERE session_id = $1 AND (started_at IS NOT NULL OR completed_at IS NOT NULL OR jsonb_array_length(checks) > 0)
           UNION ALL SELECT 1 FROM training_executions WHERE session_id = $1
           UNION ALL SELECT 1 FROM training_session_responses WHERE session_id = $1 LIMIT 1`, [other.id])).rows.length > 0;
        if (touched || other.status !== 'planned') return;
        await q('UPDATE training_sessions SET plan_id = NULL WHERE id = $1', [other.id]);
        await q('UPDATE training_sessions SET session_date = $2 WHERE id = $1', [id, day]);
        await q('UPDATE training_sessions SET session_date = $2, plan_id = $3 WHERE id = $1', [other.id, cur.d, cur.plan_id]);
      } else {
        await q('UPDATE training_sessions SET moved_from = COALESCE(moved_from, session_date), session_date = $2 WHERE id = $1', [id, day]);
      }
      await q('UPDATE training_executions SET day = $2 WHERE session_id = $1', [id, day]);
    });
    return this.getSession(id);
  }
  async deleteSession(id: string): Promise<boolean> {
    const r = await this.pool.query('DELETE FROM training_sessions WHERE id = $1 RETURNING id', [id]);
    return r.rows.length > 0;
  }

  async listAssessmentLinks(studentId: string): Promise<string[]> {
    const r = await this.pool.query(
      'SELECT assessment_id::text AS id FROM training_student_assessments WHERE student_id = $1 ORDER BY linked_at',
      [studentId],
    );
    return r.rows.map((x) => x.id as string);
  }
  async linkAssessment(studentId: string, assessmentId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO training_student_assessments (student_id, assessment_id) VALUES ($1,$2)
       ON CONFLICT DO NOTHING`,
      [studentId, assessmentId],
    );
  }
  async unlinkAssessment(studentId: string, assessmentId: string): Promise<void> {
    await this.pool.query('DELETE FROM training_student_assessments WHERE student_id = $1 AND assessment_id = $2', [
      studentId, assessmentId,
    ]);
  }

  async listExerciseMeta(): Promise<ExerciseMeta[]> {
    const r = await this.pool.query(`SELECT ${EXERCISE_COLS} FROM training_exercises`);
    return r.rows.map(toExerciseMeta);
  }
  async upsertExerciseMeta(m: Omit<ExerciseMeta, 'updated_at'>): Promise<ExerciseMeta> {
    const r = await this.pool.query(
      `INSERT INTO training_exercises (key, name, capacity, description, video_url, custom, easier_key, pattern, laterality, muscles, contacts_per_rep, applies, purpose, validated_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
       ON CONFLICT (key) DO UPDATE SET name = $2, capacity = $3, description = $4, video_url = $5, custom = $6, easier_key = $7,
         pattern = $8, laterality = $9, muscles = $10, contacts_per_rep = $11, applies = $12, purpose = $13, validated_at = $14, updated_at = now()
       RETURNING ${EXERCISE_COLS}`,
      [m.key, m.name, m.capacity, m.description, m.video_url, m.custom, m.easier_key ?? null, m.pattern ?? null, m.laterality ?? null,
        m.muscles ? json(m.muscles) : null, m.contacts_per_rep ?? null, m.applies ?? true, m.purpose ?? null, m.validated_at ?? null],
    );
    return toExerciseMeta(r.rows[0]);
  }
  async deleteExerciseMeta(key: string): Promise<boolean> {
    await this.pool.query('DELETE FROM training_exercise_history WHERE key = $1', [key]);
    const r = await this.pool.query('DELETE FROM training_exercises WHERE key = $1 RETURNING key', [key]);
    return r.rows.length > 0;
  }
  async listExerciseHistory(): Promise<ClassHistory[]> {
    const r = await this.pool.query(`SELECT key, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, classification FROM training_exercise_history ORDER BY key, valid_until`);
    return r.rows;
  }
  async addExerciseHistory(h: ClassHistory): Promise<void> {
    await this.pool.query('INSERT INTO training_exercise_history (id, key, valid_until, classification) VALUES ($1,$2,$3,$4)',
      [randomUUID(), h.key, h.valid_until, json(h.classification)]);
  }
  async clearExerciseHistory(key: string): Promise<void> {
    await this.pool.query('DELETE FROM training_exercise_history WHERE key = $1', [key]);
  }

  async listCompletions(filter: { studentId?: string; sessionIds?: string[] }): Promise<Completion[]> {
    const cond: string[] = [];
    const params: unknown[] = [];
    if (filter.studentId) { params.push(filter.studentId); cond.push(`student_id = $${params.length}`); }
    if (filter.sessionIds) {
      if (!filter.sessionIds.length) return [];
      params.push(filter.sessionIds); cond.push(`session_id = ANY($${params.length}::uuid[])`);
    }
    const r = await this.pool.query(
      `SELECT ${COMPLETION_COLS} FROM training_completions ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''}`,
      params as any[],
    );
    return r.rows.map(toCompletion);
  }
  async saveCompletion(u: CompletionUpdate): Promise<Completion> {
    const r = await this.pool.query(
      `INSERT INTO training_completions (session_id, student_id, checks, notes, completed_at, feeling, comment, updated_at)
       VALUES ($1, $2, COALESCE($3::jsonb, '[]'), COALESCE($4::jsonb, '{}'), CASE WHEN $5 THEN now() END, $6, $7, now())
       ON CONFLICT (session_id, student_id) DO UPDATE SET
         checks       = COALESCE($3::jsonb, training_completions.checks),
         notes        = COALESCE($4::jsonb, training_completions.notes),
         completed_at = CASE WHEN $5 THEN COALESCE(training_completions.completed_at, now()) ELSE training_completions.completed_at END,
         coach_seen_at = CASE WHEN $5 AND training_completions.completed_at IS NULL THEN NULL ELSE training_completions.coach_seen_at END,
         feeling      = CASE WHEN $8 THEN $6 ELSE training_completions.feeling END,
         comment      = CASE WHEN $9 THEN $7 ELSE training_completions.comment END,
         updated_at   = now()
       RETURNING ${COMPLETION_COLS}`,
      [
        u.session_id, u.student_id, json(u.checks ?? null), json(u.notes ?? null), Boolean(u.complete),
        u.feeling ?? null, u.comment ?? null, u.feeling !== undefined, u.comment !== undefined,
      ],
    );
    return toCompletion(r.rows[0]);
  }
  async saveTimer(u: { session_id: string; student_id: string; started_at: string; ended_at: string | null; pauses: Completion['pauses'] }): Promise<Completion> {
    const r = await this.pool.query(
      `INSERT INTO training_completions (session_id, student_id, started_at, ended_at, pauses, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, now())
       ON CONFLICT (session_id, student_id) DO UPDATE SET
         started_at = COALESCE(training_completions.started_at, $3),
         ended_at   = $4,
         pauses     = $5::jsonb,
         updated_at = now()
       RETURNING ${COMPLETION_COLS}`,
      [u.session_id, u.student_id, u.started_at, u.ended_at, JSON.stringify(u.pauses)],
    );
    return toCompletion(r.rows[0]);
  }

  async listRoutinePlans(filter: { studentId?: string; active?: boolean }): Promise<RoutinePlan[]> {
    const cond: string[] = [];
    const params: unknown[] = [];
    if (filter.studentId) { params.push(filter.studentId); cond.push(`student_id = $${params.length}`); }
    if (filter.active) cond.push('ended_at IS NULL');
    const r = await this.pool.query(
      `SELECT ${PLAN_COLS} FROM training_routine_plans ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''} ORDER BY created_at`,
      params as any[],
    );
    return r.rows.map(toPlan);
  }
  async getRoutinePlan(id: string): Promise<RoutinePlan | undefined> {
    const r = await this.pool.query(`SELECT ${PLAN_COLS} FROM training_routine_plans WHERE id = $1`, [id]);
    return r.rows[0] ? toPlan(r.rows[0]) : undefined;
  }
  async createRoutinePlan(n: NewRoutinePlan): Promise<RoutinePlan> {
    const r = await this.pool.query(
      `INSERT INTO training_routine_plans (id, student_id, title, routine, weekdays, start_on, end_on)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7) RETURNING ${PLAN_COLS}`,
      [randomUUID(), n.student_id, n.title, JSON.stringify(n.routine), JSON.stringify(n.weekdays), n.start_on, n.end_on],
    );
    return toPlan(r.rows[0]);
  }
  async updateRoutinePlan(id: string, patch: RoutinePlanPatch): Promise<RoutinePlan | undefined> {
    const cols: Array<[keyof RoutinePlanPatch, string]> = [
      ['weekdays', 'weekdays = $N::jsonb'], ['start_on', 'start_on = $N'], ['end_on', 'end_on = $N'], ['synced_to', 'synced_to = $N'], ['ended_at', 'ended_at = $N'],
    ];
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [k, sql] of cols) {
      if (!(k in patch)) continue;
      params.push(k === 'weekdays' ? JSON.stringify(patch.weekdays) : patch[k] ?? null);
      sets.push(sql.replace('$N', `$${params.length}`));
    }
    const r = await this.pool.query(
      `UPDATE training_routine_plans SET ${[...sets, 'updated_at = now()'].join(', ')} WHERE id = $1 RETURNING ${PLAN_COLS}`,
      params as any[],
    );
    return r.rows[0] ? toPlan(r.rows[0]) : undefined;
  }
  async createPlanSessions(plan: RoutinePlan, dates: string[]): Promise<number> {
    return this.tx(async (q) => {
      let n = 0;
      for (const date of [...new Set(dates)]) {
        const id = randomUUID();
        // El índice único (programación + fecha) hace que dos pedidos a la vez no dupliquen la sesión.
        const r = await q(
          `INSERT INTO training_sessions (id, session_date, title, body, seq, status, routine, plan_id)
           VALUES ($1,$2,$3,'',0,'planned',$4::jsonb,$5)
           ON CONFLICT (plan_id, session_date) WHERE plan_id IS NOT NULL DO NOTHING RETURNING id`,
          [id, date, plan.title, JSON.stringify(plan.routine), plan.id],
        );
        if (!r.rows.length) continue;
        await q('INSERT INTO training_session_participants (session_id, student_id) VALUES ($1,$2)', [id, plan.student_id]);
        n++;
      }
      return n;
    });
  }
  async listActivity(limit: number): Promise<Completion[]> {
    const r = await this.pool.query(
      `SELECT ${COMPLETION_COLS} FROM training_completions WHERE completed_at IS NOT NULL
        ORDER BY completed_at DESC LIMIT $1`,
      [limit],
    );
    return r.rows.map(toCompletion);
  }
  async markActivitySeen(one?: { session_id: string; student_id: string }): Promise<void> {
    await this.pool.query(
      `UPDATE training_completions SET coach_seen_at = now() WHERE completed_at IS NOT NULL AND coach_seen_at IS NULL
        ${one ? 'AND session_id = $1 AND student_id = $2' : ''}`,
      one ? [one.session_id, one.student_id] : [],
    );
  }
  async saveFeedback(u: { session_id: string; student_id: string; text: string | null }): Promise<Completion | undefined> {
    const r = await this.pool.query(
      `UPDATE training_completions
          SET coach_feedback = $3, coach_feedback_at = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END,
              feedback_seen_at = NULL, coach_seen_at = COALESCE(coach_seen_at, now())
        WHERE session_id = $1 AND student_id = $2 AND completed_at IS NOT NULL
        RETURNING ${COMPLETION_COLS}`,
      [u.session_id, u.student_id, u.text],
    );
    return r.rows[0] ? toCompletion(r.rows[0]) : undefined;
  }
  async markFeedbackSeen(session_id: string, student_id: string): Promise<void> {
    await this.pool.query(
      `UPDATE training_completions SET feedback_seen_at = now()
        WHERE session_id = $1 AND student_id = $2 AND coach_feedback IS NOT NULL AND feedback_seen_at IS NULL`,
      [session_id, student_id],
    );
  }
  async listPayments(studentId?: string): Promise<Payment[]> {
    const r = await this.pool.query(
      `SELECT ${PAYMENT_COLS} FROM training_payments ${studentId ? 'WHERE student_id = $1' : ''} ORDER BY paid_on, created_at`,
      studentId ? [studentId] : [],
    );
    return r.rows.map(toPayment);
  }
  async createPayment(p: NewPayment): Promise<Payment> {
    const r = await this.pool.query(
      `INSERT INTO training_payments (id, student_id, paid_on, amount, classes, period, charge_id, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${PAYMENT_COLS}`,
      [randomUUID(), p.student_id, p.paid_on, p.amount, p.classes, p.period, p.charge_id, p.note],
    );
    return toPayment(r.rows[0]);
  }
  async deletePayment(id: string): Promise<boolean> {
    const r = await this.pool.query('DELETE FROM training_payments WHERE id = $1 RETURNING id', [id]);
    return r.rows.length > 0;
  }
  async getPayment(id: string): Promise<Payment | null> {
    const r = await this.pool.query(`SELECT ${PAYMENT_COLS} FROM training_payments WHERE id = $1`, [id]);
    return r.rows[0] ? toPayment(r.rows[0]) : null;
  }
  async movePayments(fromChargeId: string, toChargeId: string): Promise<number> {
    const r = await this.pool.query('UPDATE training_payments SET charge_id = $2 WHERE charge_id = $1', [fromChargeId, toChargeId]);
    return r.rowCount ?? 0;
  }

  async listCharges(studentId?: string): Promise<Charge[]> {
    const r = await this.pool.query(
      `SELECT ${CHARGE_COLS} FROM training_charges ${studentId ? 'WHERE student_id = $1' : ''} ORDER BY starts_on, created_at`,
      studentId ? [studentId] : [],
    );
    return r.rows.map(toCharge);
  }
  async getCharge(id: string): Promise<Charge | null> {
    const r = await this.pool.query(`SELECT ${CHARGE_COLS} FROM training_charges WHERE id = $1`, [id]);
    return r.rows[0] ? toCharge(r.rows[0]) : null;
  }
  async createCharge(c: NewCharge): Promise<Charge | null> {
    const r = await this.pool.query(
      `INSERT INTO training_charges (id, student_id, kind, period_key, starts_on, sessions, amount, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (student_id, period_key) DO NOTHING RETURNING ${CHARGE_COLS}`,
      [randomUUID(), c.student_id, c.kind, c.period_key, c.starts_on, c.sessions, c.amount, c.note],
    );
    return r.rows[0] ? toCharge(r.rows[0]) : null;
  }
  async updateCharge(id: string, patch: ChargePatch): Promise<Charge | null> {
    const cols = (['sessions', 'amount', 'starts_on', 'note', 'in_opening', 'reviewed_at'] as const).filter((k) => patch[k] !== undefined);
    if (!cols.length) return this.getCharge(id);
    const r = await this.pool.query(
      `UPDATE training_charges SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING ${CHARGE_COLS}`,
      [id, ...cols.map((k) => patch[k])],
    );
    return r.rows[0] ? toCharge(r.rows[0]) : null;
  }
  async deleteCharge(id: string): Promise<boolean> {
    const r = await this.pool.query('DELETE FROM training_charges WHERE id = $1 RETURNING id', [id]);
    return r.rows.length > 0;
  }

  async listAttendance(studentId?: string): Promise<Attendance[]> {
    const r = await this.pool.query(
      `SELECT student_id::text AS student_id, to_char(day, 'YYYY-MM-DD') AS day, mark FROM training_attendance
        ${studentId ? 'WHERE student_id = $1' : ''} ORDER BY day`,
      studentId ? [studentId] : [],
    );
    return r.rows as Attendance[];
  }
  async setAttendance(studentIds: string[], day: string, mark: AttendanceMark | null): Promise<void> {
    if (!mark) {
      await this.pool.query('DELETE FROM training_attendance WHERE day = $1 AND student_id = ANY($2::uuid[])', [day, studentIds]);
      return;
    }
    await this.pool.query(
      `INSERT INTO training_attendance (student_id, day, mark)
       SELECT unnest($1::uuid[]), $2::date, $3
       ON CONFLICT (student_id, day) DO UPDATE SET mark = EXCLUDED.mark, updated_at = now()`,
      [studentIds, day, mark],
    );
  }

  async listReports(studentId?: string): Promise<StoredReport[]> {
    const r = await this.pool.query(
      `SELECT ${REPORT_COLS} FROM training_reports ${studentId ? 'WHERE student_id = $1' : ''} ORDER BY period_start DESC`,
      studentId ? [studentId] : [],
    );
    return r.rows.map(toReport);
  }
  async saveReport(n: NewReport): Promise<StoredReport> {
    const r = await this.pool.query(
      `INSERT INTO training_reports (id, student_id, period_start, period_end, data, message, next_goal)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (student_id, period_start) DO UPDATE SET period_end = EXCLUDED.period_end, data = EXCLUDED.data,
         message = EXCLUDED.message, next_goal = EXCLUDED.next_goal, published_at = now(), seen_at = NULL
       RETURNING ${REPORT_COLS}`,
      [randomUUID(), n.student_id, n.period_start, n.period_end, json(n.data), n.message, n.next_goal],
    );
    return toReport(r.rows[0]);
  }
  async deleteReport(id: string): Promise<boolean> {
    const r = await this.pool.query('DELETE FROM training_reports WHERE id = $1 RETURNING id', [id]);
    return r.rows.length > 0;
  }
  async markReportSeen(id: string, studentId: string): Promise<void> {
    await this.pool.query(
      'UPDATE training_reports SET seen_at = now() WHERE id = $1 AND student_id = $2 AND seen_at IS NULL', [id, studentId]);
  }
  async listAvatarVersions(): Promise<Map<string, string>> {
    const r = await this.pool.query('SELECT owner, updated_at FROM training_avatars');
    return new Map(r.rows.map((x: any) => [x.owner, ts(x.updated_at)!]));
  }
  async getAvatar(owner: string): Promise<Avatar | undefined> {
    const r = await this.pool.query('SELECT mime, data, updated_at FROM training_avatars WHERE owner = $1', [owner]);
    return r.rows[0] ? { mime: r.rows[0].mime, data: r.rows[0].data, updated_at: ts(r.rows[0].updated_at)! } : undefined;
  }
  async setAvatar(owner: string, mime: string, data: Buffer): Promise<string> {
    const r = await this.pool.query(
      `INSERT INTO training_avatars (owner, mime, data, updated_at) VALUES ($1,$2,$3, now())
       ON CONFLICT (owner) DO UPDATE SET mime = $2, data = $3, updated_at = now() RETURNING updated_at`,
      [owner, mime, data],
    );
    return ts(r.rows[0].updated_at)!;
  }
  async deleteAvatar(owner: string): Promise<void> {
    await this.pool.query('DELETE FROM training_avatars WHERE owner = $1', [owner]);
  }

  async getSetting<T>(key: string): Promise<T | undefined> {
    const r = await this.pool.query('SELECT value FROM training_settings WHERE key = $1', [key]);
    return r.rows[0]?.value as T | undefined;
  }
  async setSetting(key: string, value: unknown): Promise<void> {
    await this.pool.query(
      `INSERT INTO training_settings (key, value, updated_at) VALUES ($1,$2, now())
       ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()`, [key, json(value)]);
  }

  async listMessages(limit: number): Promise<Message[]> {
    const r = await this.pool.query(
      `SELECT * FROM (SELECT id::text AS id, author_id::text AS author_id, body, created_at FROM training_messages
         WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT $1) m ORDER BY created_at`, [limit]);
    return r.rows.map((x: any) => ({ ...x, created_at: ts(x.created_at)! }));
  }
  async createMessage(authorId: string | null, body: string): Promise<Message> {
    const r = await this.pool.query(
      `INSERT INTO training_messages (id, author_id, body) VALUES ($1,$2,$3)
       RETURNING id::text AS id, author_id::text AS author_id, body, created_at`, [randomUUID(), authorId, body]);
    return { ...r.rows[0], created_at: ts(r.rows[0].created_at)! };
  }
  async getMessage(id: string): Promise<Message | undefined> {
    const r = await this.pool.query(
      `SELECT id::text AS id, author_id::text AS author_id, body, created_at FROM training_messages
        WHERE id = $1 AND deleted_at IS NULL`, [id]);
    return r.rows[0] ? { ...r.rows[0], created_at: ts(r.rows[0].created_at)! } : undefined;
  }
  async deleteMessage(id: string): Promise<boolean> {
    const r = await this.pool.query('UPDATE training_messages SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id', [id]);
    return r.rows.length > 0;
  }
  async getLastRead(reader: string): Promise<string | null> {
    const r = await this.pool.query('SELECT last_read_at FROM training_message_reads WHERE reader = $1', [reader]);
    return r.rows[0] ? ts(r.rows[0].last_read_at) : null;
  }
  async setLastRead(reader: string, at: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO training_message_reads (reader, last_read_at) VALUES ($1,$2)
       ON CONFLICT (reader) DO UPDATE SET last_read_at = GREATEST(training_message_reads.last_read_at, EXCLUDED.last_read_at)`,
      [reader, at]);
  }

  async listQuality(studentId: string): Promise<QualityEntry[]> {
    const r = await this.pool.query(`SELECT ${QUALITY_COLS} FROM training_quality WHERE student_id = $1 ORDER BY day, created_at`, [studentId]);
    return r.rows.map(toQuality);
  }
  async createQuality(q: NewQuality): Promise<QualityEntry> {
    const r = await this.pool.query(
      `INSERT INTO training_quality (id, student_id, exercise_key, exercise_name, day, score, aspects, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${QUALITY_COLS}`,
      [randomUUID(), q.student_id, q.exercise_key, q.exercise_name, q.day, q.score, json(q.aspects), q.note]);
    return toQuality(r.rows[0]);
  }
  async deleteQuality(id: string): Promise<boolean> {
    const r = await this.pool.query('DELETE FROM training_quality WHERE id = $1 RETURNING id', [id]);
    return r.rows.length > 0;
  }

  async listExecutions(f: RecordFilter): Promise<Execution[]> {
    const params: unknown[] = [];
    const r = await this.pool.query(`SELECT ${EXECUTION_COLS} FROM training_executions ${filterSql(f, params)} ORDER BY day, created_at`, params);
    return r.rows.map(toExecution);
  }
  async saveExecution(e: NewExecution): Promise<{ execution: Execution; before: Execution | null }> {
    return this.tx(async (q) => {
      const prev = await q(`SELECT ${EXECUTION_COLS} FROM training_executions WHERE session_id = $1 AND student_id = $2 AND item_id = $3 FOR UPDATE`,
        [e.session_id, e.student_id, e.item_id]);
      const vals = [e.day, e.exercise_key, e.exercise_name, e.variant, e.tracking, e.load_config, e.assistance, e.body_mass_kg,
        json(e.prescribed), json(e.sets), e.notes, e.source, e.data_quality];
      if (prev.rows.length) {
        const r = await q(`UPDATE training_executions SET day = $4, exercise_key = $5, exercise_name = $6, variant = $7, tracking = $8,
            load_config = $9, assistance = $10, body_mass_kg = $11, prescribed = $12, sets = $13, notes = $14, source = $15,
            data_quality = $16, version = version + 1, updated_at = now()
          WHERE session_id = $1 AND student_id = $2 AND item_id = $3 RETURNING ${EXECUTION_COLS}`,
          [e.session_id, e.student_id, e.item_id, ...vals]);
        return { execution: toExecution(r.rows[0]), before: toExecution(prev.rows[0]) };
      }
      const r = await q(`INSERT INTO training_executions (id, session_id, student_id, item_id, day, exercise_key, exercise_name, variant,
          tracking, load_config, assistance, body_mass_kg, prescribed, sets, notes, source, data_quality)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING ${EXECUTION_COLS}`,
        [randomUUID(), e.session_id, e.student_id, e.item_id, ...vals]);
      return { execution: toExecution(r.rows[0]), before: null };
    });
  }
  async deleteExecution(sessionId: string, studentId: string, itemId: string): Promise<Execution | null> {
    const r = await this.pool.query(
      `DELETE FROM training_executions WHERE session_id = $1 AND student_id = $2 AND item_id = $3 RETURNING ${EXECUTION_COLS}`,
      [sessionId, studentId, itemId]);
    return r.rows[0] ? toExecution(r.rows[0]) : null;
  }
  async listResponses(f: RecordFilter): Promise<SessionResponse[]> {
    const params: unknown[] = [];
    const r = await this.pool.query(`SELECT ${RESPONSE_COLS} FROM training_session_responses ${filterSql(f, params)}`, params);
    return r.rows.map(toResponse);
  }
  async saveResponse(n: NewResponse): Promise<{ response: SessionResponse; before: SessionResponse | null }> {
    return this.tx(async (q) => {
      const prev = await q(`SELECT ${RESPONSE_COLS} FROM training_session_responses WHERE session_id = $1 AND student_id = $2 FOR UPDATE`,
        [n.session_id, n.student_id]);
      const vals = [...RESPONSE_FIELDS.map((k) => n[k]), n.source];
      const r = await q(`INSERT INTO training_session_responses (session_id, student_id, ${RESPONSE_FIELDS.join(', ')}, source)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT (session_id, student_id) DO UPDATE SET ${RESPONSE_FIELDS.map((k) => `${k} = EXCLUDED.${k}`).join(', ')},
            source = EXCLUDED.source, version = training_session_responses.version + 1, updated_at = now()
          RETURNING ${RESPONSE_COLS}`, [n.session_id, n.student_id, ...vals]);
      return { response: toResponse(r.rows[0]), before: prev.rows[0] ? toResponse(prev.rows[0]) : null };
    });
  }
  async addChange(c: NewChange): Promise<void> {
    await this.pool.query(
      `INSERT INTO training_change_log (id, entity, entity_id, student_id, session_id, action, actor, category, reason, before, after)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [randomUUID(), c.entity, c.entity_id, c.student_id, c.session_id, c.action, c.actor, c.category, c.reason, json(c.before), json(c.after)]);
  }
  async listChanges(f: RecordFilter): Promise<ChangeEntry[]> {
    const params: unknown[] = [];
    const r = await this.pool.query(`SELECT ${CHANGE_COLS} FROM training_change_log ${filterSql(f, params)} ORDER BY at`, params);
    return r.rows.map(toChange);
  }


}
