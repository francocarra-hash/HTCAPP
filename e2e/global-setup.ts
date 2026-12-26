/**
 * Antes de cualquier prueba: confirmar que la app a probar es un entorno de pruebas.
 * La app real responde `production` en /api/entorno, y ahí no se corre nada.
 */
import type { FullConfig } from '@playwright/test';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const base = config.projects[0]?.use.baseURL;
  if (!base) throw new Error('Falta E2E_BASE_URL.');
  let env: string | undefined;
  try {
    const r = await fetch(new URL('/api/entorno', base));
    env = r.ok ? ((await r.json()) as { env?: string }).env : undefined;
  } catch (e) {
    throw new Error(`No se pudo consultar ${base}/api/entorno: ¿está levantada la app? (${e instanceof Error ? e.message : e})`);
  }
  if (env !== 'staging' && env !== 'test') {
    throw new Error(`${base} no se identifica como entorno de pruebas (respondió «${env ?? 'nada'}»). Estas pruebas no corren contra la app real.`);
  }
}
