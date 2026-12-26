/**
 * La sesión de entrenamiento del alumno (formato bitácora) y «hacerla otro día»:
 * una rutina indicada para otra fecha se abre desde el calendario, se empieza hoy,
 * se tildan series y, al guardar, queda como la práctica de hoy.
 */
import { expect, Page, test } from '@playwright/test';
import { entrarComoAlumno, vigilarErrores } from './cuentas';

// Cada tamaño de pantalla usa su propio alumno: la prueba guarda un entrenamiento.
const ALUMNO: Record<string, string> = { celular: 'demo.paula', escritorio: 'demo.ramiro' };

/** Busca en el calendario (esta semana y la que viene) un día con una práctica que se pueda hacer hoy. */
async function abrirPracticaDeOtroDia(page: Page): Promise<void> {
  const hacerla = page.locator('.hoy-day').getByRole('button', { name: 'Hacerla hoy' }).first();
  for (let semana = 0; semana < 2; semana++) {
    const dias = page.locator('.hoy-week button');
    for (let i = 0; i < 7; i++) {
      if ((await dias.nth(i).getAttribute('class'))?.includes('today')) continue;
      await dias.nth(i).click();
      if (await hacerla.isVisible().catch(() => false)) { await hacerla.click(); return; }
    }
    await page.getByLabel('Semana siguiente').click();
  }
  throw new Error('No hay ninguna práctica pendiente en otro día para este alumno.');
}

test('una práctica de otro día se hace hoy: series con tilde, descanso y queda guardada en el día de hoy', async ({ page }, info) => {
  const errores = vigilarErrores(page);
  await entrarComoAlumno(page, ALUMNO[info.project.name] ?? 'demo.paula');
  await abrirPracticaDeOtroDia(page);

  // Vista previa: se mira todo, y avisa que estaba indicada para otro día.
  const sesion = page.getByTestId('sesion');
  await expect(sesion).toBeVisible();
  await expect(sesion.getByText(/Estaba indicada para el .+, pero la podés hacer hoy\./)).toBeVisible();
  await sesion.getByRole('button', { name: 'Comenzar entrenamiento' }).first().click();
  await expect(page.locator('.tm-clock')).toBeVisible();
  await expect(sesion.getByTestId('ses-tarjeta').first()).toBeVisible();

  // Una tarjeta con series: al tildar, la fila queda hecha con lo indicado y aparece el descanso.
  const conSeries = sesion.locator('li.ex:has(.sets)').first();
  if (!(await conSeries.getAttribute('class'))?.includes('open')) await conSeries.locator('.ex-head').click();
  const tilde = conSeries.locator('.sets .ck').first();
  await tilde.click();
  await expect(tilde).toHaveAttribute('aria-pressed', 'true');
  await expect(conSeries.locator('.sets input').first()).not.toHaveValue('');
  await expect(page.locator('.ses-dock')).toBeVisible();
  await expect(page.locator('.tm-n')).toContainText(/^1 de \d+ series$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  // Finalizar y guardar: vuelve a Hoy y la práctica figura hecha hoy.
  await page.getByTestId('ses-finalizar').click();
  await page.getByRole('button', { name: 'Guardar entrenamiento' }).click();
  await expect(page.getByTestId('hoy-hecha').first()).toBeVisible();
  await expect(page.locator('.hoy-week button.today.sel')).toHaveCount(1);
  expect(errores).toEqual([]);
});
