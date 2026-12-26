/**
 * Hacer una rutina en otro día que el indicado, sobre PostgreSQL: la sesión queda en el día
 * en que se entrenó, guarda para cuándo estaba indicada y respeta «una sola por programación y fecha».
 */
import { resetAndSeed } from '../../src/staging/seed';
import { PgTrainingRepository } from '../../src/training/repository';
import { App, CLAVE_ALUMNO, exigirEntornoDePrueba, levantar } from './helpers';

let app: App;

beforeAll(async () => {
  exigirEntornoDePrueba();
  app = await levantar();
  await resetAndSeed(app.pool, app.base);
});
afterAll(async () => { await app?.close(); });

test('el historial cargado sin reloj queda en su fecha: sin reloj no se sabe qué día se entrenó', async () => {
  expect((await app.pool.query('SELECT count(*)::int AS n FROM training_sessions WHERE moved_from IS NOT NULL')).rows[0].n).toBe(0);
});

interface S { id: string; date: string; status: string; plan_id?: string | null; moved_from?: string | null; completions: Array<{ completed_at: string | null }> }
const fecha = async (id: string) => (await app.pool.query(`SELECT to_char(session_date, 'YYYY-MM-DD') AS d, to_char(moved_from, 'YYYY-MM-DD') AS m FROM training_sessions WHERE id = $1`, [id])).rows[0];

test('el alumno hace hoy la rutina de otro día: queda en el día en que la hizo', async () => {
  const tok = (await app.login('demo.paula', CLAVE_ALUMNO)).body.token;
  const api = app.api(tok);
  const me = (await api('GET', '/api/me')).body;
  const hoy = (await app.pool.query(`SELECT to_char((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date, 'YYYY-MM-DD') AS d`)).rows[0].d as string;
  const s = (me.sessions as S[]).find((x) => x.plan_id && x.status === 'planned' && x.date > hoy && !x.completions.length)!;
  expect(s).toBeTruthy();
  const item = (await api('GET', `/api/me/sessions/${s.id}/record`)).body;
  const itemId = Object.keys(item.plan)[0]!;

  expect((await api('POST', `/api/me/sessions/${s.id}/timer`, { action: 'start' })).status).toBe(200);
  const put = await api('PUT', `/api/me/sessions/${s.id}/record`, { executions: [{ item_id: itemId, tracking: item.plan[itemId].tracking, sets: [{ n: 1, reps: 8, done: 'completa' }] }] });
  expect(put.status).toBe(200);
  await api('POST', `/api/me/sessions/${s.id}/timer`, { action: 'stop' });
  expect((await api('POST', `/api/me/sessions/${s.id}/complete`, { checks: [itemId] })).status).toBe(200);

  expect(await fecha(s.id)).toEqual({ d: hoy, m: s.date });
  const dias = (await app.pool.query(`SELECT DISTINCT to_char(day, 'YYYY-MM-DD') AS d FROM training_executions WHERE session_id = $1`, [s.id])).rows.map((r) => r.d);
  expect(dias).toEqual([hoy]);
  const after = (await api('GET', '/api/me')).body.sessions as S[];
  expect(after.find((x) => x.id === s.id)).toMatchObject({ date: hoy, moved_from: s.date });
  // Guardar otra vez no cambia nada.
  await api('POST', `/api/me/sessions/${s.id}/complete`, { checks: [itemId] });
  expect(await fecha(s.id)).toEqual({ d: hoy, m: s.date });
});

test('si ese día ya tenía la sesión de la misma programación: se intercambian si nadie la tocó; si no, no se mueve', async () => {
  const repo = new PgTrainingRepository(app.pool);
  const rows = (await app.pool.query(
    `SELECT s.id, to_char(s.session_date, 'YYYY-MM-DD') AS d, s.plan_id FROM training_sessions s
      WHERE s.plan_id IS NOT NULL AND s.status = 'planned' AND s.moved_from IS NULL
        AND NOT EXISTS (SELECT 1 FROM training_completions c WHERE c.session_id = s.id)
      ORDER BY s.plan_id, s.session_date`)).rows as Array<{ id: string; d: string; plan_id: string }>;
  const a = rows.find((r, i) => rows[i + 1]?.plan_id === r.plan_id)!;
  const b = rows[rows.indexOf(a) + 1]!;
  expect(a && b).toBeTruthy();

  // b pasa al día de a: como a está sin tocar, intercambian fechas y no queda marca de «movida».
  expect(await repo.moveSessionDay(b.id, a.d)).toMatchObject({ date: a.d, moved_from: null });
  expect(await fecha(a.id)).toEqual({ d: b.d, m: null });

  // Ahora a (en la fecha de b) ya tiene algo anotado: b no puede volver ahí y queda donde está.
  const student = (await app.pool.query('SELECT student_id FROM training_session_participants WHERE session_id = $1', [a.id])).rows[0].student_id as string;
  await repo.saveTimer({ session_id: a.id, student_id: student, started_at: new Date().toISOString(), ended_at: null, pauses: [] });
  expect(await repo.moveSessionDay(b.id, b.d)).toMatchObject({ date: a.d });

  // A un día libre: se mueve y guarda para cuándo estaba indicada.
  expect(await repo.moveSessionDay(b.id, '2031-03-03')).toMatchObject({ date: '2031-03-03', moved_from: a.d });
  expect(await repo.moveSessionDay(b.id, '2031-03-04')).toMatchObject({ date: '2031-03-04', moved_from: a.d });
});
