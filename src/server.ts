/**
 * HTC Platform — armado de la aplicación.
 * Loads + validates + compiles the Canonical on startup (fail loudly),
 * then builds the REST API. `app.ts` la pone a escuchar; las pruebas de
 * integración y los datos ficticios de staging la arman igual, sin duplicar nada.
 */
import * as fs from 'fs';
import * as path from 'path';
import express from 'express';
import { Pool } from 'pg';
import { loadCanonical } from './canonical/loader';
import { compileCanonical } from './canonical/compiler';
import { InMemoryRepository, Repository } from './db/repository';
import { PgRepository } from './db/pg-repository';
import { runMigrations } from './db/migrate';
import { createRouter } from './api/router';
import { createRouterV3, loadCompiledV3 } from './api/router-v3';
import { InMemoryV3Repository, PgV3Repository } from './v3/repository';
import { authEnabled } from './api/auth';
import { createAuthRouter, createStudentRouter, createTrainingRouter } from './api/router-training';
import { createSocialRouter } from './api/router-social';
import { createCalendarRouter } from './api/router-calendar';
import { createCoachWellnessRouter, createStudentWellnessRouter } from './api/router-wellness';
import { InMemoryWellnessRepository, PgWellnessRepository } from './wellness/repository';
import { createCoachEvalRouter, createStudentEvalRouter } from './api/router-evals';
import { InMemoryEvalRepository, PgEvalRepository } from './evals/repository';
import { CompiledV3 } from './v3/canonical';
import { registerBackupSection, scheduleBackups } from './training/backup';
import { InMemoryTrainingRepository, PgTrainingRepository, TrainingRepository } from './training/repository';
import { appEnv, isTestEnv } from './env';
import { assertStagingDatabase } from './staging/guard';
import { createStagingRouter } from './staging/router';
import { InMemoryAccessRepository, PgAccessRepository, useAccess } from './access/repository';
import { mailerOf } from './access/service';
import { createCoachAccessRouter, createPublicAccessRouter, createStudentAccessRouter } from './api/router-access';

const CANONICAL_DIR = process.env.HTC_CANONICAL_DIR ?? path.join(__dirname, '..', 'canonical');
const WEB_DIST = path.join(__dirname, '..', 'web', 'dist');

/** v2 y v3 comparten la misma conexión: un solo pool por proceso. */
async function buildRepository(): Promise<{ repo: Repository; pool: Pool | null }> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn('[db] DATABASE_URL not set — using in-memory repository (data is lost on restart; NOT for the pilot)');
    return { repo: new InMemoryRepository(), pool: null };
  }
  const pool = new Pool({ connectionString: url, ssl: process.env.PGSSL === 'disable' ? undefined : { rejectUnauthorized: false } });
  const ran = await runMigrations(pool, path.join(__dirname, '..', 'migrations'));
  console.log(`[db] PostgreSQL connected${ran.length ? `; migrations applied: ${ran.join(', ')}` : '; schema up to date'}`);
  return { repo: new PgRepository(pool), pool };
}

export interface Server {
  app: express.Express;
  /** null cuando corre en memoria (sin DATABASE_URL). */
  pool: Pool | null;
  trainingRepo: TrainingRepository;
}

export async function createServer(): Promise<Server> {
  const env = appEnv();
  if (env === 'staging') {
    // Staging nunca corre "a medias": base propia, contraseña propia y secreto propio.
    for (const k of ['DATABASE_URL', 'HTC_AUTH_PASSWORD', 'HTC_AUTH_SECRET']) {
      if (!process.env[k]) throw new Error(`APP_ENV=staging necesita ${k} (propia de staging, distinta de la de producción)`);
    }
  }
  const { canonical, warnings } = loadCanonical(CANONICAL_DIR);
  for (const w of warnings) console.warn(`[canonical] ${w.file} ${w.id}: ${w.message}`);
  const compiled = compileCanonical(canonical);
  console.log(`[canonical] loaded v${canonical.version}: ${canonical.domains.length} domains, ${canonical.capacities.length} capacities, ${canonical.tests.length} tests, ${canonical.standards.length} standards`);
  console.log(`[auth] ${authEnabled() ? 'coach login ENABLED' : 'DISABLED (set HTC_AUTH_PASSWORD to enable — required for any hosted deploy)'}`);

  const { repo, pool } = await buildRepository();
  // Un entorno de pruebas sólo arranca sobre una base vacía o marcada como de pruebas: nunca sobre datos reales.
  if (isTestEnv() && pool) {
    try {
      await assertStagingDatabase(pool);
    } catch (e) {
      await pool.end();
      throw e;
    }
  }
  const app = express();
  if (isTestEnv()) {
    console.log(`[entorno] ${env.toUpperCase()}: datos ficticios, correo bloqueado`);
    // Que ningún buscador indexe el entorno de pruebas.
    app.use((_req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });
  }
  // Público y sin datos: la web lo usa para avisar con un cartel cuando no es la app real.
  app.get('/api/entorno', (_req, res) => { res.json({ env }); });
  // 1 MB: fotos de perfil (ya achicadas) y notas largas pegadas de Evernote.
  app.use(express.json({ limit: '1mb' }));

  // ── HTC v3 (OS v3.0 — C-1..C-5 resueltos). Se monta antes que /api para
  // que /api/v3/* no quede capturado por el router v2.
  // El filtro de salud de Evaluaciones usa el mismo catálogo; si no carga, queda la decisión manual.
  let healthCatalog: CompiledV3 | null = null;
  try {
    const compiledV3 = loadCompiledV3();
    healthCatalog = compiledV3;
    for (const w of compiledV3.warnings) console.warn(`[canonical-v3] ${w}`);
    // Misma política que v2: PostgreSQL si hay DATABASE_URL, memoria si no.
    const repoV3 = pool ? new PgV3Repository(pool) : new InMemoryV3Repository();
    console.log(`[v3] persistencia: ${pool ? 'PostgreSQL' : 'in-memory (los datos se pierden al reiniciar)'}`);
    app.use('/api/v3', createRouterV3(compiledV3, repoV3));
    console.log(
      `[canonical-v3] cargado OS v${compiledV3.raw.versions.os_version}: ` +
      `${compiledV3.raw.domains.length} dominios, ${compiledV3.raw.tests.length} tests, ` +
      `${compiledV3.movementLevelsOrdered.length} niveles de Movement`,
    );
  } catch (e) {
    console.error(`[canonical-v3] NO disponible: ${e instanceof Error ? e.message : e}`);
  }

  // Alumnos y sesiones de entrenamiento. Login con rol (coach / alumno) antes que
  // el router v2, que tiene su propio /login de un solo usuario.
  const trainingRepo = pool ? new PgTrainingRepository(pool) : new InMemoryTrainingRepository();
  // Acceso de los alumnos (invitación, activación, recuperación, suspensión): se registra antes
  // de armar las rutas, porque el login y las rutas del alumno consultan el estado de cada acceso.
  const accessRepo = pool ? new PgAccessRepository(pool) : new InMemoryAccessRepository(trainingRepo);
  useAccess(trainingRepo, accessRepo);
  registerBackupSection('acceso', () => accessRepo.dump());
  console.log(`[correo] ${{ resend: 'envío a alumnos ACTIVADO (Resend)', capture: 'entorno de pruebas: los correos no salen, quedan en la bandeja de pruebas', off: 'envío a alumnos apagado (falta RESEND_API_KEY)' }[mailerOf(trainingRepo).mode]}`);
  app.use('/api', createAuthRouter(trainingRepo));
  app.use('/api/acceso', createPublicAccessRouter(trainingRepo));
  // Reinicio de datos ficticios: la ruta ni siquiera existe fuera de staging/test.
  if (isTestEnv() && pool) app.use('/api/staging', createStagingRouter(pool));
  // Wellness va antes: sus rutas viven debajo de /api/training y /api/me.
  const wellnessRepo = pool ? new PgWellnessRepository(pool) : new InMemoryWellnessRepository();
  registerBackupSection('wellness', () => wellnessRepo.dump());
  app.use('/api/training/wellness', createCoachWellnessRouter(trainingRepo, wellnessRepo));
  app.use('/api/me/wellness', createStudentWellnessRouter(trainingRepo, wellnessRepo));
  // Evaluaciones: igual que Wellness, sus rutas viven debajo de /api/training y /api/me.
  const evalRepo = pool ? new PgEvalRepository(pool) : new InMemoryEvalRepository();
  registerBackupSection('evaluaciones', () => evalRepo.dump());
  app.use('/api/training/evals', createCoachEvalRouter(trainingRepo, evalRepo, healthCatalog));
  app.use('/api/me/evals', createStudentEvalRouter(trainingRepo, evalRepo));
  app.use('/api/training/access', createCoachAccessRouter(trainingRepo));
  app.use('/api/me/acceso', createStudentAccessRouter(trainingRepo));
  app.use('/api/training', createTrainingRouter(trainingRepo));
  app.use('/api/me', createStudentRouter(trainingRepo));
  app.use('/api/social', createSocialRouter(trainingRepo));
  // Sin login: lo abre el calendario del teléfono con la clave del enlace.
  app.use('/api/calendar', createCalendarRouter(trainingRepo));
  // Copia de seguridad por mail todos los viernes (si está configurado el envío).
  scheduleBackups(trainingRepo);

  // Single mount point: everything under /api (auth middleware guards it).
  app.use('/api', createRouter(compiled, repo));

  // Serve the coach frontend (web/dist) when built.
  if (fs.existsSync(WEB_DIST)) {
    app.use(express.static(WEB_DIST));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(WEB_DIST, 'index.html'));
    });
    console.log('[web] serving coach frontend from web/dist');
  }

  return { app, pool, trainingRepo };
}
