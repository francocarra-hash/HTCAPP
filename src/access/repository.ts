/**
 * Acceso de los alumnos a la plataforma: correo, invitación, activación,
 * recuperación de contraseña y suspensión.
 *
 * Vive aparte del repositorio de entrenamiento (igual que Wellness y Evaluaciones):
 * el alumno, su planificación y lo comercial no dependen de esto.
 * Misma política de siempre: PostgreSQL si hay DATABASE_URL, memoria si no.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { TrainingRepository } from '../training/repository';

export type Greeting = 'm' | 'f' | 'n';
export type TokenKind = 'activation' | 'recovery';

export interface AccessRecord {
  student_id: string;
  email: string | null;
  /** null = se deduce del nombre. */
  greeting: Greeting | null;
  suspended_at: string | null;
  activated_at: string | null;
  /** Alumno anterior a las invitaciones: ya entraba con su usuario y contraseña. */
  legacy: boolean;
  last_login_at: string | null;
  welcomed_at: string | null;
  /** Las sesiones abiertas antes de este momento ya no valen. */
  sessions_from: string | null;
  invite_sent_at: string | null;
  invite_expires_at: string | null;
  invite_error: string | null;
}
export type AccessPatch = Partial<Omit<AccessRecord, 'student_id'>>;

export interface AccessToken {
  id: string;
  student_id: string;
  kind: TokenKind;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
}

export interface MailEntry {
  id: string;
  student_id: string | null;
  kind: string;
  recipient: string;
  status: string;
  provider_id: string | null;
  error: string | null;
  attempts: number;
  created_at: string;
}
export type NewMailEntry = Omit<MailEntry, 'id' | 'created_at'>;

/** Lo que cambia en la cuenta al usar un enlace: siempre en la misma operación que lo consume. */
export interface TokenEffect {
  password_hash: string;
  /** Momento de uso (lo pone el servidor): activa la cuenta y corta las sesiones anteriores. */
  now: string;
}

export class EmailTakenError extends Error {
  constructor() { super('EMAIL_TAKEN'); }
}

export interface AccessRepository {
  get(studentId: string): Promise<AccessRecord>;
  list(): Promise<AccessRecord[]>;
  findByEmail(email: string): Promise<AccessRecord | undefined>;
  /** Crea el renglón si no existe. Tira EmailTakenError si el correo es de otro alumno. */
  patch(studentId: string, patch: AccessPatch): Promise<AccessRecord>;

  /** Emite un enlace nuevo y anula, en la misma operación, los anteriores del mismo tipo sin usar. */
  issueToken(t: { student_id: string; kind: TokenKind; token_hash: string; expires_at: string }): Promise<AccessToken>;
  /** Mira un enlace sin gastarlo. */
  peekToken(tokenHash: string): Promise<AccessToken | undefined>;
  /**
   * Gasta el enlace y aplica el cambio de contraseña, todo o nada. Si dos pedidos llegan
   * a la vez con el mismo enlace, sólo uno lo consigue: el otro recibe undefined.
   */
  consumeToken(tokenHash: string, effect: TokenEffect): Promise<AccessToken | undefined>;
  revokeTokens(studentId: string, kind?: TokenKind): Promise<void>;

  logMail(e: NewMailEntry): Promise<MailEntry>;
  listMail(studentId: string): Promise<MailEntry[]>;
  /** Para la copia de seguridad: estados y registro de correos, sin enlaces ni contraseñas. */
  dump(): Promise<{ access: AccessRecord[]; mail: MailEntry[] }>;
}

const blank = (student_id: string): AccessRecord => ({
  student_id, email: null, greeting: null, suspended_at: null, activated_at: null, legacy: false, last_login_at: null,
  welcomed_at: null, sessions_from: null, invite_sent_at: null, invite_expires_at: null, invite_error: null,
});
const normEmail = (e: string | null | undefined): string | null => (e ? e.trim().toLowerCase() || null : null);

// ── memoria ─────────────────────────────────────────────────────────────────

export class InMemoryAccessRepository implements AccessRepository {
  private rows = new Map<string, AccessRecord>();
  private tokens = new Map<string, AccessToken & { token_hash: string }>();
  private mail: MailEntry[] = [];

  constructor(private readonly training: TrainingRepository) {}

  async get(studentId: string): Promise<AccessRecord> {
    return { ...(this.rows.get(studentId) ?? blank(studentId)) };
  }
  async list(): Promise<AccessRecord[]> {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
  async findByEmail(email: string): Promise<AccessRecord | undefined> {
    const e = normEmail(email);
    const r = e ? [...this.rows.values()].find((x) => x.email === e) : undefined;
    return r && { ...r };
  }
  async patch(studentId: string, patch: AccessPatch): Promise<AccessRecord> {
    const next = { ...(this.rows.get(studentId) ?? blank(studentId)), ...patch, student_id: studentId };
    if ('email' in patch) {
      next.email = normEmail(patch.email);
      if (next.email && [...this.rows.values()].some((x) => x.student_id !== studentId && x.email === next.email)) throw new EmailTakenError();
    }
    this.rows.set(studentId, next);
    return { ...next };
  }

  async issueToken(t: { student_id: string; kind: TokenKind; token_hash: string; expires_at: string }): Promise<AccessToken> {
    const now = new Date().toISOString();
    for (const x of this.tokens.values()) {
      if (x.student_id === t.student_id && x.kind === t.kind && !x.used_at && !x.revoked_at) x.revoked_at = now;
    }
    const full = { id: randomUUID(), student_id: t.student_id, kind: t.kind, token_hash: t.token_hash, created_at: now, expires_at: t.expires_at, used_at: null, revoked_at: null };
    this.tokens.set(t.token_hash, full);
    return this.pub(full);
  }
  private pub(t: AccessToken & { token_hash: string }): AccessToken {
    const { token_hash: _h, ...rest } = t;
    return { ...rest };
  }
  async peekToken(tokenHash: string): Promise<AccessToken | undefined> {
    const t = this.tokens.get(tokenHash);
    return t && this.pub(t);
  }
  async consumeToken(tokenHash: string, effect: TokenEffect): Promise<AccessToken | undefined> {
    const t = this.tokens.get(tokenHash);
    if (!t || t.used_at || t.revoked_at || t.expires_at <= effect.now) return undefined;
    // Sin await entre la comprobación y la marca: en memoria no hay forma de que entren dos.
    t.used_at = effect.now;
    if (!(await this.training.setPasswordHash(t.student_id, effect.password_hash))) return undefined;
    const row = this.rows.get(t.student_id) ?? blank(t.student_id);
    this.rows.set(t.student_id, { ...row, activated_at: row.activated_at ?? effect.now, sessions_from: effect.now, invite_error: null });
    for (const x of this.tokens.values()) {
      if (x.student_id === t.student_id && !x.used_at && !x.revoked_at) x.revoked_at = effect.now;
    }
    return this.pub(t);
  }
  async revokeTokens(studentId: string, kind?: TokenKind): Promise<void> {
    const now = new Date().toISOString();
    for (const x of this.tokens.values()) {
      if (x.student_id === studentId && (!kind || x.kind === kind) && !x.used_at && !x.revoked_at) x.revoked_at = now;
    }
  }

  async logMail(e: NewMailEntry): Promise<MailEntry> {
    const full = { ...e, id: randomUUID(), created_at: new Date().toISOString() };
    this.mail.push(full);
    return { ...full };
  }
  async listMail(studentId: string): Promise<MailEntry[]> {
    return this.mail.filter((m) => m.student_id === studentId).map((m) => ({ ...m })).reverse();
  }
  async dump(): Promise<{ access: AccessRecord[]; mail: MailEntry[] }> {
    return { access: await this.list(), mail: this.mail.map((m) => ({ ...m })) };
  }
}

// ── PostgreSQL ──────────────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any */
const ts = (v: any): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

const ACCESS_COLS = 'student_id, email, greeting, suspended_at, activated_at, legacy, last_login_at, welcomed_at, sessions_from, invite_sent_at, invite_expires_at, invite_error';
const toAccess = (r: any): AccessRecord => ({
  student_id: r.student_id, email: r.email ?? null, greeting: r.greeting ?? null, suspended_at: ts(r.suspended_at), activated_at: ts(r.activated_at),
  legacy: Boolean(r.legacy), last_login_at: ts(r.last_login_at), welcomed_at: ts(r.welcomed_at), sessions_from: ts(r.sessions_from),
  invite_sent_at: ts(r.invite_sent_at), invite_expires_at: ts(r.invite_expires_at), invite_error: r.invite_error ?? null,
});
const TOKEN_COLS = 'id, student_id, kind, created_at, expires_at, used_at, revoked_at';
const toToken = (r: any): AccessToken => ({
  id: r.id, student_id: r.student_id, kind: r.kind, created_at: ts(r.created_at)!, expires_at: ts(r.expires_at)!, used_at: ts(r.used_at), revoked_at: ts(r.revoked_at),
});
const MAIL_COLS = 'id, student_id, kind, recipient, status, provider_id, error, attempts, created_at';
const toMail = (r: any): MailEntry => ({
  id: r.id, student_id: r.student_id ?? null, kind: r.kind, recipient: r.recipient, status: r.status, provider_id: r.provider_id ?? null,
  error: r.error ?? null, attempts: Number(r.attempts), created_at: ts(r.created_at)!,
});
const PATCHABLE = ['email', 'greeting', 'suspended_at', 'activated_at', 'legacy', 'last_login_at', 'welcomed_at', 'sessions_from', 'invite_sent_at', 'invite_expires_at', 'invite_error'] as const;

export class PgAccessRepository implements AccessRepository {
  constructor(private readonly pool: Pool) {}

  async get(studentId: string): Promise<AccessRecord> {
    const r = await this.pool.query(`SELECT ${ACCESS_COLS} FROM training_student_access WHERE student_id = $1`, [studentId]);
    return r.rows[0] ? toAccess(r.rows[0]) : blank(studentId);
  }
  async list(): Promise<AccessRecord[]> {
    return (await this.pool.query(`SELECT ${ACCESS_COLS} FROM training_student_access`)).rows.map(toAccess);
  }
  async findByEmail(email: string): Promise<AccessRecord | undefined> {
    const e = normEmail(email);
    if (!e) return undefined;
    const r = await this.pool.query(`SELECT ${ACCESS_COLS} FROM training_student_access WHERE lower(email) = $1`, [e]);
    return r.rows[0] ? toAccess(r.rows[0]) : undefined;
  }
  async patch(studentId: string, patch: AccessPatch): Promise<AccessRecord> {
    const cols = PATCHABLE.filter((k) => k in patch);
    const value = (c: (typeof PATCHABLE)[number]) => (c === 'email' ? normEmail(patch.email) : c === 'legacy' ? Boolean(patch.legacy) : patch[c] ?? null);
    try {
      const r = await this.pool.query(
        `INSERT INTO training_student_access (student_id${cols.map((c) => `, ${c}`).join('')})
         VALUES ($1${cols.map((_c, i) => `, $${i + 2}`).join('')})
         ON CONFLICT (student_id) DO UPDATE SET ${[...cols.map((c) => `${c} = EXCLUDED.${c}`), 'updated_at = now()'].join(', ')}
         RETURNING ${ACCESS_COLS}`,
        [studentId, ...cols.map(value)],
      );
      return toAccess(r.rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new EmailTakenError();
      throw err;
    }
  }

  private async tx<T>(fn: (q: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn((sql, params) => client.query(sql, params));
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async issueToken(t: { student_id: string; kind: TokenKind; token_hash: string; expires_at: string }): Promise<AccessToken> {
    return this.tx(async (q) => {
      await q(
        `UPDATE training_access_tokens SET revoked_at = now()
          WHERE student_id = $1 AND kind = $2 AND used_at IS NULL AND revoked_at IS NULL`,
        [t.student_id, t.kind],
      );
      const r = await q(
        `INSERT INTO training_access_tokens (id, student_id, kind, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING ${TOKEN_COLS}`,
        [randomUUID(), t.student_id, t.kind, t.token_hash, t.expires_at],
      );
      return toToken(r.rows[0]);
    });
  }
  async peekToken(tokenHash: string): Promise<AccessToken | undefined> {
    const r = await this.pool.query(`SELECT ${TOKEN_COLS} FROM training_access_tokens WHERE token_hash = $1`, [tokenHash]);
    return r.rows[0] ? toToken(r.rows[0]) : undefined;
  }
  async consumeToken(tokenHash: string, effect: TokenEffect): Promise<AccessToken | undefined> {
    return this.tx(async (q) => {
      // La marca de uso y la comprobación van en la misma sentencia: PostgreSQL deja pasar a uno solo.
      const r = await q(
        `UPDATE training_access_tokens SET used_at = $2
          WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2
          RETURNING ${TOKEN_COLS}`,
        [tokenHash, effect.now],
      );
      const token = r.rows[0] ? toToken(r.rows[0]) : undefined;
      if (!token) return undefined;
      const s = await q('UPDATE training_students SET password_hash = $2 WHERE id = $1 RETURNING id', [token.student_id, effect.password_hash]);
      if (!s.rows.length) throw new Error('El alumno del enlace ya no existe.');
      await q(
        `INSERT INTO training_student_access (student_id, activated_at, sessions_from) VALUES ($1, $2, $2)
         ON CONFLICT (student_id) DO UPDATE SET
           activated_at = COALESCE(training_student_access.activated_at, EXCLUDED.activated_at),
           sessions_from = EXCLUDED.sessions_from, invite_error = NULL, updated_at = now()`,
        [token.student_id, effect.now],
      );
      await q('UPDATE training_access_tokens SET revoked_at = $2 WHERE student_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [token.student_id, effect.now]);
      return token;
    }).catch((err) => {
      if (err instanceof Error && err.message === 'El alumno del enlace ya no existe.') return undefined;
      throw err;
    });
  }
  async revokeTokens(studentId: string, kind?: TokenKind): Promise<void> {
    await this.pool.query(
      `UPDATE training_access_tokens SET revoked_at = now()
        WHERE student_id = $1 AND used_at IS NULL AND revoked_at IS NULL AND ($2::text IS NULL OR kind = $2)`,
      [studentId, kind ?? null],
    );
  }

  async logMail(e: NewMailEntry): Promise<MailEntry> {
    const r = await this.pool.query(
      `INSERT INTO training_mail_log (id, student_id, kind, recipient, status, provider_id, error, attempts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${MAIL_COLS}`,
      [randomUUID(), e.student_id, e.kind, e.recipient, e.status, e.provider_id, e.error, e.attempts],
    );
    return toMail(r.rows[0]);
  }
  async listMail(studentId: string): Promise<MailEntry[]> {
    const r = await this.pool.query(`SELECT ${MAIL_COLS} FROM training_mail_log WHERE student_id = $1 ORDER BY created_at DESC LIMIT 50`, [studentId]);
    return r.rows.map(toMail);
  }
  async dump(): Promise<{ access: AccessRecord[]; mail: MailEntry[] }> {
    const mail = await this.pool.query(`SELECT ${MAIL_COLS} FROM training_mail_log ORDER BY created_at`);
    return { access: await this.list(), mail: mail.rows.map(toMail) };
  }
}

// ── cuál usa cada app ───────────────────────────────────────────────────────

const registry = new WeakMap<TrainingRepository, AccessRepository>();

/** El servidor registra el de PostgreSQL; sin registrar, cada repositorio de entrenamiento tiene el suyo en memoria. */
export function useAccess(training: TrainingRepository, access: AccessRepository): void {
  registry.set(training, access);
}
export function accessOf(training: TrainingRepository): AccessRepository {
  let a = registry.get(training);
  if (!a) {
    a = new InMemoryAccessRepository(training);
    registry.set(training, a);
  }
  return a;
}
