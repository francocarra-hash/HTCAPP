/**
 * Rutas del entorno de pruebas. Sólo se montan con APP_ENV=staging o test
 * (ver server.ts): en producción no existen.
 *
 *   GET  /api/staging/status  → qué escenario está cargado y qué cuentas ficticias hay.
 *   POST /api/staging/reset   → borra todo y vuelve a cargar el escenario ficticio.
 *   GET  /api/staging/correos → los correos que la app «mandó» acá (no salen: quedan en esta bandeja).
 *   POST /api/staging/limites → pone en cero los frenos de frecuencia (para repetir las pruebas).
 *
 * Todas piden el token del profe de ESTE entorno (su contraseña es propia de staging).
 */
import { Request, Response, Router } from 'express';
import { Pool } from 'pg';
import { bearer, readToken } from '../api/auth';
import { appEnv } from '../env';
import { markerInfo, StagingGuardError } from './guard';
import { resetAndSeed, scenarioAccounts, SCENARIO } from './seed';
import { capturedMail } from '../mail/mailer';
import { resetLimits } from '../access/service';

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

  // La bandeja de pruebas: para revisar el diseño de los correos y seguir sus enlaces sin mandar nada.
  router.get('/correos', (_req, res) => {
    res.json({ mail: capturedMail().map((m) => ({ at: m.at, kind: m.kind, to: m.to, subject: m.subject, text: m.text, html: m.html })) });
  });

  // Los frenos de frecuencia (invitaciones, recuperación) viven en memoria: las pruebas los ponen en cero.
  router.post('/limites', (_req, res) => {
    resetLimits();
    res.json({ ok: true });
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
