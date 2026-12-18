/**
 * Evaluaciones: «cada alumno, su evaluación». Criterios de aceptación del
 * documento: cerrar con una sola tarea, reevaluar, comparables, registro
 * puntual, perfil por lado, biblioteca y lo que ve el alumno.
 */
import express from 'express';
import request from 'supertest';
import { buildProfile, Evaluation, similarTests, STANDARDS } from '../evals/model';
import { InMemoryEvalRepository } from '../evals/repository';
import { InMemoryTrainingRepository } from '../training/repository';
import { createAuthRouter } from '../api/router-training';
import { createCoachEvalRouter, createStudentEvalRouter } from '../api/router-evals';
import { loadCompiledV3 } from '../api/router-v3';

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
  a.use('/api/me/evals', createStudentEvalRouter(repo, evals));
  const { createTrainingRouter } = await import('../api/router-training');
  a.use('/api/training', createTrainingRouter(repo));
  const auth = `Bearer ${(await request(a).post('/api/login').send({ username: 'profe', password: 'profe-secreto' })).body.token}`;
  const mk = async (name: string) => {
    const r = await request(a).post('/api/training/students').set('Authorization', auth).send({ name });
    const tok = `Bearer ${(await request(a).post('/api/login').send({ username: r.body.student.username, password: r.body.password })).body.token}`;
    return { id: r.body.student.id as string, tok };
  };
  const ana = await mk('Ana');
  const coach = {
    get: (p: string) => request(a).get(`/api/training/evals${p}`).set('Authorization', auth),
    post: (p: string, body: unknown = {}) => request(a).post(`/api/training/evals${p}`).set('Authorization', auth).send(body as object),
    patch: (p: string, body: unknown) => request(a).patch(`/api/training/evals${p}`).set('Authorization', auth).send(body as object),
    put: (p: string, body: unknown) => request(a).put(`/api/training/evals${p}`).set('Authorization', auth).send(body as object),
    del: (p: string) => request(a).delete(`/api/training/evals${p}`).set('Authorization', auth),
  };
  return { a, auth, ana, mk, coach, evals };
}

const task = (over: Record<string, unknown>) => ({ id: `t${Math.random().toString(36).slice(2, 8)}`, pillar: 'fuerza', ...over });
const HEALTH_OK = { parq_positive: false, chest_pain: false, decision: 'continuar' };
const DECISION = { focus: 'Fuerza de piernas a una pierna', reason: 'Le cuesta frenar la bajada del escalón', criterion: 'Baja 10 veces por lado sin apoyarse', review_on: '2027-01-15' };

/** Evaluación mínima confirmada: una sola tarea propia. */
async function stepUp(ctx: Awaited<ReturnType<typeof setup>>, date = '2026-12-01', right = 6, left = 8) {
  const { coach, ana } = ctx;
  const created = await coach.post(`/students/${ana.id}`, { mode: 'nueva', date });
  const id = created.body.evaluation.id as string;
  const lib = await coach.post('/library', { name: 'Subida a un escalón', pillar: 'fuerza', unit: 'reps', sided: true, protocol: 'Escalón de 30 cm, bajada lenta.', conditions: 'Altura del escalón y apoyo de manos.', confirm_new: true });
  const test = lib.body.test;
  await coach.patch(`/${id}`, { goal: { activity: 'Subir escaleras sin agarrarme de la baranda', difficulty: 'Me canso al tercer piso' } });
  await coach.patch(`/${id}`, { health: HEALTH_OK });
  const t = task({ test_id: test.id, name: test.name, unit: 'reps', sided: true, conditions: 'Escalón de 30 cm', right, left, note: 'Se inclina hacia adelante al bajar' });
  await coach.patch(`/${id}`, { question: '¿Empezamos por fuerza a una pierna?', tasks: [t] });
  await coach.patch(`/${id}`, { decision: DECISION });
  return { id, test, taskId: t.id };
}

describe('armar y cerrar una evaluación', () => {
  test('caso «Subida a un escalón»: se cierra con una sola tarea, sin dominadas, movilidad ni prueba aeróbica', async () => {
    const ctx = await setup();
    const { coach, ana } = ctx;
    const { id } = await stepUp(ctx);
    const draft = await coach.get(`/${id}`);
    expect(draft.body.evaluation).toMatchObject({ status: 'borrador', cycle: 1, kind: 'evaluacion' });
    expect(draft.body.missing.confirm).toEqual([]);
    const ok = await coach.post(`/${id}/confirm`);
    expect(ok.status).toBe(200);
    expect(ok.body.evaluation.status).toBe('confirmada');
    // Omitir pilares no genera alertas, puntajes ni estado incompleto.
    const body = JSON.stringify(ok.body);
    expect(body).not.toMatch(/incomplet|puntaje|score|alerta/i);
    expect(ok.body.evaluation.tasks).toHaveLength(1);
    const st = await coach.get(`/students/${ana.id}`);
    expect(st.body.last).toMatchObject({ status: 'confirmada', focus: DECISION.focus, cycle: 1 });
    expect(st.body.profile.items).toHaveLength(1);
  });

  test('se guarda por bloque y un borrador no pide nada', async () => {
    const { coach, ana } = await setup();
    const id = (await coach.post(`/students/${ana.id}`, { mode: 'nueva' })).body.evaluation.id;
    const r = await coach.patch(`/${id}`, { goal: { activity: 'Jugar al tenis sin dolor' } });
    expect(r.status).toBe(200);
    expect(r.body.evaluation.goal.activity).toBe('Jugar al tenis sin dolor');
    expect(r.body.evaluation.tasks).toEqual([]);
    // Volver a pedir una nueva no duplica: sigue con el mismo borrador.
    const again = await coach.post(`/students/${ana.id}`, { mode: 'nueva' });
    expect(again.body).toMatchObject({ resumed: true });
    expect(again.body.evaluation.id).toBe(id);
    // Sin tareas ni decisión no se confirma, y dice qué falta en castellano simple.
    const no = await coach.post(`/${id}/confirm`);
    expect(no.status).toBe(400);
    expect(no.body.missing).toEqual(expect.arrayContaining(['Falta al menos una tarea con un resultado o una observación.', 'Falta el foco principal.']));
  });

  test('se puede cerrar con una observación cualitativa y una decisión justificada', async () => {
    const { coach, ana } = await setup();
    const id = (await coach.post(`/students/${ana.id}`, { mode: 'nueva' })).body.evaluation.id;
    await coach.patch(`/${id}`, { health: HEALTH_OK, decision: DECISION, tasks: [task({ name: 'Charla inicial', pillar: 'autogestion', method: 'entrevista', note: 'Entrena sola dos veces por semana, no sabe cuándo subir la carga.' })] });
    const ok = await coach.post(`/${id}/confirm`);
    expect(ok.status).toBe(200);
    const st = await coach.get(`/students/${ana.id}`);
    // Sólo una nota: va a observaciones por fecha, sin inventar un número.
    expect(st.body.profile.items).toEqual([]);
    expect(st.body.profile.observations[0]).toMatchObject({ name: 'Charla inicial', level: null });
  });

  test('«Sin evaluar» y «No aplica» no equivalen a cero ni alteran el perfil', async () => {
    const { coach, ana } = await setup();
    const id = (await coach.post(`/students/${ana.id}`, { mode: 'nueva' })).body.evaluation.id;
    const r = await coach.patch(`/${id}`, {
      health: HEALTH_OK, decision: DECISION,
      tasks: [
        task({ test_id: 'std:dominadas', name: 'Dominadas', unit: 'reps', status: 'no_aplica', value: 0 }),
        task({ test_id: 'std:flexiones', name: 'Flexiones de brazos', unit: 'reps', status: 'sin_evaluar', value: 12 }),
        task({ test_id: 'std:wall-sit', name: 'Wall sit', unit: 's', value: 0 }),
        task({ test_id: 'std:plancha', name: 'Plancha frontal', unit: 's' }),
      ],
    });
    expect(r.body.evaluation.tasks.map((t: { status: string; value: number | null }) => [t.status, t.value]))
      .toEqual([['no_aplica', null], ['sin_evaluar', null], ['medida', 0], ['pendiente', null]]);
    await coach.post(`/${id}/confirm`);
    const st = await coach.get(`/students/${ana.id}`);
    // El cero medido sí es un resultado; lo no evaluado no aparece. Lo pendiente quedó «sin evaluar».
    expect(st.body.profile.items.map((i: { name: string }) => i.name)).toEqual(['Wall sit']);
    expect((await coach.get(`/${id}`)).body.evaluation.tasks[3].status).toBe('sin_evaluar');
  });
});

describe('salud y seguridad', () => {
  test('el filtro de seguridad se conserva: un «sí» en el cuestionario obliga a postergar y bloquea las pruebas', async () => {
    const { coach, ana } = await setup();
    const id = (await coach.post(`/students/${ana.id}`, { mode: 'nueva' })).body.evaluation.id;
    const lib = await coach.get('/library');
    expect(lib.body.health.available).toBe(true);
    expect(lib.body.health.red_flags.length).toBeGreaterThan(5);
    const h = await coach.patch(`/${id}`, { health: { parq_positive: true, decision: 'continuar' } });
    expect(h.body.evaluation.health_check).toMatchObject({ status: 'BLOCKED', stops: ['Respondió «sí» en el cuestionario de salud'] });
    expect(h.body.evaluation.health.decision).toBe('postergar');
    const t = await coach.patch(`/${id}`, { tasks: [task({ test_id: 'std:dominadas', name: 'Dominadas', unit: 'reps', value: 5 })] });
    expect(t.status).toBe(400);
    expect(t.body.error).toBe('POSTPONED');
    // Sin motivo no se cierra; con motivo queda confirmada como postergada y no se puede publicar.
    expect((await coach.post(`/${id}/confirm`)).status).toBe(400);
    await coach.patch(`/${id}`, { health: { parq_positive: true, decision: 'postergar', reason: 'Derivada al médico por presión alta' } });
    const ok = await coach.post(`/${id}/confirm`);
    expect(ok.status).toBe(200);
    expect((await coach.post(`/${id}/publish`)).status).toBe(400);
    expect((await coach.get(`/students/${ana.id}`)).body.last).toMatchObject({ postponed: true });
  });

  test('dolor moderado: avisa y deja continuar o adaptar a criterio del profe', async () => {
    const { coach, ana } = await setup();
    const id = (await coach.post(`/students/${ana.id}`, { mode: 'nueva' })).body.evaluation.id;
    const h = await coach.patch(`/${id}`, { health: { parq_positive: false, pain: 6, decision: 'adaptar', restrictions: 'Sin impacto' } });
    expect(h.body.evaluation.health_check).toMatchObject({ status: 'FLAGGED', flags: ['Dolor actual de 6 sobre 10 o más'] });
    expect(h.body.evaluation.health.decision).toBe('adaptar');
  });
});

describe('reevaluar y comparar', () => {
  test('01 — se elige qué repetir, cambiar o dejar afuera; condiciones sugeridas, resultado vacío y original intacto', async () => {
    const ctx = await setup();
    const { coach, ana } = ctx;
    const { id } = await stepUp(ctx);
    const first = (await coach.get(`/${id}`)).body.evaluation as Evaluation;
    await coach.patch(`/${id}`, { tasks: [...first.tasks, task({ test_id: 'std:plancha', name: 'Plancha frontal', unit: 's', value: 60 }), task({ test_id: 'std:wall-sit', name: 'Wall sit', unit: 's', value: 45 })] });
    await coach.post(`/${id}/confirm`);
    const before = (await coach.get(`/${id}`)).body.evaluation as Evaluation;
    const [a, b, c] = before.tasks;
    const re = await coach.post(`/students/${ana.id}`, { mode: 'reevaluar', carry: { [a!.id]: 'repetir', [b!.id]: 'cambiar', [c!.id]: 'fuera' } });
    expect(re.status).toBe(201);
    const next = re.body.evaluation as Evaluation;
    expect(next).toMatchObject({ status: 'borrador', cycle: 2, based_on: id });
    expect(next.tasks.map((t) => [t.name, t.from?.mode, t.conditions, t.right, t.left, t.value, t.status])).toEqual([
      ['Subida a un escalón', 'repetir', 'Escalón de 30 cm', null, null, null, 'pendiente'],
      ['Plancha frontal', 'cambiar', '', null, null, null, 'pendiente'],
    ]);
    // Objetivo y prioridades vienen de la anterior; la decisión de salud hay que tomarla de nuevo.
    expect(next.goal.activity).toBe('Subir escaleras sin agarrarme de la baranda');
    expect(next.health.decision).toBeNull();
    expect(next.decision).toMatchObject({ focus: DECISION.focus, reason: '', criterion: '' });
    expect((await coach.get(`/${id}`)).body.evaluation).toEqual(before);
    // La pantalla recibe la toma anterior de cada tarea para tenerla a la vista.
    expect(re.body.previous[next.tasks[0]!.id].task).toMatchObject({ right: 6, left: 8 });
  });

  test('02 — si cambia la asistencia se identifica el cambio y no se calcula mejora entre incompatibles', async () => {
    const { coach, ana } = await setup();
    const run = async (date: string, assistance: string, value: number) => {
      const id = (await coach.post(`/students/${ana.id}`, { mode: 'nueva', date })).body.evaluation.id;
      await coach.patch(`/${id}`, { health: HEALTH_OK, decision: DECISION, tasks: [task({ test_id: 'std:dominadas', name: 'Dominadas', unit: 'reps', assistance, value })] });
      expect((await coach.post(`/${id}/confirm`)).status).toBe(200);
    };
    await run('2026-10-01', 'Banda roja', 6);
    await run('2026-11-01', 'Banda roja', 8);
    await run('2026-12-01', '', 3);
    const items = (await coach.get(`/students/${ana.id}`)).body.profile.items;
    expect(items).toHaveLength(2);
    const [free, band] = items;
    expect(band).toMatchObject({ conditions: 'Banda roja', changed: null });
    expect(band.sides[0]).toMatchObject({ change: 2, pct: 33, latest: { value: 8, date: '2026-11-01' }, previous: { value: 6 } });
    expect(free.conditions).toBeNull();
    expect(free.changed).toContain('asistencia: Banda roja → ninguna');
    expect(free.sides[0]).toMatchObject({ change: null, pct: null, previous: null, latest: { value: 3 } });
    // La referencia del estándar se muestra como dato, sin aprobar ni desaprobar.
    expect(free.reference).toEqual({ value: 10, unit: 'reps' });
    expect(JSON.stringify(items)).not.toMatch(/aprob|desaprob|pass|fail/i);
  });

  test('con carga extra arranca otra serie; una variante adaptada se guarda aparte y sin la referencia del original', async () => {
    const { coach, ana } = await setup();
    const id = (await coach.post(`/students/${ana.id}`, { mode: 'nueva', date: '2026-12-01' })).body.evaluation.id;
    const r = await coach.patch(`/${id}`, {
      health: HEALTH_OK, decision: DECISION,
      tasks: [
        task({ test_id: 'std:flexiones', name: 'Flexiones de brazos', unit: 'reps', method: 'adaptada', conditions: 'Manos sobre un banco', value: 12 }),
        task({ test_id: 'std:dominadas', name: 'Dominadas', unit: 'reps', load_kg: 5, value: 4 }),
      ],
    });
    const adapted = r.body.evaluation.tasks[0];
    expect(adapted.name).toBe('Flexiones de brazos (variante)');
    expect(adapted.test_id).not.toBe('std:flexiones');
    const lib = await coach.get('/library');
    expect(lib.body.mine).toEqual([expect.objectContaining({ name: 'Flexiones de brazos (variante)', variant_of: 'std:flexiones', reference: null, origin: 'propia' })]);
    // Guardar de nuevo no crea otra variante.
    await coach.patch(`/${id}`, { tasks: r.body.evaluation.tasks });
    expect((await coach.get('/library')).body.mine).toHaveLength(1);
    await coach.post(`/${id}/confirm`);
    const items = (await coach.get(`/students/${ana.id}`)).body.profile.items;
    expect(items.find((i: { name: string }) => i.name.includes('variante')).reference).toBeNull();
    expect(items.find((i: { name: string }) => i.name === 'Dominadas').conditions).toBe('5 kg');
  });
});

describe('registro puntual y perfil del alumno', () => {
  test('03 — un registro puntual se confirma con fecha, tarea y resultado; objetivo y prioridades del ciclo se conservan', async () => {
    const ctx = await setup();
    const { coach, ana } = ctx;
    const { id, test } = await stepUp(ctx, '2026-12-01');
    await coach.post(`/${id}/confirm`);
    const p = await coach.post(`/students/${ana.id}`, { mode: 'puntual', date: '2026-12-15' });
    expect(p.body.evaluation).toMatchObject({ kind: 'puntual', cycle: 1 });
    const pid = p.body.evaluation.id;
    expect((await coach.post(`/${pid}/confirm`)).status).toBe(400);
    await coach.patch(`/${pid}`, { tasks: [task({ test_id: test.id, name: test.name, unit: 'reps', sided: true, conditions: 'Escalón de 30 cm', right: 9 })] });
    expect((await coach.post(`/${pid}/confirm`)).status).toBe(200);
    const st = await coach.get(`/students/${ana.id}`);
    expect(st.body.cycle).toBe(1);
    expect(st.body.last).toMatchObject({ id, focus: DECISION.focus });
    expect(st.body.last.decision).toMatchObject(DECISION);
    // Hoy se evaluó sólo la derecha: la izquierda conserva su valor y su fecha.
    const [item] = st.body.profile.items;
    const side = (s: string) => item.sides.find((x: { side: string }) => x.side === s);
    expect(side('R')).toMatchObject({ latest: { value: 9, date: '2026-12-15' }, previous: { value: 6, date: '2026-12-01' }, change: 3 });
    expect(side('L')).toMatchObject({ latest: { value: 8, date: '2026-12-01' }, previous: null, change: null });
    // Un registro puntual no se publica.
    expect((await coach.post(`/${pid}/publish`)).status).toBe(400);
  });

  test('elevación de talón a una pierna: inicial D 12 I 15, control D 15 I 16 → cambio D +3 I +1', async () => {
    const { coach, ana } = await setup();
    const test = (await coach.post('/library', { name: 'Elevación de talón a una pierna', pillar: 'fuerza', unit: 'reps', sided: true })).body.test;
    const run = async (date: string, right: number, left: number, note: string) => {
      const id = (await coach.post(`/students/${ana.id}`, { mode: 'puntual', date })).body.evaluation.id;
      await coach.patch(`/${id}`, { tasks: [task({ test_id: test.id, name: test.name, unit: 'reps', sided: true, right, left, note, video: { right: 'https://youtu.be/abc' } })] });
      await coach.post(`/${id}/confirm`);
      return id;
    };
    const firstId = await run('2026-03-03', 12, 15, 'Inicial');
    await run('2026-03-17', 15, 16, 'Sube más parejo');
    let [item] = (await coach.get(`/students/${ana.id}`)).body.profile.items;
    expect(item.sides.map((s: { side: string; change: number; latest: { value: number } }) => [s.side, s.latest.value, s.change])).toEqual([['R', 15, 3], ['L', 16, 1]]);
    expect(item.note).toBe('Sube más parejo');
    // Corregir recalcula sin duplicar, y deja la versión anterior en el detalle técnico.
    const e = (await coach.get(`/${firstId}`)).body.evaluation as Evaluation;
    const fixed = await coach.patch(`/${firstId}`, { tasks: [{ ...e.tasks[0], right: 13 }], correction: 'Conté mal' });
    expect(fixed.body.evaluation).toMatchObject({ version: 2 });
    expect(fixed.body.evaluation.versions[0].data.tasks[0].right).toBe(12);
    expect(fixed.body.evaluation.audit.map((x: { action: string }) => x.action)).toEqual(['creada', 'confirmada', 'corregida']);
    [item] = (await coach.get(`/students/${ana.id}`)).body.profile.items;
    expect(item.sides[0]).toMatchObject({ side: 'R', change: 2, points: [{ value: 13 }, { value: 15 }] });
    // Se ordena por fecha de ejecución, no por orden de carga.
    const late = (await coach.post(`/students/${ana.id}`, { mode: 'puntual', date: '2026-03-10' })).body.evaluation.id;
    await coach.patch(`/${late}`, { tasks: [task({ test_id: test.id, name: test.name, unit: 'reps', sided: true, right: 14 })] });
    await coach.post(`/${late}/confirm`);
    [item] = (await coach.get(`/students/${ana.id}`)).body.profile.items;
    expect(item.sides[0].points.map((p: { value: number }) => p.value)).toEqual([13, 14, 15]);
    expect(item.sides[0]).toMatchObject({ change: 1 });
  });

  test('borradores y evaluaciones postergadas no alteran el perfil (función pura)', () => {
    const base = { student_id: 's', kind: 'puntual', cycle: 1, created_at: '2026-01-01T00:00:00Z', health: { decision: null }, tasks: [{ id: 't', test_id: 'x', name: 'X', pillar: 'fuerza', unit: 'reps', sided: false, status: 'medida', value: 5, left: null, right: null, level: null, note: '', assistance: '', conditions: '', load_kg: null, executed_on: null, method: 'estandarizada', extra_values: {} }] };
    const mk = (id: string, status: string, date: string, over = {}) => ({ ...base, id, status, date, ...over }) as unknown as Evaluation;
    expect(buildProfile([mk('a', 'borrador', '2026-01-01')]).items).toEqual([]);
    expect(buildProfile([mk('a', 'confirmada', '2026-01-01', { health: { decision: 'postergar' } })]).items).toEqual([]);
    expect(buildProfile([mk('a', 'confirmada', '2026-01-01'), mk('b', 'publicada', '2026-02-01')]).items[0]!.sides[0]!.points).toHaveLength(2);
  });
});

describe('biblioteca', () => {
  test('estándares y mis pruebas; sugiere coincidencias antes de duplicar; sin datos de alumnos', async () => {
    const ctx = await setup();
    const { coach } = ctx;
    const lib = await coach.get('/library');
    expect(lib.body.standards.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['Dominadas', 'Flexiones de brazos', 'Wall sit', 'Plancha frontal', 'Skater squat', 'Peso muerto a una pierna']));
    const ref = (n: string) => lib.body.standards.find((t: { name: string }) => t.name === n).reference;
    expect([ref('Dominadas'), ref('Flexiones de brazos'), ref('Wall sit'), ref('Plancha frontal')]).toEqual([{ value: 10, unit: 'reps' }, { value: 30, unit: 'reps' }, { value: 120, unit: 's' }, { value: 120, unit: 's' }]);
    // Las unilaterales todavía no tienen referencia definida.
    expect([ref('Skater squat'), ref('Peso muerto a una pierna')]).toEqual([null, null]);
    expect(lib.body.pillars.map((p: { id: string }) => p.id)).toEqual(['fuerza', 'movilidad', 'movimiento', 'acondicionamiento', 'autogestion']);
    expect(lib.body.levels.map((l: { label: string }) => l.label)).toEqual(['Con asistencia', 'Con indicaciones', 'Independiente', 'Adaptable ante una variación']);

    const dup = await coach.post('/library', { name: 'dominadas', pillar: 'fuerza', unit: 'reps' });
    expect(dup.status).toBe(409);
    expect(dup.body.similar[0]).toMatchObject({ name: 'Dominadas' });
    expect((await coach.get('/library/similar?name=Wall%20sit%20a%20una%20pierna')).body.similar.map((t: { name: string }) => t.name)).toEqual(['Wall sit']);
    const own = await coach.post('/library', { name: 'Dominadas', pillar: 'fuerza', unit: 'reps', protocol: 'Con pausa arriba', extras: [{ id: 'agarre', label: 'Agarre' }], confirm_new: true });
    expect(own.status).toBe(201);
    // Crear una prueba no la convierte en estándar.
    expect(own.body.test).toMatchObject({ origin: 'propia', reference: null });
    await stepUp(ctx);
    const mine = (await coach.get('/library')).body.mine;
    expect(mine.map((t: { name: string; uses: number }) => [t.name, t.uses])).toEqual([['Dominadas', 0], ['Subida a un escalón', 1]]);
    expect(JSON.stringify(mine)).not.toMatch(/youtu|Se inclina|right|left/);
    // Archivar una prueba no toca lo ya evaluado.
    await coach.del(`/library/${mine[1].id}`);
    expect((await coach.get('/library')).body.mine).toHaveLength(1);
    expect((await coach.get(`/students/${ctx.ana.id}`)).body.evaluations).toHaveLength(1);
    expect(similarTests('ab', STANDARDS)).toEqual([]);
  });
});

describe('lo que ve el alumno', () => {
  test('04 — sólo el resumen publicado: sin salud, notas, motivos privados ni nada sin confirmar', async () => {
    const ctx = await setup();
    const { a, coach, ana, mk } = ctx;
    const { id } = await stepUp(ctx);
    const mine = () => request(a).get('/api/me/evals').set('Authorization', ana.tok);
    expect((await mine()).body.cycles).toEqual([]);
    await coach.patch(`/${id}`, { health: { ...HEALTH_OK, pain: 4, restrictions: 'Rodilla operada en 2020', reason: 'Motivo privado del profe' } });
    await coach.post(`/${id}/confirm`);
    // Confirmada pero sin publicar: el alumno todavía no ve nada.
    expect((await mine()).body.cycles).toEqual([]);
    const pub = await coach.post(`/${id}/publish`);
    expect(pub.body.evaluation.status).toBe('publicada');
    const seen = (await mine()).body.cycles;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({
      id, cycle: 1, date: '2026-12-01', published_at: expect.any(String),
      title: 'Subir escaleras sin agarrarme de la baranda', why: DECISION.reason, practice: DECISION.focus, how: DECISION.criterion, review_on: '2027-01-15',
      results: [],
    });
    expect(JSON.stringify(seen)).not.toMatch(/Rodilla operada|Motivo privado|Se inclina|parq|health|std:|audit|version/);
    // El profe elige si además le muestra un resultado: van los números, nunca la nota.
    const e = (await coach.get(`/${id}`)).body.evaluation as Evaluation;
    await coach.patch(`/${id}`, { tasks: [{ ...e.tasks[0], share: true }], summary: { title: 'Subir escaleras tranquila', why: 'Para llegar al tercer piso sin frenar', practice: 'Fuerza a una pierna', how: '10 bajadas por lado sin apoyarte', review_on: '2027-01-15' } });
    const again = (await mine()).body.cycles[0];
    expect(again.title).toBe('Subir escaleras tranquila');
    expect(again.results).toEqual([{ name: 'Subida a un escalón', date: '2026-12-01', text: 'Derecha 6 reps · Izquierda 8 reps' }]);
    // Otro alumno no ve nada, y un alumno no entra a las rutas del profe.
    const bruno = await mk('Bruno');
    expect((await request(a).get('/api/me/evals').set('Authorization', bruno.tok)).body.cycles).toEqual([]);
    expect((await request(a).get(`/api/training/evals/students/${ana.id}`).set('Authorization', ana.tok)).status).toBe(401);
    expect((await request(a).get(`/api/training/evals/${id}`).set('Authorization', ana.tok)).status).toBe(401);
    expect((await request(a).patch(`/api/training/evals/${id}`).set('Authorization', ana.tok).send({ goal: { activity: 'x' } })).status).toBe(401);
    // Despublicar la saca de su vista.
    await coach.post(`/${id}/unpublish`);
    expect((await mine()).body.cycles).toEqual([]);
  });

  test('desde Más: la última evaluación de cada alumno y si tiene un borrador; lo confirmado no se borra', async () => {
    const ctx = await setup();
    const { coach, ana, mk } = ctx;
    await mk('Bruno');
    const { id } = await stepUp(ctx);
    let ov = (await coach.get('/overview')).body.students;
    expect(ov.map((s: { name: string; last: unknown; draft: { id: string } | null }) => [s.name, s.last, s.draft?.id])).toEqual([['Ana', null, id], ['Bruno', null, undefined]]);
    await coach.post(`/${id}/confirm`);
    ov = (await coach.get('/overview')).body.students;
    expect(ov[0].last).toMatchObject({ id, status: 'confirmada', focus: DECISION.focus, date: '2026-12-01' });
    expect((await coach.del(`/${id}`)).status).toBe(400);
    const draft = (await coach.post(`/students/${ana.id}`, { mode: 'nueva' })).body.evaluation.id;
    expect((await coach.del(`/${draft}`)).status).toBe(200);
    expect((await ctx.evals.dump()).evaluations).toHaveLength(1);
  });
});
