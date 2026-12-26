/**
 * Correos de Autonom: bienvenida y recuperación de contraseña.
 *
 * Armados con tablas y estilos en línea para que se vean igual en Gmail, Apple Mail y
 * Outlook. No dependen de fuentes externas. Las imágenes (logo y firma) salen de la
 * app publicada, por https. Cada correo lleva también su versión en texto plano.
 */
import { Greeting } from '../access/repository';
import { welcomeWord } from '../access/greeting';

export interface RenderedMail { subject: string; html: string; text: string }

const C = {
  page: '#EDEAE3', card: '#F7F5F0', ink: '#1D2023', ink2: '#3C4145', muted: '#606364', line: '#D8D3C9', accent: '#536F58', accentInk: '#FFFFFF',
};
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const p = (html: string): string =>
  `<p class="ink2" style="margin:0 0 18px 0;font-family:${FONT};font-size:16px;line-height:26px;color:${C.ink2};">${html}</p>`;

function button(label: string, href: string): string {
  // «A prueba de balas»: una celda con fondo, que también anda en Outlook. Alto suficiente para el dedo.
  return `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">
  <tr>
    <td class="btn" align="center" bgcolor="${C.accent}" style="background-color:${C.accent};border-radius:10px;">
      <a href="${esc(href)}" target="_blank" style="display:inline-block;padding:17px 34px;font-family:${FONT};font-size:14px;line-height:18px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${C.accentInk};text-decoration:none;border-radius:10px;">${esc(label)}</a>
    </td>
  </tr>
</table>`;
}

interface Layout {
  title: string;
  /** Texto que algunos correos muestran al lado del asunto. */
  preheader: string;
  tagline: boolean;
  body: string;
  /** Frase institucional final (sólo en la bienvenida). */
  motto?: string;
  year: number;
  baseUrl: string;
}

function layout(l: Layout): string {
  const img = (name: string) => `${l.baseUrl}/mail/${name}`;
  return `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(l.title)}</title>
<style>
  body { margin:0; padding:0; }
  img { border:0; line-height:100%; outline:none; text-decoration:none; }
  .only-dark { display:none; }
  @media (max-width: 620px) {
    .card-pad { padding-left:26px !important; padding-right:26px !important; }
    .logo { width:190px !important; height:auto !important; }
  }
  @media (prefers-color-scheme: dark) {
    .page { background-color:#16181A !important; }
    .card { background-color:#1E2124 !important; }
    .ink { color:#ECE8E0 !important; }
    .ink2 { color:#C9C4BA !important; }
    .muted { color:#9A9D99 !important; }
    .rule { border-color:#2F3337 !important; }
    .btn { background-color:#9DB8A0 !important; }
    .btn a { color:#14181A !important; }
    .link { color:#9DB8A0 !important; }
    .only-light { display:none !important; }
    .only-dark { display:block !important; }
  }
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(l.preheader)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background-color:${C.page};">
  <tr>
    <td align="center" style="padding:28px 12px 36px 12px;">
      <table role="presentation" class="card" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="width:100%;max-width:600px;background-color:${C.card};border-radius:18px;">
        <tr>
          <td class="card-pad" align="center" style="padding:44px 48px 8px 48px;">
            <img class="logo only-light" src="${img('logo.png')}" width="220" height="149" alt="Autonom by Nico Carra" style="display:block;width:220px;height:auto;margin:0 auto;">
            <!--[if !mso]><!--><img class="logo only-dark" src="${img('logo-oscuro.png')}" width="220" height="149" alt="Autonom by Nico Carra" style="display:none;width:220px;height:auto;margin:0 auto;"><!--<![endif]-->
            ${l.tagline ? `<p class="muted" style="margin:18px 0 0 0;font-family:${FONT};font-size:12px;line-height:18px;letter-spacing:2.2px;text-transform:uppercase;color:${C.muted};">Educación física personalizada</p>` : ''}
          </td>
        </tr>
        <tr>
          <td class="card-pad" align="left" style="padding:34px 48px 12px 48px;">
${l.body}
          </td>
        </tr>
        <tr>
          <td class="card-pad" align="center" style="padding:8px 48px 40px 48px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="rule" style="border-top:1px solid ${C.line};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table>
            ${l.motto ? `<p class="ink2" style="margin:26px 0 0 0;font-family:Georgia, 'Times New Roman', serif;font-style:italic;font-size:15px;line-height:24px;color:${C.ink2};">${esc(l.motto)}</p>` : ''}
            <p class="muted" style="margin:${l.motto ? 14 : 24}px 0 0 0;font-family:${FONT};font-size:11px;line-height:18px;letter-spacing:2.4px;color:${C.muted};">AUTONOM &copy; ${l.year}</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

const fine = (html: string, top = 16): string =>
  `<p class="muted" style="margin:${top}px 0 0 0;font-family:${FONT};font-size:12.5px;line-height:20px;color:${C.muted};text-align:center;">${html}</p>`;

const altLink = (link: string): string =>
  fine(`Si el botón no funciona, copiá este enlace en tu navegador:<br><a class="link" href="${esc(link)}" target="_blank" style="color:${C.accent};text-decoration:underline;word-break:break-all;">${esc(link)}</a>`, 14);

export interface WelcomeData {
  /** Nombre de pila ya validado; vacío si no hay uno usable. */
  name: string;
  greeting: Greeting;
  username: string;
  link: string;
  baseUrl: string;
  year: number;
}

export function welcomeMail(d: WelcomeData): RenderedMail {
  const word = welcomeWord(d.greeting);
  const hello = d.name ? `Hola, ${d.name}.` : 'Hola.';
  const subject = d.name ? `${word} a Autonom, ${d.name}.` : `${word} a Autonom.`;
  const paragraphs = [
    'A partir de hoy, comenzamos un proceso de trabajo diseñado específicamente para vos, teniendo en cuenta tus objetivos, tus necesidades y tu punto de partida.',
    'Autonom es el espacio donde vamos a organizar, registrar y acompañar tu desarrollo físico.',
    'Acá vas a encontrar tu planificación, tus entrenamientos, tus evaluaciones y las herramientas necesarias para comprender y acompañar tu progreso.',
    'Mi objetivo es que, a lo largo de este proceso, desarrolles un mayor conocimiento de tu cuerpo, mejores tus capacidades físicas y adquieras cada vez más autonomía sobre tu propio bienestar.',
    'Para comenzar, activá tu cuenta y creá tu contraseña.',
  ];
  const note = 'Este enlace es personal y tiene una validez de 24 horas. Si necesitás una nueva invitación, contactate con tu profesor.';
  const host = d.baseUrl.replace(/^https?:\/\//, '');
  const img = (name: string) => `${d.baseUrl}/mail/${name}`;

  const body = `
<p class="ink" style="margin:0 0 6px 0;font-family:${FONT};font-size:22px;line-height:30px;font-weight:600;color:${C.ink};">${esc(hello)}</p>
<p class="ink" style="margin:0 0 22px 0;font-family:${FONT};font-size:22px;line-height:30px;font-weight:600;color:${C.ink};">${esc(word)} a Autonom.</p>
${paragraphs.map((t) => p(esc(t))).join('\n')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:14px 0 0 0;">
${button('Activar mi cuenta', d.link)}
${fine(esc(note))}
${fine(`Tu usuario para ingresar: <b class="ink2" style="color:${C.ink2};">${esc(d.username)}</b> &nbsp;·&nbsp; <a class="link" href="${esc(d.baseUrl)}" target="_blank" style="color:${C.accent};text-decoration:none;">${esc(host)}</a>`, 10)}
${altLink(d.link)}
</td></tr></table>
<p class="ink2" style="margin:34px 0 10px 0;font-family:${FONT};font-size:16px;line-height:26px;color:${C.ink2};">Nos vemos en la práctica.</p>
<img class="only-light" src="${img('firma.png')}" width="150" height="38" alt="Nico Carra" style="display:block;width:150px;height:auto;">
<!--[if !mso]><!--><img class="only-dark" src="${img('firma-oscuro.png')}" width="150" height="38" alt="Nico Carra" style="display:none;width:150px;height:auto;"><!--<![endif]-->`;

  const text = [
    'AUTONOM', 'by Nico Carra', '', 'Educación física personalizada', '',
    hello, '', `${word} a Autonom.`, '',
    ...paragraphs.flatMap((t) => [t, '']),
    'ACTIVAR MI CUENTA:', d.link, '',
    note, '',
    `Tu usuario para ingresar: ${d.username}`, d.baseUrl, '',
    'Nos vemos en la práctica.', '', 'Nico Carra', '', '—', '',
    'Somos lo que elegimos practicar todos los días.', '', `AUTONOM © ${d.year}`,
  ].join('\n');

  return {
    subject, text,
    html: layout({
      title: subject, preheader: 'Activá tu cuenta y creá tu contraseña para comenzar.', tagline: true, body,
      motto: 'Somos lo que elegimos practicar todos los días.', year: d.year, baseUrl: d.baseUrl,
    }),
  };
}

export interface RecoveryData { name: string; link: string; baseUrl: string; year: number }

export function recoveryMail(d: RecoveryData): RenderedMail {
  const subject = 'Recuperá tu acceso a Autonom.';
  const hello = d.name ? `Hola, ${d.name}.` : 'Hola.';
  const lines = [
    'Recibimos una solicitud para restablecer tu contraseña.',
    'Para recuperar el acceso a tu cuenta, presioná el siguiente botón.',
  ];
  const body = `
<p class="ink" style="margin:0 0 22px 0;font-family:${FONT};font-size:22px;line-height:30px;font-weight:600;color:${C.ink};">${esc(hello)}</p>
${lines.map((t) => p(esc(t))).join('\n')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:14px 0 0 0;">
${button('Restablecer contraseña', d.link)}
${fine('Este enlace tiene una validez de 30 minutos.')}
${altLink(d.link)}
</td></tr></table>
<p class="ink2" style="margin:32px 0 18px 0;font-family:${FONT};font-size:16px;line-height:26px;color:${C.ink2};">Si no realizaste esta solicitud, podés ignorar este correo.</p>`;

  const text = [
    'AUTONOM', 'by Nico Carra', '', hello, '', ...lines.flatMap((t) => [t, '']),
    'RESTABLECER CONTRASEÑA:', d.link, '',
    'Este enlace tiene una validez de 30 minutos.', '',
    'Si no realizaste esta solicitud, podés ignorar este correo.', '', `AUTONOM © ${d.year}`,
  ].join('\n');

  return {
    subject, text,
    html: layout({ title: subject, preheader: 'Creá una contraseña nueva. El enlace vale 30 minutos.', tagline: false, body, year: d.year, baseUrl: d.baseUrl }),
  };
}
