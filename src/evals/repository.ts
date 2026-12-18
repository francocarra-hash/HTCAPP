/** Persistencia de Evaluaciones: memoria (tests, modo local) y PostgreSQL. */
import { Pool } from 'pg';
import { EvalTest, Evaluation } from './model';

export interface EvalRepository {
  listTests(): Promise<EvalTest[]>;
  saveTest(t: EvalTest): Promise<void>;
  listEvaluations(studentId?: string): Promise<Evaluation[]>;
  getEvaluation(id: string): Promise<Evaluation | null>;
  saveEvaluation(e: Evaluation): Promise<void>;
  deleteEvaluation(id: string): Promise<void>;
  dump(): Promise<{ tests: EvalTest[]; evaluations: Evaluation[] }>;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class InMemoryEvalRepository implements EvalRepository {
  private tests = new Map<string, EvalTest>();
  private evals = new Map<string, Evaluation>();
  async listTests() { return clone([...this.tests.values()]); }
  async saveTest(t: EvalTest) { this.tests.set(t.id, clone(t)); }
  async listEvaluations(studentId?: string) {
    return clone([...this.evals.values()].filter((e) => !studentId || e.student_id === studentId))
      .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
  }
  async getEvaluation(id: string) { const e = this.evals.get(id); return e ? clone(e) : null; }
  async saveEvaluation(e: Evaluation) { this.evals.set(e.id, clone(e)); }
  async deleteEvaluation(id: string) { this.evals.delete(id); }
  async dump() { return { tests: await this.listTests(), evaluations: await this.listEvaluations() }; }
}

interface EvalDbRow { id: string; student_id: string; kind: Evaluation['kind']; status: Evaluation['status']; eval_date: string; data: Partial<Evaluation>; created_at: Date; updated_at: Date }

export class PgEvalRepository implements EvalRepository {
  constructor(private pool: Pool) {}

  async listTests(): Promise<EvalTest[]> {
    const r = await this.pool.query('SELECT id, data, archived, created_at, updated_at FROM eval_tests ORDER BY created_at');
    return r.rows.map((x: { id: string; data: EvalTest; archived: boolean; created_at: Date; updated_at: Date }) => ({
      ...x.data, id: x.id, archived: x.archived, created_at: x.created_at.toISOString(), updated_at: x.updated_at.toISOString(),
    }));
  }
  async saveTest(t: EvalTest): Promise<void> {
    await this.pool.query(
      `INSERT INTO eval_tests (id, data, archived) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, archived = EXCLUDED.archived, updated_at = now()`,
      [t.id, JSON.stringify(t), t.archived],
    );
  }

  private row = (x: EvalDbRow): Evaluation => ({
    ...(x.data as Evaluation), id: x.id, student_id: x.student_id, kind: x.kind, status: x.status, date: x.eval_date,
    created_at: x.created_at.toISOString(), updated_at: x.updated_at.toISOString(),
  });
  private static COLS = `id, student_id, kind, status, to_char(eval_date, 'YYYY-MM-DD') AS eval_date, data, created_at, updated_at`;

  async listEvaluations(studentId?: string): Promise<Evaluation[]> {
    const r = studentId
      ? await this.pool.query(`SELECT ${PgEvalRepository.COLS} FROM eval_evaluations WHERE student_id = $1 ORDER BY eval_date, created_at`, [studentId])
      : await this.pool.query(`SELECT ${PgEvalRepository.COLS} FROM eval_evaluations ORDER BY eval_date, created_at`);
    return r.rows.map(this.row);
  }
  async getEvaluation(id: string): Promise<Evaluation | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const r = await this.pool.query(`SELECT ${PgEvalRepository.COLS} FROM eval_evaluations WHERE id = $1`, [id]);
    return r.rows[0] ? this.row(r.rows[0]) : null;
  }
  async saveEvaluation(e: Evaluation): Promise<void> {
    await this.pool.query(
      `INSERT INTO eval_evaluations (id, student_id, kind, status, eval_date, data) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, eval_date = EXCLUDED.eval_date, data = EXCLUDED.data, updated_at = now()`,
      [e.id, e.student_id, e.kind, e.status, e.date, JSON.stringify(e)],
    );
  }
  async deleteEvaluation(id: string): Promise<void> {
    await this.pool.query('DELETE FROM eval_evaluations WHERE id = $1', [id]);
  }
  async dump() { return { tests: await this.listTests(), evaluations: await this.listEvaluations() }; }
}
