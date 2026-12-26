/**
 * Acceso de los alumnos a la plataforma.
 *   /api/acceso/*            → público: mirar un enlace, crear la contraseña, pedir la recuperación
 *   /api/training/access/*   → profe: estado del acceso, invitar, corregir el correo, suspender
 *   /api/me/acceso/*         → alumno: dejar asentado que ya vio la bienvenida
 */
import { Request, Response, Router } from 'express';
import { z, ZodError } from 'zod';
import { authMiddleware, issueStudentToken } from './auth';
import { accessOf, EmailTakenError } from '../access/repository';
import {
  accessView, allow, background, hashToken, noteLogin, PASSWORD_MIN, requestRecovery, sendInvite, studentGuard, tokenProblem,
  update, usePasswordLink,
} from '../access/service';
import { greetingName, resolveGreeting } from '../access/greeting';
import { TrainingRepository } from '../training/repository';
import { EMAIL, GREETING } from './router-training';

const fail = (res: Response, status: number, error: string, message: string): void => {
  res.status(status).json({ error, message });
};

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response): void => {
    fn(req, res).catch((err: unknown) => {
      if (err instanceof ZodError) {
        res.status(400).json({ error: 'INVALID_INPUT', message: err.issues.map((i) => i.message).join('; '), issues: err.issues });
        return;
      }
      if (err instanceof EmailTakenError) {
        fail(res, 409, 'EMAIL_TAKEN', 'Ese correo ya lo usa otro alumno.');
        return;
      }
      // Nunca se registra el pedido: puede traer un enlace o una contraseña.
      console.error('[acceso]', err instanceof Error ? err.message : err);
      fail(res, 500, 'INTERNAL', 'Algo falló. Probá de nuevo.');
    });
  };
}

const TOKEN = z.string().regex(/^[A-Za-z0-9_-]{20,200}$/, 'Enlace inválido.');
const PASSWORD = z.string().min(PASSWORD_MIN, `La contraseña lleva al menos ${PASSWORD_MIN} caracteres.`).max(100, 'La contraseña es demasiado larga.');

const LINK_MESSAGE = {
  invalid: 'Este enlace no es válido. Abrilo desde el último correo que recibiste.',
  used: 'Este enlace ya se usó. Si ya creaste tu contraseña, entrá con tu usuario.',
  expired: 'Este enlace venció.',
} as const;

// ── público ─────────────────────────────────────────────────────────────────

export function createPublicAccessRouter(repo: TrainingRepository): Router {
  const router = Router();
  const access = accessOf(repo);

  /** Mirar un enlace sin gastarlo: a quién le da la bienvenida la pantalla y con qué usuario va a entrar. */
  router.post('/enlace', handle(async (req, res) => {
    if (!allow(`enlace:${req.ip}`, 60, 15 * 60_000)) { fail(res, 429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos. Esperá unos minutos.'); return; }
    const { token } = z.object({ token: TOKEN }).parse(req.body ?? {});
    const t = await access.peekToken(hashToken(token));
    const problem = tokenProblem(t);
    const student = t && !problem ? await repo.getStudent(t.student_id) : undefined;
    const a = student ? await access.get(student.id) : undefined;
    if (!t || problem || !student || !a || a.suspended_at) {
      const why = problem ?? 'invalid';
      fail(res, 410, `LINK_${why.toUpperCase()}`, LINK_MESSAGE[why]);
      return;
    }
    res.json({
      kind: t.kind, name: greetingName(student.name), username: student.username,
      greeting: resolveGreeting(a.greeting, student.sex, student.name), password_min: PASSWORD_MIN,
    });
  }));

  /** Crear la contraseña con el enlace (activación o recuperación). El enlace se gasta acá, y una sola vez. */
  router.post('/clave', handle(async (req, res) => {
    if (!allow(`clave:${req.ip}`, 30, 15 * 60_000)) { fail(res, 429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos. Esperá unos minutos.'); return; }
    const { token, password } = z.object({ token: TOKEN, password: PASSWORD }).parse(req.body ?? {});
    // Con el acceso suspendido el enlace no sirve (y no se gasta).
    const peek = await access.peekToken(hashToken(token));
    if (peek && !tokenProblem(peek) && (await access.get(peek.student_id)).suspended_at) {
      fail(res, 410, 'LINK_EXPIRED', LINK_MESSAGE.expired);
      return;
    }
    const used = await usePasswordLink(repo, token, password);
    if (typeof used === 'string') {
      fail(res, 410, `LINK_${used.toUpperCase()}`, LINK_MESSAGE[used]);
      return;
    }
    const student = await repo.getStudent(used.token.student_id);
    if (!student) { fail(res, 410, 'LINK_INVALID', LINK_MESSAGE.invalid); return; }
    // Las sesiones anteriores quedaron cortadas; se abre una nueva para que entre directo.
    await noteLogin(access, student.id);
    res.json({ token: issueStudentToken(student.id), role: 'student', kind: used.token.kind, name: student.name });
  }));

  /**
   * «Olvidé mi contraseña». La respuesta es siempre la misma, exista o no una cuenta con ese
   * correo, y no espera al envío: así no se puede averiguar quién está registrado.
   */
  router.post('/recuperar', handle(async (req, res) => {
    const { email } = z.object({ email: EMAIL }).parse(req.body ?? {});
    if (allow(`recuperar:${req.ip}`, 8, 15 * 60_000)) background(requestRecovery(repo, email));
    res.json({ ok: true, message: 'Si ese correo está registrado, en unos minutos te llega un enlace para crear una contraseña nueva.' });
  }));

  return router;
}

// ── profe ───────────────────────────────────────────────────────────────────

export function createCoachAccessRouter(repo: TrainingRepository): Router {
  const router = Router();
  router.use(authMiddleware);
  const access = accessOf(repo);

  const load = async (req: Request, res: Response) => {
    const student = await repo.getStudent(req.params.id!);
    if (!student) fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
    return student;
  };

  /** El estado de acceso de todos (para la lista). */
  router.get('/', handle(async (_req, res) => {
    const [students, rows] = await Promise.all([repo.listStudents(), access.list()]);
    const byId = new Map(rows.map((r) => [r.student_id, r]));
    const out: Record<string, ReturnType<typeof accessView>> = {};
    for (const s of students) out[s.id] = accessView(byId.get(s.id) ?? (await access.get(s.id)), s);
    res.json({ access: out });
  }));

  router.get('/:id', handle(async (req, res) => {
    const student = await load(req, res);
    if (!student) return;
    res.json({ access: accessView(await access.get(student.id), student) });
  }));

  /** Corregir el correo o el saludo. Si cambia el correo, la invitación pendiente deja de valer. */
  router.patch('/:id', handle(async (req, res) => {
    const patch = z.object({ email: EMAIL.nullable().optional(), greeting: GREETING.nullable().optional() }).parse(req.body ?? {});
    const student = await load(req, res);
    if (!student) return;
    const before = await access.get(student.id);
    const emailChanged = 'email' in patch && (patch.email ?? null) !== before.email;
    const next = await update(access, student.id, {
      ...('email' in patch ? { email: patch.email ?? null } : {}),
      ...('greeting' in patch ? { greeting: patch.greeting ?? null } : {}),
      // El enlace que salió a la dirección anterior no tiene que servir más.
      ...(emailChanged && !before.activated_at ? { invite_sent_at: null, invite_expires_at: null, invite_error: null } : {}),
    });
    if (emailChanged) await access.revokeTokens(student.id);
    res.json({ access: accessView(next, student) });
  }));

  /** Enviar o reenviar la invitación. Los enlaces anteriores quedan anulados. */
  router.post('/:id/invite', handle(async (req, res) => {
    const student = await load(req, res);
    if (!student) return;
    const invite = await sendInvite(repo, student);
    const view = accessView(await access.get(student.id), student);
    if (invite.status === 'too_soon') { res.status(429).json({ error: 'TOO_SOON', message: invite.error, invite, access: view }); return; }
    res.json({ invite, access: view });
  }));

  /** Suspender: no puede entrar, se cierran sus sesiones y sus enlaces dejan de valer. Su historial queda intacto. */
  router.post('/:id/suspend', handle(async (req, res) => {
    const student = await load(req, res);
    if (!student) return;
    const now = new Date().toISOString();
    await access.revokeTokens(student.id);
    const next = await update(access, student.id, { suspended_at: now, sessions_from: now });
    res.json({ access: accessView(next, student) });
  }));

  router.post('/:id/reactivate', handle(async (req, res) => {
    const student = await load(req, res);
    if (!student) return;
    const next = await update(access, student.id, { suspended_at: null });
    res.json({ access: accessView(next, student) });
  }));

  return router;
}

// ── alumno ──────────────────────────────────────────────────────────────────

export function createStudentAccessRouter(repo: TrainingRepository): Router {
  const router = Router();
  router.use(studentGuard(repo));
  const access = accessOf(repo);

  /** Ya vio la bienvenida: no se le vuelve a mostrar, entre desde donde entre. */
  router.post('/bienvenida', handle(async (_req, res) => {
    const id = res.locals.studentId as string;
    const a = await access.get(id);
    if (!a.welcomed_at) await update(access, id, { welcomed_at: new Date().toISOString() });
    res.json({ ok: true });
  }));

  return router;
}
