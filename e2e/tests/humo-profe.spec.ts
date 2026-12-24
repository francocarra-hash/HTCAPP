import { expect, test } from '@playwright/test';
import { ALUMNOS, entrar, entrarComoProfe, PROFE, vigilarErrores } from './cuentas';

test.describe('profe', () => {
  test('la pantalla de ingreso avisa que es un entorno de pruebas', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('login')).toBeVisible();
    await expect(page.getByTestId('entorno')).toHaveText(/entorno de pruebas/i);
  });

  test('con una clave equivocada no entra y lo dice', async ({ page }) => {
    await entrar(page, PROFE.usuario, 'una-clave-que-no-es');
    await expect(page.getByTestId('login-error')).toHaveText(/incorrectos/i);
    await expect(page.locator('html')).toHaveAttribute('data-rol', 'login');
  });

  test('entra, recorre las secciones y ve a los alumnos ficticios', async ({ page }) => {
    const errores = vigilarErrores(page);
    await entrarComoProfe(page);
    for (const tab of ['hoy', 'alumnos', 'planificar', 'mas']) await expect(page.getByTestId(`tab-${tab}`)).toBeVisible();

    await page.getByTestId('tab-alumnos').click();
    for (const a of Object.values(ALUMNOS)) await expect(page.getByText(a.nombre).first()).toBeVisible();

    await page.getByTestId('tab-planificar').click();
    await page.getByTestId('tab-mas').click();
    await page.getByTestId('tab-hoy').click();
    await expect(page.getByTestId('tab-hoy')).toHaveAttribute('aria-current', 'page');
    expect(errores).toEqual([]);
  });

  test('abre la ficha de una alumna y ve su última sesión y lo que tiene asignado', async ({ page }) => {
    const errores = vigilarErrores(page);
    await entrarComoProfe(page);
    await page.getByTestId('tab-alumnos').click();
    await page.getByText(ALUMNOS.presencial.nombre).first().click();
    await expect(page.getByRole('heading', { name: ALUMNOS.presencial.nombre })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Última sesión' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Asignada/ }).first()).toBeVisible();
    expect(errores).toEqual([]);
  });
});
