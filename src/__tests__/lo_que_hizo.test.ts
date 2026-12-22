/**
 * Lo que hizo el alumno, a la vista del profe (lo indicado y lo registrado), el aviso de
 * rutina completada (uno por uno) y la devolución del profe que el alumno lee en Hoy.
 */
import express from 'express';
import request from 'supertest';
import { InMemoryTrainingRepository } from '../training/repository';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from '../api/router-training';
import { Routine } from '../training/routine';

const routine = (): Routine => ({
  blocks: [{
    id: 'b0', kind: 'superset', title: 'Tracción', rounds: 3,
    groups: [
      { id: 'g0', items: [{ id: 'remo', name: 'Remo en máquina', dose: '8 (rir:2)' }] },
      { id: 'g1', items: [{ id: 'dorsal', name: 'Dorsalera', dose: '8 (rir:2)' }] },
    ],
  }],
} as unknown as Routine);
const sets = (reps: number[], loads: Array<number | null>) => reps.map((r, i) => ({ n: i + 1, reps: r, load: loads[i] ?? null }));

describe('lo que hizo el alumno, el aviso y la devolución', () => {
  const OLD = process.env.HTC_AUTH_PASSWORD;
  beforeAll(() => { process.env.HTC_AUTH_PASSWORD = 'profe-secreto'; });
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
    const coach = {
      get: async (path: string) => (await request(a).get(path).set('Authorization', auth)).body,
      send: (method: 'post' | 'put', path: string, body: unknown = {}) => request(a)[method](path).set('Authorization', auth).send(body as object),
    };
    const as = (tok: string) => ({
      get: async (path: string) => (await request(a).get(path).set('Authorization', tok)).body,
      send: (method: 'post' | 'put', path: string, body: unknown = {}) => request(a)[method](path).set('Authorization', tok).send(body as object),
    });
    const assign = async (ids: string[], date = '2026-12-21') =>
      (await coach.send('post', '/api/training/sessions/routine', { date, title: 'Upper Body 2', status: 'planned', participant_ids: ids, routine: routine() })).body.session.id as string;
    return { a, mk, coach, as, assign };
  }

  test('el profe ve lo indicado y lo que el alumno registró: series, kilos, esfuerzo, notas y comentario', async () => {
    const { mk, coach, as, assign } = await setup();
    const franco = await mk('Franco');
    const sid = await assign([franco.id]);
    const me = as(franco.tok);
    expect((await me.send('put', `/api/me/sessions/${sid}/record`, { executions: [
      { item_id: 'remo', tracking: 'dinamica', sets: sets([8, 8, 8], [65, 70, 75]) },
      { item_id: 'dorsal', tracking: 'dinamica', sets: sets([8, 8, 6], [65, 75, 80]), notes: 'La última me costó' },
    ] })).status).toBe(200);
    expect((await me.send('post', `/api/me/sessions/${sid}/complete`, {
      checks: ['remo', 'dorsal'], notes: { remo: 'Subí 5 kg por serie' }, feeling: 5, srpe: 7, comment: 'Me sentí muy bien',
    })).status).toBe(200);

    // En la ficha: lo registrado viene por sesión, para leerlo al lado de la rutina.
    const profile = await coach.get(`/api/training/students/${franco.id}`);
    const done = profile.done[sid];
    expect(done.srpe).toBe(7);
    expect(done.items.remo.sets.map((s: { reps: number; load: number }) => [s.reps, s.load])).toEqual([[8, 65], [8, 70], [8, 75]]);
    expect(done.items.dorsal).toMatchObject({ notes: 'La última me costó', source: 'client' });
    // Desde el aviso: la misma información, con la rutina (lo indicado) y lo que anotó al terminar.
    const one = await coach.get(`/api/training/sessions/${sid}/done/${franco.id}`);
    expect(one.student.name).toBe('Franco');
    expect(one.session.routine.blocks[0].groups[0].items[0]).toMatchObject({ name: 'Remo en máquina', dose: '8 (rir:2)' });
    expect(one.session.completions[0]).toMatchObject({ comment: 'Me sentí muy bien', feeling: 5, notes: { remo: 'Subí 5 kg por serie' } });
    expect(Object.keys(one.done.items).sort()).toEqual(['dorsal', 'remo']);
    // El alumno no recibe el registro de nadie más ni esa vista del profe.
    expect((await me.get('/api/me')).done).toBeUndefined();
  });

  test('una sesión ajena no se puede consultar', async () => {
    const { mk, coach, assign } = await setup();
    const franco = await mk('Franco');
    const otra = await mk('Otra');
    const sid = await assign([franco.id]);
    expect((await coach.send('put', `/api/training/sessions/${sid}/feedback/${otra.id}`, { text: 'Hola' })).status).toBe(409);
    const r = await coach.send('post', '/api/training/activity/seen', { session_id: sid, student_id: 'no-es-un-id' });
    expect(r.status).toBe(400);
    expect((await coach.get(`/api/training/sessions/${sid}/done/${otra.id}`)).error).toBeDefined();
  });

  test('el aviso queda sin revisar hasta que el profe lo abre: uno por uno o todos', async () => {
    const { mk, coach, as, assign } = await setup();
    const franco = await mk('Franco');
    const dana = await mk('Dana');
    const s1 = await assign([franco.id]);
    const s2 = await assign([dana.id], '2026-12-22');
    await as(franco.tok).send('post', `/api/me/sessions/${s1}/complete`, { checks: ['remo'] });
    await as(dana.tok).send('post', `/api/me/sessions/${s2}/complete`, { checks: ['remo', 'dorsal'] });
    let a = await coach.get('/api/training/activity');
    expect(a.unseen).toBe(2);
    await coach.send('post', '/api/training/activity/seen', { session_id: s1, student_id: franco.id });
    a = await coach.get('/api/training/activity');
    expect(a.unseen).toBe(1);
    expect(a.items.find((i: { session_id: string }) => i.session_id === s1).seen).toBe(true);
    expect(a.items.find((i: { session_id: string }) => i.session_id === s2).seen).toBe(false);
    await coach.send('post', '/api/training/activity/seen', {});
    expect((await coach.get('/api/training/activity')).unseen).toBe(0);
  });

  test('devolución: sólo sobre una sesión terminada; el alumno la ve, la marca leída y el profe se entera', async () => {
    const { mk, coach, as, assign } = await setup();
    const franco = await mk('Franco');
    const dana = await mk('Dana');
    const sid = await assign([franco.id, dana.id]);
    const me = as(franco.tok);
    const fb = (text: string, who = franco.id) => coach.send('put', `/api/training/sessions/${sid}/feedback/${who}`, { text });
    // Todavía no la terminó: no hay sobre qué dar una devolución.
    expect((await fb('Muy bien')).status).toBe(409);
    await me.send('post', `/api/me/sessions/${sid}/complete`, { checks: ['remo', 'dorsal'] });
    expect((await fb('x'.repeat(1001))).status).toBe(400);
    const r = await fb('  Muy bien las cargas. La próxima subí 2 kg en remo.  ');
    expect(r.status).toBe(200);
    expect(r.body.completion).toMatchObject({ coach_feedback: 'Muy bien las cargas. La próxima subí 2 kg en remo.', feedback_seen_at: null });
    expect(r.body.completion.coach_feedback_at).toBeTruthy();
    // Dar la devolución también cuenta como aviso visto.
    const a = await coach.get('/api/training/activity');
    expect(a.unseen).toBe(0);
    expect(a.items[0].feedback).toBe('Muy bien las cargas. La próxima subí 2 kg en remo.');

    const own = async (tok: string) => (await as(tok).get('/api/me')).sessions[0].completions;
    expect((await own(franco.tok))[0]).toMatchObject({ coach_feedback: 'Muy bien las cargas. La próxima subí 2 kg en remo.', feedback_seen_at: null });
    // Es de Franco: su compañera de sesión no la recibe.
    expect(JSON.stringify(await own(dana.tok))).not.toContain('Muy bien las cargas');
    expect((await as(dana.tok).send('post', `/api/me/sessions/${sid}/feedback-seen`)).status).toBe(200);
    expect((await own(franco.tok))[0].feedback_seen_at).toBeNull();

    expect((await me.send('post', `/api/me/sessions/${sid}/feedback-seen`)).status).toBe(200);
    const seen = (await own(franco.tok))[0].feedback_seen_at;
    expect(seen).toBeTruthy();
    // Si el profe la corrige, vuelve a figurar como no leída; vacía, se borra.
    expect((await fb('Corregida')).body.completion).toMatchObject({ coach_feedback: 'Corregida', feedback_seen_at: null });
    expect((await fb('   ')).body.completion).toMatchObject({ coach_feedback: null, coach_feedback_at: null });
    expect((await own(franco.tok))[0].coach_feedback).toBeNull();
  });
});
