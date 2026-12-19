/**
 * Progreso del alumno v2 y Hoy v2: pruebas de aceptación de los documentos
 * (qué cuenta como avance, exposición, privacidad, actualización y permisos).
 */
import express from 'express';
import request from 'supertest';
import { buildAdvances, MarkSeries } from '../training/advances';
import { ExecSet, Execution, SetSchema } from '../training/execution';
import { LoadInput, LoadSession } from '../training/load';
import { ExerciseInfo } from '../training/progress';
import { InMemoryTrainingRepository } from '../training/repository';
import { InMemoryEvalRepository } from '../evals/repository';
import { createCoachEvalRouter, createStudentEvalRouter } from '../api/router-evals';
import { loadCompiledV3 } from '../api/router-v3';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from '../api/router-training';
import { Routine, RoutineItem } from '../training/routine';

const set = (p: Partial<ExecSet>): ExecSet => SetSchema.parse({ n: 1, ...p });
const it = (id: string, name: string, dose = ''): RoutineItem => ({ id, name, dose } as RoutineItem);
const routine = (...items: RoutineItem[]): Routine =>
  ({ blocks: [{ id: 'b', kind: 'list', title: 'Bloque', rounds: null, groups: items.map((x, i) => ({ id: `g${i}`, items: [x] })) }] } as unknown as Routine);
const session = (id: string, date: string, r: Routine, over: Partial<LoadSession> = {}): LoadSession =>
  ({ id, date, status: 'done', routine: r, checks: null, completed_at: null, ...over });

const CLASS: Record<string, ReturnType<ExerciseInfo>> = {
  'hollow body': { capacity: 'estabilidad' },
  'pigeon stretch': { capacity: 'movilidad' },
  'hip cars': { capacity: 'movilidad' },
  goblet: { capacity: 'fuerza', pattern: 'dominante_rodilla' },
  flexiones: { capacity: 'fuerza', pattern: 'empuje_horizontal' },
  'elevacion de talon': { capacity: 'fuerza', pattern: 'flexion_plantar', laterality: 'unilateral' },
};
const info: ExerciseInfo = (_k, name) => CLASS[name.toLowerCase()] ?? { capacity: null };

let seq = 0;
const exec = (sessionId: string, day: string, itemId: string, name: string, p: Partial<Execution>): Execution => ({
  id: `e${++seq}`, session_id: sessionId, student_id: 'st', item_id: itemId, day,
  exercise_key: name.toLowerCase(), exercise_name: name, variant: null, tracking: 'dinamica', load_config: null, assistance: null,
  body_mass_kg: null, prescribed: { text: '', name: '', dose: '', block: '', rounds: null, sets: null }, sets: [], notes: null,
  source: 'client', data_quality: 'completo', version: 1, created_at: `${day}T10:00:00Z`, updated_at: `${day}T10:00:00Z`, ...p,
} as Execution);
const input = (today: string, sessions: LoadSession[], over: Partial<LoadInput> = {}): LoadInput =>
  ({ today, studentId: 'st', studentName: 'Ana', sessions, executions: [], responses: [], attendance: [], info, ...over });
const of = (series: MarkSeries[], name: string): MarkSeries[] => series.filter((s) => s.name === name);
const hold = (secs: number) => ({ tracking: 'isometrica' as const, sets: [set({ secs })] });

describe('comparación válida', () => {
  const hollow = routine(it('i1', 'Hollow body', '40s'));
  const sessions = [session('s1', '2026-09-23', hollow), session('s2', '2026-11-06', hollow)];

  test('Hollow body confirmado de 40 s a 60 s con iguales condiciones muestra +20 s', () => {
    const a = buildAdvances(input('2026-11-20', sessions, {
      executions: [exec('s1', '2026-09-23', 'i1', 'Hollow body', hold(40)), exec('s2', '2026-11-06', 'i1', 'Hollow body', hold(60))],
    }));
    const [s] = of(a.series, 'Hollow body');
    expect(s).toMatchObject({ unit: 's', side: 'both', sense: 'mas', conditions: null });
    expect(s!.improvement).toMatchObject({ delta: 20, from: { date: '2026-09-23', value: 40, origin: 'confirmado' }, to: { date: '2026-11-06', value: 60 } });
    expect(a.featured).toMatchObject({
      kind: 'mejora', name: 'Hollow body', unit: 's', delta: 20, recent: true, estimated: false,
      from: { date: '2026-09-23', value: 40 }, to: { date: '2026-11-06', value: 60 },
    });
  });

  test('una mejora antigua se sigue mostrando, marcada como no reciente', () => {
    const a = buildAdvances(input('2027-02-01', sessions, {
      executions: [exec('s1', '2026-09-23', 'i1', 'Hollow body', hold(40)), exec('s2', '2026-11-06', 'i1', 'Hollow body', hold(60))],
    }));
    expect(a.featured).toMatchObject({ kind: 'mejora', recent: false, to: { date: '2026-11-06' } });
  });

  test('una ejecución con asistencia distinta se presenta aparte y no mejora la serie original', () => {
    const three = [...sessions, session('s3', '2026-11-13', hollow)];
    const a = buildAdvances(input('2026-11-20', three, {
      executions: [
        exec('s1', '2026-09-23', 'i1', 'Hollow body', hold(40)), exec('s2', '2026-11-06', 'i1', 'Hollow body', hold(60)),
        exec('s3', '2026-11-13', 'i1', 'Hollow body', { ...hold(90), assistance: 'pies apoyados' }),
      ],
    }));
    const list = of(a.series, 'Hollow body');
    expect(list).toHaveLength(2);
    const plain = list.find((s) => !s.conditions)!;
    const assisted = list.find((s) => s.conditions)!;
    expect(plain.best).toMatchObject({ value: 60 });
    expect(plain.records).toHaveLength(2);
    expect(assisted).toMatchObject({ conditions: 'asistencia: pies apoyados', improvement: null });
    expect(assisted.records).toHaveLength(1);
    expect(a.featured).toMatchObject({ kind: 'mejora', delta: 20, to: { value: 60 } });
  });

  test('una serie planificada de 90 s no genera un récord: ni rutina futura, ni pendiente, ni ausente, ni anulada', () => {
    const plan90 = routine(it('i1', 'Hollow body', '90s'));
    const a = buildAdvances(input('2026-11-20', [
      ...sessions,
      session('s3', '2026-11-25', plan90, { status: 'planned' }), // futura
      session('s4', '2026-11-10', plan90, { status: 'planned' }), // asignada y sin hacer
      session('s5', '2026-11-12', plan90), // el profe la guardó, pero el alumno faltó
      session('s6', '2026-11-14', plan90), // anulada
    ], {
      executions: [exec('s1', '2026-09-23', 'i1', 'Hollow body', hold(40)), exec('s2', '2026-11-06', 'i1', 'Hollow body', hold(60))],
      attendance: [{ day: '2026-11-12', mark: 'a' }],
      responses: [{ session_id: 's6', student_id: 'st', status: 'anulada' } as never],
    }));
    const [s] = of(a.series, 'Hollow body');
    expect(s!.records.map((r) => r.value)).toEqual([40, 60]);
    expect(s!.best).toMatchObject({ value: 60 });
  });

  test('un ejercicio que el alumno no tildó en su rutina terminada tampoco genera marca', () => {
    const two = routine(it('i1', 'Hollow body', '90s'), it('i2', 'Goblet', '3x8 20kg'));
    const a = buildAdvances(input('2026-11-20', [session('s1', '2026-11-18', two, { status: 'planned', completed_at: '2026-11-18T20:00:00Z', checks: ['i2'] })]));
    expect(of(a.series, 'Hollow body')).toHaveLength(0);
    expect(of(a.series, 'Goblet')[0]!.last).toMatchObject({ value: 20, origin: 'plan' });
  });

  test('sesión hecha sin anotar: el valor sale de lo indicado y se identifica «según el plan»', () => {
    const a = buildAdvances(input('2026-11-20', [
      session('s1', '2026-11-04', routine(it('i1', 'Hollow body', '3x40s'))), session('s2', '2026-11-11', routine(it('i1', 'Hollow body', '3x50s'))),
    ]));
    const [s] = of(a.series, 'Hollow body');
    expect(s!.records.map((r) => [r.value, r.origin])).toEqual([[40, 'plan'], [50, 'plan']]);
    expect(a.featured).toMatchObject({ kind: 'mejora', delta: 10, estimated: true });
  });

  test('entre una mejora anotada y otra según el plan, se destaca la anotada', () => {
    const r = routine(it('i1', 'Hollow body', '40s'), it('i2', 'Flexiones', '8'));
    const r2 = routine(it('i1', 'Hollow body', '40s'), it('i2', 'Flexiones', '12'));
    const a = buildAdvances(input('2026-11-20', [session('s1', '2026-11-04', r), session('s2', '2026-11-11', r2)], {
      executions: [exec('s1', '2026-11-04', 'i1', 'Hollow body', hold(40)), exec('s2', '2026-11-11', 'i1', 'Hollow body', hold(45))],
    }));
    expect(a.featured).toMatchObject({ name: 'Hollow body', delta: 5, estimated: false });
  });

  test('la misma marca, primero estimada y después anotada: la referencia de la mejora es la anotada', () => {
    const h = routine(it('i1', 'Hollow body', '40s'));
    const a = buildAdvances(input('2026-12-19', [session('s1', '2026-08-12', h), session('s2', '2026-09-23', h), session('s3', '2026-12-16', h)], {
      executions: [exec('s2', '2026-09-23', 'i1', 'Hollow body', hold(40)), exec('s3', '2026-12-16', 'i1', 'Hollow body', hold(60))],
    }));
    expect(a.featured).toMatchObject({ kind: 'mejora', delta: 20, estimated: false, from: { date: '2026-09-23', value: 40 }, to: { date: '2026-12-16', value: 60 } });
  });

  test('repetir la marca o volver a un valor anterior no es un récord nuevo', () => {
    const a = buildAdvances(input('2026-11-20', [
      session('s1', '2026-10-01', routine(it('i1', 'Hollow body', '60s'))), session('s2', '2026-10-08', routine(it('i1', 'Hollow body', '40s'))),
      session('s3', '2026-10-15', routine(it('i1', 'Hollow body', '60s'))),
    ]));
    const [s] = of(a.series, 'Hollow body');
    expect(s!.improvement).toBeNull();
    expect(s).toMatchObject({ best: { value: 60, date: '2026-10-01' }, last: { value: 60, date: '2026-10-15' } });
    expect(a.featured).toMatchObject({ kind: 'referencia', to: { date: '2026-10-15' } });
  });

  test('con carga: más kilos es una mejora; por lado, cada lado se compara con el suyo', () => {
    const g = routine(it('i1', 'Goblet', '3x8 20kg'));
    const a = buildAdvances(input('2026-11-20', [session('s1', '2026-11-04', g), session('s2', '2026-11-11', routine(it('i1', 'Goblet', '3x8 25kg')))]));
    expect(of(a.series, 'Goblet')[0]).toMatchObject({ unit: 'kg', improvement: { delta: 5 } });

    const t = routine(it('i1', 'Elevacion de talon', '12'));
    const sided = (l: number, r: number) => ({ sets: [set({ side: 'L', reps: l }), set({ side: 'R', reps: r })] });
    const b = buildAdvances(input('2026-12-19', [session('s1', '2026-12-04', t), session('s2', '2026-12-18', t)], {
      executions: [exec('s1', '2026-12-04', 'i1', 'Elevacion de talon', sided(15, 12)), exec('s2', '2026-12-18', 'i1', 'Elevacion de talon', sided(16, 15))],
    }));
    const list = of(b.series, 'Elevacion de talon');
    expect(list.map((s) => [s.side, s.improvement?.delta])).toEqual([['L', 1], ['R', 3]]);
  });
});

describe('exposición: más práctica no es más capacidad', () => {
  test('Pigeon Stretch de 10 a 12 repeticiones conserva ambos registros sin anunciar mejora de movilidad', () => {
    const a = buildAdvances(input('2026-12-19', [
      session('s1', '2026-12-08', routine(it('i1', 'Pigeon stretch', '10'))), session('s2', '2026-12-15', routine(it('i1', 'Pigeon stretch', '12'))),
    ], { executions: [
      exec('s1', '2026-12-08', 'i1', 'Pigeon stretch', { tracking: 'movilidad', sets: [set({ reps: 10 })] }),
      exec('s2', '2026-12-15', 'i1', 'Pigeon stretch', { tracking: 'movilidad', sets: [set({ reps: 12 })] }),
    ] }));
    const [s] = of(a.series, 'Pigeon stretch');
    expect(s).toMatchObject({ sense: null, improvement: null, best: null });
    expect(s!.records.map((r) => r.value)).toEqual([10, 12]);
    expect(s!.caveat).toMatch(/más práctica, no más movilidad/);
    expect(a.featured).toMatchObject({ kind: 'referencia', name: 'Pigeon stretch', delta: null });
  });

  test('una práctica con tiempo parcial indica cuántos registros incluyen duración', () => {
    const a = buildAdvances(input('2026-12-19', [
      session('s1', '2026-12-01', routine(it('i1', 'Hip CARs', '2min'))), session('s2', '2026-12-08', routine(it('i1', 'Hip CARs'))),
      session('s3', '2026-12-15', routine(it('i1', 'Hip CARs', '1min'))),
    ]));
    const [s] = of(a.series, 'Hip CARs');
    expect(s!.records).toHaveLength(3);
    expect(s!.timed).toEqual({ have: 2, of: 3 });
    expect(s!.improvement).toBeNull();
  });
});

describe('sin registros y punto de partida', () => {
  test('sin nada realizado no hay destacado', () => {
    const a = buildAdvances(input('2026-12-19', [session('s1', '2026-12-22', routine(it('i1', 'Goblet', '3x8 20kg')), { status: 'planned' })]));
    expect(a).toMatchObject({ featured: null, series: [] });
  });
  test('con un solo registro es el punto de partida', () => {
    const a = buildAdvances(input('2026-12-19', [session('s1', '2026-12-15', routine(it('i1', 'Goblet', '3x8 20kg')))]));
    expect(a.featured).toMatchObject({ kind: 'partida', name: 'Goblet', to: { value: 20, date: '2026-12-15' } });
  });
});

describe('API del alumno — avances, entrenamiento, privacidad y actualización', () => {
  const OLD = process.env.HTC_AUTH_PASSWORD;
  beforeEach(() => { process.env.HTC_AUTH_PASSWORD = 'profe-secreto'; });
  afterAll(() => {
    if (OLD === undefined) delete process.env.HTC_AUTH_PASSWORD;
    else process.env.HTC_AUTH_PASSWORD = OLD;
  });

  async function setup() {
    const repo = new InMemoryTrainingRepository();
    const evals = new InMemoryEvalRepository();
    const a = express();
    a.use(express.json({ limit: '1mb' }));
    a.use('/api', createAuthRouter(repo));
    a.use('/api/training/evals', createCoachEvalRouter(repo, evals, loadCompiledV3()));
    a.use('/api/training', createTrainingRouter(repo));
    a.use('/api/me/evals', createStudentEvalRouter(repo, evals));
    a.use('/api/me', createStudentRouter(repo));
    const auth = `Bearer ${(await request(a).post('/api/login').send({ username: 'profe', password: 'profe-secreto' })).body.token}`;
    const mk = async (name: string) => {
      const r = await request(a).post('/api/training/students').set('Authorization', auth).send({ name });
      const tok = `Bearer ${(await request(a).post('/api/login').send({ username: r.body.student.username, password: r.body.password })).body.token}`;
      return { id: r.body.student.id as string, tok };
    };
    const ana = await mk('Ana');
    const today = (await request(a).get(`/api/training/students/${ana.id}/load`).set('Authorization', auth)).body.load.today as string;
    const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
    const add = async (id: string, date: string, items: Array<[string, string, string]>, status: 'done' | 'planned' = 'done') => {
      const r = { blocks: [{ id: 'b0', kind: 'list', title: 'Bloque', rounds: null, groups: items.map(([iid, name, dose], i) => ({ id: `g${i}`, items: [{ id: iid, name, dose }] })) }] };
      const s = await request(a).post('/api/training/sessions/routine').set('Authorization', auth).send({ date, status, participant_ids: [id], routine: r });
      return s.body.session.id as string;
    };
    const get = (tok: string, path: string) => request(a).get(path).set('Authorization', tok);
    return { a, auth, ana, mk, today, day, add, get };
  }

  test('avances y entrenamiento salen sólo de lo propio; corregir desde Historial actualiza una sola vez', async () => {
    const { a, auth, ana, mk, day, add, get } = await setup();
    const s1 = await add(ana.id, day(8), [['i1', 'Hollow body', '40s'], ['i2', 'Goblet squat', '3x8 20kg']]);
    const s2 = await add(ana.id, day(1), [['i1', 'Hollow body', '40s'], ['i2', 'Goblet squat', '3x8 20kg']]);
    const bea = await mk('Bea');
    await add(bea.id, day(1), [['i1', 'Hollow body', '120s']]);

    // Sin anotar: registros «según el plan», sin mejora.
    let adv = (await get(ana.tok, '/api/me/advances')).body;
    const hollow = () => adv.series.find((s: MarkSeries) => s.name === 'Hollow body');
    expect(hollow().records.map((r: { value: number; origin: string }) => [r.value, r.origin])).toEqual([[40, 'plan'], [40, 'plan']]);
    expect(adv.featured.kind).toBe('referencia');

    // El alumno corrige la última desde Historial: 60 s. Guardar dos veces no duplica.
    const body = { executions: [{ item_id: 'i1', tracking: 'isometrica', sets: [{ n: 1, secs: 60 }] }] };
    await request(a).put(`/api/me/sessions/${s2}/record`).set('Authorization', ana.tok).send(body);
    await request(a).put(`/api/me/sessions/${s2}/record`).set('Authorization', ana.tok).send(body);
    adv = (await get(ana.tok, '/api/me/advances')).body;
    expect(hollow().records.map((r: { value: number; origin: string }) => [r.value, r.origin])).toEqual([[40, 'plan'], [60, 'confirmado']]);
    expect(adv.featured).toMatchObject({ kind: 'mejora', name: 'Hollow body', delta: 20, estimated: true });
    // Nada de otra alumna.
    expect(JSON.stringify(adv)).not.toContain('120');

    // Entrenamiento: lo mismo que Carga, recortado. La semana por defecto; 28 días a pedido.
    const load = (await get(ana.tok, '/api/me/load?period=28d')).body;
    expect(load.period.kind).toBe('28d');
    expect(load.sessions.map((x: { id: string }) => x.id).sort()).toEqual([s1, s2].sort());
    const fuerza = load.capacities.find((c: { id: string }) => c.id === 'fuerza');
    expect(fuerza.metrics[0]).toMatchObject({ id: 'sets', done: 6, from_plan: 6 });
    expect(fuerza.patterns).toEqual([{ id: 'dominante_rodilla', label: 'Dominante de rodilla', done: 6, from_plan: 6 }]);
    const coach = (await request(a).get(`/api/training/students/${ana.id}/load?period=28d`).set('Authorization', auth)).body.load;
    expect(coach.capacities.find((c: { id: string }) => c.id === 'fuerza').metrics[0].done).toBe(6);
    // No viaja lo interno: ni lo previsto, ni la conciliación, ni notas.
    expect(load.reconcile).toBeUndefined();
    expect(load.table).toBeUndefined();
    expect(JSON.stringify(load)).not.toMatch(/planned|notes|srpe/);
    expect((await get(ana.tok, '/api/me/load?period=todo')).body.period.kind).toBe('semana');

    const lines = (await get(ana.tok, '/api/me/load/lines?period=28d&capacity=fuerza&pattern=dominante_rodilla')).body.lines;
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ name: 'Goblet squat', sets: 3, estimated: true });
    expect(Object.keys(lines[0]).sort()).toEqual(['day', 'estimated', 'exercise_key', 'name', 'session_id', 'sets', 'text']);
    expect((await get(ana.tok, '/api/me/load/lines?period=28d')).status).toBe(400);

    // Sin sesión de alumno no hay nada; el profe conserva su vista.
    expect((await request(a).get('/api/me/advances')).status).toBe(401);
    expect((await get(auth, '/api/me/advances')).status).toBe(401);
    expect((await get(auth, '/api/me/load')).status).toBe(401);
    expect((await get(ana.tok, `/api/training/students/${ana.id}/load`)).status).toBe(401);
  });

  test('perfil del alumno: qué sesiones ya tienen algo anotado, cuáles no cuentan y la modalidad', async () => {
    const { a, auth, ana, today, day, add, get } = await setup();
    const s1 = await add(ana.id, day(2), [['i1', 'Goblet squat', '3x8 20kg']]);
    const s2 = await add(ana.id, today, [['i1', 'Goblet squat', '3x8 20kg']]);
    let me = (await get(ana.tok, '/api/me')).body;
    expect(me).toMatchObject({ recorded_ids: [], void_ids: [], modality: null });
    expect(me.progress.stats.sessions).toBe(2);
    expect(me.student.billing).toBeNull();

    await request(a).put(`/api/me/sessions/${s2}/record`).set('Authorization', ana.tok).send({ executions: [], response: { srpe: 6, duration_min: 50 } });
    // El profe anula la primera: deja de contar como sesión hecha, sin borrarse.
    await request(a).put(`/api/training/sessions/${s1}/record/${ana.id}`).set('Authorization', auth).send({ executions: [], response: { status: 'anulada' } });
    me = (await get(ana.tok, '/api/me')).body;
    expect(me.recorded_ids).toEqual([s2]);
    expect(me.void_ids).toEqual([s1]);
    expect(me.progress.stats.sessions).toBe(1);
    expect(me.sessions).toHaveLength(2);
  });

  test('«¿Para qué lo hacemos?»: la explicación de la biblioteca llega al alumno; la descripción del profe, no', async () => {
    const { a, auth, ana, today, add, get } = await setup();
    await add(ana.id, today, [['i1', 'Goblet squat', '3x8'], ['i2', 'Remo', '3x10']], 'planned');
    const lib = await request(a).get('/api/training/exercises').set('Authorization', auth);
    const ex = lib.body.exercises.find((e: { name: string }) => e.name === 'Goblet squat');
    expect(ex.purpose).toBeNull();
    const put = await request(a).put(`/api/training/exercises/${encodeURIComponent(ex.key)}`).set('Authorization', auth)
      .send({ name: 'Goblet squat', capacity: 'fuerza', description: 'Ojo con la rodilla derecha de Ana', purpose: 'Practicás sentarte y pararte con control.' });
    expect(put.status).toBe(200);
    const me = (await get(ana.tok, '/api/me')).body;
    const items = me.sessions[0].routine.blocks[0].groups.map((g: { items: Array<Record<string, unknown>> }) => g.items[0]);
    expect(items[0]).toMatchObject({ name: 'Goblet squat', purpose: 'Practicás sentarte y pararte con control.' });
    expect(items[1].purpose).toBeNull();
    expect(JSON.stringify(me)).not.toContain('rodilla derecha');

    // Guardar otra cosa del ejercicio no borra la explicación; vaciarla sí.
    await request(a).put(`/api/training/exercises/${encodeURIComponent(ex.key)}`).set('Authorization', auth).send({ name: 'Goblet squat', capacity: 'fuerza' });
    expect((await request(a).get('/api/training/exercises').set('Authorization', auth)).body.exercises.find((e: { key: string }) => e.key === ex.key).purpose)
      .toBe('Practicás sentarte y pararte con control.');
    await request(a).put(`/api/training/exercises/${encodeURIComponent(ex.key)}`).set('Authorization', auth).send({ name: 'Goblet squat', capacity: 'fuerza', purpose: '' });
    expect((await get(ana.tok, '/api/me')).body.sessions[0].routine.blocks[0].groups[0].items[0].purpose).toBeNull();
  });

  test('la explicación propia de una tarea o de un bloque se guarda con la rutina', async () => {
    const { a, auth, ana, today, get } = await setup();
    const r = { blocks: [{ id: 'b0', kind: 'list', title: 'Fuerza', rounds: null, why: 'Este bloque prepara la sentadilla.', groups: [{ id: 'g0', items: [{ id: 'i1', name: 'Sentadilla a una pierna', dose: '3x6', why: 'Practicás sostener tu peso sobre una pierna.' }] }] }] };
    const s = await request(a).post('/api/training/sessions/routine').set('Authorization', auth).send({ date: today, status: 'planned', participant_ids: [ana.id], routine: r });
    expect(s.status).toBe(201);
    const b = (await get(ana.tok, '/api/me')).body.sessions[0].routine.blocks[0];
    expect(b.why).toBe('Este bloque prepara la sentadilla.');
    expect(b.groups[0].items[0].why).toBe('Practicás sostener tu peso sobre una pierna.');
  });

  test('evaluaciones: sólo lo publicado y compartido genera una mejora visible; al retirar la publicación desaparece', async () => {
    const { a, auth, ana, day, get } = await setup();
    const mkEval = async (date: string, value: number, mode: 'nueva' | 'reevaluar') => {
      const c = await request(a).post(`/api/training/evals/students/${ana.id}`).set('Authorization', auth).send({ mode, date });
      const id = c.body.evaluation.id as string;
      const base = c.body.evaluation;
      const task = base.tasks[0] ?? {
        id: 't1', test_id: 'std:plancha', name: 'Plancha frontal', pillar: 'fuerza', method: 'estandarizada', protocol: '', unit: 's', sided: false, levels: false, extras: [],
        conditions: '', assistance: '', load_kg: null, status: 'medida', executed_on: date, value, left: null, right: null, level: null, extra_values: {}, note: 'nota privada del profe',
        video: { both: null, left: null, right: null }, share: true, from: null,
      };
      const p = await request(a).patch(`/api/training/evals/${id}`).set('Authorization', auth).send({
        goal: { ...base.goal, activity: 'Cargar a mi hija sin dolor' },
        health: { ...base.health, parq_positive: false, chest_pain: false, decision: 'continuar' },
        tasks: [{ ...task, status: 'medida', executed_on: date, value, share: true, note: 'nota privada del profe' }],
        decision: { ...base.decision, focus: 'Fuerza del tronco', reason: 'Es lo que más limita', criterion: 'Sostener 90 s' },
      });
      expect(p.status).toBe(200);
      expect((await request(a).post(`/api/training/evals/${id}/confirm`).set('Authorization', auth).send({})).status).toBe(200);
      return id;
    };
    const e1 = await mkEval(day(40), 45, 'nueva');
    await request(a).post(`/api/training/evals/${e1}/publish`).set('Authorization', auth).send({});
    const e2 = await mkEval(day(3), 70, 'reevaluar');

    // La segunda está confirmada pero sin publicar: el alumno no la ve y no hay mejora.
    let mine = (await get(ana.tok, '/api/me/evals')).body;
    expect(mine.cycles).toHaveLength(1);
    expect(mine.advances).toEqual([]);

    await request(a).post(`/api/training/evals/${e2}/publish`).set('Authorization', auth).send({});
    mine = (await get(ana.tok, '/api/me/evals')).body;
    expect(mine.cycles).toHaveLength(2);
    expect(mine.advances).toEqual([{ name: 'Plancha frontal', unit: 's', side: 'both', from: { value: 45, date: day(40) }, to: { value: 70, date: day(3) }, delta: 25, current: true }]);
    expect(JSON.stringify(mine)).not.toMatch(/nota privada|parq|chest_pain|audit/);

    await request(a).post(`/api/training/evals/${e2}/unpublish`).set('Authorization', auth).send({});
    mine = (await get(ana.tok, '/api/me/evals')).body;
    expect(mine.cycles).toHaveLength(1);
    expect(mine.advances).toEqual([]);
  });
});
