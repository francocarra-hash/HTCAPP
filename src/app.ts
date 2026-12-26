/**
 * HTC Platform — application entry point: arma la app y la pone a escuchar.
 */
import { createServer } from './server';
import { appEnv } from './env';
import { seedIfEmpty } from './staging/seed';

const PORT = Number(process.env.PORT ?? 3000);

async function main(): Promise<void> {
  const { app, pool } = await createServer();
  app.listen(PORT, () => {
    console.log(`HTC Platform listening on :${PORT}`);
    // Staging recién creado: se carga solo el escenario ficticio (nunca pisa datos existentes).
    if (appEnv() === 'staging' && pool) {
      seedIfEmpty(pool, `http://127.0.0.1:${PORT}`).catch((e) => console.error('[staging] no se pudo cargar el escenario:', e instanceof Error ? e.message : e));
    }
  });
}

main().catch((err) => {
  console.error('Startup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
