/**
 * Cuentas ficticias y pasos comunes. Las claves llegan por variables de entorno:
 * nunca se escriben en el repositorio.
 *
 *   E2E_COACH_PASSWORD     clave del profe del entorno de pruebas (por defecto, HTC_AUTH_PASSWORD)
 *   E2E_STUDENT_PASSWORD   clave de los alumnos ficticios (por defecto, STAGING_STUDENT_PASSWORD)
 */
import { expect, Page } from '@playwright/test';

const clave = (nombres: string[]): string => {
  for (const n of nombres) if (process.env[n]) return process.env[n]!;
  throw new Error(`Falta la variable ${nombres[0]} con la clave del entorno de pruebas.`);
};

export const PROFE = { usuario: process.env.E2E_COACH_USER ?? 'profe', clave: () => clave(['E2E_COACH_PASSWORD', 'HTC_AUTH_PASSWORD']) };
export const claveAlumno = (): string => clave(['E2E_STUDENT_PASSWORD', 'STAGING_STUDENT_PASSWORD']);

/** Alumnos del escenario ficticio (ver src/staging/scenario.ts). */
export const ALUMNOS = {
  presencial: { usuario: 'demo.lucia', nombre: 'Lucía Demo' },
  asincronico: { usuario: 'demo.tomas', nombre: 'Tomás Inventado' },
  vencido: { usuario: 'demo.joaquin', nombre: 'Joaquín Simulado' },
  nueva: { usuario: 'demo.ines', nombre: 'Inés Nueva' },
} as const;

export async function entrar(page: Page, usuario: string, claveDe: string): Promise<void> {
  await page.goto('/');
  await page.getByTestId('login-usuario').fill(usuario);
  await page.getByTestId('login-clave').fill(claveDe);
  await page.getByTestId('login-entrar').click();
}

export async function entrarComoProfe(page: Page): Promise<void> {
  await entrar(page, PROFE.usuario, PROFE.clave());
  await expect(page.locator('html')).toHaveAttribute('data-rol', 'coach');
}

/**
 * Entra como alumno. La primera vez la app muestra una bienvenida de tres pasos que tapa
 * la pantalla; salvo que la prueba sea justamente sobre eso, se entra como alguien que ya la vio.
 */
export async function entrarComoAlumno(page: Page, usuario: string, opciones: { primeraVez?: boolean } = {}): Promise<void> {
  if (!opciones.primeraVez) await page.addInitScript(() => localStorage.setItem('autonom-bienvenida', '1'));
  await entrar(page, usuario, claveAlumno());
  await expect(page.locator('html')).toHaveAttribute('data-rol', 'student');
}

/** Junta los errores de JavaScript de la página: una prueba de humo no debería dejar ninguno. */
export function vigilarErrores(page: Page): string[] {
  const errores: string[] = [];
  page.on('pageerror', (e) => errores.push(e.message));
  return errores;
}
