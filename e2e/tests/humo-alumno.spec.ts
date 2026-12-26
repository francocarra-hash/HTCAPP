import { expect, test } from '@playwright/test';
import { ALUMNOS, entrarComoAlumno, vigilarErrores } from './cuentas';

test.describe('alumno', () => {
  test('una alumna presencial entra y recorre sus secciones', async ({ page }) => {
    const errores = vigilarErrores(page);
    await entrarComoAlumno(page, ALUMNOS.presencial.usuario);
    for (const tab of ['hoy', 'wellness', 'progreso', 'historial', 'comunidad', 'perfil']) {
      await page.getByTestId(`tab-${tab}`).click();
      await expect(page.getByTestId(`tab-${tab}`)).toHaveAttribute('aria-current', 'page');
    }
    expect(errores).toEqual([]);
  });

  test('la primera vez ve la bienvenida, la recorre y queda en su pantalla de hoy', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.nueva.usuario, { primeraVez: true });
    const bienvenida = page.getByRole('dialog', { name: 'Bienvenida' });
    await expect(bienvenida).toBeVisible();
    await bienvenida.getByRole('button', { name: 'Seguir' }).click();
    await bienvenida.getByRole('button', { name: 'Seguir' }).click();
    await bienvenida.getByRole('button', { name: 'Empezar' }).click();
    await expect(bienvenida).toBeHidden();
    await expect(page.getByTestId('tab-hoy')).toHaveAttribute('aria-current', 'page');
  });

  test('un alumno asincrónico ve en el historial las rutinas que hizo por su cuenta', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.asincronico.usuario);
    await page.getByTestId('tab-historial').click();
    await expect(page.getByText(/Cuerpo completo en casa/).first()).toBeVisible();
  });

  test('cierra sesión y vuelve a la pantalla de ingreso', async ({ page }) => {
    await entrarComoAlumno(page, ALUMNOS.presencial.usuario);
    await page.getByTestId('tab-perfil').click();
    await page.getByRole('button', { name: /cerrar sesión/i }).click();
    await expect(page.getByTestId('login')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-rol', 'login');
  });

  test('un alumno no llega a los datos del profe aunque los pida directo', async ({ page, request }) => {
    await entrarComoAlumno(page, ALUMNOS.presencial.usuario);
    const token = await page.evaluate(() => localStorage.getItem('htc_token'));
    expect(token).toBeTruthy();
    for (const ruta of ['/api/training/students', '/api/training/finance', '/api/staging/status']) {
      const r = await request.get(ruta, { headers: { authorization: `Bearer ${token}` } });
      expect(r.status(), ruta).toBe(401);
    }
  });
});
