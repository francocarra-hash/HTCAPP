/**
 * Bienvenida y acceso de los alumnos, sobre PostgreSQL real: la migración no toca a quienes
 * ya usaban la app, los enlaces se gastan una sola vez aunque lleguen dos pedidos juntos,
 * y en la base nunca queda un enlace ni una contraseña a la vista.
 */
import { readFileSync } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { hashPassword } from '../../src/api/auth';
import { resetLimits, settled } from '../../src/access/service';
import { clearCapturedMail } from '../../src/mail/mailer';
import { resetAndSeed } from '../../src/staging/seed';
import { App, CLAVE_PROFE, exigirEntornoDePrueba, levantar } from './helpers';

let app: App;
let profe: string;

beforeAll(async () => {
  exigirEntornoDePrueba();
  app = await levantar();
  await resetAndSeed(app.pool, app.base);
  profe = (await app.login('profe', CLAVE_PROFE)).body.token;
});
afterAll(async () => { await app?.close(); });
beforeEach(() => { resetLimits(); clearCapturedMail(); });

interface Correo { kind: string; to: string; subject: string; text: string; html: string }
const bandeja = async (): Promise<Correo[]> => (await app.api(profe)('GET', '/api/staging/correos')).body.mail;
const enlaceDe = (m: Correo): string => /\/(?:activar|recuperar)#([A-Za-z0-9_-]+)/.exec(m.text)![1]!;
let n = 0;
async function alta(nombre: string, extra: Record<string, unknown> = {}) {
  const email = `itest.${Date.now()}.${n++}@example.com`;
  const r = await app.api(profe)('POST', '/api/training/students', { name: nombre, email, invite: true, ...extra });
  expect(r.status).toBe(201);
  const correo = (await bandeja()).find((m) => m.to === email);
  return { id: r.body.student.id as string, usuario: r.body.student.username as string, inicial: r.body.password as string, email, correo, respuesta: r.body };
}

describe('migración', () => {
  test('quien ya era alumno queda con la cuenta activa, sin invitación y con su contraseña de siempre', async () => {
    // Un alumno como los de antes: está en la tabla de alumnos y no tiene fila de acceso.
    const id = randomUUID();
    await app.pool.query(
      `INSERT INTO training_students (id, name, username, password_hash, created_at) VALUES ($1, 'Alumno Anterior', $2, $3, '2026-03-01T12:00:00Z')`,
      [id, `anterior.${Date.now()}`, hashPassword('la-clave-de-siempre')],
    );
    // El mismo paso que da la migración 020 con los alumnos que encuentra.
    const sql = readFileSync(path.join(__dirname, '../../migrations/020_bienvenida_acceso.sql'), 'utf8');
    const paso = /INSERT INTO training_student_access[\s\S]*?;/.exec(sql)![0];
    await app.pool.query(paso);
    await app.pool.query(paso); // Se puede repetir sin romper ni pisar nada.

    const fila = (await app.pool.query('SELECT * FROM training_student_access WHERE student_id = $1', [id])).rows[0];
    expect(fila.legacy).toBe(true);
    expect(new Date(fila.activated_at).toISOString()).toBe('2026-03-01T12:00:00.000Z');
    expect(fila.email).toBeNull();
    expect(fila.invite_sent_at).toBeNull();

    const usuario = (await app.pool.query('SELECT username FROM training_students WHERE id = $1', [id])).rows[0].username;
    const login = await app.login(usuario, 'la-clave-de-siempre');
    expect(login.status).toBe(200);
    const yo = await app.api(login.body.token)('GET', '/api/me');
    expect(yo.status).toBe(200);
    expect(yo.body.welcome).toMatchObject({ legacy: true });
    const acceso = await app.api(profe)('GET', `/api/training/access/${id}`);
    expect(acceso.body.access.state).toBe('activada');
    expect(await bandeja()).toHaveLength(0);
  });

  test('los alumnos ficticios del escenario siguen entrando', async () => {
    const r = await app.login('demo.lucia', process.env.STAGING_STUDENT_PASSWORD!);
    expect(r.status).toBe(200);
    expect((await app.api(r.body.token)('GET', '/api/me')).body.welcome.pending).toBe(false);
  });
});

describe('invitación y activación', () => {
  test('el alta manda la invitación (queda en la bandeja de pruebas) y en la base sólo está el hash', async () => {
    const a = await alta('Martina Prueba');
    expect(a.respuesta.invite).toMatchObject({ ok: true, status: 'captured' });
    expect(a.correo).toMatchObject({ kind: 'welcome', subject: 'Bienvenida a Autonom, Martina.' });
    const enlace = enlaceDe(a.correo!);

    const tokens = (await app.pool.query('SELECT * FROM training_access_tokens WHERE student_id = $1', [a.id])).rows;
    expect(tokens).toHaveLength(1);
    expect(tokens[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(tokens)).not.toContain(enlace);
    const registro = (await app.pool.query('SELECT * FROM training_mail_log WHERE student_id = $1', [a.id])).rows;
    expect(registro).toMatchObject([{ kind: 'welcome', recipient: a.email, status: 'captured' }]);
    expect(JSON.stringify(registro)).not.toContain(enlace);
    expect((await app.api(profe)('GET', `/api/training/access/${a.id}`)).body.access.state).toBe('enviada');
  });

  test('dos pedidos a la vez con el mismo enlace: en la base gana uno solo', async () => {
    for (let i = 0; i < 5; i++) {
      resetLimits();
      const a = await alta(`Carrera ${i}`);
      const enlace = enlaceDe(a.correo!);
      const claves = ['clave-del-primero', 'clave-del-segundo', 'clave-del-tercero'];
      const rs = await Promise.all(claves.map((password) => app.api()('POST', '/api/acceso/clave', { token: enlace, password })));
      expect(rs.map((r) => r.status).sort()).toEqual([200, 410, 410]);
      const gano = claves[rs.findIndex((r) => r.status === 200)]!;
      for (const c of claves) expect((await app.login(a.usuario, c)).status).toBe(c === gano ? 200 : 401);
      const t = (await app.pool.query('SELECT used_at, revoked_at FROM training_access_tokens WHERE student_id = $1', [a.id])).rows;
      expect(t.filter((x) => x.used_at)).toHaveLength(1);
    }
  });

  test('activar deja la fecha, abre la sesión y la bienvenida se guarda en la cuenta', async () => {
    const a = await alta('Franco Prueba');
    const r = await app.api()('POST', '/api/acceso/clave', { token: enlaceDe(a.correo!), password: 'mi-clave-propia' });
    expect(r.status).toBe(200);
    const yo = app.api(r.body.token);
    expect((await yo('GET', '/api/me')).body.welcome).toEqual({ pending: true, legacy: false, greeting: 'm' });
    expect((await yo('POST', '/api/me/acceso/bienvenida')).status).toBe(200);
    // Otro dispositivo: otra sesión.
    const otra = await app.login(a.email, 'mi-clave-propia');
    expect((await app.api(otra.body.token)('GET', '/api/me')).body.welcome.pending).toBe(false);
    const fila = (await app.pool.query('SELECT * FROM training_student_access WHERE student_id = $1', [a.id])).rows[0];
    expect(fila.activated_at).not.toBeNull();
    expect(fila.welcomed_at).not.toBeNull();
    expect(fila.last_login_at).not.toBeNull();
    expect(fila.legacy).toBe(false);
    // La contraseña inicial dejó de servir y lo guardado es un hash.
    expect((await app.login(a.usuario, a.inicial)).status).toBe(401);
    const hash = (await app.pool.query('SELECT password_hash FROM training_students WHERE id = $1', [a.id])).rows[0].password_hash;
    expect(hash).toMatch(/^scrypt\$/);
    expect(hash).not.toContain('mi-clave-propia');
  });

  test('reenviar anula el enlace anterior; un correo repetido no se acepta', async () => {
    const a = await alta('Lucía Prueba');
    const viejo = enlaceDe(a.correo!);
    resetLimits(); clearCapturedMail();
    const r = await app.api(profe)('POST', `/api/training/access/${a.id}/invite`);
    expect(r.body.invite.ok).toBe(true);
    const nuevo = enlaceDe((await bandeja())[0]!);
    expect((await app.api()('POST', '/api/acceso/enlace', { token: viejo })).status).toBe(410);
    expect((await app.api()('POST', '/api/acceso/enlace', { token: nuevo })).status).toBe(200);

    const antes = Number((await app.pool.query('SELECT count(*)::int AS n FROM training_students')).rows[0].n);
    const dup = await app.api(profe)('POST', '/api/training/students', { name: 'Otra Persona', email: a.email.toUpperCase() });
    expect(dup.status).toBe(409);
    expect(Number((await app.pool.query('SELECT count(*)::int AS n FROM training_students')).rows[0].n)).toBe(antes);
  });
});

describe('recuperación y suspensión', () => {
  test('recuperar cambia la contraseña, cierra las sesiones abiertas y el enlace no se reutiliza', async () => {
    const a = await alta('Tomás Prueba');
    const primera = await app.api()('POST', '/api/acceso/clave', { token: enlaceDe(a.correo!), password: 'clave-original' });
    clearCapturedMail();
    const pedido = await app.api()('POST', '/api/acceso/recuperar', { email: a.email });
    const nadie = await app.api()('POST', '/api/acceso/recuperar', { email: 'nadie.de.nadie@example.com' });
    await settled();
    expect(pedido.body).toEqual(nadie.body);
    const correos = await bandeja();
    expect(correos).toHaveLength(1);
    expect(correos[0]).toMatchObject({ kind: 'recovery', to: a.email, subject: 'Recuperá tu acceso a Autonom.' });

    const enlace = enlaceDe(correos[0]!);
    const r = await app.api()('POST', '/api/acceso/clave', { token: enlace, password: 'clave-recuperada' });
    expect(r.status).toBe(200);
    expect((await app.api(primera.body.token)('GET', '/api/me')).status).toBe(401);
    expect((await app.api(r.body.token)('GET', '/api/me')).status).toBe(200);
    expect((await app.api()('POST', '/api/acceso/clave', { token: enlace, password: 'otra-mas-distinta' })).body.error).toBe('LINK_USED');
    expect((await app.login(a.usuario, 'clave-recuperada')).status).toBe(200);
  });

  test('suspender corta el acceso sin borrar nada; reactivar lo devuelve', async () => {
    const a = await alta('Inés Prueba');
    const s = await app.api()('POST', '/api/acceso/clave', { token: enlaceDe(a.correo!), password: 'clave-original' });
    await app.api(profe)('POST', '/api/training/sessions', { student_ids: [a.id], text: 'Sentadilla 3x8', default_date: '2027-01-04' });
    const sesiones = async () => Number((await app.pool.query('SELECT count(*)::int AS n FROM training_session_participants WHERE student_id = $1', [a.id])).rows[0].n);
    const antes = await sesiones();
    expect(antes).toBeGreaterThan(0);

    expect((await app.api(profe)('POST', `/api/training/access/${a.id}/suspend`)).body.access.state).toBe('suspendido');
    expect((await app.api(s.body.token)('GET', '/api/me')).status).toBe(401);
    expect((await app.login(a.usuario, 'clave-original')).status).toBe(403);
    expect(await sesiones()).toBe(antes);

    expect((await app.api(profe)('POST', `/api/training/access/${a.id}/reactivate`)).body.access.state).toBe('activada');
    expect((await app.login(a.usuario, 'clave-original')).status).toBe(200);
  });

  test('borrar un alumno se lleva su acceso y sus enlaces', async () => {
    const a = await alta('Borrar Prueba');
    expect((await app.api(profe)('DELETE', `/api/training/students/${a.id}`)).status).toBe(200);
    for (const tabla of ['training_student_access', 'training_access_tokens']) {
      expect(Number((await app.pool.query(`SELECT count(*)::int AS n FROM ${tabla} WHERE student_id = $1`, [a.id])).rows[0].n)).toBe(0);
    }
  });
});
