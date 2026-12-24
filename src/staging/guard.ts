/**
 * Candados del entorno de pruebas. La regla es una sola: los datos ficticios y su
 * reinicio (que borra todo) sólo pueden correr sobre una base que sea de pruebas.
 *
 *   1. APP_ENV tiene que ser `staging` o `test`. Producción no define APP_ENV.
 *   2. La base tiene que estar vacía o tener la marca que deja el propio generador
 *      (tabla `staging_marker`). La base de producción tiene alumnos y no tiene la marca:
 *      aunque alguien apunte un entorno de pruebas a esa base por error, no arranca ni se borra.
 *
 * La tabla de la marca la crea el generador, no una migración: en producción no existe.
 */
import { Pool } from 'pg';
import { appEnv, isTestEnv } from '../env';

export const MARKER_TABLE = 'staging_marker';

export class StagingGuardError extends Error {}

export async function hasMarker(pool: Pool): Promise<boolean> {
  const t = await pool.query(`SELECT to_regclass('public.${MARKER_TABLE}') AS t`);
  if (!t.rows[0]?.t) return false;
  return (await pool.query(`SELECT 1 FROM ${MARKER_TABLE} LIMIT 1`)).rows.length > 0;
}

/** ¿Hay alumnos cargados? (si las tablas todavía no existen, no hay nada) */
export async function hasStudents(pool: Pool): Promise<boolean> {
  const t = await pool.query(`SELECT to_regclass('public.training_students') AS t`);
  if (!t.rows[0]?.t) return false;
  return (await pool.query('SELECT 1 FROM training_students LIMIT 1')).rows.length > 0;
}

/** Corta si el entorno no es de pruebas o si la base tiene datos sin la marca de pruebas. */
export async function assertStagingDatabase(pool: Pool): Promise<void> {
  if (!isTestEnv()) {
    throw new StagingGuardError('Los datos ficticios sólo se usan con APP_ENV=staging o APP_ENV=test. Este entorno es producción.');
  }
  if ((await hasStudents(pool)) && !(await hasMarker(pool))) {
    throw new StagingGuardError(
      'Esta base tiene alumnos y no está marcada como de pruebas: se trata como datos reales y no se toca. '
      + 'Un entorno de pruebas necesita su propia base, vacía.',
    );
  }
}

/** Deja la marca de «base de pruebas». Sólo se llama después de pasar `assertStagingDatabase`. */
export async function markStaging(pool: Pool, scenario: string): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS ${MARKER_TABLE} (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    env text NOT NULL,
    scenario text NOT NULL,
    seeded_at timestamptz NOT NULL DEFAULT now(),
    resets integer NOT NULL DEFAULT 0
  )`);
  await pool.query(
    `INSERT INTO ${MARKER_TABLE} (id, env, scenario) VALUES (true, $1, $2)
     ON CONFLICT (id) DO UPDATE SET env = $1, scenario = $2, seeded_at = now(), resets = ${MARKER_TABLE}.resets + 1`,
    [appEnv(), scenario],
  );
}

export async function markerInfo(pool: Pool): Promise<{ env: string; scenario: string; seeded_at: string; resets: number } | null> {
  if (!(await hasMarker(pool))) return null;
  const r = (await pool.query(`SELECT env, scenario, seeded_at, resets FROM ${MARKER_TABLE}`)).rows[0];
  return { env: r.env, scenario: r.scenario, seeded_at: new Date(r.seeded_at).toISOString(), resets: Number(r.resets) };
}
