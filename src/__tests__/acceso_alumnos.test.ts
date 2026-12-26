/**
 * Bienvenida y acceso de los alumnos: invitación por correo, activación, primer ingreso,
 * recuperación de contraseña, suspensión y envío de correos.
 */
import express from 'express';
import request from 'supertest';
import { InMemoryTrainingRepository } from '../training/repository';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from '../api/router-training';
import { createCoachAccessRouter, createPublicAccessRouter, createStudentAccessRouter } from '../api/router-access';
import { accessOf } from '../access/repository';
import { accessState, resetLimits, settled, useMailer } from '../access/service';
import { greetingName, guessGreeting, resolveGreeting } from '../access/greeting';
import { createMailer, Mail, Mailer, publicUrl, resendMailer } from '../mail/mailer';
import { recoveryMail, welcomeMail } from '../mail/templates';
import { hashPassword } from '../api/auth';

const COACH_PASSWORD = 'clave-del-profe-de-prueba';

function build() {
  const repo = new InMemoryTrainingRepository();
  const sent: Mail[] = [];
  const mailer: Mailer & { fail: string | null } = {
    mode: 'capture',
    fail: null,
    async send(m) {
      if (mailer.fail) return { ok: false, status: 'failed', provider_id: null, error: mailer.fail, attempts: 3 };
      sent.push(m);
      return { ok: true, status: 'sent', provider_id: `id-${sent.length}`, error: null, attempts: 1 };
    },
  };
  useMailer(repo, mailer);
  const app = express();
  app.use(express.json());
  app.use('/api', createAuthRouter(repo));
  app.use('/api/acceso', createPublicAccessRouter(repo));
  app.use('/api/training/access', createCoachAccessRouter(repo));
  app.use('/api/me/acceso', createStudentAccessRouter(repo));
  app.use('/api/training', createTrainingRouter(repo));
  app.use('/api/me', createStudentRouter(repo));
  return { app, repo, sent, mailer, access: accessOf(repo) };
}
type Ctx = ReturnType<typeof build>;

const linkOf = (m: Mail): string => /\/(?:activar|recuperar)#([A-Za-z0-9_-]+)/.exec(m.text)![1]!;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

async function coach(ctx: Ctx): Promise<string> {
  const r = await request(ctx.app).post('/api/login').send({ username: 'profe', password: COACH_PASSWORD });
  return r.body.token as string;
}
async function create(ctx: Ctx, body: Record<string, unknown>) {
  return request(ctx.app).post('/api/training/students').set(bearer(await coach(ctx))).send(body);
}
const stateOf = async (ctx: Ctx, id: string) =>
  (await request(ctx.app).get(`/api/training/access/${id}`).set(bearer(await coach(ctx)))).body.access as { state: string } & Record<string, string | null>;

beforeAll(() => { process.env.HTC_AUTH_PASSWORD = COACH_PASSWORD; process.env.HTC_AUTH_SECRET = 'secreto-de-prueba'; });
afterAll(() => { delete process.env.HTC_AUTH_PASSWORD; delete process.env.HTC_AUTH_SECRET; });
beforeEach(() => { resetLimits(); });
afterEach(() => { jest.restoreAllMocks(); });

describe('saludo', () => {
  test('se deduce del nombre de pila; ante la duda, la forma neutra', () => {
    expect(guessGreeting('Martina López')).toBe('f');
    expect(guessGreeting('Franco Carra')).toBe('m');
    expect(guessGreeting('Belén')).toBe('f');
    expect(guessGreeting('Nicolás')).toBe('m');
    expect(guessGreeting('Luca')).toBe('m');
    expect(guessGreeting('Rocío')).toBe('f');
    expect(guessGreeting('Alex')).toBe('n');
    expect(guessGreeting('Andrea')).toBe('n');
    expect(guessGreeting('Zyx')).toBe('n');
    expect(guessGreeting('')).toBe('n');
  });
  test('lo que eligió el profe manda; después el sexo de la ficha; después el nombre', () => {
    expect(resolveGreeting('n', 'MALE', 'Franco')).toBe('n');
    expect(resolveGreeting(null, 'FEMALE', 'Alex')).toBe('f');
    expect(resolveGreeting(null, null, 'Franco')).toBe('m');
  });
  test('un nombre que no parece nombre no se usa en el saludo', () => {
    expect(greetingName('  franco carra ')).toBe('Franco');
    expect(greetingName('MARTINA')).toBe('Martina');
    expect(greetingName('McKenzie Ruiz')).toBe('McKenzie');
    expect(greetingName('123')).toBe('');
    expect(greetingName('?')).toBe('');
    expect(greetingName(null)).toBe('');
  });
});

describe('correos', () => {
  const base = { username: 'martina', link: 'https://autonompractice.com/activar#abc', baseUrl: 'https://autonompractice.com', year: 2027 };

  test('bienvenida: el texto de Nico, el nombre una sola vez por saludo, el año y el enlace', () => {
    const m = welcomeMail({ ...base, name: 'Martina', greeting: 'f' });
    expect(m.subject).toBe('Bienvenida a Autonom, Martina.');
    for (const t of [
      'Hola, Martina.', 'Bienvenida a Autonom.', 'Educación física personalizada',
      'A partir de hoy, comenzamos un proceso de trabajo diseñado específicamente para vos',
      'Autonom es el espacio donde vamos a organizar, registrar y acompañar tu desarrollo físico.',
      'adquieras cada vez más autonomía sobre tu propio bienestar.',
      'Para comenzar, activá tu cuenta y creá tu contraseña.',
      'Este enlace es personal y tiene una validez de 24 horas. Si necesitás una nueva invitación, contactate con tu profesor.',
      'Nos vemos en la práctica.', 'Somos lo que elegimos practicar todos los días.', 'https://autonompractice.com/activar#abc',
    ]) {
      expect(m.html).toContain(t);
      expect(m.text).toContain(t);
    }
    expect(m.html).toContain('AUTONOM &copy; 2027');
    expect(m.text).toContain('AUTONOM © 2027');
    expect(m.html).toContain('Activar mi cuenta');
    expect(m.html.match(/Hola, Martina\./g)).toHaveLength(1);
    // Imágenes por https, con texto alternativo; sin fuentes externas ni contraseñas.
    expect(m.html).toContain('src="https://autonompractice.com/mail/logo.png"');
    expect(m.html).toContain('alt="Autonom by Nico Carra"');
    expect(m.html).toContain('alt="Nico Carra"');
    expect(m.html).not.toMatch(/fonts\.googleapis|@font-face|<link /);
    expect(m.html).not.toMatch(/src="http:/);
    expect(`${m.html}${m.text}`).not.toMatch(/contraseña:\s/i);
  });

  test('sin nombre usable no queda «Hola, .»; cada saludo con su forma', () => {
    const sin = welcomeMail({ ...base, name: '', greeting: 'n' });
    expect(sin.subject).toBe('Te damos la bienvenida a Autonom.');
    expect(sin.html).toContain('Hola.');
    expect(sin.html).not.toContain('Hola, .');
    expect(welcomeMail({ ...base, name: 'Franco', greeting: 'm' }).subject).toBe('Bienvenido a Autonom, Franco.');
    expect(welcomeMail({ ...base, name: 'Alex', greeting: 'n' }).text).toContain('Te damos la bienvenida a Autonom.');
  });

  test('un nombre con símbolos no rompe el correo', () => {
    const m = welcomeMail({ ...base, name: '<b>x</b>', greeting: 'n' });
    expect(m.html).not.toContain('<b>x</b>');
    expect(m.html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  test('recuperación: asunto, validez de 30 minutos y la misma plantilla', () => {
    const m = recoveryMail({ name: 'Franco', link: 'https://autonompractice.com/recuperar#xyz', baseUrl: 'https://autonompractice.com', year: 2027 });
    expect(m.subject).toBe('Recuperá tu acceso a Autonom.');
    for (const t of [
      'Hola, Franco.', 'Recibimos una solicitud para restablecer tu contraseña.', 'Para recuperar el acceso a tu cuenta, presioná el siguiente botón.',
      'Este enlace tiene una validez de 30 minutos.', 'Si no realizaste esta solicitud, podés ignorar este correo.', 'https://autonompractice.com/recuperar#xyz',
    ]) {
      expect(m.html).toContain(t);
      expect(m.text).toContain(t);
    }
    expect(m.html).toContain('Restablecer contraseña');
    expect(m.html).toContain('https://autonompractice.com/mail/logo.png');
  });
});

describe('envío', () => {
  const mail: Mail = { kind: 'welcome', to: 'alumno@example.com', subject: 's', html: '<p>h</p>', text: 't', idempotencyKey: 'k-1' };

  test('en staging y en pruebas no sale nada: queda en la bandeja; sin clave, apagado', async () => {
    expect(createMailer({ APP_ENV: 'test', RESEND_API_KEY: 're_x' }).mode).toBe('capture');
    expect(createMailer({ APP_ENV: 'staging', RESEND_API_KEY: 're_x' }).mode).toBe('capture');
    const off = createMailer({});
    expect(off.mode).toBe('off');
    expect(await off.send(mail)).toMatchObject({ ok: false, status: 'not_configured' });
    expect(createMailer({ RESEND_API_KEY: 're_x' }).mode).toBe('resend');
  });

  test('los enlaces van al dominio oficial por https; una dirección sin https no se acepta en producción', () => {
    expect(publicUrl({})).toBe('https://autonompractice.com');
    expect(publicUrl({ HTC_PUBLIC_URL: 'http://otro.sitio' })).toBe('https://autonompractice.com');
    expect(publicUrl({ HTC_PUBLIC_URL: 'https://autonompractice.com/' })).toBe('https://autonompractice.com');
    expect(publicUrl({ APP_ENV: 'test', HTC_PUBLIC_URL: 'http://127.0.0.1:3100' })).toBe('http://127.0.0.1:3100');
  });

  test('Resend: manda una vez, con clave de no-duplicado; la clave nunca viaja en el cuerpo', async () => {
    const calls: Array<{ headers: Record<string, string>; body: string }> = [];
    const m = resendMailer({
      apiKey: 're_secreta', from: 'Autonom <n@autonompractice.com>', replyTo: 'profe@example.com', backoffMs: 1,
      fetchImpl: async (_url, init) => { calls.push({ headers: init.headers, body: init.body }); return { status: 200, json: async () => ({ id: 'abc' }) }; },
    });
    expect(await m.send(mail)).toEqual({ ok: true, status: 'sent', provider_id: 'abc', error: null, attempts: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers['Idempotency-Key']).toBe('k-1');
    expect(calls[0]!.headers.Authorization).toBe('Bearer re_secreta');
    expect(calls[0]!.body).not.toContain('re_secreta');
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ to: ['alumno@example.com'], reply_to: 'profe@example.com', subject: 's' });
  });

  test('Resend: reintenta las caídas (hasta 3) y no insiste con un rechazo', async () => {
    let n = 0;
    const caido = resendMailer({ apiKey: 'k', from: 'f', backoffMs: 1, fetchImpl: async () => { n++; return { status: 503, json: async () => ({}) }; } });
    expect(await caido.send(mail)).toMatchObject({ ok: false, status: 'failed', attempts: 3 });
    expect(n).toBe(3);

    n = 0;
    const seRecupera = resendMailer({ apiKey: 'k', from: 'f', backoffMs: 1, fetchImpl: async () => { n++; return n < 2 ? { status: 500, json: async () => ({}) } : { status: 200, json: async () => ({ id: 'ok' }) }; } });
    expect(await seRecupera.send(mail)).toMatchObject({ ok: true, attempts: 2 });

    n = 0;
    const rechazo = resendMailer({ apiKey: 'k', from: 'f', backoffMs: 1, fetchImpl: async () => { n++; return { status: 422, json: async () => ({ message: 'Invalid `to` field' }) }; } });
    const r = await rechazo.send(mail);
    expect(r).toMatchObject({ ok: false, status: 'failed', attempts: 1 });
    expect(r.error).toContain('no aceptó el envío');
    expect(n).toBe(1);

    const sinRed = resendMailer({ apiKey: 'k', from: 'f', backoffMs: 1, fetchImpl: async () => { throw new Error('ECONNRESET re_secreta'); } });
    const e = await sinRed.send(mail);
    expect(e.ok).toBe(false);
    expect(e.error).not.toContain('re_secreta');
  });

  test('segundo candado: el envío real se niega en un entorno de pruebas', async () => {
    process.env.APP_ENV = 'test';
    try {
      let llamado = false;
      const m = resendMailer({ apiKey: 'k', from: 'f', fetchImpl: async () => { llamado = true; return { status: 200, json: async () => ({}) }; } });
      expect(await m.send(mail)).toMatchObject({ ok: false, status: 'failed' });
      expect(llamado).toBe(false);
    } finally {
      delete process.env.APP_ENV;
    }
  });
});

describe('alta con invitación', () => {
  test('crear con la bienvenida: perfil creado, correo enviado, «Invitación enviada» y fecha de envío', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Martina López', email: 'Martina@Example.com', invite: true });
    expect(r.status).toBe(201);
    expect(r.body.student.username).toBe('martina');
    expect(r.body.invite).toEqual({ ok: true, status: 'sent', error: null });
    expect(ctx.sent).toHaveLength(1);
    expect(ctx.sent[0]).toMatchObject({ kind: 'welcome', to: 'martina@example.com', subject: 'Bienvenida a Autonom, Martina.' });
    expect(ctx.sent[0]!.text).toContain('Tu usuario para ingresar: martina');

    const a = await stateOf(ctx, r.body.student.id);
    expect(a.state).toBe('enviada');
    expect(a.email).toBe('martina@example.com');
    expect(Date.parse(a.invite_sent_at!)).toBeGreaterThan(Date.now() - 5000);
    expect(Date.parse(a.invite_expires_at!) - Date.parse(a.invite_sent_at!)).toBe(24 * 3600_000);
    expect(a.activated_at).toBeNull();
    // Queda registrado el envío.
    expect(await ctx.access.listMail(r.body.student.id)).toMatchObject([{ kind: 'welcome', recipient: 'martina@example.com', status: 'sent' }]);
    // Mientras tanto el profe ya puede planificarle.
    const plan = await request(ctx.app).post('/api/training/sessions').set(bearer(await coach(ctx)))
      .send({ student_ids: [r.body.student.id], text: 'Sentadilla 3x8', default_date: '2027-01-04' });
    expect(plan.status).toBeLessThan(300);
  });

  test('crear sin la bienvenida: no sale ningún correo, y se puede invitar después desde el perfil', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Franco Carra', email: 'franco@example.com', invite: false });
    expect(r.status).toBe(201);
    expect(r.body.invite).toBeNull();
    expect(ctx.sent).toHaveLength(0);
    expect((await stateOf(ctx, r.body.student.id)).state).toBe('sin_invitacion');

    const inv = await request(ctx.app).post(`/api/training/access/${r.body.student.id}/invite`).set(bearer(await coach(ctx)));
    expect(inv.body.invite.ok).toBe(true);
    expect(inv.body.access.state).toBe('enviada');
    expect(ctx.sent).toHaveLength(1);
    expect(ctx.sent[0]!.subject).toBe('Bienvenido a Autonom, Franco.');
  });

  test('sin correo no se puede invitar; un correo repetido se rechaza sin crear nada', async () => {
    const ctx = build();
    expect((await create(ctx, { name: 'Sin Mail', invite: true })).status).toBe(400);
    expect((await create(ctx, { name: 'Ana Uno', email: 'ana@example.com' })).status).toBe(201);
    const dup = await create(ctx, { name: 'Ana Dos', email: 'ANA@example.com' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('EMAIL_TAKEN');
    expect(await ctx.repo.listStudents()).toHaveLength(1);

    const sinMail = await create(ctx, { name: 'Pedro Tres' });
    const inv = await request(ctx.app).post(`/api/training/access/${sinMail.body.student.id}/invite`).set(bearer(await coach(ctx)));
    expect(inv.body.invite).toMatchObject({ ok: false, status: 'no_email' });
  });

  test('si falla el proveedor, el alumno queda creado, el profe ve el error y puede reintentar', async () => {
    const ctx = build();
    ctx.mailer.fail = 'El proveedor de correo no respondió bien (código 503).';
    const r = await create(ctx, { name: 'Lucía Paz', email: 'lucia@example.com', invite: true });
    expect(r.status).toBe(201);
    expect(r.body.invite).toMatchObject({ ok: false, status: 'failed', error: 'El proveedor de correo no respondió bien (código 503).' });
    expect(await ctx.repo.listStudents()).toHaveLength(1);
    const a = await stateOf(ctx, r.body.student.id);
    expect(a.state).toBe('error');
    expect(a.invite_error).toContain('503');

    ctx.mailer.fail = null;
    resetLimits();
    const again = await request(ctx.app).post(`/api/training/access/${r.body.student.id}/invite`).set(bearer(await coach(ctx)));
    expect(again.body.invite.ok).toBe(true);
    expect(again.body.access).toMatchObject({ state: 'enviada', invite_error: null });
  });

  test('dos toques seguidos no mandan dos correos', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Tomás Ruiz', email: 'tomas@example.com', invite: true });
    const again = await request(ctx.app).post(`/api/training/access/${r.body.student.id}/invite`).set(bearer(await coach(ctx)));
    expect(again.status).toBe(429);
    expect(ctx.sent).toHaveLength(1);
  });
});

describe('activación', () => {
  async function invited(ctx: Ctx, name = 'Martina López', email = 'martina@example.com') {
    const r = await create(ctx, { name, email, invite: true });
    return { id: r.body.student.id as string, initial: r.body.password as string, link: linkOf(ctx.sent[ctx.sent.length - 1]!) };
  }

  test('abrir el enlace no lo gasta: muestra el nombre y el usuario con el que va a entrar', async () => {
    const ctx = build();
    const { link } = await invited(ctx);
    for (let i = 0; i < 3; i++) {
      const r = await request(ctx.app).post('/api/acceso/enlace').send({ token: link });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ kind: 'activation', name: 'Martina', username: 'martina', greeting: 'f', password_min: 8 });
    }
  });

  test('crear la contraseña activa la cuenta, registra la fecha, abre la sesión y gasta el enlace', async () => {
    const ctx = build();
    const { id, initial, link } = await invited(ctx);
    // Una contraseña corta no se acepta y no gasta el enlace.
    expect((await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'corta' })).status).toBe(400);

    const r = await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'mi-clave-nueva' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ role: 'student', kind: 'activation', name: 'Martina López' });
    expect((await request(ctx.app).get('/api/me').set(bearer(r.body.token))).status).toBe(200);

    const a = await stateOf(ctx, id);
    expect(a.state).toBe('activada');
    expect(Date.parse(a.activated_at!)).toBeGreaterThan(Date.now() - 5000);
    expect(a.last_login_at).not.toBeNull();

    // Entra con su usuario o con su correo; la contraseña inicial ya no sirve.
    expect((await request(ctx.app).post('/api/login').send({ username: 'martina', password: 'mi-clave-nueva' })).status).toBe(200);
    expect((await request(ctx.app).post('/api/login').send({ username: 'Martina@example.com', password: 'mi-clave-nueva' })).status).toBe(200);
    expect((await request(ctx.app).post('/api/login').send({ username: 'martina', password: initial })).status).toBe(401);

    // El enlace no se puede volver a usar.
    const again = await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'otra-clave-distinta' });
    expect(again.status).toBe(410);
    expect(again.body.error).toBe('LINK_USED');
    expect((await request(ctx.app).post('/api/acceso/enlace').send({ token: link })).body.error).toBe('LINK_USED');
    expect((await request(ctx.app).post('/api/login').send({ username: 'martina', password: 'otra-clave-distinta' })).status).toBe(401);
  });

  test('dos pedidos a la vez con el mismo enlace: sólo uno activa', async () => {
    const ctx = build();
    const { link } = await invited(ctx);
    const [a, b] = await Promise.all([
      request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'clave-del-primero' }),
      request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'clave-del-segundo' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 410]);
    const gano = a.status === 200 ? 'clave-del-primero' : 'clave-del-segundo';
    const perdio = a.status === 200 ? 'clave-del-segundo' : 'clave-del-primero';
    expect((await request(ctx.app).post('/api/login').send({ username: 'martina', password: gano })).status).toBe(200);
    expect((await request(ctx.app).post('/api/login').send({ username: 'martina', password: perdio })).status).toBe(401);
  });

  test('la primera contraseña que ve el profe también sirve: entrar con ella activa la cuenta', async () => {
    const ctx = build();
    const { id, initial } = await invited(ctx);
    expect((await stateOf(ctx, id)).state).toBe('enviada');
    expect((await request(ctx.app).post('/api/login').send({ username: 'martina', password: initial })).status).toBe(200);
    expect((await stateOf(ctx, id)).state).toBe('activada');
  });

  test('a las 24 horas la invitación vence; al reenviar, el enlace anterior deja de servir', async () => {
    const ctx = build();
    const { id, link } = await invited(ctx);
    const real = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(real + 24 * 3600_000 + 1000);
    expect((await stateOf(ctx, id)).state).toBe('vencida');
    const vencido = await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'mi-clave-nueva' });
    expect(vencido.status).toBe(410);
    expect(vencido.body.error).toBe('LINK_EXPIRED');

    const inv = await request(ctx.app).post(`/api/training/access/${id}/invite`).set(bearer(await coach(ctx)));
    expect(inv.body.access.state).toBe('enviada');
    const nuevo = linkOf(ctx.sent[1]!);
    expect(nuevo).not.toBe(link);
    expect((await request(ctx.app).post('/api/acceso/clave').send({ token: nuevo, password: 'mi-clave-nueva' })).status).toBe(200);
  });

  test('reenviar dentro del plazo también anula el enlace anterior', async () => {
    const ctx = build();
    const { id, link } = await invited(ctx);
    resetLimits();
    await request(ctx.app).post(`/api/training/access/${id}/invite`).set(bearer(await coach(ctx)));
    const viejo = await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'mi-clave-nueva' });
    expect(viejo.status).toBe(410);
    expect((await request(ctx.app).post('/api/acceso/clave').send({ token: linkOf(ctx.sent[1]!), password: 'mi-clave-nueva' })).status).toBe(200);
  });

  test('corregir el correo anula la invitación que salió a la dirección equivocada', async () => {
    const ctx = build();
    const { id, link } = await invited(ctx);
    const r = await request(ctx.app).patch(`/api/training/access/${id}`).set(bearer(await coach(ctx))).send({ email: 'martina.bien@example.com' });
    expect(r.body.access).toMatchObject({ email: 'martina.bien@example.com', state: 'sin_invitacion' });
    expect((await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'mi-clave-nueva' })).status).toBe(410);
  });

  test('en la base sólo queda el hash del enlace, nunca el enlace', async () => {
    const ctx = build();
    const { link } = await invited(ctx);
    expect(await ctx.access.peekToken(link)).toBeUndefined();
    expect(JSON.stringify(await ctx.access.dump())).not.toContain(link);
    expect(JSON.stringify(await ctx.access.dump())).not.toMatch(/password|scrypt/);
  });

  test('un enlace inventado o mal formado no dice nada', async () => {
    const ctx = build();
    await invited(ctx);
    const r = await request(ctx.app).post('/api/acceso/enlace').send({ token: 'x'.repeat(43) });
    expect(r.status).toBe(410);
    expect(r.body.error).toBe('LINK_INVALID');
    expect((await request(ctx.app).post('/api/acceso/enlace').send({ token: 'corto' })).status).toBe(400);
  });
});

describe('primer ingreso', () => {
  test('la bienvenida aparece una sola vez, aunque después entre desde otro dispositivo', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Martina López', email: 'martina@example.com', invite: true });
    const first = await request(ctx.app).post('/api/acceso/clave').send({ token: linkOf(ctx.sent[0]!), password: 'mi-clave-nueva' });
    const me1 = await request(ctx.app).get('/api/me').set(bearer(first.body.token));
    expect(me1.body.welcome).toEqual({ pending: true, legacy: false, greeting: 'f' });

    expect((await request(ctx.app).post('/api/me/acceso/bienvenida').set(bearer(first.body.token))).status).toBe(200);
    expect((await request(ctx.app).get('/api/me').set(bearer(first.body.token))).body.welcome.pending).toBe(false);

    // Otro dispositivo: otra sesión del mismo alumno.
    const otro = await request(ctx.app).post('/api/login').send({ username: 'martina', password: 'mi-clave-nueva' });
    expect((await request(ctx.app).get('/api/me').set(bearer(otro.body.token))).body.welcome.pending).toBe(false);
    expect((await stateOf(ctx, r.body.student.id)).welcomed_at).not.toBeNull();
  });
});

describe('recuperación de contraseña', () => {
  async function activated(ctx: Ctx) {
    const r = await create(ctx, { name: 'Franco Carra', email: 'franco@example.com', invite: true });
    const a = await request(ctx.app).post('/api/acceso/clave').send({ token: linkOf(ctx.sent[0]!), password: 'clave-original' });
    return { id: r.body.student.id as string, session: a.body.token as string };
  }

  test('la respuesta es la misma exista o no el correo, y sólo sale un mail si existe', async () => {
    const ctx = build();
    await activated(ctx);
    const no = await request(ctx.app).post('/api/acceso/recuperar').send({ email: 'nadie@example.com' });
    const si = await request(ctx.app).post('/api/acceso/recuperar').send({ email: 'Franco@Example.com' });
    await settled();
    expect(no.status).toBe(200);
    expect(si.status).toBe(200);
    expect(si.body).toEqual(no.body);
    expect(ctx.sent.filter((m) => m.kind === 'recovery')).toHaveLength(1);
    expect(ctx.sent[1]).toMatchObject({ to: 'franco@example.com', subject: 'Recuperá tu acceso a Autonom.' });
  });

  test('el enlace deja una contraseña nueva, cierra las sesiones anteriores y se usa una sola vez', async () => {
    const ctx = build();
    const { session } = await activated(ctx);
    expect((await request(ctx.app).get('/api/me').set(bearer(session))).status).toBe(200);
    await request(ctx.app).post('/api/acceso/recuperar').send({ email: 'franco@example.com' });
    await settled();
    const link = linkOf(ctx.sent[1]!);
    expect(ctx.sent[1]!.text).toContain('/recuperar#');
    expect((await request(ctx.app).post('/api/acceso/enlace').send({ token: link })).body.kind).toBe('recovery');

    const r = await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'clave-recuperada' });
    expect(r.status).toBe(200);
    expect(r.body.kind).toBe('recovery');
    // La sesión vieja ya no vale; la nueva sí.
    expect((await request(ctx.app).get('/api/me').set(bearer(session))).status).toBe(401);
    expect((await request(ctx.app).get('/api/session').set(bearer(session))).status).toBe(401);
    expect((await request(ctx.app).get('/api/me').set(bearer(r.body.token))).status).toBe(200);
    expect((await request(ctx.app).post('/api/login').send({ username: 'franco', password: 'clave-original' })).status).toBe(401);
    expect((await request(ctx.app).post('/api/login').send({ username: 'franco', password: 'clave-recuperada' })).status).toBe(200);
    expect((await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'otra-mas-distinta' })).body.error).toBe('LINK_USED');
  });

  test('el enlace de recuperación vence a los 30 minutos', async () => {
    const ctx = build();
    await activated(ctx);
    await request(ctx.app).post('/api/acceso/recuperar').send({ email: 'franco@example.com' });
    await settled();
    const link = linkOf(ctx.sent[1]!);
    const real = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(real + 29 * 60_000);
    expect((await request(ctx.app).post('/api/acceso/enlace').send({ token: link })).status).toBe(200);
    jest.spyOn(Date, 'now').mockReturnValue(real + 31 * 60_000);
    const r = await request(ctx.app).post('/api/acceso/clave').send({ token: link, password: 'clave-recuperada' });
    expect(r.status).toBe(410);
    expect(r.body.error).toBe('LINK_EXPIRED');
  });

  test('pedir otro enlace anula el anterior; con muchos pedidos seguidos no salen más correos', async () => {
    const ctx = build();
    await activated(ctx);
    for (let i = 0; i < 6; i++) await request(ctx.app).post('/api/acceso/recuperar').send({ email: 'franco@example.com' });
    await settled();
    const recovery = ctx.sent.filter((m) => m.kind === 'recovery');
    expect(recovery).toHaveLength(3);
    expect((await request(ctx.app).post('/api/acceso/enlace').send({ token: linkOf(recovery[0]!) })).status).toBe(410);
    expect((await request(ctx.app).post('/api/acceso/enlace').send({ token: linkOf(recovery[2]!) })).status).toBe(200);
  });

  test('la contraseña nueva que genera el profe también cierra las sesiones abiertas', async () => {
    const ctx = build();
    const { id, session } = await activated(ctx);
    const r = await request(ctx.app).post(`/api/training/students/${id}/password`).set(bearer(await coach(ctx))).send({});
    expect(r.status).toBe(200);
    expect((await request(ctx.app).get('/api/me').set(bearer(session))).status).toBe(401);
    expect((await request(ctx.app).post('/api/login').send({ username: 'franco', password: r.body.password })).status).toBe(200);
  });
});

describe('suspensión', () => {
  test('suspendido no entra ni con sesión abierta ni con enlaces; su historial queda; al reactivar vuelve a entrar', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Franco Carra', email: 'franco@example.com', invite: true });
    const id = r.body.student.id as string;
    const a = await request(ctx.app).post('/api/acceso/clave').send({ token: linkOf(ctx.sent[0]!), password: 'clave-original' });
    const token = await coach(ctx);
    await request(ctx.app).post('/api/training/sessions').set(bearer(token)).send({ student_ids: [id], text: 'Sentadilla 3x8', default_date: '2027-01-04' });
    await request(ctx.app).post('/api/acceso/recuperar').send({ email: 'franco@example.com' });
    await settled();
    const recovery = linkOf(ctx.sent[1]!);

    const s = await request(ctx.app).post(`/api/training/access/${id}/suspend`).set(bearer(token));
    expect(s.body.access.state).toBe('suspendido');
    expect((await request(ctx.app).get('/api/me').set(bearer(a.body.token))).status).toBe(401);
    const login = await request(ctx.app).post('/api/login').send({ username: 'franco', password: 'clave-original' });
    expect(login.status).toBe(403);
    expect(login.body.error).toBe('ACCESS_SUSPENDED');
    // Con una contraseña equivocada no se revela que está suspendido.
    expect((await request(ctx.app).post('/api/login').send({ username: 'franco', password: 'cualquiera' })).status).toBe(401);
    expect((await request(ctx.app).post('/api/acceso/clave').send({ token: recovery, password: 'clave-recuperada' })).status).toBe(410);
    // No se le puede invitar ni recuperar mientras está suspendido.
    resetLimits();
    expect((await request(ctx.app).post(`/api/training/access/${id}/invite`).set(bearer(token))).body.invite.status).toBe('suspended');
    await request(ctx.app).post('/api/acceso/recuperar').send({ email: 'franco@example.com' });
    await settled();
    expect(ctx.sent).toHaveLength(2);
    // El alumno y lo que entrenó siguen ahí.
    expect(await ctx.repo.getStudent(id)).toBeDefined();
    expect(await ctx.repo.listSessions(id)).toHaveLength(1);

    const back = await request(ctx.app).post(`/api/training/access/${id}/reactivate`).set(bearer(token));
    expect(back.body.access.state).toBe('activada');
    expect((await request(ctx.app).post('/api/login').send({ username: 'franco', password: 'clave-original' })).status).toBe(200);
    // La sesión de antes de la suspensión no revive.
    expect((await request(ctx.app).get('/api/me').set(bearer(a.body.token))).status).toBe(401);
  });
});

describe('lo que ya existía', () => {
  test('un alumno anterior entra con su contraseña de siempre, sin activar nada', async () => {
    const ctx = build();
    const viejo = await ctx.repo.createStudent({ name: 'Alumno Viejo', username: 'viejo', password_hash: hashPassword('su-clave-de-siempre'), age: null, sex: null, goal: null, notes: null });
    // Así lo deja la migración: cuenta activa, anterior a las invitaciones.
    await ctx.access.patch(viejo.id, { legacy: true, activated_at: viejo.created_at });
    expect(accessState(await ctx.access.get(viejo.id))).toBe('activada');

    const login = await request(ctx.app).post('/api/login').send({ username: 'viejo', password: 'su-clave-de-siempre' });
    expect(login.status).toBe(200);
    const me = await request(ctx.app).get('/api/me').set(bearer(login.body.token));
    expect(me.status).toBe(200);
    expect(me.body.welcome).toMatchObject({ legacy: true });
    expect((await stateOf(ctx, viejo.id)).last_login_at).not.toBeNull();
    expect(ctx.sent).toHaveLength(0);
  });

  test('una sesión abierta antes de este cambio (sin fecha de emisión) sigue valiendo', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Franco Carra' });
    // Token con el formato anterior: sin `iat`.
    const { createHmac } = await import('crypto');
    const body = Buffer.from(JSON.stringify({ sub: 'student', sid: r.body.student.id, exp: Date.now() + 20 * 86_400_000, jti: 'viejo' })).toString('base64url');
    const old = `${body}.${createHmac('sha256', 'secreto-de-prueba').update(body).digest('base64url')}`;
    expect((await request(ctx.app).get('/api/me').set(bearer(old))).status).toBe(200);
  });

  test('el alta de siempre sigue igual: usuario y contraseña a la vista del profe', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Pedro Gómez' });
    expect(r.status).toBe(201);
    expect(r.body.password).toMatch(/^pedro-[a-z0-9]{6}$/);
    expect((await request(ctx.app).post('/api/login').send({ username: 'pedro', password: r.body.password })).status).toBe(200);
  });
});

describe('permisos', () => {
  test('el acceso de los alumnos lo maneja sólo el profe', async () => {
    const ctx = build();
    const r = await create(ctx, { name: 'Martina López', email: 'martina@example.com', invite: true });
    const otro = await create(ctx, { name: 'Franco Carra' });
    const id = r.body.student.id as string;
    const alumno = (await request(ctx.app).post('/api/login').send({ username: 'franco', password: otro.body.password })).body.token as string;

    for (const who of [{}, bearer(alumno)]) {
      expect((await request(ctx.app).get('/api/training/access').set(who)).status).toBe(401);
      expect((await request(ctx.app).get(`/api/training/access/${id}`).set(who)).status).toBe(401);
      expect((await request(ctx.app).post(`/api/training/access/${id}/invite`).set(who)).status).toBe(401);
      expect((await request(ctx.app).post(`/api/training/access/${id}/suspend`).set(who)).status).toBe(401);
      expect((await request(ctx.app).patch(`/api/training/access/${id}`).set(who).send({ email: 'x@example.com' })).status).toBe(401);
    }
    expect((await request(ctx.app).post('/api/me/acceso/bienvenida')).status).toBe(401);
    expect((await request(ctx.app).post('/api/training/access/00000000-0000-4000-8000-000000000000/invite').set(bearer(await coach(ctx)))).status).toBe(404);
    // La lista del profe trae el estado de cada uno.
    const all = await request(ctx.app).get('/api/training/access').set(bearer(await coach(ctx)));
    expect(all.body.access[id].state).toBe('enviada');
    expect(all.body.access[otro.body.student.id].state).toBe('activada');
  });
});
