/**
 * El escenario se calcula desde «hoy». Acá se comprueba que cargue bien y que cada alumno
 * quede en la situación de pago prevista cualquier día: principio, mitad y fin de mes,
 * lunes o domingo, y con cambio de año en el medio.
 */
import { resetAndSeed } from '../../src/staging/seed';
import { makeFin } from '../../web/src/app/billing';
import { App, CLAVE_PROFE, exigirEntornoDePrueba, levantar } from './helpers';

let app: App;

beforeAll(async () => {
  exigirEntornoDePrueba();
  app = await levantar();
});
afterAll(async () => {
  jest.useRealTimers();
  await app?.close();
});

// Sólo se cambia la fecha: los temporizadores y la red siguen siendo los reales.
const soloFecha = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
] as const;

describe.each([
  ['primer día del año', '2027-01-01'],
  ['un lunes a principio de mes', '2027-02-01'],
  ['fin de un mes corto', '2027-02-28'],
  ['mitad de mes', '2027-04-15'],
  ['un domingo, último día del mes', '2027-10-31'],
])('cargado: %s (%s)', (_nombre, fecha) => {
  test('carga completo y cada alumno queda en su situación de pago', async () => {
    jest.useFakeTimers({ now: new Date(`${fecha}T15:00:00Z`), doNotFake: [...soloFecha] });
    const r = await resetAndSeed(app.pool, app.base);
    expect(r.today).toBe(fecha);
    expect(r.counts.alumnos).toBe(13);
    expect(r.counts.sesiones).toBeGreaterThan(150);
    expect(r.counts.evaluaciones).toBe(14);
    expect(r.counts.registros_habitos).toBeGreaterThan(120);

    const profe = (await app.login('profe', CLAVE_PROFE)).body.token;
    const datos = (await app.api(profe)('GET', '/api/training/finance')).body;
    expect(datos.today).toBe(fecha);
    const fin = makeFin(datos);
    const estado = (key: string) => fin.estadoPago(datos.students.find((s: any) => s.username === `demo.${key}`)).k;
    expect({ lucia: estado('lucia'), elena: estado('elena'), tomas: estado('tomas') }).toEqual({ lucia: 'aldia', elena: 'aldia', tomas: 'aldia' });
    expect(['aldia', 'pronto']).toContain(estado('valentina'));
    expect({ martin: estado('martin'), paula: estado('paula') }).toEqual({ martin: 'pronto', paula: 'pronto' });
    expect(estado('sofia')).toBe('pagar');
    expect(['pagar', 'pronto']).toContain(estado('camila'));
    expect({ diego: estado('diego'), joaquin: estado('joaquin'), ramiro: estado('ramiro') }).toEqual({ diego: 'debe', joaquin: 'debe', ramiro: 'debe' });
  });
});
