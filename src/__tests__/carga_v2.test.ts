/**
 * Carga v2: pruebas de aceptación del documento (período, origen de los datos,
 * unidades por capacidad, conciliación, filtros, corrección y permisos).
 */
import express from 'express';
import request from 'supertest';
import { ExecSet, Execution, SessionResponse, SetSchema } from '../training/execution';
import { buildLoad, CapacityLoad, loadLines, LoadInput, LoadSession, periodOf, sessionState } from '../training/load';
import { classAt, resolveClass } from '../training/classify';
import { ExerciseInfo } from '../training/progress';
import { InMemoryTrainingRepository } from '../training/repository';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from '../api/router-training';
import { Routine, RoutineItem } from '../training/routine';

const set = (p: Partial<ExecSet>): ExecSet => SetSchema.parse({ n: 1, ...p });
const it = (id: string, name: string, dose = ''): RoutineItem => ({ id, name, dose } as RoutineItem);
const block = (id: string, title: string, rounds: number | null, items: RoutineItem[], extra: Record<string, unknown> = {}) =>
  ({ id, kind: rounds ? 'circuit' : 'list', title, rounds, groups: items.map((x, i) => ({ id: `${id}g${i}`, items: [x] })), ...extra });
const routine = (...blocks: unknown[]): Routine => ({ blocks } as unknown as Routine);
const session = (id: string, date: string, r: Routine, over: Partial<LoadSession> = {}): LoadSession =>
  ({ id, date, status: 'done', routine: r, checks: null, completed_at: null, ...over });

/** Clasificación de prueba: por nombre, como la biblioteca. */
const CLASS: Record<string, ReturnType<ExerciseInfo>> = {
  bulgara: { capacity: 'fuerza', pattern: 'dominante_rodilla', laterality: 'unilateral', muscles: { main: ['cuadriceps', 'gluteos'], secondary: ['isquiotibiales'] } },
  goblet: { capacity: 'fuerza', pattern: 'dominante_rodilla', laterality: 'bilateral', muscles: { main: ['cuadriceps'], secondary: ['gluteos'] } },
  'peso muerto': { capacity: 'fuerza', pattern: 'dominante_cadera', laterality: 'bilateral', muscles: { main: ['isquiotibiales', 'gluteos'], secondary: [] } },
  plancha: { capacity: 'estabilidad' },
  'bird dog': { capacity: 'estabilidad' },
  'hip cars': { capacity: 'movilidad' },
  'cat cow': { capacity: 'movilidad' },
  bici: { capacity: 'resistencia' },
  pogo: { capacity: 'reactividad' },
  'drop jump': { capacity: 'reactividad', contacts_per_rep: 1 },
  'salto al cajon': { capacity: 'potencia' },
  'control escapular': { capacity: 'control_motor' },
  'respirar entre series': { capacity: null, applies: false },
  'coursty towel': { capacity: null },
};
const info: ExerciseInfo = (_k, name) => CLASS[name.toLowerCase()] ?? { capacity: null };

let seq = 0;
const exec = (sessionId: string, day: string, itemId: string, name: string, p: Partial<Execution>): Execution => ({
  id: `e${++seq}`, session_id: sessionId, student_id: 'st', item_id: itemId, day,
  exercise_key: name.toLowerCase(), exercise_name: name, variant: null, tracking: 'dinamica', load_config: null, assistance: null,
  body_mass_kg: null, prescribed: { text: '', name: '', dose: '', block: '', rounds: null, sets: null }, sets: [], notes: null,
  source: 'coach', data_quality: 'completo', version: 1, created_at: `${day}T10:00:00Z`, updated_at: `${day}T10:00:00Z`, ...p,
} as Execution);
const input = (today: string, sessions: LoadSession[], over: Partial<LoadInput> = {}): LoadInput =>
  ({ today, studentId: 'st', studentName: 'Ana', sessions, executions: [], responses: [], attendance: [], info, ...over });
const capOf = (l: ReturnType<typeof buildLoad>, id: string): CapacityLoad => l.capacities.find((c) => c.id === id)!;
const metric = (c: CapacityLoad, id: string) => c.metrics.find((m) => m.id === id)!;

describe('período', () => {
  // 2026-12-17 es jueves.
  test('abre en la semana local de lunes a domingo y compara hasta el mismo día de corte', () => {
    const p = periodOf('semana', null, '2026-12-17', null);
    expect(p).toMatchObject({ from: '2026-12-14', to: '2026-12-20', cut: '2026-12-17', prev: { from: '2026-12-07', to: '2026-12-10' } });
    expect(p.next_anchor).toBeNull();
    const back = periodOf('semana', p.prev_anchor, '2026-12-17', null);
    expect(back).toMatchObject({ from: '2026-12-07', to: '2026-12-13', cut: '2026-12-13', next_anchor: '2026-12-14' });
  });
  test('7 días, 28 días, mes y todo el historial', () => {
    expect(periodOf('7d', null, '2026-12-17', null)).toMatchObject({ from: '2026-12-11', to: '2026-12-17', prev: { from: '2026-12-04', to: '2026-12-10' } });
    expect(periodOf('28d', null, '2026-12-17', null)).toMatchObject({ from: '2026-11-20', to: '2026-12-17', prev: { from: '2026-10-23', to: '2026-11-19' } });
    expect(periodOf('mes', null, '2026-12-17', null)).toMatchObject({ from: '2026-12-01', to: '2026-12-31', cut: '2026-12-17', prev: { from: '2026-11-01', to: '2026-11-17' } });
    expect(periodOf('todo', null, '2026-12-17', '2026-03-02')).toMatchObject({ from: '2026-03-02', to: '2026-12-17', prev: null });
  });
  test('sin base previa no hay variación; con base, la del mismo tramo', () => {
    const r = routine(block('b', 'Fuerza', 3, [it('i1', 'Goblet', '8')]));
    const solo = buildLoad(input('2026-12-17', [session('s2', '2026-12-15', r)]));
    expect(metric(capOf(solo, 'fuerza'), 'sets').prev).toBeNull();
    // La semana anterior tuvo sesiones el martes (antes del corte) y el viernes (después): sólo cuenta el martes.
    const both = buildLoad(input('2026-12-17', [session('s0', '2026-12-08', r), session('s1', '2026-12-11', r), session('s2', '2026-12-15', r)]));
    expect(metric(capOf(both, 'fuerza'), 'sets')).toMatchObject({ done: 3, prev: 3 });
  });
});

describe('de dónde sale cada dato', () => {
  const r = routine(block('b', 'Fuerza', null, [it('i1', 'Goblet', '4x8 20kg')]));

  test('sesión hecha sin corregir: según el plan, identificado y nunca como confirmado', () => {
    const l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)]));
    expect(metric(capOf(l, 'fuerza'), 'sets')).toMatchObject({ done: 4, planned: 4, confirmed: 0, from_plan: 4 });
    expect(l.sessions).toMatchObject({ done: 1, with_plan: 1, with_records: 0 });
    const { lines } = loadLines(input('2026-12-17', [session('s1', '2026-12-15', r)]), 'semana', null, {});
    expect(lines[0]).toMatchObject({ origin: 'plan', id: 'plan:s1:i1' });
  });

  test('plan de 4 series corregido a 3: «3 confirmadas de 4 previstas», y guardar dos veces mantiene 3', () => {
    const fix = exec('s1', '2026-12-15', 'i1', 'Goblet', { sets: [1, 2, 3].map((n) => set({ n, reps: 8, load: 20 })) });
    const inp = input('2026-12-17', [session('s1', '2026-12-15', r)], { executions: [fix] });
    const m = metric(capOf(buildLoad(inp), 'fuerza'), 'sets');
    expect(m).toMatchObject({ done: 3, planned: 4, confirmed: 3, from_plan: 0 });
    // El mismo registro guardado de nuevo (misma sesión e ítem) no duplica.
    const again = input('2026-12-17', [session('s1', '2026-12-15', r)], { executions: [{ ...fix, version: 2 }] });
    expect(metric(capOf(buildLoad(again), 'fuerza'), 'sets').done).toBe(3);
  });

  test('cero explícito: «no lo hizo» vale 0 confirmado, no vuelve al plan', () => {
    const none = exec('s1', '2026-12-15', 'i1', 'Goblet', { sets: [1, 2, 3, 4].map((n) => set({ n, reps: 8, load: 20, done: 'no' })) });
    const withOther = routine(block('b', 'Fuerza', null, [it('i1', 'Goblet', '4x8 20kg'), it('i2', 'Peso muerto', '3x5 40kg')]));
    const l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', withOther)], { executions: [none] }));
    const m = metric(capOf(l, 'fuerza'), 'sets');
    expect(m).toMatchObject({ done: 3, planned: 7, from_plan: 3, confirmed: 0 });
    expect(capOf(l, 'fuerza').lines).toMatchObject({ done: 2, confirmed: 1, from_plan: 1 });
  });

  test('anular la sesión retira su aporte sin borrar el plan', () => {
    const resp = { session_id: 's1', student_id: 'st', status: 'anulada' } as unknown as SessionResponse;
    const l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)], { responses: [resp] }));
    expect(metric(capOf(l, 'fuerza'), 'sets')).toMatchObject({ done: 0, planned: 4 });
    expect(l.sessions).toMatchObject({ done: 0, annulled: 1 });
    expect(loadLines(input('2026-12-17', [session('s1', '2026-12-15', r)], { responses: [resp] }), 'semana', null, {}).lines[0])
      .toMatchObject({ origin: 'previsto', why: 'anulada', done: null });
  });

  test('futuras, pendientes y ausentes aportan sólo al plan', () => {
    const sessions = [
      session('fut', '2026-12-19', r, { status: 'planned' }),
      session('pend', '2026-12-14', r, { status: 'planned' }),
      session('aus', '2026-12-15', r),
      session('ok', '2026-12-16', r),
    ];
    const inp = input('2026-12-17', sessions, { attendance: [{ day: '2026-12-15', mark: 'a' }] });
    const l = buildLoad(inp);
    expect(metric(capOf(l, 'fuerza'), 'sets')).toMatchObject({ done: 4, planned: 16 });
    expect(Object.fromEntries(l.sessions.list.map((s) => [s.id, s.state]))).toEqual({ fut: 'futura', pend: 'pendiente', aus: 'ausente', ok: 'hecha' });
    expect(l.sessions.planned_only).toBe(3);
    // Con ausencia marcada pero series registradas, la sesión se hizo.
    expect(sessionState({ date: '2026-12-15', status: 'done', completed_at: null }, '2026-12-17', 'a', false, true)).toBe('hecha');
  });

  test('rutina que terminó el alumno: lo que no tildó queda sólo previsto (bloque omitido)', () => {
    const two = routine(block('b', 'Fuerza', null, [it('i1', 'Goblet', '4x8 20kg'), it('i2', 'Peso muerto', '3x5 40kg')]));
    const s = session('s1', '2026-12-15', two, { status: 'planned', completed_at: '2026-12-15T20:00:00Z', checks: ['i1'] });
    const l = buildLoad(input('2026-12-17', [s]));
    expect(metric(capOf(l, 'fuerza'), 'sets')).toMatchObject({ done: 4, planned: 7 });
    expect(loadLines(input('2026-12-17', [s]), 'semana', null, {}).lines.find((x) => x.item_id === 'i2')).toMatchObject({ origin: 'previsto', why: 'omitido' });
  });
});

describe('unidades por capacidad', () => {
  test('búlgara: 3 rondas por lado son 3 series; una ronda con un solo lado es parcial', () => {
    const r = routine(block('b', 'Fuerza', null, [it('i1', 'Bulgara', '3x8')]));
    const sides = (rounds: Array<Array<'L' | 'R'>>) => rounds.flatMap((ss, i) => ss.map((side) => set({ n: i + 1, side, reps: 8, load: 10 })));
    const full = exec('s1', '2026-12-15', 'i1', 'Bulgara', { sets: sides([['L', 'R'], ['L', 'R'], ['L', 'R']]) });
    let l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)], { executions: [full] }));
    expect(metric(capOf(l, 'fuerza'), 'sets')).toMatchObject({ done: 3, confirmed: 3 });
    expect(capOf(l, 'fuerza').patterns).toEqual([expect.objectContaining({ id: 'dominante_rodilla', label: 'Dominante de rodilla', done: 3, planned: 3, partial: 0 })]);
    const lines = loadLines(input('2026-12-17', [session('s1', '2026-12-15', r)], { executions: [full] }), 'semana', null, { pattern: 'dominante_rodilla' }).lines;
    expect(lines[0]!.rounds).toHaveLength(3);
    expect(lines[0]!.rounds[0]!.sides).toEqual({ L: { reps: 8, load_kg: 10, secs: null }, R: { reps: 8, load_kg: 10, secs: null } });

    const half = exec('s1', '2026-12-15', 'i1', 'Bulgara', { sets: sides([['L', 'R'], ['L', 'R'], ['L']]) });
    l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)], { executions: [half] }));
    expect(metric(capOf(l, 'fuerza'), 'sets').done).toBe(3);
    expect(capOf(l, 'fuerza').patterns![0]!.partial).toBe(1);
  });

  test('históricos sin lado no se emparejan: cada serie cuenta por sí sola', () => {
    const r = routine(block('b', 'Fuerza', null, [it('i1', 'Bulgara', '3x8')]));
    const old = exec('s1', '2026-12-15', 'i1', 'Bulgara', { sets: [1, 2, 3].map((n) => set({ n, reps: 8 })) });
    const l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)], { executions: [old] }));
    expect(metric(capOf(l, 'fuerza'), 'sets').done).toBe(3);
    expect(capOf(l, 'fuerza').patterns![0]!.partial).toBe(0);
  });

  test('plancha 3×30 s = 90 s de sostén, separados de las series dinámicas', () => {
    const r = routine(block('b', 'Core', 3, [it('i1', 'Plancha', '30s'), it('i2', 'Bird dog', '10')]));
    const c = capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)])), 'estabilidad');
    expect(metric(c, 'hold_s')).toMatchObject({ done: 90, unit: 's' });
    expect(metric(c, 'dyn_sets').done).toBe(3);
  });

  test('bici 20 min con 12 en zona 2: 8 minutos quedan sin zona, sin duplicar', () => {
    const r = routine(block('b', 'Aeróbico', null, [it('i1', 'Bici', '20min')]));
    const rec = exec('s1', '2026-12-15', 'i1', 'Bici', { tracking: 'aerobica', sets: [set({ n: 1, secs: 720, zone: 2 }), set({ n: 2, secs: 480 })] });
    const c = capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)], { executions: [rec] })), 'resistencia');
    expect(c.label).toBe('Aeróbico');
    expect(metric(c, 'min').done).toBe(20);
    expect(c.zones).toEqual([{ zone: 0, min: 8 }, { zone: 2, min: 12 }]);
    // Desde el plan, la zona escrita en la dosis también se lee.
    const planned = routine(block('b', 'Aeróbico', null, [it('i1', 'Bici', '12min Z2')]));
    const p = capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-15', planned)])), 'resistencia');
    expect(p.zones).toEqual([{ zone: 2, min: 12 }]);
  });

  test('movilidad: minutos y días; sin tiempo se mantienen los días y los minutos quedan «sin datos»', () => {
    const noTime = routine(block('b', 'Movilidad', null, [it('i1', 'Hip CARs'), it('i2', 'Cat cow')]));
    const a = capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-14', noTime), session('s2', '2026-12-15', noTime)])), 'movilidad');
    expect(metric(a, 'min').done).toBeNull();
    expect(metric(a, 'days').done).toBe(2);
    const some = routine(block('b', 'Movilidad', null, [it('i1', 'Hip CARs', '2min'), it('i2', 'Cat cow', '1min'), it('i3', 'Hip CARs'), it('i4', 'Cat cow', '1min')]));
    const b = capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-15', some)])), 'movilidad');
    expect(metric(b, 'min')).toMatchObject({ done: 4, coverage: { have: 3, of: 4, what: 'con tiempo' } });
    expect(metric(b, 'days').done).toBe(1);
  });

  test('reactividad: contactos sólo si la equivalencia está definida', () => {
    const r = routine(block('b', 'Saltos', null, [it('i1', 'Pogo', '3x10'), it('i2', 'Drop jump', '3x5')]));
    const c = capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)])), 'reactividad');
    // Drop jump tiene 1 contacto por repetición; pogo no tiene equivalencia y no se inventa.
    expect(metric(c, 'contacts')).toMatchObject({ done: 15, coverage: { have: 1, of: 2, what: 'con contactos' } });
    expect(metric(c, 'sets').done).toBe(6);
    const none = routine(block('b', 'Saltos', null, [it('i1', 'Pogo', '3x10')]));
    expect(metric(capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-15', none)])), 'reactividad'), 'contacts').done).toBeNull();
    // Un registro pliométrico a mano ya son contactos (cada aterrizaje, un evento).
    const rec = exec('s1', '2026-12-15', 'i1', 'Pogo', { tracking: 'pliometria', sets: [set({ n: 1, reps: 12 }), set({ n: 2, reps: 10 })] });
    expect(metric(capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-15', none)], { executions: [rec] })), 'reactividad'), 'contacts').done).toBe(22);
  });

  test('potencia: repeticiones explosivas, con la carga externa en el detalle', () => {
    const r = routine(block('b', 'Potencia', null, [it('i1', 'Salto al cajon', '4x3 10kg')]));
    const inp = input('2026-12-17', [session('s1', '2026-12-15', r)]);
    expect(metric(capOf(buildLoad(inp), 'potencia'), 'reps')).toMatchObject({ done: 12, unit: 'reps' });
    expect(loadLines(inp, 'semana', null, { capacity: 'potencia' }).lines[0]!.rounds[0]).toMatchObject({ reps: 3, load_kg: 10 });
  });

  test('control motor: sesiones distintas, no series', () => {
    const r = routine(block('b', 'Control', 3, [it('i1', 'Control escapular', '8')]));
    const c = capOf(buildLoad(input('2026-12-17', [session('s1', '2026-12-14', r), session('s2', '2026-12-15', r)])), 'control_motor');
    expect(c.metrics.map((m) => [m.id, m.done])).toEqual([['sessions', 2]]);
  });

  test('sólo aparecen las capacidades con plan o registros, y no hay puntaje global', () => {
    const r = routine(block('b', 'Fuerza', null, [it('i1', 'Goblet', '3x8')]));
    const l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)]));
    expect(l.capacities.map((c) => c.id)).toEqual(['fuerza']);
    expect(Object.keys(l)).not.toContain('score');
    expect(Object.keys(l)).not.toContain('total');
  });
});

describe('patrones y músculos', () => {
  const r = routine(block('b', 'Fuerza', null, [it('i1', 'Bulgara', '3x8'), it('i2', 'Goblet', '3x8'), it('i3', 'Peso muerto', '5x5')]));
  const l = buildLoad(input('2026-12-17', [session('s1', '2026-12-15', r)]));
  const f = capOf(l, 'fuerza');

  test('una serie cuenta en un solo patrón: los patrones suman el total', () => {
    expect(f.patterns!.map((p) => [p.id, p.done])).toEqual([['dominante_rodilla', 6], ['dominante_cadera', 5]]);
    expect(f.patterns!.reduce((a, p) => a + p.done, 0)).toBe(metric(f, 'sets').done);
  });

  test('músculos: 1 serie directa por músculo principal; la vista estimada suma 0,5 del secundario', () => {
    const by = Object.fromEntries(f.muscles!.map((m) => [m.id, m]));
    expect(by.cuadriceps).toMatchObject({ direct: 6, estimated: 6 });
    expect(by.gluteos).toMatchObject({ direct: 8, estimated: 9.5 });
    expect(by.isquiotibiales).toMatchObject({ direct: 5, estimated: 6.5 });
    expect(l.secondary_factor).toBe(0.5);
    // Un ejercicio trabaja varios músculos: las barras no suman el total de series.
    expect(f.muscles!.reduce((a, m) => a + m.direct, 0)).toBeGreaterThan(metric(f, 'sets').done!);
  });

  test('tocar un patrón abre sus series, por sesión y con su origen', () => {
    const second = session('s2', '2026-12-17', routine(block('b', 'Fuerza', null, [it('i9', 'Goblet', '3x8')])));
    const conf = exec('s1', '2026-12-15', 'i1', 'Bulgara', { sets: [1, 2, 3].flatMap((n) => [set({ n, side: 'L', reps: 8 }), set({ n, side: 'R', reps: 8 })]) });
    const inp = input('2026-12-17', [session('s1', '2026-12-15', r), second], { executions: [conf] });
    const lines = loadLines(inp, 'semana', null, { pattern: 'dominante_rodilla' }).lines;
    expect(lines.map((x) => [x.name, x.day, x.origin, x.done!.sets])).toEqual([
      ['Bulgara', '2026-12-15', 'confirmado', 3], ['Goblet', '2026-12-15', 'plan', 3], ['Goblet', '2026-12-17', 'plan', 3],
    ]);
    expect(loadLines(inp, 'semana', null, { muscle: 'isquiotibiales' }).lines.map((x) => x.name)).toEqual(['Bulgara', 'Peso muerto']);
    expect(loadLines(inp, 'semana', null, { session: 's2' }).lines).toHaveLength(1);
  });

  test('la clasificación que valía en la fecha: un cambio «desde hoy» no toca las sesiones anteriores', () => {
    const now = resolveClass('Goblet', { capacity: 'fuerza', pattern: 'dominante_cadera' });
    const before = { ...now, pattern: 'dominante_rodilla' };
    const history = [{ key: 'goblet', valid_until: '2026-12-16', classification: before }];
    expect(classAt(now, history, '2026-12-15').pattern).toBe('dominante_rodilla');
    expect(classAt(now, history, '2026-12-16').pattern).toBe('dominante_cadera');
    expect(classAt(now, [], '2026-12-15').pattern).toBe('dominante_cadera');
  });
});

describe('conciliación, filtros y tabla', () => {
  const r = routine(
    block('w', 'Entrada en calor', null, [it('w1', 'Cat cow', '10')]),
    block('m', 'Movilidad', null, [it('m1', 'Hip CARs')]),
    block('f', 'Fuerza', null, [it('f1', 'Goblet', '3x8 20kg'), it('f2', 'Peso muerto', '3x5 40kg')]),
    block('o', 'Otros', 2, [it('o1', 'Coursty towel', '10'), it('o2', 'Respirar entre series')]),
    block('a', 'Aeróbico', null, [it('a1', 'Bici', '10min')]),
  );
  const inp = input('2026-12-17', [session('s1', '2026-12-15', r)], {
    responses: [{ session_id: 's1', student_id: 'st', status: null, srpe: 6, duration_min: 50 } as unknown as SessionResponse],
  });
  const l = buildLoad(inp);

  test('el total concilia: capacidades + sin clasificar + no aplica + entrada en calor', () => {
    const k = l.reconcile;
    expect(k.sets).toBe(k.in_capacities.sets + k.unclassified.sets + k.not_applicable.sets + k.warmup.sets);
    expect(k.lines).toBe(k.in_capacities.lines + k.unclassified.lines + k.not_applicable.lines + k.warmup.lines);
    expect(k.unclassified).toMatchObject({ lines: 1, sets: 2, names: ['Coursty towel'] });
    expect(k.not_applicable).toMatchObject({ lines: 1, names: ['Respirar entre series'] });
    expect(k.warmup).toMatchObject({ lines: 1, sets: 1 });
    // Ni la entrada en calor ni «No aplica» suman al volumen de ninguna capacidad.
    expect(metric(capOf(l, 'movilidad'), 'days').done).toBe(1);
    expect(capOf(l, 'movilidad').lines.done).toBe(1);
    expect(capOf(l, 'sin_clasificar').lines.done).toBe(1);
  });

  test('filtrar Fuerza no arrastra los kilos globales; volver a Todas recupera el período', () => {
    const row = l.table.sessions[0]!;
    expect(row.work.fuerza).toMatchObject({ sets: 6, volume_kg: 3 * 8 * 20 + 3 * 5 * 40 });
    expect(capOf(l, 'fuerza').volume_kg).toBe(1080);
    expect(row.work.todas!.sets).toBeGreaterThan(row.work.fuerza!.sets);
    expect(row.work.resistencia).toMatchObject({ aerobic_s: 600 });
    expect(row.work.fuerza!.aerobic_s).toBe(0);
    // La carga interna es de la sesión entera.
    expect(row).toMatchObject({ minutes: 50, srpe_load: 300 });
    expect(buildLoad(inp).table.sessions[0]!.work.todas).toEqual(row.work.todas);
  });

  test('evolución: un gráfico por medida; la carga interna no se reparte por patrón ni por capacidad', () => {
    expect(l.evolution.global.map((m) => m.id)).toEqual(expect.arrayContaining(['sessions', 'srpe']));
    for (const list of [...Object.values(l.evolution.by_capacity), ...Object.values(l.evolution.by_pattern)]) {
      expect(list.map((m) => m.id)).not.toContain('srpe');
    }
    const sets = l.evolution.by_capacity.fuerza!.find((m) => m.id === 'sets')!;
    const point = sets.weekly.find((p) => p.value)!;
    expect(point).toMatchObject({ from: '2026-12-14', value: 6, sessions: [{ id: 's1', day: '2026-12-15' }] });
    expect(sets.monthly.find((p) => p.value)!.value).toBe(6);
    expect(Object.keys(l.evolution.by_pattern)).toEqual(expect.arrayContaining(['dominante_rodilla', 'dominante_cadera']));
  });
});

describe('API — carga, corrección y permisos', () => {
  const OLD = process.env.HTC_AUTH_PASSWORD;
  beforeEach(() => { process.env.HTC_AUTH_PASSWORD = 'profe-secreto'; });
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
    const ana = await request(a).post('/api/training/students').set('Authorization', auth).send({ name: 'Ana' });
    const id = ana.body.student.id as string;
    const tok = `Bearer ${(await request(a).post('/api/login').send({ username: 'ana', password: ana.body.password })).body.token}`;
    const today = (await request(a).get(`/api/training/students/${id}/load`).set('Authorization', auth)).body.load.today as string;
    const r = { blocks: [{ id: 'b0', kind: 'list', title: 'Fuerza', rounds: null, groups: [{ id: 'g0', items: [{ id: 'i1', name: 'Goblet squat', dose: '4x8 20kg' }] }] }] };
    const s = await request(a).post('/api/training/sessions/routine').set('Authorization', auth)
      .send({ date: today, status: 'done', participant_ids: [id], routine: r });
    const load = async (q = '') => (await request(a).get(`/api/training/students/${id}/load${q}`).set('Authorization', auth)).body.load as ReturnType<typeof buildLoad>;
    return { a, auth, id, tok, today, sid: s.body.session.id as string, load };
  }
  const three = { executions: [{ item_id: 'i1', tracking: 'dinamica', sets: [1, 2, 3].map((n) => ({ n, reps: 8, load: 20 })) }] };

  test('corregir 4 → 3, guardar dos veces y anular; el registro trae lo indicado para precargar', async () => {
    const { a, auth, id, sid, load } = await setup();
    const rec = await request(a).get(`/api/training/sessions/${sid}/record/${id}`).set('Authorization', auth);
    expect(rec.body.plan.i1.sets).toHaveLength(4);
    expect(rec.body.plan.i1.sets[0]).toMatchObject({ reps: 8, load: 20 });
    expect(metric(capOf(await load('?period=7d'), 'fuerza'), 'sets')).toMatchObject({ done: 4, planned: 4, from_plan: 4 });

    await request(a).put(`/api/training/sessions/${sid}/record/${id}`).set('Authorization', auth).send(three);
    await request(a).put(`/api/training/sessions/${sid}/record/${id}`).set('Authorization', auth).send(three);
    expect(metric(capOf(await load('?period=7d'), 'fuerza'), 'sets')).toMatchObject({ done: 3, planned: 4, confirmed: 3 });

    const lines = await request(a).get(`/api/training/students/${id}/load/lines?period=7d&capacity=fuerza`).set('Authorization', auth);
    expect(lines.body.lines).toHaveLength(1);
    expect(lines.body.lines[0]).toMatchObject({ origin: 'confirmado', name: 'Goblet squat' });

    const off = await request(a).put(`/api/training/sessions/${sid}/record/${id}`).set('Authorization', auth).send({ executions: [], response: { status: 'anulada' } });
    expect(off.status).toBe(200);
    const after = await load('?period=7d');
    expect(metric(capOf(after, 'fuerza'), 'sets')).toMatchObject({ done: 0, planned: 4 });
    expect(after.sessions.annulled).toBe(1);
    // La adherencia usa el mismo criterio: una sesión anulada no cuenta como hecha.
    const mon = await request(a).get(`/api/training/students/${id}/monitoring`).set('Authorization', auth);
    expect(mon.status).toBe(200);
  });

  test('el alumno anota lo suyo, pero no anula, no pisa al profe y no entra a la carga del profe', async () => {
    const { a, auth, id, tok, sid, load } = await setup();
    expect((await request(a).get(`/api/training/students/${id}/load`).set('Authorization', tok)).status).toBe(401);
    expect((await request(a).get(`/api/training/students/${id}/load/lines`).set('Authorization', tok)).status).toBe(401);
    const mine = await request(a).put(`/api/me/sessions/${sid}/record`).set('Authorization', tok)
      .send({ executions: [{ item_id: 'i1', tracking: 'dinamica', sets: [1, 2].map((n) => ({ n, reps: 8, load: 25 })) }], response: { status: 'anulada' } });
    expect(mine.status).toBe(200);
    const l = await load('?period=7d');
    expect(l.sessions.annulled).toBe(0);
    expect(metric(capOf(l, 'fuerza'), 'sets')).toMatchObject({ done: 2, planned: 4, confirmed: 2 });
    expect(capOf(l, 'fuerza').volume_kg).toBe(400);
    // Si después corrige el profe, lo del alumno no lo pisa.
    await request(a).put(`/api/training/sessions/${sid}/record/${id}`).set('Authorization', auth).send(three);
    const again = await request(a).put(`/api/me/sessions/${sid}/record`).set('Authorization', tok)
      .send({ executions: [{ item_id: 'i1', tracking: 'dinamica', sets: [{ n: 1, reps: 1 }] }] });
    expect(again.body.skipped).toEqual(['i1']);
    expect(metric(capOf(await load('?period=7d'), 'fuerza'), 'sets').done).toBe(3);
    // El alumno ve lo indicado para anotar sin escribir de cero.
    const rec = await request(a).get(`/api/me/sessions/${sid}/record`).set('Authorization', tok);
    expect(rec.body.plan.i1.sets).toHaveLength(4);
  });

  test('biblioteca: patrón, lados y músculos; un cambio «desde hoy» no reescribe lo anterior', async () => {
    const { a, auth, id, today, load } = await setup();
    const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const r = { blocks: [{ id: 'b0', kind: 'list', title: 'Fuerza', rounds: null, groups: [{ id: 'g0', items: [{ id: 'i1', name: 'Goblet squat', dose: '3x8' }] }] }] };
    await request(a).post('/api/training/sessions/routine').set('Authorization', auth).send({ date: yesterday, status: 'done', participant_ids: [id], routine: r });
    const lib = await request(a).get('/api/training/exercises').set('Authorization', auth);
    const ex = lib.body.exercises.find((e: { name: string }) => e.name === 'Goblet squat');
    expect(ex).toMatchObject({ capacity: 'fuerza', pattern: 'dominante_rodilla', pattern_source: 'auto', applies: true });
    expect(lib.body.patterns.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining(['dominante_rodilla', 'dominante_cadera', 'empuje_horizontal', 'traccion_vertical', 'rotacion', 'antirrotacion', 'locomocion', 'aterrizaje']));

    // Patrón propio («Flexión plantar») desde hoy: ayer sigue en dominante de rodilla.
    const put = await request(a).put(`/api/training/exercises/${encodeURIComponent(ex.key)}`).set('Authorization', auth)
      .send({ name: 'Goblet squat', capacity: 'fuerza', pattern: 'Flexión plantar', laterality: 'bilateral', muscles: { main: ['pantorrillas'], secondary: [] }, scope: 'desde_hoy' });
    expect(put.status).toBe(200);
    const pats = Object.fromEntries(capOf(await load('?period=7d'), 'fuerza').patterns!.map((p) => [p.label, p.done]));
    expect(pats).toEqual({ 'Dominante de rodilla': 3, 'Flexión plantar': 4 });
    const lib2 = await request(a).get('/api/training/exercises').set('Authorization', auth);
    expect(lib2.body.patterns.map((p: { label: string }) => p.label)).toContain('Flexión plantar');

    // «También lo anterior» corrige todo.
    await request(a).put(`/api/training/exercises/${encodeURIComponent(ex.key)}`).set('Authorization', auth)
      .send({ name: 'Goblet squat', capacity: 'fuerza', pattern: 'dominante_cadera', scope: 'siempre' });
    expect(capOf(await load('?period=7d'), 'fuerza').patterns!.map((p) => [p.id, p.done])).toEqual([['dominante_cadera', 7]]);

    // «No aplica»: deja de sumar y queda explicado en la conciliación.
    await request(a).put(`/api/training/exercises/${encodeURIComponent(ex.key)}`).set('Authorization', auth)
      .send({ name: 'Goblet squat', capacity: 'fuerza', applies: false, scope: 'siempre' });
    const l = await load('?period=7d');
    expect(l.capacities).toHaveLength(0);
    expect(l.reconcile.not_applicable).toMatchObject({ lines: 2, sets: 7, names: ['Goblet squat'] });
  });
});
