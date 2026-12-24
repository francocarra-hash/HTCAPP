/**
 * Los candados del entorno de pruebas, comprobados sobre PostgreSQL:
 * nada de lo ficticio puede correr en producción ni sobre una base con datos reales,
 * y un entorno de pruebas nunca manda correo.
 */
import { createServer } from '../../src/server';
import { assertStagingDatabase, StagingGuardError } from '../../src/staging/guard';
import { resetAndSeed, vaciar } from '../../src/staging/seed';
import { mailConfig, sendBackup } from '../../src/training/backup';
import { PgTrainingRepository } from '../../src/training/repository';
import { App, CLAVE_PROFE, contar, exigirEntornoDePrueba, levantar } from './helpers';

let app: App;
let profe: string;

beforeAll(async () => {
  exigirEntornoDePrueba();
  app = await levantar();
  await resetAndSeed(app.pool, app.base);
  profe = (await app.login('profe', CLAVE_PROFE)).body.token;
});
afterAll(async () => { await app?.close(); });

/** Corre algo como si el entorno fuera otro y después lo deja como estaba. */
async function conEntorno<T>(cambios: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const antes = Object.fromEntries(Object.keys(cambios).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(cambios)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

describe('correo', () => {
  const smtp = { HTC_SMTP_USER: 'alguien@example.com', HTC_SMTP_PASS: 'clave-de-aplicacion', HTC_BACKUP_TO: 'otro@example.com' };

  test('en producción el correo se configura con esas variables; en staging y test queda bloqueado igual', () => {
    expect(mailConfig({ ...smtp })?.to).toBe('otro@example.com');
    expect(mailConfig({ ...smtp, APP_ENV: 'staging' })).toBeNull();
    expect(mailConfig({ ...smtp, APP_ENV: 'test' })).toBeNull();
  });

  test('aunque alguien cargue las variables de correo, el entorno de pruebas no manda nada', async () => {
    await conEntorno(smtp, async () => {
      const r = await app.api(profe)('POST', '/api/training/backup/send');
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('NOT_CONFIGURED');
      // Ni siquiera armando la configuración a mano: el envío mismo está bloqueado.
      const st = await sendBackup(new PgTrainingRepository(app.pool), { host: 'smtp.example.com', port: 465, user: smtp.HTC_SMTP_USER, pass: smtp.HTC_SMTP_PASS, to: smtp.HTC_BACKUP_TO });
      expect(st.ok).toBe(false);
      expect(st.error).toMatch(/Correo bloqueado/);
    });
  });
});

describe('producción no se toca', () => {
  test('sin APP_ENV (producción) el generador y el borrado se niegan, y no se pierde nada', async () => {
    const antes = await contar(app.pool, 'training_students');
    await conEntorno({ APP_ENV: undefined }, async () => {
      await expect(assertStagingDatabase(app.pool)).rejects.toBeInstanceOf(StagingGuardError);
      await expect(vaciar(app.pool)).rejects.toBeInstanceOf(StagingGuardError);
      await expect(resetAndSeed(app.pool, app.base)).rejects.toBeInstanceOf(StagingGuardError);
    });
    await conEntorno({ APP_ENV: 'production' }, async () => {
      await expect(resetAndSeed(app.pool, app.base)).rejects.toBeInstanceOf(StagingGuardError);
    });
    expect(await contar(app.pool, 'training_students')).toBe(antes);
  });

  test('en producción las rutas de reinicio no existen, ni con la clave del profe', async () => {
    const prod = await conEntorno({ APP_ENV: undefined }, () => levantar());
    try {
      expect((await prod.api()('GET', '/api/entorno')).body).toEqual({ env: 'production' });
      const token = (await prod.login('profe', CLAVE_PROFE)).body.token;
      expect(token).toBeTruthy();
      const antes = await contar(app.pool, 'training_students');
      for (const [m, p] of [['POST', '/api/staging/reset'], ['GET', '/api/staging/status']] as const) {
        expect((await prod.api(token)(m, p)).status).toBe(404);
      }
      expect(await contar(app.pool, 'training_students')).toBe(antes);
    } finally {
      await prod.close();
    }
  });

  test('una base con alumnos y sin la marca de pruebas se trata como real: ni arranca ni se borra', async () => {
    const marca = (await app.pool.query('SELECT * FROM staging_marker')).rows[0];
    const antes = await contar(app.pool, 'training_students');
    await app.pool.query('DELETE FROM staging_marker');
    try {
      await expect(assertStagingDatabase(app.pool)).rejects.toThrow(/no está marcada como de pruebas/);
      await expect(resetAndSeed(app.pool, app.base)).rejects.toBeInstanceOf(StagingGuardError);
      // Un entorno de pruebas apuntado por error a esa base no llega a arrancar.
      await expect(createServer()).rejects.toThrow(/no está marcada como de pruebas/);
      // Y la ruta de reinicio responde que no, sin borrar.
      const r = await app.api(profe)('POST', '/api/staging/reset');
      expect(r.status).toBe(403);
      expect(r.body.error).toBe('NOT_A_TEST_DATABASE');
      expect(await contar(app.pool, 'training_students')).toBe(antes);
    } finally {
      await app.pool.query('INSERT INTO staging_marker (id, env, scenario, seeded_at, resets) VALUES (true, $1, $2, $3, $4)', [marca.env, marca.scenario, marca.seeded_at, marca.resets]);
    }
  });

  test('staging no arranca a medias: exige base, clave y secreto propios', async () => {
    for (const falta of ['DATABASE_URL', 'HTC_AUTH_PASSWORD', 'HTC_AUTH_SECRET']) {
      await conEntorno({ APP_ENV: 'staging', [falta]: undefined }, async () => {
        await expect(createServer()).rejects.toThrow(new RegExp(`APP_ENV=staging necesita ${falta}`));
      });
    }
  });
});

describe('identificación del entorno', () => {
  test('la app dice que es un entorno de pruebas y pide que no la indexen', async () => {
    const r = await fetch(`${app.base}/api/entorno`);
    expect(await r.json()).toEqual({ env: 'test' });
    expect(r.headers.get('x-robots-tag')).toMatch(/noindex/);
  });
});
