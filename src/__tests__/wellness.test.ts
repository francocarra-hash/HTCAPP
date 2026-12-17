/**
 * Wellness (PRD v1.0 §12, criterios de aceptación): registro de los cuatro tipos,
 * adherencia y cobertura, cuota flexible, versiones, privacidad y el circuito
 * reflexión → devolución → propuesta.
 */
import express from 'express';
import request from 'supertest';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from '../api/router-training';
import { createCoachWellnessRouter, createStudentWellnessRouter } from '../api/router-wellness';
import { InMemoryTrainingRepository } from '../training/repository';
import { localNow } from '../training/schedule';
import { addDays, isStable, resolveLog, suggest, weekdayMon, weekStart, weekSummary, WeekSummary } from '../wellness/metrics';
import { Habit, HabitLog, HabitVersion } from '../wellness/model';
import { InMemoryWellnessRepository } from '../wellness/repository';

const OLD = process.env.HTC_AUTH_PASSWORD;
beforeAll(() => { process.env.HTC_AUTH_PASSWORD = 'profe-secreto'; });
afterAll(() => {
  if (OLD === undefined) delete process.env.HTC_AUTH_PASSWORD;
  else process.env.HTC_AUTH_PASSWORD = OLD;
});

const TODAY = localNow().date;
const WEEK = weekStart(TODAY);
const EVERY = [0, 1, 2, 3, 4, 5, 6];

// ── cuentas (sin servidor) ──────────────────────────────────────────────────

const version = (over: Partial<HabitVersion> = {}): HabitVersion => ({
  n: 1, from: '2026-01-05', kind: 'binary', target: null, unit: null, schedule: 'days', days: [0, 1, 2, 3, 4], quota: null,
  action: null, cue: null, minimum: null, if_then: null, environment: null, ...over,
});
const habit = (over: Partial<Habit> = {}, v: Partial<HabitVersion> = {}): Habit => ({
  id: 'h1', student_id: 's1', created_by: 'student', status: 'active', shared: false, dimension: 'movimiento', name: 'Caminar', purpose: null,
  template_id: null, start_on: '2026-01-05', end_on: null, pauses: [], review_on: null, versions: [version(v)], created_at: '', updated_at: '', ...over,
});
const logs = (...list: Array<[string, HabitLog['state'], number?]>): Map<string, HabitLog> =>
  new Map(list.map(([date, state, value]) => [date, { habit_id: 'h1', date, version: 1, value: value ?? null, state, minimum: false, updated_at: '' }]));
// Semana de referencia: lunes 2026-03-02 … domingo 2026-03-08.
const MON = '2026-03-02';
const day = (i: number) => addDays(MON, i);

describe('adherencia y cobertura (días fijos)', () => {
  test('el ejemplo del PRD: 3 completos, 1 parcial y 1 sin dato de 5 → 60 % confirmado, 80 % de cobertura', () => {
    const w = weekSummary(habit(), logs([day(0), 'done'], [day(1), 'done'], [day(2), 'partial'], [day(3), 'done']), MON, '2026-03-10');
    expect(w).toMatchObject({ scheduled: 5, done: 3, partial: 1, missed: 0, no_data: 1, adherence: 60, coverage: 80, closed: true, full: true });
  });

  test('un día sin registro es «sin dato», no «no realizado»', () => {
    const w = weekSummary(habit(), logs([day(0), 'done']), MON, '2026-03-10');
    expect(w).toMatchObject({ missed: 0, no_data: 4 });
    expect(w.days.map((d) => d.status)).toEqual(['done', 'pending', 'pending', 'pending', 'pending', 'off', 'off']);
  });

  test('los días que todavía no llegaron no cuentan como oportunidad', () => {
    const w = weekSummary(habit(), logs([day(0), 'done'], [day(1), 'missed']), MON, day(2));
    expect(w).toMatchObject({ scheduled: 3, done: 1, missed: 1, no_data: 1, adherence: 33, coverage: 67, closed: false });
    expect(w.days[3]!.status).toBe('future');
  });

  test('un registro en un día no programado se muestra aparte y no entra en la adherencia', () => {
    const w = weekSummary(habit(), logs([day(0), 'done'], [day(5), 'done']), MON, '2026-03-10');
    expect(w).toMatchObject({ scheduled: 5, done: 1, extra: 1, adherence: 20 });
    expect(w.days[5]).toMatchObject({ status: 'done', extra: true });
  });

  test('la pausa saca oportunidades y la semana deja de ser «completa»', () => {
    const h = habit({ pauses: [{ from: day(2), to: day(3) }] });
    const w = weekSummary(h, logs([day(0), 'done'], [day(1), 'done'], [day(4), 'done']), MON, '2026-03-10');
    expect(w).toMatchObject({ scheduled: 3, done: 3, adherence: 100, full: false });
  });

  test('antes de la fecha de inicio y después de integrarlo no hay oportunidades', () => {
    const h = habit({ start_on: day(2), end_on: day(3), status: 'integrated' }, { from: day(2) });
    expect(weekSummary(h, logs(), MON, '2026-03-10')).toMatchObject({ scheduled: 2, no_data: 2 });
  });

  test('cambiar los días rige desde la fecha de la versión nueva', () => {
    const h = habit({ versions: [version({ days: [0, 2] }), version({ n: 2, from: day(3), days: [3, 4, 5] })] });
    const w = weekSummary(h, logs(), MON, '2026-03-10');
    expect(w.days.map((d) => d.status)).toEqual(['pending', 'off', 'pending', 'pending', 'pending', 'pending', 'off']);
  });
});

describe('cuota semanal flexible', () => {
  const weekly = (v: Partial<HabitVersion> = {}) => habit({}, { schedule: 'weekly', days: [], quota: 5, kind: 'duration', target: 20, unit: 'min', ...v });

  test('avance acumulado sin inventar días obligatorios', () => {
    const w = weekSummary(weekly(), logs([day(0), 'done', 20], [day(2), 'done', 25], [day(3), 'partial', 10]), MON, day(4));
    expect(w).toMatchObject({ goal: 5, units: 2, adherence: 40, coverage: null, scheduled: 0, no_data: 0, partial: 1, excess: 0 });
    expect(w.days.filter((d) => d.status === 'pending')).toHaveLength(0);
    expect(w.days[1]!.status).toBe('open');
  });

  test('el indicador se limita a 100 % y el exceso va aparte', () => {
    const all = EVERY.slice(0, 6).map((i) => [day(i), 'done', 20] as [string, 'done', number]);
    expect(weekSummary(weekly(), logs(...all), MON, '2026-03-10')).toMatchObject({ units: 6, adherence: 100, excess: 1 });
  });

  test('frecuencia semanal: suma los eventos de la semana', () => {
    const h = weekly({ kind: 'frequency', target: 4, unit: 'veces', quota: null });
    expect(weekSummary(h, logs([day(0), 'done', 1], [day(3), 'done', 2]), MON, '2026-03-10')).toMatchObject({ goal: 4, units: 3, adherence: 75 });
  });
});

describe('registro de un día según el tipo', () => {
  test('binario: sí, no o versión mínima', () => {
    expect(resolveLog(version(), { state: 'done' })).toEqual({ value: null, state: 'done', minimum: false });
    expect(resolveLog(version(), { state: 'missed' })).toEqual({ value: null, state: 'missed', minimum: false });
    expect(resolveLog(version(), { minimum: true })).toEqual({ value: null, state: 'partial', minimum: true });
  });

  test('duración: completo si alcanza la meta, parcial si no; la versión mínima no equivale a la meta', () => {
    const v = version({ kind: 'duration', target: 20, unit: 'min' });
    expect(resolveLog(v, { value: 20 }).state).toBe('done');
    expect(resolveLog(v, { value: 12 })).toEqual({ value: 12, state: 'partial', minimum: false });
    expect(resolveLog(v, { value: 5, minimum: true })).toEqual({ value: 5, state: 'partial', minimum: true });
    expect(resolveLog(v, { state: 'done' }).value).toBe(20);
  });

  test('cantidad admite decimales; frecuencia suma de a uno', () => {
    expect(resolveLog(version({ kind: 'quantity', target: 2, unit: 'litros' }), { value: 1.5 })).toMatchObject({ value: 1.5, state: 'partial' });
    const f = version({ kind: 'frequency', target: 3, unit: 'veces' });
    const one = resolveLog(f, { add: 1 });
    expect(one).toMatchObject({ value: 1, state: 'partial' });
    const prev = { habit_id: 'h1', date: day(0), version: 1, ...one, updated_at: '' };
    expect(resolveLog(f, { add: 2 }, prev)).toMatchObject({ value: 3, state: 'done' });
    expect(() => resolveLog(f, { value: 1.5 })).toThrow();
  });
});

describe('reglas de decisión (sugerencias, nunca cambios automáticos)', () => {
  const w = (over: Partial<WeekSummary>): WeekSummary => ({
    week: MON, closed: true, full: true, schedule: 'days', days: [], scheduled: 5, done: 0, partial: 0, missed: 0, no_data: 0,
    adherence: 0, coverage: 100, goal: null, units: null, excess: 0, extra: 0, ...over,
  });
  const codes = (...a: Parameters<typeof suggest>) => suggest(...a).map((s) => s.code);

  test('cobertura baja: se pregunta por el registro y no se habla de adherencia', () => {
    expect(codes(w({ adherence: 20, coverage: 40 }), undefined, false)).toEqual(['registro']);
  });
  test('los tramos de adherencia', () => {
    expect(codes(w({ adherence: 40 }), undefined, false)).toEqual(['barreras']);
    expect(codes(w({ adherence: 60 }), undefined, false)).toEqual(['ajustar']);
    expect(codes(w({ adherence: 80 }), { difficulty: 4, utility: 5 }, false)).toEqual(['mantener']);
    expect(codes(w({ adherence: 90 }), { difficulty: 2, utility: 5 }, false)).toEqual(['mantener_progresion']);
  });
  test('utilidad baja pide revisar el propósito aunque cumpla; sin respuesta es «desconocido»', () => {
    expect(codes(w({ adherence: 100 }), { difficulty: 3, utility: 2 }, false)).toEqual(['proposito', 'mantener']);
    expect(codes(w({ adherence: 100 }), { difficulty: null, utility: null }, false)).toEqual(['mantener']);
  });
  test('conducta estable: cuatro semanas cerradas y completas con 80 % o más', () => {
    const good = [1, 2, 3, 4].map(() => w({ adherence: 85 }));
    expect(isStable(good)).toBe(true);
    expect(isStable(good.slice(1))).toBe(false);
    expect(isStable([...good.slice(0, 3), w({ adherence: 70 })])).toBe(false);
    expect(isStable([...good, w({ closed: false, adherence: 0 })])).toBe(true);
    expect(codes(w({ adherence: 100 }), undefined, true)).toEqual(['integrar']);
  });
  test('una semana abierta no genera sugerencias', () => {
    expect(suggest(w({ closed: false, adherence: 10 }), undefined, false)).toEqual([]);
  });
});

// ── circuito completo por la API ────────────────────────────────────────────

async function setup() {
  const repo = new InMemoryTrainingRepository();
  const w = new InMemoryWellnessRepository();
  const a = express();
  a.use(express.json());
  a.use('/api', createAuthRouter(repo));
  a.use('/api/training/wellness', createCoachWellnessRouter(repo, w));
  a.use('/api/me/wellness', createStudentWellnessRouter(repo, w));
  a.use('/api/training', createTrainingRouter(repo));
  a.use('/api/me', createStudentRouter(repo));
  const coach = `Bearer ${(await request(a).post('/api/login').send({ username: 'profe', password: 'profe-secreto' })).body.token}`;
  const mk = async (name: string, username: string) => {
    const r = await request(a).post('/api/training/students').set('Authorization', coach).send({ name, username, password: 'alumno123' });
    const token = `Bearer ${(await request(a).post('/api/login').send({ username, password: 'alumno123' })).body.token}`;
    return { id: r.body.student.id as string, token };
  };
  const ana = await mk('Ana Ruiz', 'ana');
  const me = (who = ana) => ({
    get: (p = '') => request(a).get(`/api/me/wellness${p}`).set('Authorization', who.token),
    post: (p: string, body: object = {}) => request(a).post(`/api/me/wellness${p}`).set('Authorization', who.token).send(body),
    put: (p: string, body: object = {}) => request(a).put(`/api/me/wellness${p}`).set('Authorization', who.token).send(body),
    patch: (p: string, body: object = {}) => request(a).patch(`/api/me/wellness${p}`).set('Authorization', who.token).send(body),
    del: (p: string) => request(a).delete(`/api/me/wellness${p}`).set('Authorization', who.token),
  });
  const pro = {
    get: (p = '') => request(a).get(`/api/training/wellness${p}`).set('Authorization', coach),
    post: (p: string, body: object = {}) => request(a).post(`/api/training/wellness${p}`).set('Authorization', coach).send(body),
    put: (p: string, body: object = {}) => request(a).put(`/api/training/wellness${p}`).set('Authorization', coach).send(body),
    del: (p: string) => request(a).delete(`/api/training/wellness${p}`).set('Authorization', coach),
  };
  return { a, w, coach, ana, mk, me, pro };
}

const WALK = { name: 'Caminar al aire libre', dimension: 'movimiento', kind: 'duration', target: 20, schedule: 'days', days: EVERY, cue: 'Después de almorzar', minimum: 'Caminar 5 minutos' };
type H = { id: string; name: string; status: string; shared: boolean; versions: HabitVersion[]; current: HabitVersion; today: { status: string; value: number | null }; week: WeekSummary; start_on: string };
const find = (body: { habits: H[] }, name: string) => body.habits.find((h) => h.name === name)!;

describe('onboarding y biblioteca', () => {
  test('el alumno omite preguntas, elige dimensión y recibe hasta tres sugerencias; después crea un hábito desde plantilla o libre', async () => {
    const { me } = await setup();
    const first = (await me().get()).body;
    expect(first.assessment).toBeNull();
    expect(first.templates.length).toBeGreaterThan(7);
    expect(first.habits).toEqual([]);

    // Guarda a medias, con respuestas omitidas.
    const draft = (await me().put('/assessment', { answers: { sueno: { satisfaction: 2 } }, priorities: [] })).body;
    expect(draft.assessment).toMatchObject({ version: 1, completed_at: null, answers: { sueno: { satisfaction: 2, importance: null, current: null } } });

    const done = (await me().put('/assessment', {
      answers: { sueno: { satisfaction: 2, importance: 5 } }, priorities: ['sueno', 'movimiento', 'vinculos', 'desarrollo'], complete: true,
    })).body;
    expect(done.assessment.version).toBe(1);
    expect(done.assessment.completed_at).toBeTruthy();
    expect(done.suggested).toHaveLength(3);
    const dims = done.suggested.map((id: string) => done.templates.find((t: { id: string }) => t.id === id).dimension);
    expect(dims).toEqual(['sueno', 'movimiento', 'vinculos']);

    // Editarlo después abre una versión nueva y conserva la anterior.
    const again = (await me().put('/assessment', { answers: {}, priorities: ['mental'], complete: true })).body;
    expect(again.assessment.version).toBe(2);

    const t = done.templates.find((x: { id: string }) => x.id === done.suggested[1]);
    const fromTpl = (await me().post('/habits', { ...t, template_id: t.id })).body;
    expect(find(fromTpl, t.name)).toMatchObject({ status: 'active', shared: false, template_id: t.id, start_on: TODAY });
    const free = (await me().post('/habits', { name: 'Tocar la guitarra', dimension: 'desarrollo', kind: 'binary', schedule: 'weekly', quota: 3 })).body;
    expect(find(free, 'Tocar la guitarra').current).toMatchObject({ kind: 'binary', schedule: 'weekly', quota: 3 });
  });

  test('valida lo que no cierra: sin días, sin meta, valores negativos', async () => {
    const { me } = await setup();
    expect((await me().post('/habits', { ...WALK, days: [] })).status).toBe(400);
    expect((await me().post('/habits', { ...WALK, target: null })).status).toBe(400);
    expect((await me().post('/habits', { ...WALK, target: -5 })).status).toBe(400);
    expect((await me().post('/habits', { ...WALK, kind: 'quantity', unit: '' })).status).toBe(400);
  });
});

describe('registro y calendario', () => {
  test('los cuatro tipos guardan, se editan y se deshacen; el futuro no se puede registrar', async () => {
    const { me } = await setup();
    await me().post('/habits', WALK);
    await me().post('/habits', { name: 'Meditar', dimension: 'mental', kind: 'binary', schedule: 'days', days: EVERY });
    await me().post('/habits', { name: 'Leer', dimension: 'desarrollo', kind: 'quantity', target: 10, unit: 'páginas', schedule: 'days', days: EVERY });
    const s = (await me().post('/habits', { name: 'Pausas', dimension: 'movimiento', kind: 'frequency', target: 3, schedule: 'days', days: EVERY })).body;
    const walk = find(s, 'Caminar al aire libre'), med = find(s, 'Meditar'), read = find(s, 'Leer'), pause = find(s, 'Pausas');
    expect(walk.today.status).toBe('pending');

    let r = (await me().put(`/habits/${walk.id}/logs/${TODAY}`, { value: 12 })).body;
    expect(find(r, walk.name).today).toMatchObject({ status: 'partial', value: 12 });
    r = (await me().put(`/habits/${walk.id}/logs/${TODAY}`, { value: 20 })).body;
    expect(find(r, walk.name).today).toMatchObject({ status: 'done', value: 20 });
    r = (await me().put(`/habits/${med.id}/logs/${TODAY}`, { state: 'missed' })).body;
    expect(find(r, 'Meditar').today.status).toBe('missed');
    r = (await me().put(`/habits/${read.id}/logs/${TODAY}`, { value: 10.5 })).body;
    expect(find(r, 'Leer').today).toMatchObject({ status: 'done', value: 10.5 });
    await me().put(`/habits/${pause.id}/logs/${TODAY}`, { add: 1 });
    r = (await me().put(`/habits/${pause.id}/logs/${TODAY}`, { add: 1 })).body;
    expect(find(r, 'Pausas').today).toMatchObject({ status: 'partial', value: 2 });

    // Deshacer vuelve a «sin registro», no a «no realizado».
    r = (await me().del(`/habits/${med.id}/logs/${TODAY}`)).body;
    expect(find(r, 'Meditar').today.status).toBe('pending');

    expect((await me().put(`/habits/${walk.id}/logs/${addDays(TODAY, 1)}`, { value: 20 })).status).toBe(400);
    expect((await me().put(`/habits/${walk.id}/logs/${addDays(TODAY, -1)}`, { value: 20 })).status).toBe(400); // antes del alta
    expect((await me().put(`/habits/${walk.id}/logs/${TODAY}`, { value: -3 })).status).toBe(400);
  });

  test('un día no programado no aparece como pendiente', async () => {
    const { me } = await setup();
    const other = (weekdayMon(TODAY) + 1) % 7;
    const s = (await me().post('/habits', { name: 'Ordenar', dimension: 'estilo', kind: 'binary', schedule: 'days', days: [other] })).body;
    expect(find(s, 'Ordenar').today).toMatchObject({ status: 'off', scheduled: false });
    expect(find(s, 'Ordenar').week.scheduled).toBe(0);
  });
});

describe('versiones y ciclo de vida', () => {
  test('cambiar la meta no modifica lo ya registrado: rige desde mañana si hoy ya hay registro', async () => {
    const { me } = await setup();
    const h = find((await me().post('/habits', WALK)).body, WALK.name);
    await me().put(`/habits/${h.id}/logs/${TODAY}`, { value: 20 });
    const r = find((await me().patch(`/habits/${h.id}`, { target: 30 })).body, WALK.name);
    expect(r.versions).toHaveLength(2);
    expect(r.versions[1]).toMatchObject({ n: 2, target: 30, from: addDays(TODAY, 1) });
    expect(r.today).toMatchObject({ status: 'done', value: 20 });
    // Otro cambio antes de que la versión nueva empiece a regir la corrige, no apila versiones.
    expect(find((await me().patch(`/habits/${h.id}`, { target: 25 })).body, WALK.name).versions).toHaveLength(2);
    // Cambiar sólo el nombre o la visibilidad no crea versión.
    expect(find((await me().patch(`/habits/${h.id}`, { name: 'Caminar', shared: true })).body, 'Caminar').versions).toHaveLength(2);
  });

  test('pausa e integración conservan el historial; archivar y reactivar abre una versión nueva', async () => {
    const { me, w } = await setup();
    const h = find((await me().post('/habits', WALK)).body, WALK.name);
    // Historia previa: lo dio de alta hace dos semanas y registró.
    const stored = (await w.getHabit(h.id))!;
    const start = addDays(TODAY, -14);
    await w.saveHabit({ ...stored, start_on: start, versions: [{ ...stored.versions[0]!, from: start }] });
    await w.putLog({ habit_id: h.id, date: addDays(TODAY, -10), version: 1, value: 20, state: 'done', minimum: false, updated_at: '' });

    let r = find((await me().post(`/habits/${h.id}/status`, { status: 'paused' })).body, WALK.name);
    expect(r).toMatchObject({ status: 'paused', today: { status: 'off' } });
    expect((await w.listLogs([h.id])).length).toBe(1);
    r = find((await me().post(`/habits/${h.id}/status`, { status: 'active' })).body, WALK.name);
    expect(r.today.status).toBe('pending');

    r = find((await me().post(`/habits/${h.id}/status`, { status: 'integrated' })).body, WALK.name);
    expect(r).toMatchObject({ status: 'integrated', today: { status: 'off', scheduled: false } });
    expect((await w.listLogs([h.id])).length).toBe(1);
    expect((await me().post(`/habits/${h.id}/status`, { status: 'paused' })).status).toBe(400);

    await me().post(`/habits/${h.id}/status`, { status: 'archived' });
    r = find((await me().post(`/habits/${h.id}/status`, { status: 'active' })).body, WALK.name);
    expect(r.status).toBe('active');
    expect(r.versions[r.versions.length - 1]).toMatchObject({ n: 2, from: TODAY });
    expect(r.today.status).toBe('pending');
  });
});

describe('privacidad', () => {
  test('el profe no ve hábitos privados, ni sus registros ni sus valoraciones; otro alumno tampoco', async () => {
    const { me, pro, mk, ana } = await setup();
    await me().post('/habits', { ...WALK, shared: true });
    const s = (await me().post('/habits', { name: 'Diario íntimo', dimension: 'mental', kind: 'binary', schedule: 'days', days: EVERY })).body;
    const [walk, diary] = [find(s, WALK.name), find(s, 'Diario íntimo')];
    await me().put(`/habits/${diary.id}/logs/${TODAY}`, { state: 'done' });
    await me().put(`/reflections/${WEEK}`, { helped: 'Salir temprano', habits: { [walk.id]: { difficulty: 2, utility: 5 }, [diary.id]: { difficulty: 5, utility: 1 } }, share: true });

    const detail = (await pro.get(`/students/${ana.id}?week=${WEEK}`)).body;
    expect(detail.habits.map((h: H) => h.name)).toEqual([WALK.name]);
    expect(JSON.stringify(detail)).not.toContain('Diario íntimo');
    expect(JSON.stringify(detail)).not.toContain(diary.id);
    expect(detail.reflection.habits).toEqual({ [walk.id]: { difficulty: 2, utility: 5 } });
    const panel = (await pro.get()).body.students.find((x: { id: string }) => x.id === ana.id);
    expect(panel).toMatchObject({ habits_active: 1, review_pending: true });

    // Al dejar de compartirlo desaparece del panel.
    await me().patch(`/habits/${walk.id}`, { shared: false });
    expect((await pro.get(`/students/${ana.id}`)).body.habits).toEqual([]);

    // Una reflexión sin compartir no le llega.
    const beto = await mk('Beto Paz', 'beto');
    await me(beto).put(`/reflections/${WEEK}`, { helped: 'Privado', share: false });
    expect((await pro.get(`/students/${beto.id}?week=${WEEK}`)).body.reflection).toBeNull();
    expect((await pro.get()).body.students.find((x: { id: string }) => x.id === beto.id)).toMatchObject({ reflection: null, review_pending: false });

    // Otro alumno no puede tocar un hábito ajeno, y sin login no hay nada.
    expect((await me(beto).put(`/habits/${walk.id}/logs/${TODAY}`, { value: 20 })).status).toBe(404);
    expect((await me(beto).patch(`/habits/${walk.id}`, { name: 'x' })).status).toBe(404);
    expect((await me(beto).get()).body.habits).toEqual([]);
    expect((await me({ id: '', token: 'Bearer nada' }).get()).status).toBe(401);
  });

  test('las rutas del profe no aceptan el login de un alumno', async () => {
    const { a, ana } = await setup();
    expect((await request(a).get('/api/training/wellness').set('Authorization', ana.token)).status).toBe(401);
    expect((await request(a).get(`/api/training/wellness/students/${ana.id}`).set('Authorization', ana.token)).status).toBe(401);
  });
});

describe('propuestas, reflexión y devolución', () => {
  test('el profe propone un hábito: no se activa hasta que el alumno lo acepta, lo edita o lo rechaza', async () => {
    const { me, pro, ana } = await setup();
    await pro.post(`/students/${ana.id}/habits`, { ...WALK, name: 'Caminar 20' });
    await pro.post(`/students/${ana.id}/habits`, { name: 'Dormir 8 h', dimension: 'sueno', kind: 'binary', schedule: 'days', days: EVERY });
    let s = (await me().get()).body;
    expect(s.pending).toBe(2);
    const [walk, sleep] = [find(s, 'Caminar 20'), find(s, 'Dormir 8 h')];
    expect(walk).toMatchObject({ status: 'proposed', shared: true, created_by: 'coach', today: { status: 'off' } });
    expect((await me().put(`/habits/${walk.id}/logs/${TODAY}`, { value: 20 })).status).toBe(400);

    await me().patch(`/habits/${walk.id}`, { target: 10 });
    s = (await me().post(`/habits/${walk.id}/status`, { status: 'active' })).body;
    expect(find(s, 'Caminar 20')).toMatchObject({ status: 'active', start_on: TODAY, current: { n: 1, target: 10 } });
    s = (await me().post(`/habits/${sleep.id}/status`, { status: 'rejected' })).body;
    expect(s.habits.map((h: H) => h.name)).toEqual(['Caminar 20']);
    expect(s.pending).toBe(0);
    expect((await pro.get()).body.students.find((x: { id: string }) => x.id === ana.id)).toMatchObject({ habits_active: 1, proposals_pending: 0 });
  });

  test('reflexión compartida → devolución con propuesta de ajuste → el alumno acepta y el cambio rige hacia adelante', async () => {
    const { me, pro, ana } = await setup();
    const h = find((await me().post('/habits', { ...WALK, shared: true })).body, WALK.name);
    await me().put(`/reflections/${WEEK}`, { helped: 'Ir con el perro', barriers: ['tiempo'], habits: { [h.id]: { difficulty: 4, utility: 5 } }, next: 'Probar a la mañana' });
    // Guardada como borrador: todavía es privada.
    expect((await pro.get(`/students/${ana.id}?week=${WEEK}`)).body.reflection).toBeNull();
    await me().put(`/reflections/${WEEK}`, { helped: 'Ir con el perro', barriers: ['tiempo'], habits: { [h.id]: { difficulty: 4, utility: 5 } }, next: 'Probar a la mañana', share: true });
    const d = (await pro.get(`/students/${ana.id}`)).body;
    expect(d.week).toBe(WEEK); // abre en la semana con reflexión sin responder
    expect(d.reflection).toMatchObject({ helped: 'Ir con el perro', barriers: ['tiempo'] });

    // Borrador del profe: el alumno no lo ve.
    await pro.put(`/students/${ana.id}/reviews/${WEEK}`, { observation: 'Caminaste 3 de 5 días.' });
    expect((await me().get()).body.reviews).toEqual([]);
    expect((await pro.put(`/students/${ana.id}/reviews/${WEEK}`, { send: true })).status).toBe(400); // vacía

    const sent = (await pro.put(`/students/${ana.id}/reviews/${WEEK}`, {
      observation: 'Caminaste 3 de 5 días.', question: '¿Qué pasa al mediodía?',
      proposal: { text: 'Bajar a 15 minutos', habit_id: h.id, change: { target: 15 } }, send: true,
    })).body;
    expect(sent.review).toMatchObject({ proposal_status: 'pending', author: 'Nico' });
    expect((await pro.get()).body.students.find((x: { id: string }) => x.id === ana.id)).toMatchObject({ review_pending: false, proposals_pending: 1 });

    let s = (await me().get()).body;
    expect(s.pending).toBe(1);
    expect(s.reviews[0]).toMatchObject({ observation: 'Caminaste 3 de 5 días.', read_at: null, proposal: { change: { target: 15 } } });
    expect(find(s, WALK.name).current.target).toBe(20); // nada cambia solo
    s = (await me().post(`/reviews/${s.reviews[0].id}/decision`, { decision: 'accepted' })).body;
    expect(find(s, WALK.name).current.target).toBe(15);
    expect(s.reviews[0]).toMatchObject({ proposal_status: 'accepted' });
    expect(s.reviews[0].read_at).toBeTruthy();
    expect(s.pending).toBe(0);
    expect((await me().post(`/reviews/${s.reviews[0].id}/decision`, { decision: 'rejected' })).status).toBe(400);

    // El profe cierra la revisión; lo que el alumno ya decidió no se reescribe.
    const closed = (await pro.put(`/students/${ana.id}/reviews/${WEEK}`, { observation: 'Listo', proposal: { text: 'Otra', habit_id: h.id, change: { target: 99 } }, close: true })).body;
    expect(closed.review).toMatchObject({ proposal_status: 'accepted', proposal: { change: { target: 15 } } });
    expect(closed.review.closed_at).toBeTruthy();
  });

  test('una reflexión anterior sin responder sigue pendiente; finalizar sin devolución la saca de la lista', async () => {
    const { me, pro, ana } = await setup();
    const PREV = addDays(WEEK, -7);
    await me().put(`/reflections/${PREV}`, { helped: 'La semana pasada', share: true });
    await me().put(`/reflections/${WEEK}`, { helped: 'Esta semana', share: true });
    const row = async () => (await pro.get()).body.students.find((x: { id: string }) => x.id === ana.id);

    await pro.put(`/students/${ana.id}/reviews/${WEEK}`, { observation: 'Bien', send: true });
    expect(await row()).toMatchObject({ review_pending: true, reflection: { week: PREV } });
    expect((await pro.get(`/students/${ana.id}`)).body.week).toBe(PREV);

    // Sin nada para decir esa semana: se finaliza y el alumno no recibe nada.
    await pro.put(`/students/${ana.id}/reviews/${PREV}`, { close: true });
    expect(await row()).toMatchObject({ review_pending: false });
    expect((await me().get()).body.reviews.map((r: { week: string }) => r.week)).toEqual([WEEK]);
  });

  test('el alumno puede modificar o rechazar la propuesta; no se puede proponer sobre un hábito privado', async () => {
    const { me, pro, ana } = await setup();
    const s0 = (await me().post('/habits', { ...WALK, shared: true })).body;
    const h = find(s0, WALK.name);
    const priv = find((await me().post('/habits', { name: 'Privado', dimension: 'mental', kind: 'binary', schedule: 'days', days: EVERY })).body, 'Privado');
    expect((await pro.put(`/students/${ana.id}/reviews/${WEEK}`, { proposal: { text: 'x', habit_id: priv.id, change: { days: [0] } }, send: true })).status).toBe(400);

    await pro.put(`/students/${ana.id}/reviews/${WEEK}`, { proposal: { text: 'Tres días', habit_id: h.id, change: { days: [0, 2, 4] } }, send: true });
    let s = (await me().get()).body;
    s = (await me().post(`/reviews/${s.reviews[0].id}/decision`, { decision: 'modified', change: { days: [0, 1, 2, 3] } })).body;
    expect(find(s, WALK.name).current.days).toEqual([0, 1, 2, 3]);
    expect(s.reviews[0].proposal_status).toBe('modified');

    const prev = addDays(WEEK, -7);
    await pro.put(`/students/${ana.id}/reviews/${prev}`, { proposal: { text: 'Sólo lunes', habit_id: h.id, change: { days: [0] } }, send: true });
    s = (await me().get()).body;
    const r = s.reviews.find((x: { week: string }) => x.week === prev);
    s = (await me().post(`/reviews/${r.id}/decision`, { decision: 'rejected' })).body;
    expect(find(s, WALK.name).current.days).toEqual([0, 1, 2, 3]);
  });
});

describe('biblioteca editable', () => {
  test('el profe agrega, edita y saca plantillas; el alumno ve sólo las vigentes', async () => {
    const { me, pro } = await setup();
    const before = (await me().get()).body.templates.length;
    const added = (await pro.post('/templates', { name: 'Estirar al despertar', dimension: 'movimiento', kind: 'duration', target: 5, schedule: 'days', days: EVERY })).body.templates;
    const t = added.find((x: { name: string }) => x.name === 'Estirar al despertar');
    expect(t).toMatchObject({ unit: 'min', version: 1 });
    const edited = (await pro.put(`/templates/${t.id}`, { name: 'Estirar', dimension: 'movimiento', kind: 'duration', target: 8, schedule: 'days', days: EVERY })).body.templates;
    expect(edited.find((x: { id: string }) => x.id === t.id)).toMatchObject({ name: 'Estirar', target: 8, version: 2 });
    expect((await me().get()).body.templates).toHaveLength(before + 1);
    await pro.del(`/templates/${t.id}`);
    expect((await me().get()).body.templates).toHaveLength(before);
  });
});

// ── ampliación v1.1: el profe también practica y prácticas colectivas ───────

type Ch = {
  id: string; name: string; phase: string; open: boolean; enrolled: number; names: string[]; collective: { done: number; partial: number } | null;
  time: { day: number; days: number; pct: number } | null; cancel_note: string | null; messages: Array<{ text: string }>;
  mine: null | { status: string; show_name: boolean; habit_id: string | null; habit_created: boolean; reflection: null | { decision: string }; practice: { opportunities: number | null; done: number; partial: number; missed: number } };
};
const MINDFUL = {
  name: 'Mindful Mornings', dimension: 'mental', purpose: 'Cultivar atención consciente', habit_name: 'Meditación', kind: 'duration', target: 5,
  schedule: 'days', days: EVERY, action: 'Meditar', minimum: '1 minuto', start_on: TODAY, duration: 21,
};

async function withChallenge(over: object = {}) {
  const s = await setup();
  const self = {
    get: (p = '') => request(s.a).get(`/api/training/wellness/me${p}`).set('Authorization', s.coach),
    post: (p: string, body: object = {}) => request(s.a).post(`/api/training/wellness/me${p}`).set('Authorization', s.coach).send(body),
    put: (p: string, body: object = {}) => request(s.a).put(`/api/training/wellness/me${p}`).set('Authorization', s.coach).send(body),
  };
  const created = await s.pro.post('/challenges', { ...MINDFUL, ...over });
  const id = created.body.challenges[0].id as string;
  const publish = () => s.pro.post(`/challenges/${id}/publish`);
  const ch = (body: { challenges: Ch[] }) => body.challenges.find((c) => c.id === id);
  /** Mueve la práctica en el tiempo sin pasar por las reglas de publicación (para probar «en curso» y «finalizada»). */
  const shift = async (start: string) => { const c = (await s.w.getChallenge(id))!; await s.w.saveChallenge({ ...c, start_on: start }); };
  return { ...s, self, id, publish, ch, shift, created };
}

test('guardar un hábito sin tocar la meta no abre una versión nueva, aunque la base devuelva las claves en otro orden', async () => {
  const { me, w } = await setup();
  const id = (await me().post('/habits', WALK)).body.habits[0].id as string;
  const h = (await w.getHabit(id))!;
  h.start_on = addDays(TODAY, -10);
  h.versions = h.versions.map((v) => ({ ...(Object.fromEntries(Object.entries(v).reverse()) as typeof v), from: addDays(TODAY, -10) }));
  await w.saveHabit(h);
  const same = (await me().patch(`/habits/${id}`, { ...WALK, purpose: 'Moverme más en el día' })).body.habits[0];
  expect(same).toMatchObject({ purpose: 'Moverme más en el día' });
  expect(same.versions).toHaveLength(1);
  const changed = (await me().patch(`/habits/${id}`, { ...WALK, target: 30 })).body.habits[0];
  expect(changed.versions).toHaveLength(2);
});

describe('el profe también practica (Mi Wellness)', () => {
  test('crea y registra hábitos propios, aparte de los alumnos y sin tocar sus datos', async () => {
    const { me, pro, a, coach } = await setup();
    const self = (p = '') => `/api/training/wellness/me${p}`;
    const first = await request(a).get(self()).set('Authorization', coach);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ self: true, habits: [], pending: 0 });
    await me().post('/habits', { ...WALK, shared: true });
    const mine = find((await request(a).post(self('/habits')).set('Authorization', coach).send({ ...WALK, name: 'Movilidad' })).body, 'Movilidad');
    const logged = (await request(a).put(self(`/habits/${mine.id}/logs/${TODAY}`)).set('Authorization', coach).send({ value: 20 })).body;
    expect(find(logged, 'Movilidad').today).toMatchObject({ status: 'done', value: 20 });
    expect(logged.habits).toHaveLength(1);
    // El alumno no ve nada del profe, y el panel de supervisión sigue mostrando sólo alumnos.
    const ana = (await me().get()).body;
    expect(ana.habits.map((h: H) => h.name)).toEqual(['Caminar al aire libre']);
    expect(ana.self).toBe(false);
    const panel = (await pro.get()).body;
    expect(panel.students).toHaveLength(1);
    expect(panel.students[0]).toMatchObject({ name: 'Ana Ruiz', habits_active: 1 });
    // Un alumno no entra al espacio del profe.
    expect((await request(a).get(self()).set('Authorization', (await setup()).ana.token)).status).toBe(401);
  });

  test('el profe no puede tocar un hábito de un alumno desde su espacio personal', async () => {
    const { me, a, coach } = await setup();
    const h = find((await me().post('/habits', WALK)).body, 'Caminar al aire libre');
    const r = await request(a).put(`/api/training/wellness/me/habits/${h.id}/logs/${TODAY}`).set('Authorization', coach).send({ value: 20 });
    expect(r.status).toBe(404);
  });
});

describe('prácticas colectivas: gestión del profe', () => {
  test('borrador → publicada; el borrador no lo ve nadie y sin fecha no se publica', async () => {
    const { pro, me, id, publish, ch, created } = await withChallenge({ start_on: null });
    expect(created.body.challenges[0]).toMatchObject({ status: 'draft', phase: 'draft', habit_name: 'Meditación', habit: { kind: 'duration', target: 5, unit: 'min' } });
    expect((await me().get()).body.challenges).toEqual([]);
    expect((await publish()).status).toBe(400);
    expect((await pro.put(`/challenges/${id}`, { ...MINDFUL, start_on: addDays(TODAY, -1) })).status).toBe(200);
    expect((await publish()).body.message).toMatch(/ya pasó/);
    await pro.put(`/challenges/${id}`, { ...MINDFUL, start_on: addDays(TODAY, 10) });
    const pub = await publish();
    expect(pub.body.challenges[0]).toMatchObject({ status: 'published', phase: 'upcoming', end_on: addDays(TODAY, 30), enrolled: 0, locked: false });
    expect(ch((await me().get()).body)).toMatchObject({ phase: 'upcoming', open: true, enrolled: 0, mine: null, guide: 'Nico' });
  });

  test('con inscriptos no se cambia el objetivo ni las fechas; los textos y los mensajes sí', async () => {
    const { pro, me, id, publish, ch, w } = await withChallenge({ start_on: addDays(TODAY, 5) });
    await publish();
    await me().post(`/challenges/${id}/enroll`);
    const bad = await pro.put(`/challenges/${id}`, { ...MINDFUL, start_on: addDays(TODAY, 5), target: 10 });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/no se cambian/);
    // La base devuelve las claves del hábito en otro orden: eso no es un cambio de objetivo.
    const stored = (await w.getChallenge(id))!;
    await w.saveChallenge({ ...stored, habit: Object.fromEntries(Object.entries(stored.habit).reverse()) as typeof stored.habit });
    const ok = await pro.put(`/challenges/${id}`, { ...MINDFUL, start_on: addDays(TODAY, 5), description: 'Un momento para empezar el día.' });
    expect(ok.body.challenges[0]).toMatchObject({ description: 'Un momento para empezar el día.', locked: true });
    await pro.post(`/challenges/${id}/messages`, { text: 'Observá tu atención sin intentar controlar cada pensamiento.' });
    expect(ch((await me().get()).body)!.messages.map((m) => m.text)).toEqual(['Observá tu atención sin intentar controlar cada pensamiento.']);
    // Con inscripciones no se borra: se cancela, y el inscripto recibe el aviso.
    expect((await pro.del(`/challenges/${id}`)).status).toBe(400);
    await pro.post(`/challenges/${id}/cancel`, { note: 'La pasamos a febrero.' });
    expect(ch((await me().get()).body)).toMatchObject({ phase: 'cancelled', cancel_note: 'La pasamos a febrero.' });
  });

  test('el profe ve quién se sumó y las sumas, nunca los registros de cada uno', async () => {
    const { pro, me, id, publish } = await withChallenge();
    await publish();
    const joined = (await me().post(`/challenges/${id}/enroll`)).body;
    const h = find(joined, 'Meditación');
    await me().put(`/habits/${h.id}/logs/${TODAY}`, { value: 5 });
    const admin = (await pro.get('/challenges')).body.challenges[0];
    expect(admin).toMatchObject({ enrolled: 1, collective: null, participants: [{ name: 'Ana', me: false, show_name: false }] });
    expect(JSON.stringify(admin)).not.toMatch(/"practice"|"logs"|"value"/);
    // El hábito es privado: en Supervisión no aparece hasta que ella lo comparta.
    expect((await pro.get()).body.students[0]).toMatchObject({ habits_active: 0 });
  });
});

describe('prácticas colectivas: sumarse y registrar una sola vez', () => {
  test('sumarse crea un único hábito personal; registrar ahí alimenta la práctica y no duplica', async () => {
    const { me, id, publish, ch } = await withChallenge();
    await publish();
    const joined = (await me().post(`/challenges/${id}/enroll`)).body;
    expect(joined.habits).toHaveLength(1);
    const h = find(joined, 'Meditación');
    expect(h).toMatchObject({ status: 'active', shared: false, start_on: TODAY, challenge: { id, name: 'Mindful Mornings' } });
    expect(ch(joined)).toMatchObject({ phase: 'active', enrolled: 1, mine: { status: 'active', show_name: false, habit_id: h.id, habit_created: true } });
    // Sumarse dos veces no crea otro hábito ni otra inscripción.
    expect((await me().post(`/challenges/${id}/enroll`)).body.habits).toHaveLength(1);
    const after = (await me().put(`/habits/${h.id}/logs/${TODAY}`, { value: 5 })).body;
    expect(ch(after)!.mine!.practice).toEqual({ opportunities: 1, done: 1, partial: 0, missed: 0 });
    expect(ch(after)!.time).toEqual({ day: 1, days: 21, pct: 5 });
    // Corregir el registro actualiza la cuenta; parcial y no realizado se distinguen de «sin registro».
    const fixed = (await me().put(`/habits/${h.id}/logs/${TODAY}`, { value: 2 })).body;
    expect(ch(fixed)!.mine!.practice).toEqual({ opportunities: 1, done: 0, partial: 1, missed: 0 });
    const undone = (await me().del(`/habits/${h.id}/logs/${TODAY}`)).body;
    expect(ch(undone)!.mine!.practice).toEqual({ opportunities: 1, done: 0, partial: 0, missed: 0 });
  });

  test('si ya tiene un hábito equivalente lo vincula: no se crea otro', async () => {
    const { me, id, publish, ch, mk } = await withChallenge({ start_on: addDays(TODAY, 3) });
    await publish();
    const mine = find((await me().post('/habits', { ...WALK, name: 'Meditar a la mañana', dimension: 'mental', target: 10 })).body, 'Meditar a la mañana');
    const joined = (await me().post(`/challenges/${id}/enroll`, { habit_id: mine.id })).body;
    expect(joined.habits).toHaveLength(1);
    expect(ch(joined)!.mine).toMatchObject({ habit_id: mine.id, habit_created: false });
    // No se puede vincular el hábito de otra persona.
    const bruno = await mk('Bruno Paz', 'bruno');
    expect((await me(bruno).post(`/challenges/${id}/enroll`, { habit_id: mine.id })).status).toBe(400);
    // Bajarse antes de empezar no toca el hábito que ya existía, y puede volver a sumarse.
    const out = (await me().post(`/challenges/${id}/leave`, { keep_habit: false })).body;
    expect(ch(out)!.mine).toBeNull();
    expect(find(out, 'Meditar a la mañana').status).toBe('active');
    expect(ch((await me().post(`/challenges/${id}/enroll`)).body)!.mine).toMatchObject({ status: 'active', habit_created: true });
  });

  test('la inscripción cierra cuando la práctica empieza', async () => {
    const { me, id, publish, shift, ch } = await withChallenge();
    await publish();
    await shift(addDays(TODAY, -2));
    expect(ch((await me().get()).body)).toMatchObject({ phase: 'active', open: false });
    const r = await me().post(`/challenges/${id}/enroll`);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/ya cerró/);
  });
});

describe('prácticas colectivas: lo que ve el grupo', () => {
  test('nombres sólo con permiso; sumas sólo con tres o más; los días futuros no cuentan', async () => {
    const { me, mk, self, id, publish, shift, ch, w } = await withChallenge();
    await publish();
    const bruno = await mk('Bruno Paz', 'bruno');
    const a1 = find((await me().post(`/challenges/${id}/enroll`, { show_name: true })).body, 'Meditación');
    const b1 = find((await me(bruno).post(`/challenges/${id}/enroll`)).body, 'Meditación');
    // Dos personas: la suma delataría a la otra, no se muestra.
    expect(ch((await me().get()).body)).toMatchObject({ enrolled: 2, names: ['Ana'], collective: null });
    // El profe se suma como practicante, con su propio hábito.
    const c1 = find((await self.post(`/challenges/${id}/enroll`, { show_name: true })).body, 'Meditación');
    expect(new Set([a1.id, b1.id, c1.id]).size).toBe(3);
    // La práctica empezó hace 3 días: hoy es el día 4 de 21.
    await shift(addDays(TODAY, -3));
    for (const e of await w.listEnrollments({ challenge: id })) await w.saveEnrollment({ ...e, joined_on: addDays(TODAY, -5) });
    for (const [h, n] of [[a1.id, 3], [b1.id, 2], [c1.id, 1]] as Array<[string, number]>) {
      const habit = (await w.getHabit(h))!;
      await w.saveHabit({ ...habit, start_on: addDays(TODAY, -3), versions: [{ ...habit.versions[0]!, from: addDays(TODAY, -3) }] });
      for (let i = 0; i < n; i++) await w.putLog({ habit_id: h, date: addDays(TODAY, -i), version: 1, value: 5, state: 'done', minimum: false, updated_at: '' });
    }
    await w.putLog({ habit_id: b1.id, date: addDays(TODAY, -3), version: 1, value: 1, state: 'partial', minimum: true, updated_at: '' });
    const view = ch((await me(bruno).get()).body)!;
    expect(view.enrolled).toBe(3);
    expect([...view.names].sort()).toEqual(['Ana', 'Nico']);
    expect(view.collective).toEqual({ done: 6, partial: 1 });
    expect(view.time).toEqual({ day: 4, days: 21, pct: 19 });
    // Mi práctica: 2 de 4 oportunidades ya transcurridas (no 2 de 21).
    expect(view.mine!.practice).toEqual({ opportunities: 4, done: 2, partial: 1, missed: 0 });
    // Bruno no ve nada individual de los demás.
    expect(JSON.stringify(view)).not.toMatch(new RegExp(`${a1.id}|${c1.id}`));
    // Cambiar la visibilidad es inmediato.
    expect(ch((await me().put(`/challenges/${id}/enrollment`, { show_name: false })).body)!.names).toEqual(['Nico']);
  });

  test('dejar la práctica en curso no borra el historial ni expone nada', async () => {
    const { me, mk, self, id, publish, ch } = await withChallenge();
    await publish();
    const bruno = await mk('Bruno Paz', 'bruno');
    const h = find((await me().post(`/challenges/${id}/enroll`, { show_name: true })).body, 'Meditación');
    await me(bruno).post(`/challenges/${id}/enroll`);
    await self.post(`/challenges/${id}/enroll`);
    const cu = (await me(bruno).post('/habits', WALK)).body;
    expect(cu.habits).toHaveLength(2);
    await me().put(`/habits/${h.id}/logs/${TODAY}`, { value: 5 });
    const left = (await me().post(`/challenges/${id}/leave`, { keep_habit: false })).body;
    // El hábito tenía registros: se archiva, no se borra; la inscripción queda como «dejó».
    expect(find(left, 'Meditación')).toMatchObject({ status: 'archived', challenge: null });
    expect(find(left, 'Meditación').week.days.find((d: { date: string }) => d.date === TODAY)).toMatchObject({ status: 'done', value: 5 });
    expect(ch(left)!.mine).toMatchObject({ status: 'left' });
    // Para los demás: ya no figura su nombre y quedan dos (sin sumas).
    expect(ch((await me(bruno).get()).body)).toMatchObject({ enrolled: 2, names: [], collective: null });
  });
});

describe('prácticas colectivas: cierre', () => {
  const finished = async () => {
    const s = await withChallenge({ duration: 7 });
    await s.publish();
    const h = find((await s.me().post(`/challenges/${s.id}/enroll`)).body, 'Meditación');
    await s.shift(addDays(TODAY, -10));
    return { ...s, h };
  };

  test('al terminar pide la reflexión final; integrar saca el seguimiento sin borrar datos', async () => {
    const { me, id, ch, h } = await finished();
    const before = (await me().get()).body;
    expect(ch(before)).toMatchObject({ phase: 'finished', mine: { reflection: null } });
    expect(before.pending).toBe(1);
    expect((await me().post(`/challenges/${id}/leave`)).status).toBe(400);
    const closed = (await me().put(`/challenges/${id}/reflection`, { learned: 'Que 5 minutos alcanzan.', decision: 'integrate' })).body;
    expect(ch(closed)!.mine!.reflection).toMatchObject({ decision: 'integrate', learned: 'Que 5 minutos alcanzan.' });
    expect(closed.habits.find((x: H) => x.id === h.id)).toMatchObject({ status: 'integrated', challenge: null });
    expect(closed.pending).toBe(0);
    // Se cierra una sola vez.
    expect((await me().put(`/challenges/${id}/reflection`, { decision: 'keep' })).status).toBe(400);
  });

  test('mantener deja el hábito activo; finalizar lo archiva; la reflexión no le llega al profe', async () => {
    const a = await finished();
    const kept = (await a.me().put(`/challenges/${a.id}/reflection`, { benefit: 'Dormí mejor.', decision: 'keep' })).body;
    expect(kept.habits.find((x: H) => x.id === a.h.id).status).toBe('active');
    const admin = (await a.pro.get('/challenges')).body.challenges[0];
    expect(admin).toMatchObject({ phase: 'finished', reflections: 1 });
    expect(JSON.stringify(admin)).not.toMatch(/Dormí mejor/);
    const b = await finished();
    const done = (await b.me().put(`/challenges/${b.id}/reflection`, { decision: 'finish' })).body;
    expect(done.habits.find((x: H) => x.id === b.h.id).status).toBe('archived');
  });

  test('antes de que termine no hay reflexión final', async () => {
    const { me, id, publish } = await withChallenge();
    await publish();
    await me().post(`/challenges/${id}/enroll`);
    expect((await me().put(`/challenges/${id}/reflection`, { decision: 'keep' })).status).toBe(400);
  });
});
