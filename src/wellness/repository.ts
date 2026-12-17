/**
 * Dónde se guarda Wellness: PostgreSQL en la app real, memoria en los tests.
 * Las dos versiones devuelven copias: quien las recibe puede modificarlas sin tocar lo guardado.
 */
import { Pool } from 'pg';
import { Challenge, Enrollment } from './challenges';
import { Assessment, DEFAULT_TEMPLATES, Habit, HabitLog, HabitTemplate, Reflection, Review } from './model';

export interface WellnessRepository {
  listTemplates(): Promise<HabitTemplate[]>;
  saveTemplate(t: HabitTemplate): Promise<void>;

  listAssessments(studentId: string): Promise<Assessment[]>;
  saveAssessment(a: Assessment): Promise<void>;

  /** Sin alumno: los de todos (panel del profe). */
  listHabits(studentId?: string): Promise<Habit[]>;
  getHabit(id: string): Promise<Habit | undefined>;
  saveHabit(h: Habit): Promise<void>;
  deleteHabit(id: string): Promise<void>;

  listLogs(habitIds: string[], from?: string): Promise<HabitLog[]>;
  putLog(log: HabitLog): Promise<void>;
  deleteLog(habitId: string, date: string): Promise<boolean>;

  listReflections(studentId?: string): Promise<Reflection[]>;
  saveReflection(r: Reflection): Promise<void>;

  listReviews(studentId?: string): Promise<Review[]>;
  saveReview(r: Review): Promise<void>;

  // Prácticas colectivas
  listChallenges(): Promise<Challenge[]>;
  getChallenge(id: string): Promise<Challenge | undefined>;
  saveChallenge(c: Challenge): Promise<void>;
  deleteChallenge(id: string): Promise<void>;
  /** Sin filtro: todas. Una persona tiene a lo sumo una inscripción por práctica. */
  listEnrollments(by?: { challenge?: string; owner?: string }): Promise<Enrollment[]>;
  saveEnrollment(e: Enrollment): Promise<void>;

  /** Para la copia de seguridad. */
  dump(): Promise<{
    templates: HabitTemplate[]; assessments: Assessment[]; habits: Habit[]; logs: HabitLog[]; reflections: Reflection[]; reviews: Review[];
    challenges: Challenge[]; enrollments: Enrollment[];
  }>;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class InMemoryWellnessRepository implements WellnessRepository {
  private templates = new Map<string, HabitTemplate>(DEFAULT_TEMPLATES.map((t) => [t.id, clone(t)]));
  private assessments = new Map<string, Assessment>();
  private habits = new Map<string, Habit>();
  private logs = new Map<string, HabitLog>();
  private reflections = new Map<string, Reflection>();
  private reviews = new Map<string, Review>();
  private challenges = new Map<string, Challenge>();
  private enrollments = new Map<string, Enrollment>();

  async listTemplates() { return clone([...this.templates.values()]); }
  async saveTemplate(t: HabitTemplate) { this.templates.set(t.id, clone(t)); }

  async listAssessments(studentId: string) {
    return clone([...this.assessments.values()].filter((a) => a.student_id === studentId).sort((a, b) => a.version - b.version));
  }
  async saveAssessment(a: Assessment) { this.assessments.set(a.id, clone(a)); }

  async listHabits(studentId?: string) {
    return clone([...this.habits.values()].filter((h) => !studentId || h.student_id === studentId).sort((a, b) => a.created_at.localeCompare(b.created_at)));
  }
  async getHabit(id: string) { const h = this.habits.get(id); return h ? clone(h) : undefined; }
  async saveHabit(h: Habit) { this.habits.set(h.id, clone(h)); }
  async deleteHabit(id: string) {
    this.habits.delete(id);
    for (const [k, l] of this.logs) if (l.habit_id === id) this.logs.delete(k);
    for (const e of this.enrollments.values()) if (e.habit_id === id) e.habit_id = null;
  }

  async listLogs(habitIds: string[], from?: string) {
    const ids = new Set(habitIds);
    return clone([...this.logs.values()].filter((l) => ids.has(l.habit_id) && (!from || l.date >= from)));
  }
  async putLog(log: HabitLog) { this.logs.set(`${log.habit_id} ${log.date}`, clone(log)); }
  async deleteLog(habitId: string, date: string) { return this.logs.delete(`${habitId} ${date}`); }

  async listReflections(studentId?: string) {
    return clone([...this.reflections.values()].filter((r) => !studentId || r.student_id === studentId).sort((a, b) => a.week.localeCompare(b.week)));
  }
  async saveReflection(r: Reflection) { this.reflections.set(`${r.student_id} ${r.week}`, clone(r)); }

  async listReviews(studentId?: string) {
    return clone([...this.reviews.values()].filter((r) => !studentId || r.student_id === studentId).sort((a, b) => a.week.localeCompare(b.week)));
  }
  async saveReview(r: Review) {
    for (const [k, x] of this.reviews) if (x.student_id === r.student_id && x.week === r.week && x.id !== r.id) this.reviews.delete(k);
    this.reviews.set(r.id, clone(r));
  }

  async listChallenges() { return clone([...this.challenges.values()].sort((a, b) => a.created_at.localeCompare(b.created_at))); }
  async getChallenge(id: string) { const c = this.challenges.get(id); return c ? clone(c) : undefined; }
  async saveChallenge(c: Challenge) { this.challenges.set(c.id, clone(c)); }
  async deleteChallenge(id: string) {
    this.challenges.delete(id);
    for (const [k, e] of this.enrollments) if (e.challenge_id === id) this.enrollments.delete(k);
  }
  async listEnrollments(by: { challenge?: string; owner?: string } = {}) {
    return clone([...this.enrollments.values()].filter((e) => (!by.challenge || e.challenge_id === by.challenge) && (!by.owner || e.owner_id === by.owner)));
  }
  async saveEnrollment(e: Enrollment) {
    for (const [k, x] of this.enrollments) if (x.challenge_id === e.challenge_id && x.owner_id === e.owner_id && x.id !== e.id) this.enrollments.delete(k);
    this.enrollments.set(e.id, clone(e));
  }

  async dump() {
    return clone({
      templates: [...this.templates.values()], assessments: [...this.assessments.values()], habits: [...this.habits.values()],
      logs: [...this.logs.values()], reflections: [...this.reflections.values()], reviews: [...this.reviews.values()],
      challenges: [...this.challenges.values()], enrollments: [...this.enrollments.values()],
    });
  }
}

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const DAY_COLS = (prefix: string, cols: string[]) => cols.map((c) => `to_char(${prefix}${c}, 'YYYY-MM-DD') AS ${c}`).join(', ');

export class PgWellnessRepository implements WellnessRepository {
  private seeded: Promise<void> | null = null;
  constructor(private pool: Pool) {}

  /** La biblioteca inicial entra una sola vez por id; lo que el profe editó o archivó no se pisa. */
  private seed(): Promise<void> {
    this.seeded ??= (async () => {
      for (const t of DEFAULT_TEMPLATES) {
        await this.pool.query(
          `INSERT INTO wellness_templates (id, dimension, name, data, version, archived) VALUES ($1, $2, $3, $4, $5, false) ON CONFLICT (id) DO NOTHING`,
          [t.id, t.dimension, t.name, JSON.stringify(t), t.version],
        );
      }
    })().catch((e) => { this.seeded = null; throw e; });
    return this.seeded;
  }

  async listTemplates(): Promise<HabitTemplate[]> {
    await this.seed();
    const r = await this.pool.query('SELECT id, dimension, name, data, version, archived FROM wellness_templates ORDER BY dimension, name');
    return r.rows.map((x) => ({ ...(x.data as HabitTemplate), id: x.id, dimension: x.dimension, name: x.name, version: x.version, archived: x.archived }));
  }
  async saveTemplate(t: HabitTemplate): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_templates (id, dimension, name, data, version, archived) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET dimension = $2, name = $3, data = $4, version = $5, archived = $6, updated_at = now()`,
      [t.id, t.dimension, t.name, JSON.stringify(t), t.version, t.archived],
    );
  }

  private assessment = (x: any): Assessment => ({
    ...(x.data as Assessment), id: x.id, student_id: x.student_id, version: x.version, shared: x.shared,
    completed_at: iso(x.completed_at), created_at: iso(x.created_at)!, updated_at: iso(x.updated_at)!,
  });
  async listAssessments(studentId: string): Promise<Assessment[]> {
    const r = await this.pool.query('SELECT * FROM wellness_assessments WHERE student_id = $1 ORDER BY version', [studentId]);
    return r.rows.map(this.assessment);
  }
  async saveAssessment(a: Assessment): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_assessments (id, student_id, version, data, shared, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (id) DO UPDATE SET data = $4, shared = $5, completed_at = $6, updated_at = now()`,
      [a.id, a.student_id, a.version, JSON.stringify(a), a.shared, a.completed_at, a.created_at],
    );
  }

  private static HABIT = `id, student_id, created_by, status, shared, dimension, name, purpose, template_id, pauses, versions,
    created_at, updated_at, ${DAY_COLS('', ['start_on', 'end_on', 'review_on'])}`;
  private habit = (x: any): Habit => ({
    id: x.id, student_id: x.student_id, created_by: x.created_by, status: x.status, shared: x.shared, dimension: x.dimension,
    name: x.name, purpose: x.purpose, template_id: x.template_id, start_on: day(x.start_on)!, end_on: day(x.end_on),
    pauses: x.pauses, review_on: day(x.review_on), versions: x.versions, created_at: iso(x.created_at)!, updated_at: iso(x.updated_at)!,
  });
  async listHabits(studentId?: string): Promise<Habit[]> {
    const r = await this.pool.query(
      `SELECT ${PgWellnessRepository.HABIT} FROM wellness_habits ${studentId ? 'WHERE student_id = $1' : ''} ORDER BY created_at`,
      studentId ? [studentId] : [],
    );
    return r.rows.map(this.habit);
  }
  async getHabit(id: string): Promise<Habit | undefined> {
    const r = await this.pool.query(`SELECT ${PgWellnessRepository.HABIT} FROM wellness_habits WHERE id = $1`, [id]);
    return r.rows[0] ? this.habit(r.rows[0]) : undefined;
  }
  async saveHabit(h: Habit): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_habits (id, student_id, created_by, status, shared, dimension, name, purpose, template_id, start_on, end_on, pauses, review_on, versions, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now())
       ON CONFLICT (id) DO UPDATE SET status = $4, shared = $5, dimension = $6, name = $7, purpose = $8, start_on = $10, end_on = $11,
         pauses = $12, review_on = $13, versions = $14, updated_at = now()`,
      [h.id, h.student_id, h.created_by, h.status, h.shared, h.dimension, h.name, h.purpose, h.template_id, h.start_on, h.end_on,
        JSON.stringify(h.pauses), h.review_on, JSON.stringify(h.versions), h.created_at],
    );
  }
  async deleteHabit(id: string): Promise<void> {
    await this.pool.query('DELETE FROM wellness_habits WHERE id = $1', [id]);
  }

  private log = (x: any): HabitLog => ({
    habit_id: x.habit_id, date: day(x.day)!, version: x.version, value: x.value == null ? null : Number(x.value), state: x.state,
    minimum: x.minimum, updated_at: iso(x.updated_at)!,
  });
  private static LOG = `habit_id, to_char(day, 'YYYY-MM-DD') AS day, version, value, state, minimum, updated_at`;
  async listLogs(habitIds: string[], from?: string): Promise<HabitLog[]> {
    if (!habitIds.length) return [];
    const r = await this.pool.query(
      `SELECT ${PgWellnessRepository.LOG} FROM wellness_logs WHERE habit_id = ANY($1::uuid[]) ${from ? 'AND day >= $2' : ''}`,
      from ? [habitIds, from] : [habitIds],
    );
    return r.rows.map(this.log);
  }
  async putLog(l: HabitLog): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_logs (habit_id, day, version, value, state, minimum, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (habit_id, day) DO UPDATE SET version = $3, value = $4, state = $5, minimum = $6, updated_at = now()`,
      [l.habit_id, l.date, l.version, l.value, l.state, l.minimum],
    );
  }
  async deleteLog(habitId: string, date: string): Promise<boolean> {
    const r = await this.pool.query('DELETE FROM wellness_logs WHERE habit_id = $1 AND day = $2', [habitId, date]);
    return (r.rowCount ?? 0) > 0;
  }

  private reflection = (x: any): Reflection => ({
    ...(x.data as Reflection), student_id: x.student_id, week: day(x.week)!, shared: x.shared, shared_at: iso(x.shared_at), updated_at: iso(x.updated_at)!,
  });
  async listReflections(studentId?: string): Promise<Reflection[]> {
    const r = await this.pool.query(
      `SELECT student_id, to_char(week, 'YYYY-MM-DD') AS week, data, shared, shared_at, updated_at FROM wellness_reflections
       ${studentId ? 'WHERE student_id = $1' : ''} ORDER BY week`,
      studentId ? [studentId] : [],
    );
    return r.rows.map(this.reflection);
  }
  async saveReflection(x: Reflection): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_reflections (student_id, week, data, shared, shared_at, updated_at) VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (student_id, week) DO UPDATE SET data = $3, shared = $4, shared_at = $5, updated_at = now()`,
      [x.student_id, x.week, JSON.stringify(x), x.shared, x.shared_at],
    );
  }

  private review = (x: any): Review => ({
    ...(x.data as Review), id: x.id, student_id: x.student_id, week: day(x.week)!, sent_at: iso(x.sent_at), read_at: iso(x.read_at),
    closed_at: iso(x.closed_at), updated_at: iso(x.updated_at)!,
  });
  async listReviews(studentId?: string): Promise<Review[]> {
    const r = await this.pool.query(
      `SELECT id, student_id, to_char(week, 'YYYY-MM-DD') AS week, data, sent_at, read_at, closed_at, updated_at FROM wellness_reviews
       ${studentId ? 'WHERE student_id = $1' : ''} ORDER BY week`,
      studentId ? [studentId] : [],
    );
    return r.rows.map(this.review);
  }
  async saveReview(x: Review): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_reviews (id, student_id, week, data, sent_at, read_at, closed_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (student_id, week) DO UPDATE SET data = $4, sent_at = $5, read_at = $6, closed_at = $7, updated_at = now()`,
      [x.id, x.student_id, x.week, JSON.stringify(x), x.sent_at, x.read_at, x.closed_at],
    );
  }

  private challenge = (x: any): Challenge => ({
    ...(x.data as Challenge), id: x.id, status: x.status, name: x.name, dimension: x.dimension, start_on: day(x.start_on), days: x.days,
    published_at: iso(x.published_at), cancelled_at: iso(x.cancelled_at), created_at: iso(x.created_at)!, updated_at: iso(x.updated_at)!,
  });
  private static CHALLENGE = `id, status, name, dimension, to_char(start_on, 'YYYY-MM-DD') AS start_on, days, data, published_at, cancelled_at, created_at, updated_at`;
  async listChallenges(): Promise<Challenge[]> {
    const r = await this.pool.query(`SELECT ${PgWellnessRepository.CHALLENGE} FROM wellness_challenges ORDER BY created_at`);
    return r.rows.map(this.challenge);
  }
  async getChallenge(id: string): Promise<Challenge | undefined> {
    const r = await this.pool.query(`SELECT ${PgWellnessRepository.CHALLENGE} FROM wellness_challenges WHERE id = $1`, [id]);
    return r.rows[0] ? this.challenge(r.rows[0]) : undefined;
  }
  async saveChallenge(c: Challenge): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_challenges (id, status, name, dimension, start_on, days, data, published_at, cancelled_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       ON CONFLICT (id) DO UPDATE SET status = $2, name = $3, dimension = $4, start_on = $5, days = $6, data = $7, published_at = $8,
         cancelled_at = $9, updated_at = now()`,
      [c.id, c.status, c.name, c.dimension, c.start_on, c.days, JSON.stringify(c), c.published_at, c.cancelled_at, c.created_at],
    );
  }
  async deleteChallenge(id: string): Promise<void> {
    await this.pool.query('DELETE FROM wellness_challenges WHERE id = $1', [id]);
  }

  private enrollment = (x: any): Enrollment => ({
    ...(x.data as Enrollment), id: x.id, challenge_id: x.challenge_id, owner_id: x.owner_id, habit_id: x.habit_id, status: x.status,
    show_name: x.show_name, joined_on: day(x.joined_on)!, left_on: day(x.left_on), updated_at: iso(x.updated_at)!,
  });
  async listEnrollments(by: { challenge?: string; owner?: string } = {}): Promise<Enrollment[]> {
    const r = await this.pool.query(
      `SELECT id, challenge_id, owner_id, habit_id, status, show_name, data, to_char(joined_on, 'YYYY-MM-DD') AS joined_on,
              to_char(left_on, 'YYYY-MM-DD') AS left_on, updated_at
         FROM wellness_enrollments WHERE ($1::uuid IS NULL OR challenge_id = $1) AND ($2::uuid IS NULL OR owner_id = $2) ORDER BY joined_on, id`,
      [by.challenge ?? null, by.owner ?? null],
    );
    return r.rows.map(this.enrollment);
  }
  async saveEnrollment(e: Enrollment): Promise<void> {
    await this.pool.query(
      `INSERT INTO wellness_enrollments (id, challenge_id, owner_id, habit_id, status, show_name, data, joined_on, left_on, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       ON CONFLICT (challenge_id, owner_id) DO UPDATE SET habit_id = $4, status = $5, show_name = $6, data = $7, joined_on = $8, left_on = $9, updated_at = now()`,
      [e.id, e.challenge_id, e.owner_id, e.habit_id, e.status, e.show_name, JSON.stringify(e), e.joined_on, e.left_on],
    );
  }

  async dump() {
    const habits = await this.listHabits();
    const assessments = (await this.pool.query('SELECT * FROM wellness_assessments ORDER BY student_id, version')).rows.map(this.assessment);
    return {
      templates: await this.listTemplates(), assessments, habits, logs: await this.listLogs(habits.map((h) => h.id)),
      reflections: await this.listReflections(), reviews: await this.listReviews(),
      challenges: await this.listChallenges(), enrollments: await this.listEnrollments(),
    };
  }
}
