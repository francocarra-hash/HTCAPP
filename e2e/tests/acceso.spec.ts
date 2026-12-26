/**
 * Bienvenida y acceso: el profe da de alta con invitación, el alumno activa su cuenta desde
 * el enlace del correo, ve la bienvenida una sola vez y puede recuperar su contraseña.
 * Los correos no salen: se leen de la bandeja del entorno de pruebas.
 */
import { expect, Page, test } from '@playwright/test';
import { correosPara, enlaceDe, entrar, entrarComoProfe, tokenProfe, vigilarErrores } from './cuentas';

const unico = (proyecto: string): string => `${proyecto}.${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

/** Alta por la API (para las pruebas que no son sobre el formulario). */
async function alta(request: Parameters<typeof tokenProfe>[0], nombre: string, email: string, invitar = true) {
  const r = await request.post('/api/training/students', {
    headers: { authorization: `Bearer ${await tokenProfe(request)}` },
    data: { name: nombre, email, invite: invitar },
  });
  expect(r.status()).toBe(201);
  const j = await r.json();
  return { id: j.student.id as string, usuario: j.student.username as string, inicial: j.password as string };
}

/** Toca algo que puede haber quedado debajo de la barra fija de abajo: primero lo lleva al centro de la pantalla. */
async function tocar(page: Page, testId: string): Promise<void> {
  const el = page.getByTestId(testId);
  await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await el.click();
}

async function crearClave(page: Page, clave: string): Promise<void> {
  await page.getByTestId('activar-clave').fill(clave);
  await page.getByTestId('activar-clave2').fill(clave);
  await page.getByTestId('activar-crear').click();
}

test.describe('bienvenida y acceso', () => {
  // Los frenos de frecuencia cuentan por conexión: se ponen en cero para que repetir las pruebas no los llene.
  test.beforeEach(async ({ request }) => {
    const r = await request.post('/api/staging/limites', { headers: { authorization: `Bearer ${await tokenProfe(request)}` } });
    expect(r.ok()).toBeTruthy();
  });

  test('alta con invitación → correo → activación → bienvenida una sola vez', async ({ page, request, browser }, info) => {
    const errores = vigilarErrores(page);
    const id = unico(info.project.name);
    const email = `martina.${id}@example.com`;

    // 1. El profe la da de alta con la opción de bienvenida (viene activada).
    await entrarComoProfe(page);
    await page.getByTestId('tab-alumnos').click();
    await page.getByRole('button', { name: /nuevo alumno/i }).first().click();
    await page.locator('#f-name').fill(`Martina ${id}`);
    await expect(page.getByTestId('alta-invitar')).toBeChecked();
    await expect(page.getByTestId('alumno-guardar')).toBeDisabled(); // con la invitación marcada, hace falta el correo
    await page.getByTestId('alta-correo').fill(email);
    await page.getByTestId('alumno-guardar').click();
    await expect(page.getByTestId('alta-invitacion-ok')).toContainText(email);

    // 2. El correo quedó en la bandeja de pruebas, con el texto de Nico y sin contraseña.
    const [correo] = await correosPara(request, email);
    expect(correo).toBeTruthy();
    expect(correo!.subject).toBe('Bienvenida a Autonom, Martina.');
    expect(correo!.text).toContain('Para comenzar, activá tu cuenta y creá tu contraseña.');
    expect(correo!.text).toContain('validez de 24 horas');
    expect(correo!.html).toContain('Activar mi cuenta');

    // 3. La alumna abre el enlace en su propio dispositivo.
    const ctx = await browser.newContext({ ...info.project.use });
    const suya = await ctx.newPage();
    const erroresSuya = vigilarErrores(suya);
    await suya.goto(enlaceDe(correo!));
    await expect(suya.getByTestId('activar-titulo')).toHaveText('Bienvenida a Autonom, Martina.');
    await expect(suya.getByTestId('activar-usuario')).not.toBeEmpty();
    const usuario = (await suya.getByTestId('activar-usuario').textContent())!.trim();

    // Requisitos a la vista: corta o distinta no pasa, y el enlace no se gasta por intentar.
    await suya.getByTestId('activar-clave').fill('corta');
    await suya.getByTestId('activar-clave2').fill('corta');
    await suya.getByTestId('activar-crear').click();
    await expect(suya.getByTestId('activar-error')).toContainText('8 caracteres');
    await suya.getByTestId('activar-clave').fill('una-clave-larga');
    await suya.getByTestId('activar-clave2').fill('otra-clave-larga');
    await suya.getByTestId('activar-crear').click();
    await expect(suya.getByTestId('activar-error')).toContainText('no coinciden');
    // Mostrar / ocultar.
    await expect(suya.getByTestId('activar-clave')).toHaveAttribute('type', 'password');
    await suya.getByRole('button', { name: 'Mostrar las contraseñas' }).click();
    await expect(suya.getByTestId('activar-clave')).toHaveAttribute('type', 'text');

    await crearClave(suya, 'mi-clave-de-martina');

    // 4. Queda adentro, con la bienvenida de tres pantallas. La clave del enlace ya no está en la dirección.
    await expect(suya.locator('html')).toHaveAttribute('data-rol', 'student');
    await expect(suya).toHaveURL(/\/$/);
    const bienvenida = suya.getByTestId('bienvenida');
    await expect(bienvenida).toBeVisible();
    await expect(suya.getByTestId('bienvenida-titulo')).toHaveText('Bienvenida, Martina.');
    await expect(bienvenida).toContainText('Tu proceso comienza acá.');
    // La bienvenida conserva su aspecto: la identidad nueva del panel entra recién al terminarla.
    await expect(suya.locator('html')).not.toHaveAttribute('data-panel', 'alumno');
    await suya.getByTestId('bienvenida-seguir').click();
    await expect(bienvenida).toContainText('Tu app');
    await suya.getByTestId('bienvenida-seguir').click();
    await expect(bienvenida).toContainText('Agregá Autonom a tu pantalla de inicio');
    await expect(suya.getByTestId('bienvenida-seguir')).toHaveText('Comenzar');
    await suya.getByTestId('bienvenida-seguir').click();
    await expect(bienvenida).toBeHidden();

    // 5. Cae en Hoy; como todavía no tiene planificación, se le avisa que está en preparación.
    await expect(suya.getByTestId('tab-hoy')).toHaveAttribute('aria-current', 'page');
    await expect(suya.getByTestId('hoy-preparando')).toContainText('Tu planificación está en preparación.');
    await expect(suya.locator('html')).toHaveAttribute('data-panel', 'alumno');
    await expect(suya.getByRole('heading', { level: 1 })).toHaveText('Hola, Martina.');

    // 6. Segundo ingreso: no vuelve a aparecer.
    await suya.reload();
    await expect(suya.getByTestId('tab-hoy')).toBeVisible();
    await expect(suya.getByTestId('bienvenida')).toHaveCount(0);
    expect(erroresSuya).toEqual([]);
    await ctx.close();

    // 7. Otro dispositivo (sin nada guardado): entra con su usuario y su contraseña, y tampoco aparece.
    const otro = await browser.newContext({ ...info.project.use });
    const p2 = await otro.newPage();
    await entrar(p2, usuario, 'mi-clave-de-martina');
    await expect(p2.locator('html')).toHaveAttribute('data-rol', 'student');
    await expect(p2.getByTestId('tab-hoy')).toBeVisible();
    await expect(p2.getByTestId('bienvenida')).toHaveCount(0);
    // El enlace ya usado no sirve más.
    await p2.goto(enlaceDe(correo!));
    await expect(p2.getByTestId('enlace-problema')).toContainText('Este enlace ya se usó');
    await otro.close();

    // 8. En la ficha, el profe la ve con la cuenta activada.
    await page.getByRole('button', { name: 'Listo' }).click();
    await page.getByRole('tab', { name: 'Datos' }).click();
    await expect(page.getByTestId('acceso-estado')).toHaveText('Cuenta activada');
    await expect(page.getByTestId('acceso-correo')).toHaveText(email);
    expect(errores).toEqual([]);
  });

  test('alta sin invitación: no sale correo; el profe la manda después, la reenvía y el enlace viejo deja de servir', async ({ page, request }, info) => {
    const id = unico(info.project.name);
    const email = `franco.${id}@example.com`;
    await entrarComoProfe(page);
    await page.getByTestId('tab-alumnos').click();
    await page.getByRole('button', { name: /nuevo alumno/i }).first().click();
    await page.locator('#f-name').fill(`Franco ${id}`);
    await page.getByTestId('alta-correo').fill(email);
    await page.getByTestId('alta-invitar').uncheck();
    await page.getByTestId('alumno-guardar').click();
    await expect(page.getByText('Acceso del alumno')).toBeVisible();
    await expect(page.getByTestId('alta-invitacion-ok')).toHaveCount(0);
    expect(await correosPara(request, email)).toHaveLength(0);

    await page.getByRole('button', { name: 'Listo' }).click();
    await page.getByRole('tab', { name: 'Datos' }).click();
    await expect(page.getByTestId('acceso-estado')).toHaveText('Sin invitación');
    await tocar(page, 'acceso-invitar');
    await expect(page.getByTestId('acceso-estado')).toHaveText('Invitación enviada');
    const [primero] = await correosPara(request, email);
    expect(primero!.subject).toBe('Bienvenido a Autonom, Franco.');

    // Suspender y reactivar desde la ficha.
    await tocar(page, 'acceso-suspender');
    await page.getByRole('button', { name: 'Suspender', exact: true }).click();
    await expect(page.getByTestId('acceso-estado')).toHaveText('Acceso suspendido');
    await tocar(page, 'acceso-reactivar');
    await expect(page.getByTestId('acceso-estado')).not.toHaveText('Acceso suspendido');

    // Un enlace anulado se explica solo.
    await page.goto(enlaceDe(primero!));
    await expect(page.getByTestId('enlace-problema')).toBeVisible();
  });

  test('¿olvidaste tu contraseña?: mensaje genérico, correo con enlace y contraseña nueva', async ({ page, request }, info) => {
    const id = unico(info.project.name);
    const email = `lucia.${id}@example.com`;
    const a = await alta(request, `Lucía ${id}`, email, false);

    await page.goto('/');
    await page.getByTestId('login-olvide').click();
    await page.getByTestId('recuperar-correo').fill(email);
    await page.getByTestId('recuperar-enviar').click();
    await expect(page.getByTestId('recuperar-ok')).toContainText('Si ese correo está registrado');

    await expect.poll(async () => (await correosPara(request, email)).filter((m) => m.kind === 'recovery').length).toBe(1);
    const correo = (await correosPara(request, email)).find((m) => m.kind === 'recovery')!;
    expect(correo.subject).toBe('Recuperá tu acceso a Autonom.');
    expect(correo.text).toContain('validez de 30 minutos');

    await page.goto(enlaceDe(correo));
    await expect(page.getByTestId('activar-usuario')).toHaveText(a.usuario);
    await crearClave(page, 'clave-recuperada-1');
    await expect(page.locator('html')).toHaveAttribute('data-rol', 'student');

    // La contraseña anterior ya no entra; la nueva sí (con el correo en lugar del usuario).
    const vieja = await request.post('/api/login', { data: { username: a.usuario, password: a.inicial } });
    expect(vieja.status()).toBe(401);
    const nueva = await request.post('/api/login', { data: { username: email, password: 'clave-recuperada-1' } });
    expect(nueva.status()).toBe(200);
  });

  test('un correo que no existe recibe exactamente la misma respuesta', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('login-olvide').click();
    await page.getByTestId('recuperar-correo').fill('no.existe.para.nada@example.com');
    await page.getByTestId('recuperar-enviar').click();
    await expect(page.getByTestId('recuperar-ok')).toContainText('Si ese correo está registrado');
  });
});
