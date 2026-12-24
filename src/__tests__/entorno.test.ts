/**
 * Entorno de la app: producción es el valor por defecto y nada de lo que existe
 * para pruebas (datos ficticios, reinicio) aparece ahí.
 */
import request from 'supertest';
import { appEnv, isTestEnv } from '../env';
import { createServer } from '../server';
import { mailConfig } from '../training/backup';

const conEntorno = async <T>(cambios: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> => {
  const antes = Object.fromEntries(Object.keys(cambios).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(cambios)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
};

describe('entorno', () => {
  test('sin APP_ENV, o con un valor desconocido, es producción', () => {
    expect(appEnv({})).toBe('production');
    expect(appEnv({ APP_ENV: '' })).toBe('production');
    expect(appEnv({ APP_ENV: 'production' })).toBe('production');
    expect(appEnv({ APP_ENV: 'prod' })).toBe('production');
    expect(appEnv({ APP_ENV: 'cualquier-cosa' })).toBe('production');
    expect(isTestEnv({})).toBe(false);
  });

  test('staging y test se reconocen sin importar mayúsculas ni espacios', () => {
    expect(appEnv({ APP_ENV: 'staging' })).toBe('staging');
    expect(appEnv({ APP_ENV: ' Staging ' })).toBe('staging');
    expect(appEnv({ APP_ENV: 'TEST' })).toBe('test');
    expect(isTestEnv({ APP_ENV: 'staging' })).toBe(true);
    expect(isTestEnv({ APP_ENV: 'test' })).toBe(true);
  });

  test('el correo sólo se puede configurar en producción', () => {
    const smtp = { HTC_SMTP_USER: 'alguien@example.com', HTC_SMTP_PASS: 'clave' };
    expect(mailConfig(smtp)).not.toBeNull();
    expect(mailConfig({ ...smtp, APP_ENV: 'staging' })).toBeNull();
    expect(mailConfig({ ...smtp, APP_ENV: 'test' })).toBeNull();
  });

  test('en producción la app se identifica como tal y no tiene rutas de reinicio', async () => {
    await conEntorno({ APP_ENV: undefined, DATABASE_URL: undefined, HTC_AUTH_PASSWORD: undefined }, async () => {
      const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { app, pool } = await createServer();
      log.mockRestore();
      warn.mockRestore();
      expect(pool).toBeNull();
      const entorno = await request(app).get('/api/entorno');
      expect(entorno.body).toEqual({ env: 'production' });
      expect(entorno.headers['x-robots-tag']).toBeUndefined();
      expect((await request(app).post('/api/staging/reset')).status).toBe(404);
      expect((await request(app).get('/api/staging/status')).status).toBe(404);
    });
  });

  test('un entorno de pruebas sin base de datos tampoco ofrece el reinicio', async () => {
    await conEntorno({ APP_ENV: 'test', DATABASE_URL: undefined, HTC_AUTH_PASSWORD: undefined }, async () => {
      const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { app } = await createServer();
      log.mockRestore();
      warn.mockRestore();
      expect((await request(app).get('/api/entorno')).body).toEqual({ env: 'test' });
      expect((await request(app).post('/api/staging/reset')).status).toBe(404);
    });
  });
});
