/**
 * Asignación semanal de rutinas y cronómetro del entrenamiento: las pruebas de
 * los documentos (fechas de Bruno, un solo inicio, reloj de 10:00 a 10:58, etc.).
 */
import express from 'express';
import request from 'supertest';
import { InMemoryTrainingRepository } from '../training/repository';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from '../api/router-training';
import { endPlan, planDates, reschedulePlan, syncPlans } from '../training/routineplan';
import { applyTimer, clampEnd, timerMinutes, timerState, TimerFields } from '../training/timer';
import { buildTimeStats, TimeSession } from '../training/timestats';
import { Routine } from '../training/routine';

const routine = (n = 2, est: number | null = null): Routine => ({
  blocks: [{ id: 'b0', kind: 'list', title: 'Bloque', rounds: null, groups: Array.from({ length: n }, (_, i) => ({ id: `g${i}`, items: [{ id: `i${i}`, name: `Ejercicio ${i + 1}`, dose: '3x8' }] })) }],
  ...(est ? { est_min: est } : {}),
} as unknown as Routine);
const at = (hm: string) => `2026-12-21T${hm}:00.000Z`;

describe('cronómetro — el reloj es el tiempo transcurrido menos las pausas', () => {
  const idle: TimerFields = { started_at: null, ended_at: null, pauses: [] };

  test('de 10:00 a 10:58 con 4 min de pausa: 58 total, 4 de pausa, 54 sin pausas', () => {
    let t = applyTimer(idle, 'start', at('10:00'));
    t = applyTimer(t, 'pause', at('10:20'));
    t = applyTimer(t, 'resume', at('10:24'));
    t = applyTimer(t, 'stop', at('10:58'));
    expect(timerMinutes(t, at('11:30'))).toEqual({ total: 58, pauses: 4, active: 54 });
  });

  test('dos toques en iniciar son un solo inicio; pausar congela el reloj', () => {
    const a = applyTimer(idle, 'start', at('10:00'));
    const b = applyTimer(a, 'start', at('10:05'));
    expect(b.started_at).toBe(at('10:00'));
    const p = applyTimer(applyTimer(b, 'pause', at('10:10')), 'pause', at('10:12'));
    expect(p.pauses).toHaveLength(1);
    expect(timerState(p)).toBe('paused');
    expect(timerMinutes(p, at('10:10')).active).toBe(10);
    expect(timerMinutes(p, at('10:40')).active).toBe(10);
    expect(timerMinutes(applyTimer(p, 'resume', at('10:40')), at('10:45'))).toEqual({ total: 45, pauses: 30, active: 15 });
  });

  test('finalizar es provisional: volver a la rutina restaura el estado y el rato del resumen no cuenta', () => {
    const running = applyTimer(idle, 'start', at('10:00'));
    const back = applyTimer(applyTimer(running, 'stop', at('10:30')), 'reopen', at('10:33'));
    expect(timerState(back)).toBe('running');
    expect(timerMinutes(back, at('10:40')).active).toBe(37);
    const paused = applyTimer(running, 'pause', at('10:20'));
    const again = applyTimer(applyTimer(paused, 'stop', at('10:30')), 'reopen', at('10:35'));
    expect(timerState(again)).toBe('paused');
    expect(timerMinutes(again, at('10:50')).active).toBe(20);
  });

  test('la hora de fin corregida no puede quedar antes del inicio ni después de ahora', () => {
    const t = applyTimer(idle, 'start', at('10:00'));
    expect(clampEnd(t, at('09:00'), at('12:00'))).toBe(at('10:00'));
    expect(clampEnd(t, at('13:00'), at('12:00'))).toBe(at('12:00'));
    expect(clampEnd(t, at('10:58'), at('12:00'))).toBe(at('10:58'));
  });
});

describe('asignación semanal — una sesión por fecha, sin duplicar ni tocar el historial', () => {
  const setup = async () => {
    const repo = new InMemoryTrainingRepository();
    const bruno = await repo.createStudent({ name: 'Bruno Díaz', username: 'bruno', password_hash: 'x' } as never);
    const plan = await repo.createRoutinePlan({ student_id: bruno.id, title: 'Fuerza y estabilidad', routine: routine(), weekdays: [0, 2, 4], start_on: '2026-12-21', end_on: null });
    const dates = async () => (await repo.listSessions(bruno.id)).map((s) => s.date);
    return { repo, bruno, plan, dates };
  };

  test('lunes, miércoles y viernes desde el 21 de diciembre: 21, 23, 25, 28 y 30 de diciembre y 1 de enero', async () => {
    const { repo, plan, dates } = await setup();
    expect(planDates(plan, '2026-12-21', '2027-01-01')).toEqual(['2026-12-21', '2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30', '2027-01-01']);
    await syncPlans(repo, '2026-12-21');
    await syncPlans(repo, '2026-12-21');
    expect(await dates()).toEqual(['2026-12-21', '2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30', '2027-01-01']);
    // Pasan los días: se agregan las que siguen, sin repetir las que ya estaban.
    await syncPlans(repo, '2026-12-28');
    expect(await dates()).toEqual(['2026-12-21', '2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30', '2027-01-01', '2027-01-04', '2027-01-06', '2027-01-08']);
  });

  test('la fecha de fin entra; cada alumno sigue su propio calendario', async () => {
    const { repo, bruno } = await setup();
    const dana = await repo.createStudent({ name: 'Dana Ríos', username: 'dana', password_hash: 'x' } as never);
    await repo.createRoutinePlan({ student_id: dana.id, title: 'Movilidad', routine: routine(), weekdays: [1, 3], start_on: '2026-12-21', end_on: '2026-12-24' });
    await syncPlans(repo, '2026-12-21');
    expect((await repo.listSessions(dana.id)).map((s) => s.date)).toEqual(['2026-12-22', '2026-12-24']);
    expect((await repo.listSessions(bruno.id)).map((s) => s.date)).toContain('2026-12-21');
    expect((await repo.listSessions(bruno.id)).every((s) => s.participant_ids.length === 1 && s.status === 'planned')).toBe(true);
  });

  test('cambiar los días actualiza lo futuro sin duplicar; lo hecho, lo empezado y lo pasado quedan', async () => {
    const { repo, bruno, plan, dates } = await setup();
    await syncPlans(repo, '2026-12-21');
    const all = await repo.listSessions(bruno.id);
    const byDate = (d: string) => all.find((s) => s.date === d)!;
    await repo.saveCompletion({ session_id: byDate('2026-12-21').id, student_id: bruno.id, complete: true, checks: ['i0', 'i1'] });
    await repo.saveTimer({ session_id: byDate('2026-12-25').id, student_id: bruno.id, started_at: at('10:00'), ended_at: null, pauses: [] });
    // El miércoles 23, el profe pasa a martes y jueves.
    const next = await reschedulePlan(repo, (await repo.getRoutinePlan(plan.id))!, { weekdays: [1, 3] }, '2026-12-23');
    expect(next.weekdays).toEqual([1, 3]);
    expect(await dates()).toEqual(['2026-12-21', '2026-12-24', '2026-12-25', '2026-12-29', '2026-12-31', '2027-01-05']);
    // Repetir el cambio no duplica nada.
    await reschedulePlan(repo, next, { weekdays: [1, 3] }, '2026-12-23');
    await syncPlans(repo, '2026-12-23');
    expect(await dates()).toEqual(['2026-12-21', '2026-12-24', '2026-12-25', '2026-12-29', '2026-12-31', '2027-01-05']);
  });

  test('dar de baja quita lo que faltaba y deja el historial; una fecha que el profe borró no vuelve', async () => {
    const { repo, bruno, plan, dates } = await setup();
    await syncPlans(repo, '2026-12-21');
    const all = await repo.listSessions(bruno.id);
    await repo.deleteSession(all.find((s) => s.date === '2026-12-25')!.id);
    await syncPlans(repo, '2026-12-22');
    expect(await dates()).not.toContain('2026-12-25');
    await repo.saveCompletion({ session_id: all.find((s) => s.date === '2026-12-21')!.id, student_id: bruno.id, complete: true });
    await endPlan(repo, (await repo.getRoutinePlan(plan.id))!, '2026-12-24');
    expect(await dates()).toEqual(['2026-12-21', '2026-12-23']);
    await syncPlans(repo, '2027-01-10');
    expect(await dates()).toEqual(['2026-12-21', '2026-12-23']);
  });
});

describe('tiempos — sin pausas, sin borradores', () => {
  const s = (p: Partial<TimeSession>): TimeSession => ({
    id: 'x', date: '2026-12-21', title: null, done: true, minutes: null, est_min: null, started_at: null, ended_at: null, pauses: [], checks: null, total: null, ...p,
  });
  test('totales de la semana y del mes, promedio, previsto, horario e historial', () => {
    const stats = buildTimeStats([
      s({ id: 'a', date: '2026-12-02', minutes: 40 }),
      s({ id: 'b', date: '2026-12-16', minutes: 50, est_min: 55, started_at: '2026-12-16T13:05:00.000Z', ended_at: '2026-12-16T13:59:00.000Z', pauses: [{ from: '2026-12-16T13:20:00.000Z', to: '2026-12-16T13:24:00.000Z' }], checks: 12, total: 14 }),
      s({ id: 'c', date: '2026-12-21', minutes: 54, est_min: 55, started_at: '2026-12-21T13:00:00.000Z', ended_at: '2026-12-21T13:58:00.000Z', pauses: [{ from: '2026-12-21T13:20:00.000Z', to: '2026-12-21T13:24:00.000Z' }], checks: 14, total: 14 }),
      // Borrador (en curso, sin guardar) y sesión sin tiempo: no suman minutos.
      s({ id: 'd', date: '2026-12-21', done: false, minutes: null, started_at: '2026-12-21T20:00:00.000Z' }),
      s({ id: 'e', date: '2026-12-19', minutes: null }),
    ], '2026-12-21', (iso) => `${String((Number(iso.slice(11, 13)) + 21) % 24).padStart(2, '0')}:${iso.slice(14, 16)}`);
    expect(stats.week).toMatchObject({ from: '2026-12-21', to: '2026-12-27', sessions: 1, with_time: 1, minutes: 54 });
    expect(stats.month).toMatchObject({ from: '2026-12-01', sessions: 4, with_time: 3, minutes: 144 });
    expect(stats.avg_min).toBe(48);
    expect(stats.compare).toEqual({ sessions: 2, planned: 110, done: 104 });
    expect(stats.per_week).toBe(1);
    expect(stats.usual_start).toEqual({ hour: 10, sessions: 2, of: 2 });
    expect(stats.history.map((h) => h.session_id)).toEqual(['c', 'b', 'a']);
    expect(stats.history[0]).toMatchObject({ start: '10:00', end: '10:58', minutes: 54, total_min: 58, pause_min: 4, est_min: 55, incomplete: false });
    expect(stats.history[1]).toMatchObject({ incomplete: true });
  });
});

describe('API — asignar por días, entrenar con reloj y guardar una sola vez', () => {
  const OLD = process.env.HTC_AUTH_PASSWORD;
  beforeEach(() => {
    process.env.HTC_AUTH_PASSWORD = 'profe-secreto';
    // Sólo se controla la fecha: lunes 21 de diciembre de 2026, 10:00 en Buenos Aires.
    jest.useFakeTimers({ now: new Date(at('13:00')), doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'] });
  });
  afterEach(() => jest.useRealTimers());
  afterAll(() => {
    if (OLD === undefined) delete process.env.HTC_AUTH_PASSWORD;
    else process.env.HTC_AUTH_PASSWORD = OLD;
  });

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
    const coach = (method: 'post' | 'patch', path: string, body: unknown) => request(a)[method](path).set('Authorization', auth).send(body as object);
    const me = async (tok: string) => (await request(a).get('/api/me').set('Authorization', tok)).body;
    const post = (tok: string, path: string, body: unknown = {}) => request(a).post(path).set('Authorization', tok).send(body as object);
    return { a, auth, mk, coach, me, post };
  }
  const clock = (hm: string) => jest.setSystemTime(new Date(at(hm)));

  test('sin días no se asigna; con días, cada alumno recibe sus sesiones', async () => {
    const { a, auth, mk, coach, me } = await setup();
    const bruno = await mk('Bruno');
    const dana = await mk('Dana');
    const base = { student_ids: [bruno.id, dana.id], title: 'Fuerza y estabilidad', routine: routine(2, 55), start_on: '2026-12-21', end_on: null };
    expect((await coach('post', '/api/training/plans', { ...base, weekdays: [] })).status).toBe(400);
    const r = await coach('post', '/api/training/plans', { ...base, weekdays: [4, 0, 2, 0] });
    expect(r.status).toBe(201);
    expect(r.body.plans).toHaveLength(2);
    expect(r.body.plans[0].weekdays).toEqual([0, 2, 4]);
    const p = await me(bruno.tok);
    expect(p.sessions.map((s: { date: string }) => s.date)).toEqual(['2026-12-21', '2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30', '2027-01-01']);
    expect(p.plans).toHaveLength(1);
    expect(p.plans[0]).toMatchObject({ weekdays: [0, 2, 4], start_on: '2026-12-21', end_on: null });
    expect(p.sessions[0].routine.est_min).toBe(55);
    expect((await me(dana.tok)).sessions).toHaveLength(6);
    // En la Agenda del profe no cuentan como clases: van aparte de las rutinas asignadas a un día.
    const fin = (await request(a).get('/api/training/finance').set('Authorization', auth)).body.students.find((x: { id: string }) => x.id === bruno.id);
    expect(fin.planned_days).toEqual([]);
    expect(fin.plan_days).toHaveLength(6);
    // El profe cambia los días de Bruno: lo de Dana no se mueve.
    const changed = await coach('patch', `/api/training/plans/${p.plans[0].id}`, { weekdays: [1] });
    expect(changed.status).toBe(200);
    expect((await me(bruno.tok)).sessions.map((s: { date: string }) => s.date)).toEqual(['2026-12-22', '2026-12-29']);
    expect((await me(dana.tok)).sessions).toHaveLength(6);
    await coach('post', `/api/training/plans/${p.plans[0].id}/end`, {});
    const after = await me(bruno.tok);
    expect(after.sessions).toHaveLength(0);
    expect(after.plans).toHaveLength(0);
  });

  test('ver la rutina no suma tiempo; dos toques en iniciar crean una sola sesión; 10:00 a 10:58 con 4 min de pausa guarda 54', async () => {
    const { a, mk, coach, me, post } = await setup();
    const bruno = await mk('Bruno');
    await coach('post', '/api/training/plans', { student_ids: [bruno.id], title: 'Fuerza y estabilidad', routine: routine(2, 55), weekdays: [0, 2, 4], start_on: '2026-12-21' });
    let p = await me(bruno.tok);
    const sid = p.sessions[0].id as string;
    // Mirar la rutina (y hasta pedir su registro) no arranca nada.
    await request(a).get(`/api/me/sessions/${sid}/record`).set('Authorization', bruno.tok);
    clock('13:00');
    expect((await me(bruno.tok)).sessions[0].completions).toEqual([]);
    expect((await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'pause' })).status).toBe(409);

    const [s1, s2] = await Promise.all([
      post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'start' }), post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'start' }),
    ]);
    expect(s1.body.completion.started_at).toBe(at('13:00'));
    clock('13:07');
    expect((await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'start' })).body.completion.started_at).toBe(at('13:00'));
    expect(s2.body.completion.started_at).toBe(at('13:00'));
    p = await me(bruno.tok);
    expect(p.sessions).toHaveLength(6);
    expect(p.sessions[0].completions).toHaveLength(1);

    clock('13:20');
    await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'pause' });
    clock('13:24');
    await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'resume' });
    await request(a).put(`/api/me/sessions/${sid}/progress`).set('Authorization', bruno.tok).send({ checks: ['i0'] });
    clock('13:58');
    const stop = await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'stop' });
    expect(stop.body.completion).toMatchObject({ started_at: at('13:00'), ended_at: at('13:58'), completed_at: null });
    // Con el resumen abierto todavía es un borrador: no cuenta en los tiempos.
    clock('14:10');
    expect((await request(a).get('/api/me/time').set('Authorization', bruno.tok)).body.week).toMatchObject({ sessions: 0, minutes: 0 });

    const save = { checks: ['i0'], srpe: 8 };
    const done = await post(bruno.tok, `/api/me/sessions/${sid}/complete`, save);
    expect(done.body.minutes).toBe(54);
    // Reintentar el guardado no duplica nada.
    expect((await post(bruno.tok, `/api/me/sessions/${sid}/complete`, save)).body.minutes).toBe(54);
    p = await me(bruno.tok);
    expect(p.sessions).toHaveLength(6);
    expect(p.sessions[0].completions).toHaveLength(1);
    expect(p.minutes[sid]).toBe(54);
    // Sólo esa sesión queda completada: las otras fechas siguen pendientes.
    expect(p.sessions.filter((s: { completions: Array<{ completed_at: string | null }> }) => s.completions.some((c) => c.completed_at))).toHaveLength(1);
    const rec = (await request(a).get(`/api/me/sessions/${sid}/record`).set('Authorization', bruno.tok)).body;
    expect(rec.response).toMatchObject({ srpe: 8, duration_min: 54 });

    const time = (await request(a).get('/api/me/time').set('Authorization', bruno.tok)).body;
    expect(time.week).toMatchObject({ sessions: 1, with_time: 1, minutes: 54 });
    expect(time.compare).toEqual({ sessions: 1, planned: 55, done: 54 });
    expect(time.history[0]).toMatchObject({ start: '10:00', end: '10:58', minutes: 54, total_min: 58, pause_min: 4, est_min: 55, incomplete: true });
  });

  test('si se olvidó de frenar el reloj, corrige la hora de fin; volver a la rutina restaura el estado', async () => {
    const { mk, coach, me, post } = await setup();
    const bruno = await mk('Bruno');
    await coach('post', '/api/training/plans', { student_ids: [bruno.id], title: null, routine: routine(), weekdays: [0], start_on: '2026-12-21' });
    const sid = (await me(bruno.tok)).sessions[0].id as string;
    await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'start' });
    clock('13:40');
    await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'stop' });
    clock('13:42');
    const back = await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'reopen' });
    expect(back.body.completion).toMatchObject({ ended_at: null, pauses: [{ from: at('13:40'), to: at('13:42') }] });
    // Sigue entrenando y se olvida el reloj andando hasta las 16:00; terminó 14:10.
    clock('16:00');
    await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'stop' });
    const done = await post(bruno.tok, `/api/me/sessions/${sid}/complete`, { ended_at: at('14:10') });
    expect(done.body.minutes).toBe(68);
    expect(done.body.completion).toMatchObject({ started_at: at('13:00'), ended_at: at('14:10') });
    // Ya guardada, el reloj no se vuelve a mover.
    clock('16:30');
    const again = await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'reopen' });
    expect(again.body.completion.ended_at).toBe(at('14:10'));
  });

  test('una rutina indicada para otro día se puede hacer hoy: queda en el día en que se hizo y no se vuelve a agendar', async () => {
    const { a, mk, coach, me, post } = await setup();
    const bruno = await mk('Bruno');
    // Hoy es lunes 21. La rutina está indicada para miércoles y viernes.
    const plan = (await coach('post', '/api/training/plans', { student_ids: [bruno.id], title: 'Fuerza', routine: routine(2, 40), weekdays: [2, 4], start_on: '2026-12-21' })).body;
    let p = await me(bruno.tok);
    expect(p.sessions.map((s: { date: string }) => s.date).slice(0, 2)).toEqual(['2026-12-23', '2026-12-25']);
    const sid = p.sessions[0].id as string;
    clock('13:00');
    expect((await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'start' })).status).toBe(200);
    const put = await request(a).put(`/api/me/sessions/${sid}/record`).set('Authorization', bruno.tok)
      .send({ executions: [{ item_id: 'i0', tracking: 'dinamica', sets: [{ n: 1, reps: 8, load: 20, done: 'completa' }] }] });
    expect([put.status, put.body.error ?? null]).toEqual([200, null]);
    clock('13:40');
    await post(bruno.tok, `/api/me/sessions/${sid}/timer`, { action: 'stop' });
    expect((await post(bruno.tok, `/api/me/sessions/${sid}/complete`, { checks: ['i0', 'i1'] })).status).toBe(200);
    p = await me(bruno.tok);
    const done = p.sessions.find((s: { id: string }) => s.id === sid);
    expect(done).toMatchObject({ date: '2026-12-21', moved_from: '2026-12-23' });
    expect(p.sessions.filter((s: { date: string }) => s.date === '2026-12-23')).toHaveLength(0);
    const rec = (await request(a).get(`/api/me/sessions/${sid}/record`).set('Authorization', bruno.tok)).body;
    expect(rec.executions[0]).toMatchObject({ item_id: 'i0', day: '2026-12-21' });
    expect((await request(a).get('/api/me/time').set('Authorization', bruno.tok)).body.week).toMatchObject({ sessions: 1, minutes: 40 });
    // Guardar de nuevo no la mueve otra vez; cambiar los días no vuelve a crear la del miércoles.
    await post(bruno.tok, `/api/me/sessions/${sid}/complete`, { checks: ['i0', 'i1'] });
    const planId = (plan.plans?.[0] ?? plan.plan ?? plan).id as string;
    await coach('patch', `/api/training/plans/${planId}`, { weekdays: [2, 4, 5] });
    p = await me(bruno.tok);
    const dates = p.sessions.map((s: { date: string }) => s.date);
    expect(dates.filter((d: string) => d === '2026-12-21')).toHaveLength(1);
    expect(dates).not.toContain('2026-12-23');
    expect(dates).toEqual(expect.arrayContaining(['2026-12-25', '2026-12-26']));
  });

  test('hacer hoy la de otro día cuando hoy tenía la misma rutina: es como haber hecho la de hoy', async () => {
    const { mk, coach, me, post } = await setup();
    const bruno = await mk('Bruno');
    await coach('post', '/api/training/plans', { student_ids: [bruno.id], title: 'Fuerza', routine: routine(2), weekdays: [0, 2], start_on: '2026-12-21' });
    let p = await me(bruno.tok);
    const [mon, wed] = p.sessions as Array<{ id: string; date: string }>;
    expect([mon!.date, wed!.date]).toEqual(['2026-12-21', '2026-12-23']);
    clock('13:00');
    await post(bruno.tok, `/api/me/sessions/${wed!.id}/timer`, { action: 'start' });
    clock('13:30');
    await post(bruno.tok, `/api/me/sessions/${wed!.id}/timer`, { action: 'stop' });
    await post(bruno.tok, `/api/me/sessions/${wed!.id}/complete`, { checks: ['i0', 'i1'] });
    p = await me(bruno.tok);
    const by = (id: string) => p.sessions.find((s: { id: string }) => s.id === id);
    expect(by(wed!.id).date).toBe('2026-12-21');
    expect(by(wed!.id).moved_from ?? null).toBeNull();
    expect(by(mon!.id)).toMatchObject({ date: '2026-12-23' });
    expect(by(mon!.id).completions).toEqual([]);
  });

  test('dos rutinas el mismo día: guardar una deja la otra pendiente; el profe las ve en la ficha', async () => {
    const { a, auth, mk, coach, me, post } = await setup();
    const bruno = await mk('Bruno');
    await coach('post', '/api/training/plans', { student_ids: [bruno.id], title: 'Fuerza', routine: routine(), weekdays: [0], start_on: '2026-12-21' });
    await coach('post', '/api/training/plans', { student_ids: [bruno.id], title: 'Movilidad', routine: routine(1), weekdays: [0, 3], start_on: '2026-12-21' });
    const p = await me(bruno.tok);
    const today = p.sessions.filter((s: { date: string }) => s.date === '2026-12-21');
    expect(today.map((s: { title: string }) => s.title).sort()).toEqual(['Fuerza', 'Movilidad']);
    await post(bruno.tok, `/api/me/sessions/${today[0].id}/timer`, { action: 'start' });
    clock('13:30');
    await post(bruno.tok, `/api/me/sessions/${today[0].id}/complete`, { checks: ['i0', 'i1'] });
    const after = (await me(bruno.tok)).sessions.filter((s: { date: string }) => s.date === '2026-12-21');
    expect(after.map((s: { completions: Array<{ completed_at: string | null }> }) => Boolean(s.completions[0]?.completed_at))).toEqual([true, false]);
    const coachView = (await request(a).get(`/api/training/students/${bruno.id}`).set('Authorization', auth)).body;
    expect(coachView.plans.map((x: { title: string }) => x.title)).toEqual(['Fuerza', 'Movilidad']);
    const t = (await request(a).get(`/api/training/students/${bruno.id}/time`).set('Authorization', auth)).body;
    expect(t.week).toMatchObject({ sessions: 1, minutes: 30 });
    expect(t.history[0]).toMatchObject({ incomplete: false });
  });
});
