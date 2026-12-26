/**
 * En qué entorno corre la app.
 *
 *   APP_ENV sin definir (o cualquier otro valor) → producción. Es el comportamiento de siempre.
 *   APP_ENV=staging → entorno de pruebas desplegado, con datos ficticios.
 *   APP_ENV=test    → pruebas automáticas (integración continua, corridas locales).
 *
 * Todo lo que sólo debe existir fuera de producción (datos ficticios, reinicio de
 * escenarios, bloqueo de correos) se enciende únicamente con `staging` o `test`.
 * Producción no define APP_ENV: ante la duda, se comporta como producción.
 */
export type AppEnv = 'production' | 'staging' | 'test';

export function appEnv(env: NodeJS.ProcessEnv = process.env): AppEnv {
  const v = (env.APP_ENV ?? '').trim().toLowerCase();
  return v === 'staging' || v === 'test' ? v : 'production';
}

/** Entorno de pruebas (staging o test): nunca producción. */
export function isTestEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return appEnv(env) !== 'production';
}
