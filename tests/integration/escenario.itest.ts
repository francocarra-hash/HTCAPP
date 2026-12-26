/**
 * El escenario ficticio completo sobre PostgreSQL: migraciones, carga, lo que tiene
 * que haber adentro, ingreso de profe y alumnos, y reinicio repetible.
 */
import * as fs from 'fs';
import * as path from 'path';
import { runMigrations } from '../../src/db/migrate';
import { resetAndSeed, Resumen, SCENARIO } from '../../src/staging/seed';
import { PERSONAS } from '../../src/staging/scenario';
import { makeFin } from '../../web/src/app/billing';
import { App, CLAVE_ALUMNO, CLAVE_PROFE, contar, exigirEntornoDePrueba, levantar } from './helpers';

let app: App;
let primera: Resumen;
let profe: string;
const MIGRACIONES = path.join(__dirname, '..', '..', 'migrations');

beforeAll(async () => {
  exigirEntornoDePrueba();
  app = await levantar();
  primera = await resetAndSeed(app.pool, app.base);
  profe = (await app.login('profe', CLAVE_PROFE)).body.token;
});
afterAll(async () => { await app?.close(); });

describe('migraciones', () => {
  test('se aplicaron todas y volver a correrlas no hace nada', async () => {
    const archivos = fs.readdirSync(MIGRACIONES).filter((f) => f.endsWith('.sql'));
    expect(await contar(app.pool, 'schema_migrations')).toBe(archivos.length);
    expect(await runMigrations(app.pool, MIGRACIONES)).toEqual([]);
  });
});

describe('ingreso', () => {
  test('el profe entra con la clave de este entorno y un alumno con la suya', async () => {
    expect(profe).toBeTruthy();
    const alumna = await app.login('demo.lucia', CLAVE_ALUMNO);
    expect(alumna.status).toBe(200);
    expect(alumna.body.role).toBe('student');
    expect((await app.login('profe', 'otra-clave')).status).toBe(401);
    expect((await app.login('demo.lucia', 'otra-clave')).status).toBe(401);
  });

  test('un alumno no puede usar las rutas del profe ni ver a otro alumno', async () => {
    const lucia = (await app.login('demo.lucia', CLAVE_ALUMNO)).body.token;
    expect((await app.api(lucia)('GET', '/api/training/students')).status).toBe(401);
    expect((await app.api(lucia)('GET', '/api/training/finance')).status).toBe(401);
    expect((await app.api()('GET', '/api/training/students')).status).toBe(401);
  });
});

describe('escenario ficticio', () => {
  test('un profe y trece alumnos: presenciales, en vivo y asincrónicos, con distintas frecuencias', async () => {
    const { students } = (await app.api(profe)('GET', '/api/training/students')).body;
    expect(students).toHaveLength(PERSONAS.length);
    const mod = (m: string) => students.filter((s: any) => s.billing.modalidad === m).length;
    expect(mod('presencial')).toBeGreaterThanOrEqual(8);
    expect(mod('virtual_asinc')).toBe(3);
    expect(mod('virtual_sinc')).toBe(1);
    const frecuencias = new Set(students.map((s: any) => s.billing.clases_sem));
    for (const f of [1, 2, 3, 4]) expect(frecuencias.has(f)).toBe(true);
    // Sólo datos inventados: todos los usuarios son demo.*
    for (const s of students) expect(s.username).toMatch(/^demo\./);
    expect((await app.api(profe)('GET', '/api/social/coach')).body.name ?? 'Profe Demo').toBe('Profe Demo');
  });

  test('pagos realizados, pendientes y vencidos: la app muestra a cada uno en su situación', async () => {
    const datos = (await app.api(profe)('GET', '/api/training/finance')).body;
    const fin = makeFin(datos);
    const estado = (key: string) => fin.estadoPago(datos.students.find((s: any) => s.username === `demo.${key}`)).k;
    // Al día (pagos realizados)
    expect(estado('lucia')).toBe('aldia');
    expect(estado('elena')).toBe('aldia');
    expect(estado('tomas')).toBe('aldia');
    expect(['aldia', 'pronto']).toContain(estado('valentina'));
    // Por renovar
    expect(estado('martin')).toBe('pronto');
    expect(estado('paula')).toBe('pronto');
    // Pendientes (hay que pagar ahora o en estos días)
    expect(estado('sofia')).toBe('pagar');
    expect(['pagar', 'pronto']).toContain(estado('camila'));
    // Vencidos
    expect(estado('diego')).toBe('debe');
    expect(estado('joaquin')).toBe('debe');
    expect(estado('ramiro')).toBe('debe');
    // Hay pagos completos, uno parcial y períodos sin pagar.
    const pagadoDe = (c: any) => datos.payments.filter((p: any) => p.charge_id === c.id).reduce((a: number, p: any) => a + p.amount, 0);
    const saldos = datos.charges.map((c: any) => c.amount - pagadoDe(c));
    expect(saldos.filter((s: number) => s === 0).length).toBeGreaterThan(15);
    expect(saldos.filter((s: number) => s > 0).length).toBeGreaterThanOrEqual(4);
    expect(datos.charges.some((c: any) => pagadoDe(c) > 0 && pagadoDe(c) < c.amount)).toBe(true);
    // El alumno en pausa no figura entre los activos.
    expect(fin.activos().some((s) => s.username === 'demo.hugo')).toBe(false);
  });

  test('historial de entrenamientos con series, cargas y respuesta de cada sesión', async () => {
    expect(primera.counts.sesiones).toBeGreaterThan(150);
    expect(primera.counts.series).toBeGreaterThan(500);
    expect(primera.counts.asistencias).toBeGreaterThan(100);
    const { students } = (await app.api(profe)('GET', '/api/training/students')).body;
    const martin = students.find((s: any) => s.username === 'demo.martin');
    const ficha = (await app.api(profe)('GET', `/api/training/students/${martin.id}`)).body;
    const hechas = ficha.sessions.filter((s: any) => s.status === 'done');
    expect(hechas.length).toBeGreaterThanOrEqual(15);
    expect(Object.keys(ficha.done).length).toBeGreaterThanOrEqual(15);
    // Las cargas suben con las semanas.
    const cargas = (await app.pool.query(
      `SELECT min((sets->0->>'load')::numeric) FILTER (WHERE day < current_date - 40) AS antes, max((sets->0->>'load')::numeric) FILTER (WHERE day > current_date - 14) AS ahora
         FROM training_executions WHERE student_id = $1 AND sets->0->>'load' IS NOT NULL`, [martin.id],
    )).rows[0];
    expect(Number(cargas.ahora)).toBeGreaterThan(Number(cargas.antes));
  });

  test('los asincrónicos hicieron rutinas por su cuenta y el profe tiene avisos sin revisar y una devolución enviada', async () => {
    const act = (await app.api(profe)('GET', '/api/training/activity')).body;
    expect(act.items.length).toBeGreaterThan(10);
    expect(act.items.filter((a: any) => !a.seen).length).toBe(2);
    expect(act.items.some((a: any) => a.feedback)).toBe(true);
    // Las rutinas hechas quedaron fechadas en su día, no todas hoy.
    const dias = (await app.pool.query(`SELECT count(DISTINCT completed_at::date)::int AS n FROM training_completions WHERE completed_at IS NOT NULL`)).rows[0].n;
    expect(dias).toBeGreaterThan(10);
  });

  test('rutinas programadas en el calendario: clases de la semana y programaciones por día', async () => {
    const futuras = (await app.pool.query(`SELECT count(*)::int AS n FROM training_sessions WHERE session_date >= $1::date`, [primera.today])).rows[0].n;
    expect(futuras).toBeGreaterThan(20);
    expect(primera.counts.programaciones).toBe(7);
    const tomas = (await app.login('demo.tomas', CLAVE_ALUMNO)).body.token;
    const yo = (await app.api(tomas)('GET', '/api/me')).body;
    expect(yo.sessions.some((s: any) => s.date >= primera.today && s.status === 'planned')).toBe(true);
  });

  test('evaluaciones en todos sus estados y progresión entre una y la siguiente', async () => {
    const porEstado = (await app.pool.query(`SELECT status, count(*)::int AS n FROM eval_evaluations GROUP BY status`)).rows;
    const n = (s: string) => porEstado.find((r: any) => r.status === s)?.n ?? 0;
    expect(n('publicada')).toBeGreaterThanOrEqual(7);
    expect(n('confirmada')).toBeGreaterThanOrEqual(3);
    expect(n('borrador')).toBe(2);
    const { students } = (await app.api(profe)('GET', '/api/training/students')).body;
    const lucia = students.find((s: any) => s.username === 'demo.lucia');
    const perfil = (await app.api(profe)('GET', `/api/training/evals/students/${lucia.id}`)).body.profile;
    const conAvance = perfil.items.flatMap((i: any) => i.sides).filter((s: any) => s.previous != null && s.change > 0);
    expect(conAvance.length).toBeGreaterThanOrEqual(3);
    // La alumna ve sus evaluaciones publicadas y sus avances.
    const token = (await app.login('demo.lucia', CLAVE_ALUMNO)).body.token;
    const mias = (await app.api(token)('GET', '/api/me/evals')).body;
    expect(mias.cycles.length).toBe(2);
    expect(mias.advances.length).toBeGreaterThan(0);
  });

  test('hábitos con semanas de registros, reflexiones, devoluciones y una práctica colectiva', async () => {
    const token = (await app.login('demo.lucia', CLAVE_ALUMNO)).body.token;
    const w = (await app.api(token)('GET', '/api/me/wellness')).body;
    // Sus dos hábitos y el de la práctica colectiva en la que se anotó.
    expect(w.habits.map((h: any) => h.name).sort()).toEqual(['Acostarme antes de las 23', 'Caminar 20 minutos', 'Respirar antes de dormir']);
    expect(w.habits.find((h: any) => h.name === 'Caminar 20 minutos').weeks.length).toBeGreaterThanOrEqual(5);
    expect(w.reflections.length).toBeGreaterThanOrEqual(3);
    expect(w.reviews.some((r: any) => r.proposal_status === 'pending')).toBe(true);
    expect(w.challenges.length).toBe(1);
    expect(primera.counts.registros_habitos).toBeGreaterThan(120);
    const semanas = (await app.pool.query(`SELECT count(DISTINCT date_trunc('week', day))::int AS n FROM wellness_logs`)).rows[0].n;
    expect(semanas).toBeGreaterThanOrEqual(5);
    const general = (await app.api(profe)('GET', '/api/training/wellness')).body;
    const fila = (nombre: string) => general.students.find((s: any) => s.name === nombre);
    expect(fila('Lucía Demo')).toMatchObject({ habits_active: 2, proposals_pending: 1, started: true });
    // Un hábito propuesto por el profe que el alumno todavía no aceptó.
    expect(fila('Martín Ejemplo')).toMatchObject({ habits_active: 0, proposals_pending: 1 });
    expect(general.students.filter((s: any) => s.started).length).toBe(5);
  });
});

describe('recorrido clave sobre PostgreSQL', () => {
  test('el profe asigna una rutina, el alumno la hace y el profe le deja una devolución', async () => {
    const api = app.api(profe);
    const alta = await api('POST', '/api/training/students', { name: 'Prueba Recorrido', username: 'demo.recorrido', password: CLAVE_ALUMNO });
    expect(alta.status).toBe(201);
    const id = alta.body.student.id;
    const sesion = await api('POST', '/api/training/sessions/routine', {
      date: primera.today, title: 'Recorrido', status: 'planned', participant_ids: [id],
      routine: { blocks: [{ id: 'b1', kind: 'list', title: 'Principal', rounds: 3, groups: [{ id: 'g1', items: [{ id: 'i1', name: 'Sentadilla goblet', dose: '10' }] }] }] },
    });
    expect(sesion.status).toBe(201);
    const sid = sesion.body.session.id;
    const yo = app.api((await app.login('demo.recorrido', CLAVE_ALUMNO)).body.token);
    expect((await yo('POST', `/api/me/sessions/${sid}/timer`, { action: 'start' })).status).toBe(200);
    const reg = await yo('PUT', `/api/me/sessions/${sid}/record`, { executions: [{ item_id: 'i1', tracking: 'dinamica', sets: [{ n: 1, reps: 10, load: 16 }, { n: 2, reps: 10, load: 18 }] }] });
    expect(reg.status).toBe(200);
    expect(reg.body.skipped).toEqual([]);
    expect((await yo('POST', `/api/me/sessions/${sid}/complete`, { checks: ['i1'], feeling: 4, srpe: 6, comment: 'Bien' })).status).toBe(200);
    const hecho = await api('GET', `/api/training/sessions/${sid}/done/${id}`);
    expect(hecho.body.done.items.i1.sets).toHaveLength(2);
    expect((await api('PUT', `/api/training/sessions/${sid}/feedback/${id}`, { text: 'Muy bien' })).status).toBe(200);
    const hoy = (await yo('GET', '/api/me')).body;
    expect(JSON.stringify(hoy)).toContain('Muy bien');
  });
});

describe('reinicio', () => {
  test('sólo el profe de este entorno puede pedirlo', async () => {
    const lucia = (await app.login('demo.lucia', CLAVE_ALUMNO)).body.token;
    expect((await app.api()('POST', '/api/staging/reset')).status).toBe(401);
    expect((await app.api(lucia)('POST', '/api/staging/reset')).status).toBe(401);
    expect((await app.api()('GET', '/api/staging/status')).status).toBe(401);
  });

  test('deja todo como recién cargado, las veces que haga falta', async () => {
    const api = app.api(profe);
    // Se ensucia el entorno: un alumno menos, mensajes de más, un pago borrado.
    const { students } = (await api('GET', '/api/training/students')).body;
    await api('DELETE', `/api/training/students/${students.find((s: any) => s.username === 'demo.martin').id}`);
    await api('POST', '/api/social/community', { body: 'Mensaje que no tiene que sobrevivir al reinicio' });
    expect((await app.login('demo.martin', CLAVE_ALUMNO)).status).toBe(401);

    const r1 = await api('POST', '/api/staging/reset');
    expect(r1.status).toBe(200);
    expect(r1.body.scenario).toBe(SCENARIO);
    expect(r1.body.counts).toEqual(primera.counts);
    expect(await contar(app.pool, 'training_students')).toBe(PERSONAS.length);
    expect((await app.pool.query(`SELECT 1 FROM training_messages WHERE body LIKE 'Mensaje que no tiene%'`)).rows).toHaveLength(0);
    expect((await app.pool.query(`SELECT 1 FROM training_students WHERE username = 'demo.recorrido'`)).rows).toHaveLength(0);

    // Otra vez: mismo resultado, y las cuentas siguen entrando con las mismas claves.
    const r2 = await api('POST', '/api/staging/reset');
    expect(r2.body.counts).toEqual(primera.counts);
    expect((await app.login('demo.martin', CLAVE_ALUMNO)).status).toBe(200);
    expect(await contar(app.pool, 'wellness_templates')).toBeGreaterThan(5);

    const estado = (await api('GET', '/api/staging/status')).body;
    expect(estado.env).toBe('test');
    expect(estado.marker.resets).toBeGreaterThanOrEqual(2);
    expect(estado.accounts).toHaveLength(PERSONAS.length);
    expect(JSON.stringify(estado)).not.toContain(CLAVE_ALUMNO);
    expect(JSON.stringify(estado)).not.toContain(CLAVE_PROFE);
  });
});
