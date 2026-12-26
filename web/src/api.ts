import { AssessResponse, CanonicalTest, ClientReport, ClientSummary, Decision } from './types';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const TOKEN_KEY = 'htc_token';
export const getToken = (): string | null => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string): void => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = (): void => localStorage.removeItem(TOKEN_KEY);

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void): void => { onUnauthorized = fn; };

export async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  // Las pantallas públicas (entrar, activar, recuperar) manejan sus propios errores.
  if (res.status === 401 && path !== '/login' && !path.startsWith('/acceso/')) {
    clearToken();
    onUnauthorized?.();
  }
  if (!res.ok) {
    throw new ApiError(res.status, body.error ?? 'ERROR', body.message ?? `HTTP ${res.status}`);
  }
  return body as T;
}

export type Role = 'coach' | 'student';

export const api = {
  login: (username: string, password: string) =>
    req<{ token: string | null; auth_enabled: boolean; role: Role; name?: string }>('/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  session: () =>
    req<{ role: Role; auth_enabled: boolean; student?: { id: string; name: string }; token?: string | null }>('/session'),
  // Enlaces de activación y de recuperación de contraseña.
  linkInfo: (token: string) =>
    req<{ kind: 'activation' | 'recovery'; name: string; username: string; greeting: 'm' | 'f' | 'n'; password_min: number }>('/acceso/enlace', {
      method: 'POST', body: JSON.stringify({ token }),
    }),
  linkPassword: (token: string, password: string) =>
    req<{ token: string; role: Role; kind: 'activation' | 'recovery'; name: string }>('/acceso/clave', { method: 'POST', body: JSON.stringify({ token, password }) }),
  recover: (email: string) => req<{ ok: true; message: string }>('/acceso/recuperar', { method: 'POST', body: JSON.stringify({ email }) }),
  tests: () => req<{ tests: CanonicalTest[] }>('/canonical/tests'),
  version: () => req<{ canonical_version: string; auth_enabled: boolean }>('/canonical/version'),
  clients: () => req<{ clients: ClientSummary[] }>('/clients'),
  assess: (payload: unknown) => req<AssessResponse>('/assess', { method: 'POST', body: JSON.stringify(payload) }),
  decision: (id: string) => req<{ decision: Decision }>(`/decisions/${id}`),
  confirm: (id: string, payload: unknown) =>
    req<{ decision_id: string; coach_confirmation: Decision['coach_confirmation'] }>(
      `/decisions/${id}/confirm`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  report: (id: string, lang: 'es' | 'en') => req<ClientReport>(`/decisions/${id}/report?lang=${lang}`),
};
