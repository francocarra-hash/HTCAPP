/**
 * Envío de correos a los alumnos (bienvenida, recuperación de contraseña).
 *
 * Variables de entorno (en Render; nunca en el repositorio ni en la web):
 *   RESEND_API_KEY      clave del proveedor (Resend). Sin ella no se manda nada.
 *   HTC_MAIL_FROM       remitente. Por defecto «Autonom by Nico Carra <notificaciones@autonompractice.com>».
 *   HTC_MAIL_REPLY_TO   opcional: a dónde llegan las respuestas del alumno (el mail del profe).
 *   HTC_PUBLIC_URL      dirección de la app para los enlaces. En producción, siempre https.
 *
 * En staging y en pruebas (APP_ENV) nunca sale un correo real: se guardan en una
 * bandeja en memoria para poder revisarlos.
 */
import { isTestEnv } from '../env';

export const OFFICIAL_URL = 'https://autonompractice.com';
const DEFAULT_FROM = 'Autonom by Nico Carra <notificaciones@autonompractice.com>';
const RESEND_URL = 'https://api.resend.com/emails';

export interface Mail {
  kind: 'welcome' | 'recovery';
  to: string;
  subject: string;
  html: string;
  text: string;
  /** El mismo pedido repetido (un reintento) no genera un segundo correo. */
  idempotencyKey: string;
}

export interface MailResult {
  ok: boolean;
  status: 'sent' | 'captured' | 'failed' | 'not_configured';
  provider_id: string | null;
  /** Mensaje para el profe, sin datos sensibles. */
  error: string | null;
  attempts: number;
}

export interface Mailer {
  readonly mode: 'resend' | 'capture' | 'off';
  send(mail: Mail): Promise<MailResult>;
}

/** Dirección base de los enlaces. En producción sólo se acepta https; ante la duda, el dominio oficial. */
export function publicUrl(env: NodeJS.ProcessEnv = process.env): string {
  const v = (env.HTC_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (isTestEnv(env)) return v || `http://127.0.0.1:${env.PORT ?? 3000}`;
  return /^https:\/\/[a-z0-9.-]+$/i.test(v) ? v : OFFICIAL_URL;
}

// ── bandeja de pruebas ──────────────────────────────────────────────────────

export interface CapturedMail extends Mail { at: string }
const outbox: CapturedMail[] = [];
/** Correos «enviados» en staging/test (los últimos 50). Fuera de esos entornos siempre está vacía. */
export const capturedMail = (): CapturedMail[] => [...outbox];
export const clearCapturedMail = (): void => { outbox.length = 0; };

const captureMailer: Mailer = {
  mode: 'capture',
  async send(mail) {
    outbox.push({ ...mail, at: new Date().toISOString() });
    if (outbox.length > 50) outbox.shift();
    return { ok: true, status: 'captured', provider_id: null, error: null, attempts: 1 };
  },
};

const offMailer: Mailer = {
  mode: 'off',
  async send() {
    return { ok: false, status: 'not_configured', provider_id: null, error: 'El envío de correos todavía no está configurado.', attempts: 0 };
  },
};

// ── Resend ──────────────────────────────────────────────────────────────────

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;
const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

/** Mensaje para el profe a partir de la respuesta del proveedor. Nunca incluye la clave ni el cuerpo del correo. */
function explain(status: number, body: unknown): string {
  const detail = typeof (body as { message?: unknown })?.message === 'string' ? String((body as { message: string }).message).slice(0, 160) : '';
  if (status === 401 || status === 403) return 'El proveedor de correo rechazó la clave o el dominio todavía no está verificado.';
  if (status === 422 || status === 400) return `El proveedor de correo no aceptó el envío${detail ? `: ${detail}` : '. Revisá que el correo del alumno esté bien escrito.'}`;
  if (status === 429) return 'Se alcanzó el límite de envíos del proveedor de correo. Probá de nuevo más tarde.';
  return `El proveedor de correo no respondió bien (código ${status}).`;
}

export function resendMailer(opts: { apiKey: string; from: string; replyTo?: string | null; fetchImpl?: Fetch; attempts?: number; backoffMs?: number; timeoutMs?: number }): Mailer {
  const doFetch = opts.fetchImpl ?? (fetch as unknown as Fetch);
  const max = opts.attempts ?? 3;
  const backoff = opts.backoffMs ?? 600;
  return {
    mode: 'resend',
    async send(mail) {
      // Segundo candado: aunque alguien arme este envío a mano, en un entorno de pruebas no sale nada.
      if (isTestEnv()) return { ok: false, status: 'failed', provider_id: null, error: 'Correo bloqueado: este entorno es de pruebas.', attempts: 0 };
      const body = JSON.stringify({
        from: opts.from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text,
        ...(opts.replyTo ? { reply_to: opts.replyTo } : {}),
      });
      let error = 'No se pudo conectar con el proveedor de correo.';
      for (let n = 1; n <= max; n++) {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 10_000);
        try {
          const r = await doFetch(RESEND_URL, {
            method: 'POST',
            headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': mail.idempotencyKey },
            body, signal: ctl.signal,
          });
          const json = await r.json().catch(() => ({}));
          if (r.status >= 200 && r.status < 300) {
            const id = typeof (json as { id?: unknown }).id === 'string' ? (json as { id: string }).id : null;
            return { ok: true, status: 'sent', provider_id: id, error: null, attempts: n };
          }
          error = explain(r.status, json);
          // Sólo se reintenta lo que puede andar la próxima vez: caídas del proveedor y límites momentáneos.
          if (r.status < 500 && r.status !== 429) return { ok: false, status: 'failed', provider_id: null, error, attempts: n };
        } catch {
          error = 'No se pudo conectar con el proveedor de correo.';
        } finally {
          clearTimeout(timer);
        }
        if (n < max) await sleep(backoff * n);
      }
      return { ok: false, status: 'failed', provider_id: null, error, attempts: max };
    },
  };
}

/** El envío que corresponde a este entorno. */
export function createMailer(env: NodeJS.ProcessEnv = process.env): Mailer {
  if (isTestEnv(env)) return captureMailer;
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return offMailer;
  return resendMailer({ apiKey, from: env.HTC_MAIL_FROM?.trim() || DEFAULT_FROM, replyTo: env.HTC_MAIL_REPLY_TO?.trim() || null });
}
