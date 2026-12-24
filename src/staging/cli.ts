/**
 * Reinicio del escenario ficticio desde la consola:
 *
 *   APP_ENV=test DATABASE_URL=postgres://… npm run staging:reset
 *
 * Levanta la app en un puerto interno, borra la base de pruebas y vuelve a cargarla.
 * Se niega a correr en producción o sobre una base que no sea de pruebas.
 */
import { once } from 'events';
import { AddressInfo } from 'net';
import { isTestEnv } from '../env';
import { createServer } from '../server';
import { resetAndSeed } from './seed';

async function main(): Promise<void> {
  if (!isTestEnv()) throw new Error('Hace falta APP_ENV=staging o APP_ENV=test. Sin eso el entorno es producción y no se toca.');
  if (!process.env.DATABASE_URL) throw new Error('Hace falta DATABASE_URL apuntando a la base de pruebas.');
  const { app, pool } = await createServer();
  const srv = app.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  try {
    const r = await resetAndSeed(pool!, `http://127.0.0.1:${(srv.address() as AddressInfo).port}`);
    console.log(`Escenario «${r.scenario}» cargado en ${(r.ms / 1000).toFixed(1)} s (hoy = ${r.today})`);
    for (const [k, v] of Object.entries(r.counts)) console.log(`  ${k.replace(/_/g, ' ')}: ${v}`);
  } finally {
    srv.close();
    await pool!.end();
  }
}

main().then(() => process.exit(0)).catch((e) => {
  console.error('No se pudo reiniciar:', e instanceof Error ? e.message : e);
  process.exit(1);
});
