/**
 * Rutas del entorno de pruebas. Sólo se montan con APP_ENV=staging o test
 * (ver server.ts): en producción no existen.
 *
 *   GET  /api/staging/status  → qué escenario está cargado y qué cuentas ficticias hay.
 *   POST /api/staging/reset   → borra todo y vuelve a cargar el escenario ficticio.
 *
 * Las dos piden el token del profe de ESTE entorno (su contraseña es propia de staging).
 */
import { Request, Response, Router } from 'express';
import { Pool } from 'pg';
import { bearer, readToken } from '../api/auth';
import { appEnv } from '../env';
import { markerInfo, StagingGuardError } from './guard';
import { resetAndSeed, scenarioAccounts, SCENARIO } from './seed';

let running = false;

export function createStagingRouter(pool: Pool): Router {
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    if (readToken(bearer(req))?.sub === 'coach') return next();
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Hace falta entrar como profe de este entorno.' });
  });

  router.get('/status', (_req, res) => {
    Promise.all([markerInfo(pool), scenarioAccounts(pool)])
      .then(([marker, accounts]) => res.json({ env: appEnv(), scenario: SCENARIO, marker, accounts }))
      .catch((e: Error) => res.status(500).json({ error: 'STATUS_FAILED', message: e.message }));
  });

  router.post('/reset', (req, res) => {
    if (running) {
      res.status(409).json({ error: 'RESET_RUNNING', message: 'Ya hay un reinicio en curso.' });
      return;
    }
    running = true;
    // El generador carga los datos llamando a la propia app, por su dirección interna.
    const port = req.socket.localPort;
    resetAndSeed(pool, `http://127.0.0.1:${port}`)
      .then((summary) => res.json({ ok: true, ...summary }))
      .catch((e: Error) => {
        console.error('[staging] reinicio fallido:', e.message);
        res.status(e instanceof StagingGuardError ? 403 : 500).json({ error: e instanceof StagingGuardError ? 'NOT_A_TEST_DATABASE' : 'RESET_FAILED', message: e.message });
      })
      .finally(() => { running = false; });
  });

  return router;
}
