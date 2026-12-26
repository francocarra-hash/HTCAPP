/**
 * Arranque común de las pruebas de integración: la app real, armada igual que en
 * producción, sobre el PostgreSQL descartable de DATABASE_URL.
 */
import { once } from 'events';
import { Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Pool } from 'pg';
import { createServer } from '../../src/server';

export const CLAVE_PROFE = 'profe-de-prueba-123';
export const CLAVE_ALUMNO = 'alumno-de-prueba-123';

export interface Res { status: number; body: any }
export type Api = (method: string, path: string, body?: unknown) => Promise<Res>;

export interface App { base: string; pool: Pool; api: (token?: string | null) => Api; login: (username: string, password: string) => Promise<Res>; close: () => Promise<void> }

/** Estas pruebas borran la base: sólo corren en modo test y con una base indicada a propósito. */
export function exigirEntornoDePrueba(): void {
  if (process.env.APP_ENV !== 'test') throw new Error('Las pruebas de integración sólo corren con APP_ENV=test.');
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL: una base PostgreSQL descartable (se borra entera).');
  process.env.HTC_AUTH_PASSWORD = CLAVE_PROFE;
  process.env.HTC_AUTH_SECRET = 'secreto-de-prueba';
  process.env.STAGING_STUDENT_PASSWORD = CLAVE_ALUMNO;
}

export async function levantar(): Promise<App> {
  const { app, pool } = await createServer();
  if (!pool) throw new Error('La app arrancó sin PostgreSQL.');
  const srv: HttpServer = app.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const api = (token?: string | null): Api => async (method, path, body) => {
    const r = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let parsed: unknown = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* no es JSON (por ejemplo, la página web) */ }
    return { status: r.status, body: parsed };
  };
  return {
    base, pool, api,
    login: (username, password) => api()('POST', '/api/login', { username, password }),
    close: async () => {
      await new Promise((ok) => srv.close(ok));
      await pool.end();
    },
  };
}

export const contar = async (pool: Pool, tabla: string): Promise<number> =>
  Number((await pool.query(`SELECT count(*)::int AS n FROM ${tabla}`)).rows[0].n);
