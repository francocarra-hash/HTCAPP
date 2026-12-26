/**
 * Reglas del acceso de los alumnos: estados, enlaces de un solo uso, invitaciones,
 * recuperación de contraseña, suspensión y validez de las sesiones.
 */
import { createHash, randomBytes } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { authEnabled, bearer, hashPassword, readToken, TokenPayload } from '../api/auth';
import { createMailer, Mailer, publicUrl } from '../mail/mailer';
import { recoveryMail, welcomeMail } from '../mail/templates';
import { Student, TrainingRepository } from '../training/repository';
import { greetingName, resolveGreeting } from './greeting';
import { accessOf, AccessPatch, AccessRecord, AccessRepository, AccessToken, Greeting, TokenKind } from './repository';

export const ACTIVATION_TTL_MS = 24 * 60 * 60 * 1000;
export const RECOVERY_TTL_MS = 30 * 60 * 1000;
export const PASSWORD_MIN = 8;

// ── estados ─────────────────────────────────────────────────────────────────

export type AccessState = 'sin_invitacion' | 'enviada' | 'vencida' | 'activada' | 'error' | 'suspendido';

export function accessState(a: AccessRecord, now: number = Date.now()): AccessState {
  if (a.suspended_at) return 'suspendido';
  if (a.activated_at) return 'activada';
  if (a.invite_error) return 'error';
  if (a.invite_sent_at) return a.invite_expires_at && Date.parse(a.invite_expires_at) <= now ? 'vencida' : 'enviada';
  return 'sin_invitacion';
}

/** Lo que ve el profe en «Acceso a la plataforma». Nada de enlaces ni contraseñas. */
export function accessView(a: AccessRecord, student: Pick<Student, 'name' | 'sex'>, now: number = Date.now()) {
  return {
    state: accessState(a, now),
    email: a.email,
    greeting: a.greeting,
    greeting_auto: resolveGreeting(null, student.sex, student.name),
    legacy: a.legacy,
    invite_sent_at: a.invite_sent_at,
    invite_expires_at: a.invite_expires_at,
    invite_error: a.invite_error,
    activated_at: a.activated_at,
    last_login_at: a.last_login_at,
    suspended_at: a.suspended_at,
    welcomed_at: a.welcomed_at,
  };
}
export type AccessView = ReturnType<typeof accessView>;

// ── enlaces ─────────────────────────────────────────────────────────────────

/** 256 bits al azar. Al alumno le llega este valor; en la base sólo queda su hash. */
export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (raw: string): string => createHash('sha256').update(raw).digest('hex');

export type TokenProblem = 'invalid' | 'used' | 'expired';
export function tokenProblem(t: AccessToken | undefined, now: number = Date.now()): TokenProblem | null {
  if (!t) return 'invalid';
  if (t.used_at) return 'used';
  // Un enlace anulado (se emitió otro después, o se suspendió el acceso) ya no sirve: se trata como vencido.
  if (t.revoked_at || Date.parse(t.expires_at) <= now) return 'expired';
  return null;
}

// ── estado en memoria: caché de accesos y límites de frecuencia ─────────────

const CACHE_MS = 15_000;
const cache = new WeakMap<AccessRepository, Map<string, { rec: AccessRecord; at: number }>>();
const cacheOf = (a: AccessRepository): Map<string, { rec: AccessRecord; at: number }> => {
  let m = cache.get(a);
  if (!m) { m = new Map(); cache.set(a, m); }
  return m;
};

/** El acceso de un alumno, sin ir a la base en cada pedido. Todo cambio pasa por `update`, que lo refresca. */
export async function cachedAccess(access: AccessRepository, studentId: string): Promise<AccessRecord> {
  const m = cacheOf(access);
  const hit = m.get(studentId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rec;
  const rec = await access.get(studentId);
  m.set(studentId, { rec, at: Date.now() });
  return rec;
}
export function forget(access: AccessRepository, studentId: string): void {
  cacheOf(access).delete(studentId);
}
export async function update(access: AccessRepository, studentId: string, patch: AccessPatch): Promise<AccessRecord> {
  const rec = await access.patch(studentId, patch);
  cacheOf(access).set(studentId, { rec, at: Date.now() });
  return rec;
}

const hits = new Map<string, number[]>();
/** true si todavía entra dentro del límite (y lo cuenta). */
export function allow(key: string, max: number, windowMs: number, now: number = Date.now()): boolean {
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) { hits.set(key, list); return false; }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3_600_000)) hits.delete(k);
  return true;
}
/** Sólo para las pruebas. */
export function resetLimits(): void { hits.clear(); }

// ── sesiones ────────────────────────────────────────────────────────────────

const STUDENT_TTL_MS = 1000 * 60 * 60 * 24 * 30;
/** Cuándo se emitió la sesión. Las anteriores a este cambio no lo traen: se calcula desde su vencimiento. */
const issuedAt = (p: TokenPayload): number => p.iat ?? p.exp - STUDENT_TTL_MS;

/** La sesión de un alumno vale si su acceso no está suspendido y es posterior al último corte de sesiones. */
export async function sessionAllowed(access: AccessRepository, p: TokenPayload): Promise<boolean> {
  if (p.sub !== 'student' || !p.sid) return false;
  const a = await cachedAccess(access, p.sid);
  if (a.suspended_at) return false;
  return !a.sessions_from || issuedAt(p) >= Date.parse(a.sessions_from);
}

/** Rutas del alumno: token de alumno vigente, de un acceso que sigue habilitado. */
export function studentGuard(repo: TrainingRepository) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const p = readToken(bearer(req));
    const deny = () => { res.status(401).json({ error: 'UNAUTHORIZED', message: 'Login required.' }); };
    if (p?.sub !== 'student' || !p.sid) { deny(); return; }
    sessionAllowed(accessOf(repo), p).then((ok) => {
      if (!ok) { deny(); return; }
      res.locals.studentId = p.sid;
      next();
    }, next);
  };
}

/** Rutas compartidas (comunidad, fotos): profe o alumno. Deja el rol en res.locals. */
export function anyUserGuard(repo: TrainingRepository) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const p = readToken(bearer(req));
    const deny = () => { res.status(401).json({ error: 'UNAUTHORIZED', message: 'Login required.' }); };
    if (p?.sub === 'student' && p.sid) {
      sessionAllowed(accessOf(repo), p).then((ok) => {
        if (!ok) { deny(); return; }
        res.locals.role = 'student';
        res.locals.studentId = p.sid;
        next();
      }, next);
      return;
    }
    if (p?.sub === 'coach' || !authEnabled()) {
      res.locals.role = 'coach';
      next();
      return;
    }
    deny();
  };
}

/** Deja asentado un ingreso: último ingreso y, si era el primero, la activación de la cuenta. */
export async function noteLogin(access: AccessRepository, studentId: string, opts: { minGapMs?: number } = {}): Promise<void> {
  const a = await cachedAccess(access, studentId);
  const now = Date.now();
  if (a.activated_at && a.last_login_at && now - Date.parse(a.last_login_at) < (opts.minGapMs ?? 0)) return;
  const iso = new Date(now).toISOString();
  await update(access, studentId, { last_login_at: iso, ...(a.activated_at ? {} : { activated_at: iso }) });
}

// ── correo: el que usa cada app ─────────────────────────────────────────────

const mailers = new WeakMap<TrainingRepository, Mailer>();
export function useMailer(repo: TrainingRepository, mailer: Mailer): void { mailers.set(repo, mailer); }
export function mailerOf(repo: TrainingRepository): Mailer {
  let m = mailers.get(repo);
  if (!m) { m = createMailer(); mailers.set(repo, m); }
  return m;
}

// ── invitación y recuperación ───────────────────────────────────────────────

export interface InviteResult {
  ok: boolean;
  /** sent: salió · captured: entorno de pruebas · failed: el proveedor falló · not_configured · no_email · suspended · too_soon */
  status: 'sent' | 'captured' | 'failed' | 'not_configured' | 'no_email' | 'suspended' | 'too_soon';
  error: string | null;
}

const linkFor = (kind: TokenKind, raw: string): string => `${publicUrl()}/${kind === 'activation' ? 'activar' : 'recuperar'}#${raw}`;

/**
 * Manda (o vuelve a mandar) el correo de bienvenida con el enlace de activación.
 * Los enlaces anteriores quedan anulados. Si el correo no sale, el alumno queda como
 * estaba y el estado pasa a «Error de envío», para que el profe pueda reintentar.
 */
export async function sendInvite(repo: TrainingRepository, student: Student, greetingOverride?: Greeting | null): Promise<InviteResult> {
  const access = accessOf(repo);
  const a = await access.get(student.id);
  if (!a.email) return { ok: false, status: 'no_email', error: 'Cargá el correo del alumno para poder mandarle la invitación.' };
  if (a.suspended_at) return { ok: false, status: 'suspended', error: 'El acceso de este alumno está suspendido. Reactivalo antes de invitarlo.' };
  // Como mucho una por minuto y seis por hora: evita envíos repetidos por un doble toque.
  if (!allow(`invite:${student.id}`, 1, 60_000) || !allow(`invite-h:${student.id}`, 6, 3_600_000)) {
    return { ok: false, status: 'too_soon', error: 'Recién se mandó una invitación a este alumno. Esperá un minuto antes de reenviarla.' };
  }
  const raw = newToken();
  const now = Date.now();
  const token = await access.issueToken({
    student_id: student.id, kind: 'activation', token_hash: hashToken(raw), expires_at: new Date(now + ACTIVATION_TTL_MS).toISOString(),
  });
  const mail = welcomeMail({
    name: greetingName(student.name), greeting: resolveGreeting(greetingOverride ?? a.greeting, student.sex, student.name), username: student.username,
    link: linkFor('activation', raw), baseUrl: publicUrl(), year: new Date(now).getFullYear(),
  });
  const result = await mailerOf(repo).send({ kind: 'welcome', to: a.email, ...mail, idempotencyKey: `autonom-${token.id}` });
  await access.logMail({
    student_id: student.id, kind: 'welcome', recipient: a.email, status: result.status, provider_id: result.provider_id, error: result.error, attempts: result.attempts,
  });
  if (result.ok) {
    await update(access, student.id, { invite_sent_at: new Date(now).toISOString(), invite_expires_at: token.expires_at, invite_error: null });
    return { ok: true, status: result.status as 'sent' | 'captured', error: null };
  }
  // El correo no salió: ese enlace no le llegó a nadie.
  await access.revokeTokens(student.id, 'activation');
  await update(access, student.id, { invite_error: result.error ?? 'No se pudo mandar el correo.' });
  return { ok: false, status: result.status as 'failed' | 'not_configured', error: result.error };
}

/**
 * Pedido de recuperación. No devuelve nada a propósito: quien lo pide recibe siempre
 * la misma respuesta, exista o no una cuenta con ese correo.
 */
export async function requestRecovery(repo: TrainingRepository, email: string): Promise<void> {
  const access = accessOf(repo);
  const a = await access.findByEmail(email);
  if (!a || !a.email || a.suspended_at) return;
  if (!allow(`recover:${a.student_id}`, 3, 3_600_000)) return;
  const student = await repo.getStudent(a.student_id);
  if (!student) return;
  const raw = newToken();
  const now = Date.now();
  const token = await access.issueToken({
    student_id: student.id, kind: 'recovery', token_hash: hashToken(raw), expires_at: new Date(now + RECOVERY_TTL_MS).toISOString(),
  });
  const mail = recoveryMail({ name: greetingName(student.name), link: linkFor('recovery', raw), baseUrl: publicUrl(), year: new Date(now).getFullYear() });
  const result = await mailerOf(repo).send({ kind: 'recovery', to: a.email, ...mail, idempotencyKey: `autonom-${token.id}` });
  await access.logMail({
    student_id: student.id, kind: 'recovery', recipient: a.email, status: result.status, provider_id: result.provider_id, error: result.error, attempts: result.attempts,
  });
  if (!result.ok) await access.revokeTokens(student.id, 'recovery');
}

/** Envíos que todavía están saliendo (los de recuperación no hacen esperar la respuesta). Las pruebas esperan acá. */
const pending = new Set<Promise<unknown>>();
export function background(p: Promise<unknown>): void {
  const tracked = p.catch((e) => { console.error('[acceso] no se pudo completar un envío:', e instanceof Error ? e.message : e); }).finally(() => pending.delete(tracked));
  pending.add(tracked);
}
export const settled = async (): Promise<void> => { await Promise.all([...pending]); };

/**
 * Usa un enlace para dejar una contraseña nueva. Devuelve el alumno si el enlace valía;
 * si ya se usó, venció o no existe, no cambia nada.
 */
export async function usePasswordLink(repo: TrainingRepository, raw: string, password: string): Promise<{ token: AccessToken; issuedAfter: number } | TokenProblem> {
  const access = accessOf(repo);
  const hash = hashToken(raw);
  const now = Date.now();
  const used = await access.consumeToken(hash, { password_hash: hashPassword(password), now: new Date(now).toISOString() });
  if (!used) return tokenProblem(await access.peekToken(hash), now) ?? 'expired';
  forget(access, used.student_id);
  return { token: used, issuedAfter: now };
}
