/**
 * Hoy del alumno con la identidad nueva (marfil, verde bosque, dorado; título en serif).
 * Las pruebas no dependen del día de la semana: el escenario ficticio se arma respecto de hoy.
 */
import { expect, test } from '@playwright/test';
import { ALUMNOS, entrarComoAlumno, entrarComoProfe, vigilarErrores } from './cuentas';

const fondo = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const sinDesborde = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe('Hoy del alumno', () => {
  test('saluda por el nombre, muestra un bloque principal y entra en el ancho de la pantalla', async ({ page }) => {
    const errores = vigilarErrores(page);
    await entrarComoAlumno(page, ALUMNOS.asincronico.usuario);
    await expect(page.locator('html')).toHaveAttribute('data-panel', 'alumno');
    await expect(page.locator('.au-brand')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hola, Tomás.');
    await expect(page.getByRole('heading', { level: 1 }).locator('em')).toHaveText('Tomás.');
    // Siempre hay un bloque que dice qué hay hoy: práctica, clase, descanso, hecho o planificación en preparación.
    await expect(page.locator('.hoy-day .au-block').first()).toBeVisible();
    await expect(page.getByLabel('Calendario').locator('.hoy-week button')).toHaveCount(7);
    await expect(page.locator('.hoy-week button.sel')).toHaveCount(1);
    expect(await sinDesborde(page)).toBe(true);
    // Las seis secciones siguen en la navegación, y el final de la página no queda tapado por ella.
    await expect(page.locator('nav.tabs button')).toHaveCount(6);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const ultimo = await page.locator('.hoy').evaluate((el) => el.getBoundingClientRect().bottom);
    const barra = await page.locator('nav.tabs').evaluate((el) => el.getBoundingClientRect().top);
    expect(ultimo).toBeLessThanOrEqual(barra);
    expect(errores).toEqual([]);
  });

  test('en pantalla ancha va en dos columnas; en el celular, una debajo de la otra', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.asincronico.usuario);
    const principal = (await page.locator('.hoy-main').boundingBox())!;
    const lateral = (await page.locator('.hoy-side').boundingBox())!;
    const ancho = page.viewportSize()!.width;
    if (ancho >= 768) {
      expect(lateral.x).toBeGreaterThanOrEqual(principal.x + principal.width - 1);
      expect(Math.abs(lateral.y - principal.y)).toBeLessThan(4);
      // Usa el ancho disponible (hasta un tope cómodo de lectura): no queda como un celular chico centrado.
      expect(principal.width + lateral.width).toBeGreaterThan(Math.min(ancho * 0.85, 1000));
      expect(principal.width + lateral.width).toBeLessThanOrEqual(1100);
    } else {
      expect(lateral.y).toBeGreaterThanOrEqual(principal.y + principal.height - 1);
      expect(principal.width).toBeGreaterThan(ancho * 0.85);
    }
  });

  test('elegir otro día cambia lo que se muestra, y «Hoy» vuelve', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.asincronico.usuario);
    await expect(page.locator('.hoy-day-k')).toHaveCount(0);
    const dias = page.locator('.hoy-week button');
    const otro = dias.nth((await dias.nth(0).getAttribute('aria-pressed')) === 'true' ? 1 : 0);
    await otro.click();
    await expect(otro).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.hoy-day-k')).toBeVisible();
    await expect(page.locator('.hoy-day .au-block').first()).toBeVisible();
    // El día de hoy queda distinguido aunque no sea el elegido.
    await expect(page.locator('.hoy-week button.today:not(.sel)')).toHaveCount(1);
    await page.getByLabel('Semana siguiente').click();
    await expect(page.locator('.hoy-week button.today')).toHaveCount(0);
    await page.getByLabel('Calendario').getByRole('button', { name: 'Hoy', exact: true }).click();
    await expect(page.locator('.hoy-week button.today.sel')).toHaveCount(1);
    await expect(page.locator('.hoy-day-k')).toHaveCount(0);
  });

  test('un hábito se marca y se desmarca desde Hoy', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.asincronico.usuario);
    const habito = page.locator('button.hoy-hab').first();
    await expect(habito).toBeVisible();
    const antes = await habito.getAttribute('aria-checked');
    const despues = antes === 'true' ? 'false' : 'true';
    await habito.click();
    await expect(habito).toHaveAttribute('aria-checked', despues);
    // Queda como estaba, para no cambiarle los datos a las otras pruebas.
    await habito.click();
    await expect(habito).toHaveAttribute('aria-checked', antes!);
  });

  test('la alumna nueva ve su saludo y un estado informativo, sin secciones vacías', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.nueva.usuario);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hola, Inés.');
    await expect(page.locator('.hoy-day .au-block').first()).toBeVisible();
    await expect(page.locator('.hoy-habits')).toHaveCount(0);
    expect(await sinDesborde(page)).toBe(true);
  });

  test('las otras secciones conservan su título y sus funciones', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.presencial.usuario);
    for (const [tab, titulo] of [['wellness', 'Wellness'], ['progreso', 'Progreso'], ['historial', 'Historial'], ['comunidad', 'Comunidad'], ['perfil', 'Perfil']] as const) {
      await page.getByTestId(`tab-${tab}`).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(titulo);
      await expect.poll(() => sinDesborde(page), { message: tab }).toBe(true);
    }
    // Desde el perfil se llega con el avatar; el logo vuelve a Hoy.
    await page.locator('.au-brand').click();
    await expect(page.getByTestId('tab-hoy')).toHaveAttribute('aria-current', 'page');
    await page.getByRole('button', { name: 'Perfil', exact: true }).first().click();
    await expect(page.getByTestId('tab-perfil')).toHaveAttribute('aria-current', 'page');
  });

  test('modo claro y oscuro: el fondo es el de la identidad nueva y el botón los alterna', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await entrarComoAlumno(page, ALUMNOS.asincronico.usuario);
    expect(await fondo(page)).toBe('rgb(248, 246, 239)');
    await page.getByRole('button', { name: /modo noche/i }).click();
    await expect.poll(() => fondo(page)).toBe('rgb(16, 28, 23)');
    await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#101C17');
    await page.getByRole('button', { name: /modo día/i }).click();
    await expect.poll(() => fondo(page)).toBe('rgb(248, 246, 239)');
  });

  test('el panel del profe no cambia de aspecto', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await entrarComoProfe(page);
    await expect(page.locator('html')).not.toHaveAttribute('data-panel', 'alumno');
    expect(await fondo(page)).toBe('rgb(237, 234, 227)');
  });
});
