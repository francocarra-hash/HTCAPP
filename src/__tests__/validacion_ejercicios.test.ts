/**
 * Validación progresiva de la clasificación de ejercicios: pendientes de una rutina, confirmación
 * del profe, validación permanente, sugerencias que aprenden de las variantes y recálculo global
 * de la carga sin tocar los registros de entrenamiento.
 */
import express from 'express';
import request from 'supertest';
import { InMemoryTrainingRepository } from '../training/repository';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from '../api/router-training';
import { isIncomplete, MUSCLES, PATTERNS, resolveClass, SECONDARY_FACTOR } from '../training/classify';
import { buildLibrary } from '../training/library';
import { CAPACITIES } from '../training/capacities';

const meta = (key: string, name: string, extra: Record<string, unknown> = {}) => ({
  key, name, capacity: null, description: null, video_url: null, easier_key: null, custom: false, updated_at: '2026-01-01T00:00:00Z', ...extra,
});

describe('clasificación: lo validado manda', () => {
  test('la estructura no cambia: 10 patrones, 16 músculos, 7 capacidades, secundario = media serie', () => {
    expect(PATTERNS).toHaveLength(10);
    expect(MUSCLES).toHaveLength(16);
    expect(CAPACITIES).toHaveLength(7);
    expect(SECONDARY_FACTOR).toBe(0.5);
  });

  test('pendiente: lo guardado y, donde falta, lo sugerido por el nombre', () => {
    const c = resolveClass('Goblet squat', null);
    expect(c).toMatchObject({ capacity: 'fuerza', pattern: 'dominante_rodilla', validated: false, hint_from: null });
    expect(c.auto).toMatchObject({ capacity: true, pattern: true, muscles: true });
    expect(c.muscles!.main).toContain('cuadriceps');
  });

  test('validado: rige exactamente lo guardado; ninguna sugerencia lo completa ni lo pisa', () => {
    const c = resolveClass('Goblet squat', { capacity: 'movilidad', pattern: null, muscles: null, validated_at: '2026-12-01T10:00:00Z' });
    expect(c).toMatchObject({ capacity: 'movilidad', pattern: null, muscles: null, laterality: null, validated: true });
    expect(c.auto).toEqual({ capacity: false, pattern: false, laterality: false, muscles: false });
    // Ni siquiera una variante validada del mismo ejercicio la cambia.
    const hint = { from: 'Otro', capacity: 'fuerza' as const, pattern: 'empuje_vertical', muscles: { main: ['deltoides'], secondary: [] } };
    expect(resolveClass('Goblet squat', { capacity: 'movilidad', validated_at: '2026-12-01T10:00:00Z' }, hint)).toMatchObject({ capacity: 'movilidad', pattern: null, muscles: null });
  });

  test('clasificación incompleta: sin capacidad, o fuerza sin patrón o sin músculo principal', () => {
    const base = { laterality: null, contacts_per_rep: null, applies: true };
    expect(isIncomplete({ ...base, capacity: null, pattern: null, muscles: null })).toBe(true);
    expect(isIncomplete({ ...base, capacity: 'fuerza', pattern: null, muscles: { main: ['gluteos'], secondary: [] } })).toBe(true);
    // Validado sin patrón: fue decisión del profe (un curl de bíceps no tiene patrón de la lista).
    expect(isIncomplete({ ...base, capacity: 'fuerza', pattern: null, muscles: { main: ['biceps'], secondary: [] } }, true)).toBe(false);
    expect(isIncomplete({ ...base, capacity: 'fuerza', pattern: null, muscles: null }, true)).toBe(true);
    expect(isIncomplete({ ...base, capacity: 'fuerza', pattern: 'dominante_cadera', muscles: { main: [], secondary: ['gluteos'] } })).toBe(true);
    expect(isIncomplete({ ...base, capacity: 'fuerza', pattern: 'dominante_cadera', muscles: { main: ['gluteos'], secondary: [] } })).toBe(false);
    // Movilidad, estabilidad, etc. no llevan patrón ni músculos: con la capacidad alcanza.
    expect(isIncomplete({ ...base, capacity: 'potencia', pattern: null, muscles: null })).toBe(false);
    expect(isIncomplete({ ...base, capacity: 'movilidad', pattern: null, muscles: null })).toBe(false);
    // Lo que no aplica a la carga no tiene nada que completar.
    expect(isIncomplete({ ...base, applies: false, capacity: null, pattern: null, muscles: null })).toBe(false);
  });

  test('una variante sin validar toma patrón y músculos del ejercicio que el profe ya validó', () => {
    const validated = meta('push up', 'Push up', {
      capacity: 'fuerza', pattern: 'empuje_horizontal', laterality: 'bilateral',
      muscles: { main: ['pectorales'], secondary: ['triceps', 'abdominales'] }, contacts_per_rep: 2, validated_at: '2026-12-01T10:00:00Z',
    });
    const lib = buildLibrary([validated]);
    const v = lib.resolve('inclinado push up', 'Push up inclinado');
    expect(v).toMatchObject({ validated: false, hint_from: 'Push up', pattern: 'empuje_horizontal', muscles: { main: ['pectorales'], secondary: ['triceps', 'abdominales'] } });
    // Sigue siendo una sugerencia: queda pendiente hasta que el profe la confirme.
    expect(v.auto).toMatchObject({ pattern: true, muscles: true });
    // Lo que cambia entre variantes no se hereda: por lado y contactos.
    expect(lib.resolve('push sa up', 'Push up SA')).toMatchObject({ laterality: 'unilateral', contacts_per_rep: null });
    // Otro ejercicio no toma nada.
    expect(lib.resolve('goblet squat', 'Goblet squat')).toMatchObject({ hint_from: null, pattern: 'dominante_rodilla' });
    // Y el validado no se toca a sí mismo.
    expect(lib.resolve('push up', 'Push up')).toMatchObject({ validated: true, hint_from: null });
  });

  test('el mismo ejercicio escrito con algo más hereda la validación: no se vuelve a pedir', () => {
    const lib = buildLibrary([meta('horse stance', 'Horse Stance', {
      capacity: 'fuerza', pattern: 'antirrotacion', muscles: { main: ['oblicuos'], secondary: [] }, validated_at: '2026-12-01T10:00:00Z',
    })]);
    // «Horse Stance 1:45s» quedó agrupado con otra clave, pero es el mismo ejercicio.
    expect(lib.resolve('horse s stance', 'Horse Stance')).toMatchObject({ validated: true, validated_at: '2026-12-01T10:00:00Z', pattern: 'antirrotacion', hint_from: null });
    // Otro nombre no hereda la validación: a lo sumo, la sugerencia.
    expect(lib.resolve('horse maza stance', 'Horse Stance maza')).toMatchObject({ validated: false });
  });

  test('lo guardado a mano en un pendiente vale más que la pista de la variante', () => {
    const lib = buildLibrary([
      meta('push up', 'Push up', { capacity: 'fuerza', pattern: 'empuje_horizontal', muscles: { main: ['pectorales'], secondary: [] }, validated_at: '2026-12-01T10:00:00Z' }),
      meta('declinado push up', 'Push up declinado', { pattern: 'empuje_vertical' }),
    ]);
    expect(lib.resolve('declinado push up', 'Push up declinado')).toMatchObject({ pattern: 'empuje_vertical', muscles: { main: ['pectorales'], secondary: [] }, hint_from: 'Push up' });
  });
});

describe('API — revisión al guardar una rutina y validación permanente', () => {
  const OLD = process.env.HTC_AUTH_PASSWORD;
  beforeAll(() => { process.env.HTC_AUTH_PASSWORD = 'profe-secreto'; });
  afterAll(() => {
    if (OLD === undefined) delete process.env.HTC_AUTH_PASSWORD;
    else process.env.HTC_AUTH_PASSWORD = OLD;
  });

  type Item = [string, string, string];
  const routineOf = (items: Item[]) => ({ blocks: [{ id: 'b0', kind: 'list', title: 'Bloque', rounds: null, groups: items.map(([iid, name, dose], i) => ({ id: `g${i}`, items: [{ id: iid, name, dose }] })) }] });

  async function setup() {
    const repo = new InMemoryTrainingRepository();
    const a = express();
    a.use(express.json({ limit: '1mb' }));
    a.use('/api', createAuthRouter(repo));
    a.use('/api/training', createTrainingRouter(repo));
    a.use('/api/me', createStudentRouter(repo));
    const auth = `Bearer ${(await request(a).post('/api/login').send({ username: 'profe', password: 'profe-secreto' })).body.token}`;
    const mk = async (name: string) => {
      const r = await request(a).post('/api/training/students').set('Authorization', auth).send({ name });
      const tok = `Bearer ${(await request(a).post('/api/login').send({ username: r.body.student.username, password: r.body.password })).body.token}`;
      return { id: r.body.student.id as string, tok };
    };
    const ana = await mk('Ana');
    const bea = await mk('Bea');
    const today = (await request(a).get(`/api/training/students/${ana.id}/load`).set('Authorization', auth)).body.load.today as string;
    const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
    const add = async (ids: string[], date: string, items: Item[], status: 'done' | 'planned' = 'done') =>
      (await request(a).post('/api/training/sessions/routine').set('Authorization', auth).send({ date, status, participant_ids: ids, routine: routineOf(items) })).body.session.id as string;
    const post = (path: string, body: unknown) => request(a).post(`/api/training${path}`).set('Authorization', auth).send(body as object);
    const get = (path: string) => request(a).get(`/api/training${path}`).set('Authorization', auth);
    const review = async (items: Item[]) => (await post('/exercises/review', { routine: routineOf(items) })).body;
    const fuerza = async (id: string) => (await get(`/students/${id}/load?period=28d`)).body.load.capacities.find((c: { id: string }) => c.id === 'fuerza');
    return { repo, a, auth, ana, bea, day, add, post, get, review, fuerza };
  }

  const ITEMS: Item[] = [['i1', 'Goblet squat', '3x8 20kg'], ['i2', 'Movimiento de Nico', '2x10']];

  test('todo arranca pendiente, con la clasificación actual como punto de partida', async () => {
    const { ana, day, add, get, review } = await setup();
    await add([ana.id], day(3), ITEMS);
    const lib = (await get('/exercises')).body;
    expect(lib.validation).toMatchObject({ total: 2, validated: 0, pending: 2, incomplete: 1, uses_total: 2, uses_validated: 0 });
    const goblet = lib.exercises.find((e: { name: string }) => e.name === 'Goblet squat');
    expect(goblet).toMatchObject({ validated: false, validated_at: null, incomplete: false, capacity: 'fuerza', capacity_source: 'auto', pattern: 'dominante_rodilla', pattern_source: 'auto' });
    expect(lib.exercises.find((e: { name: string }) => e.name === 'Movimiento de Nico')).toMatchObject({ validated: false, incomplete: true, capacity: null });

    const r = await review(ITEMS);
    expect(r.total).toBe(2);
    expect(r.pending.map((p: { name: string }) => p.name)).toEqual(['Goblet squat', 'Movimiento de Nico']);
    expect(r.pending[0]).toMatchObject({ capacity: 'fuerza', pattern: 'dominante_rodilla', muscles_source: 'auto' });
    // Los selectores salen sólo de las categorías de la plataforma.
    expect(r.patterns.map((p: { id: string }) => p.id)).toEqual(PATTERNS.map((p) => p.id));
    expect(r.muscles.map((m: { id: string }) => m.id)).toEqual(MUSCLES.map((m) => m.id));
    expect(r.capacities.map((c: { id: string }) => c.id)).toEqual(CAPACITIES.map((c) => c.id));
  });

  test('confirmar valida para siempre, actualiza a todos los alumnos y recalcula lo ya hecho sin tocar registros', async () => {
    const { a, repo, ana, bea, day, add, post, get, review, fuerza } = await setup();
    const s1 = await add([ana.id], day(10), ITEMS);
    await add([bea.id], day(2), ITEMS);
    // Ana anotó lo que hizo: ese registro es intocable.
    await request(a).put(`/api/me/sessions/${s1}/record`).set('Authorization', ana.tok)
      .send({ executions: [{ item_id: 'i1', tracking: 'dinamica', sets: [{ n: 1, reps: 8, load: 22 }, { n: 2, reps: 8, load: 22 }, { n: 3, reps: 7, load: 22 }] }] });
    // Lo guardado tal cual: rutinas, registros de ejecución, respuestas y rutinas completadas.
    const snapshot = async () => JSON.stringify([
      await repo.listSessions(), await repo.listExecutions({}), await repo.listResponses({}), await repo.listCompletions({}),
    ]);
    expect((await repo.listExecutions({})).length).toBeGreaterThan(0);
    const before = await snapshot();
    const f0 = await fuerza(ana.id);
    expect(f0.patterns.map((p: { id: string }) => p.id)).toEqual(['dominante_rodilla']);

    // El profe corrige y confirma las dos.
    const v = await post('/exercises/validate', { items: [
      { key: 'goblet squat', name: 'Goblet squat', capacity: 'fuerza', pattern: 'dominante_cadera', muscles: { main: ['gluteos'], secondary: ['isquiotibiales'] } },
      { key: (await review(ITEMS)).pending[1].key, name: 'Movimiento de Nico', capacity: 'fuerza', pattern: 'traccion_horizontal', muscles: { main: ['dorsales'], secondary: [] } },
    ] });
    expect(v.status).toBe(200);
    expect(v.body.validated).toBe(2);

    // Los registros originales y las rutinas quedaron idénticos.
    expect(await snapshot()).toBe(before);

    // La carga de las dos alumnas (también la sesión de hace 10 días) se recalculó con la corrección.
    for (const id of [ana.id, bea.id]) {
      const f = await fuerza(id);
      const pat = Object.fromEntries(f.patterns.map((p: { id: string; done: number }) => [p.id, p.done]));
      expect(pat).toEqual({ dominante_cadera: 3, traccion_horizontal: 2 });
      const mus = Object.fromEntries(f.muscles.map((m: { id: string; direct: number; estimated: number }) => [m.id, [m.direct, m.estimated]]));
      // [series directas, total estimado]. Principal: 1 serie por serie. Secundario: media.
      expect(mus.gluteos).toEqual([3, 3]);
      expect(mus.isquiotibiales).toEqual([0, 1.5]);
      expect(mus.dorsales).toEqual([2, 2]);
      expect(mus.cuadriceps).toBeUndefined();
      // Ya no hay músculos «sugeridos»: todo está confirmado.
      expect(f.muscles_suggested).toBe(0);
    }

    // No se vuelve a pedir: la misma rutina ya no tiene pendientes.
    expect((await review(ITEMS)).pending).toEqual([]);
    const lib = (await get('/exercises')).body;
    expect(lib.validation).toMatchObject({ total: 2, validated: 2, pending: 0, incomplete: 0, uses_total: 4, uses_validated: 4 });
    expect(lib.exercises.every((e: { validated: boolean; validated_at: string | null; pattern_source: string }) => e.validated && e.validated_at && e.pattern_source === 'coach')).toBe(true);
    // No se duplicó ningún ejercicio.
    expect(new Set(lib.exercises.map((e: { key: string }) => e.key)).size).toBe(2);
  });

  test('una clasificación validada no la pisa ninguna sugerencia, y se puede modificar desde la biblioteca', async () => {
    const { ana, day, add, post, get, review, fuerza, a, auth } = await setup();
    await add([ana.id], day(1), [['i1', 'Goblet squat', '3x8 20kg']]);
    // El profe decide que para él es movilidad, sin patrón ni músculos.
    await post('/exercises/validate', { items: [{ key: 'goblet squat', name: 'Goblet squat', capacity: 'movilidad', pattern: null, muscles: null }] });
    const e = (await get('/exercises')).body.exercises[0];
    expect(e).toMatchObject({ validated: true, capacity: 'movilidad', pattern: null, muscles: null, incomplete: false });
    expect(await fuerza(ana.id)).toBeUndefined();

    // Modificarla desde la biblioteca la mantiene validada (misma fecha) y recalcula.
    const put = await request(a).put('/api/training/exercises/goblet%20squat').set('Authorization', auth)
      .send({ name: 'Goblet squat', capacity: 'fuerza', pattern: 'dominante_rodilla', muscles: { main: ['cuadriceps'], secondary: ['gluteos'] }, scope: 'siempre' });
    expect(put.status).toBe(200);
    const e2 = (await get('/exercises')).body.exercises[0];
    expect(e2).toMatchObject({ validated: true, validated_at: e.validated_at, capacity: 'fuerza', pattern: 'dominante_rodilla' });
    expect((await fuerza(ana.id)).patterns[0]).toMatchObject({ id: 'dominante_rodilla', done: 3 });
    expect((await review([['i1', 'Goblet squat', '3x8']])).pending).toEqual([]);
  });

  test('guardar desde la biblioteca sin validar deja el ejercicio pendiente; «Guardar y validar» lo valida', async () => {
    const { get, review, a, auth } = await setup();
    const put = (body: object) => request(a).put('/api/training/exercises/goblet%20squat').set('Authorization', auth).send({ name: 'Goblet squat', ...body });
    await put({ video_url: 'https://youtu.be/abc123' });
    expect((await get('/exercises')).body.exercises[0]).toMatchObject({ validated: false, pattern_source: 'auto' });
    expect((await review([['i1', 'Goblet squat', '3x8']])).pending).toHaveLength(1);
    await put({ capacity: 'fuerza', pattern: 'dominante_rodilla', muscles: { main: ['cuadriceps'], secondary: [] }, validate: true });
    expect((await get('/exercises')).body.exercises[0]).toMatchObject({ validated: true, video_url: 'https://youtu.be/abc123' });
    expect((await review([['i1', 'Goblet squat', '3x8']])).pending).toEqual([]);
  });

  test('lo validado mejora la sugerencia de sus variantes, que igual quedan pendientes', async () => {
    const { post, review } = await setup();
    await post('/exercises/validate', { items: [{ key: 'goblet squat', name: 'Goblet squat', capacity: 'fuerza', pattern: 'dominante_cadera', muscles: { main: ['gluteos'], secondary: ['aductores'] } }] });
    const r = await review([['i1', 'Goblet squat', '3x8'], ['i2', 'Goblet squat con banda', '3x8'], ['i3', 'Remo', '3x8']]);
    expect(r.total).toBe(3);
    expect(r.pending.map((p: { name: string }) => p.name)).toEqual(['Goblet squat con banda', 'Remo']);
    expect(r.pending[0]).toMatchObject({ hint_from: 'Goblet squat', pattern: 'dominante_cadera', muscles: { main: ['gluteos'], secondary: ['aductores'] }, pattern_source: 'auto' });
    expect(r.pending[1].hint_from).toBeNull();
  });

  test('sólo categorías de la plataforma, y un músculo no puede ser principal y secundario a la vez', async () => {
    const { post, get, a, auth } = await setup();
    const item = { key: 'goblet squat', name: 'Goblet squat', capacity: 'fuerza', pattern: 'dominante_rodilla', muscles: { main: ['cuadriceps'], secondary: [] as string[] } };
    expect((await post('/exercises/validate', { items: [{ ...item, pattern: 'patron_inventado' }] })).status).toBe(400);
    expect((await post('/exercises/validate', { items: [{ ...item, muscles: { main: ['musculo_inventado'], secondary: [] } }] })).status).toBe(400);
    expect((await post('/exercises/validate', { items: [{ ...item, capacity: 'capacidad_inventada' }] })).status).toBe(400);
    expect((await post('/exercises/validate', { items: [{ ...item, muscles: { main: ['cuadriceps'], secondary: ['cuadriceps'] } }] })).status).toBe(400);
    // Tampoco desde la biblioteca.
    const put = await request(a).put('/api/training/exercises/goblet%20squat').set('Authorization', auth)
      .send({ name: 'Goblet squat', muscles: { main: ['gluteos'], secondary: ['gluteos'] } });
    expect(put.status).toBe(400);
    // Nada quedó guardado.
    expect((await get('/exercises')).body.exercises).toEqual([]);
  });

  test('confirmar desde la revisión corrige también lo anterior: no queda ninguna versión «hasta tal día»', async () => {
    const { repo, post, a, auth } = await setup();
    const put = (body: object) => request(a).put('/api/training/exercises/goblet%20squat').set('Authorization', auth).send({ name: 'Goblet squat', ...body });
    await put({ capacity: 'fuerza', pattern: 'dominante_rodilla' });
    await put({ capacity: 'fuerza', pattern: 'dominante_cadera', scope: 'desde_hoy' });
    expect(await repo.listExerciseHistory()).toHaveLength(1);
    await post('/exercises/validate', { items: [{ key: 'goblet squat', name: 'Goblet squat', capacity: 'fuerza', pattern: 'dominante_cadera', muscles: { main: ['gluteos'], secondary: [] } }] });
    expect(await repo.listExerciseHistory()).toEqual([]);
  });

  test('si toda la rutina está validada o no aplica, no hay nada que revisar', async () => {
    const { post, review, a, auth } = await setup();
    await post('/exercises/validate', { items: [{ key: 'goblet squat', name: 'Goblet squat', capacity: 'fuerza', pattern: 'dominante_rodilla', muscles: { main: ['cuadriceps'], secondary: [] } }] });
    // «No aplica a la carga» (una nota, una pausa): tampoco se pide.
    await request(a).put('/api/training/exercises/agua%20tomar').set('Authorization', auth).send({ name: 'Tomar agua', applies: false });
    const r = await review([['i1', 'Goblet squat', '3x8'], ['i2', 'Tomar agua', '']]);
    expect(r.pending).toEqual([]);
    expect(r.total).toBe(2);
  });

  test('el alumno no puede revisar ni validar', async () => {
    const { a, ana } = await setup();
    const r = await request(a).post('/api/training/exercises/validate').set('Authorization', ana.tok)
      .send({ items: [{ key: 'goblet squat', name: 'Goblet squat', capacity: 'fuerza', pattern: null, muscles: null }] });
    expect([401, 403]).toContain(r.status);
  });
});
