import { useEffect, useState } from 'react';
import { api, ApiError, setToken } from './api';
import { BrandLogo, BrandSymbol } from './app/Brand';
import { ThemeToggle } from './app/ui';

export type LinkKind = 'activation' | 'recovery';
export interface AccessLink { kind: LinkKind; token: string }

/**
 * Enlace del correo: /activar#<clave> o /recuperar#<clave>.
 * La clave va después del «#» a propósito: esa parte de la dirección no viaja al servidor
 * ni queda en ningún registro.
 */
export function linkFromLocation(): AccessLink | null {
  const path = window.location.pathname.replace(/\/+$/, '');
  const kind: LinkKind | null = path === '/activar' ? 'activation' : path === '/recuperar' ? 'recovery' : null;
  if (!kind) return null;
  return { kind, token: decodeURIComponent(window.location.hash.replace(/^#/, '')).trim() };
}

const WORD = { m: 'Bienvenido', f: 'Bienvenida', n: 'Te damos la bienvenida' } as const;
type Info = Awaited<ReturnType<typeof api.linkInfo>>;
type State = { kind: 'checking' } | { kind: 'form'; info: Info } | { kind: 'problem'; code: string; message: string };

const Eye = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" />
    {off && <path d="M4 4l16 16" />}
  </svg>
);

/** Activación de la cuenta (y contraseña nueva al recuperar el acceso). */
export default function Activate({ link, onDone, onLogin }: {
  link: AccessLink;
  /** Contraseña creada y sesión abierta. */
  onDone: () => void;
  /** Volver a la entrada; con `forgot`, directo a pedir un enlace nuevo. */
  onLogin: (forgot?: boolean) => void;
}) {
  const [state, setState] = useState<State>({ kind: 'checking' });
  const [pw, setPw] = useState('');
  const [rep, setRep] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    if (!link.token) {
      setState({ kind: 'problem', code: 'LINK_INVALID', message: 'Este enlace no es válido. Abrilo desde el último correo que recibiste.' });
      return;
    }
    api.linkInfo(link.token)
      .then((info) => { if (alive) setState({ kind: 'form', info }); })
      .catch((e: ApiError) => {
        if (!alive) return;
        setState({ kind: 'problem', code: e.code ?? 'ERROR', message: e.status === 410 || e.status === 400 ? e.message : 'No pudimos comprobar el enlace. Revisá tu conexión y volvé a abrirlo.' });
      });
    return () => { alive = false; };
  }, [link.token]);

  if (state.kind === 'checking') return <div className="bt bt-splash"><BrandSymbol pulse /></div>;

  if (state.kind === 'problem') {
    const recovery = link.kind === 'recovery';
    const used = state.code === 'LINK_USED';
    return (
      <div className="bt bt-login">
        <ThemeToggle className="corner" />
        <div className="card" data-testid="enlace-problema">
          <div className="brand"><BrandLogo /></div>
          <h2 className="ac-h" style={{ marginTop: 26 }}>{used ? 'Este enlace ya se usó' : state.code === 'LINK_EXPIRED' ? 'Este enlace venció' : 'No pudimos abrir el enlace'}</h2>
          <p className="ac-p">
            {used ? 'Si ya creaste tu contraseña, entrá con tu usuario.'
              : recovery ? 'Los enlaces para recuperar la contraseña valen 30 minutos. Pedí uno nuevo y te lo mandamos al instante.'
              : state.code === 'LINK_EXPIRED' ? 'Las invitaciones valen 24 horas. Pedile a tu profe que te mande una nueva.'
              : state.message}
          </p>
          <div className="actions">
            {recovery && !used
              ? <button className="btn primary wide" onClick={() => onLogin(true)}>Pedir un enlace nuevo</button>
              : <button className="btn primary wide" onClick={() => onLogin()}>Ir a iniciar sesión</button>}
          </div>
        </div>
      </div>
    );
  }

  const { info } = state;
  const min = info.password_min;
  const longEnough = pw.length >= min;
  const same = pw.length > 0 && pw === rep;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!longEnough) { setError(`La contraseña lleva al menos ${min} caracteres.`); return; }
    if (!same) { setError('Las dos contraseñas no coinciden.'); return; }
    setBusy(true);
    setError('');
    try {
      const r = await api.linkPassword(link.token, pw);
      setToken(r.token);
      // La clave del enlace no queda en la barra de direcciones ni en el historial.
      window.history.replaceState(null, '', '/');
      onDone();
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.status === 410) setState({ kind: 'problem', code: e2.code, message: e2.message });
      else setError(e2.status === 400 ? e2.message : 'No se pudo guardar. Revisá tu conexión y probá de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const activation = info.kind === 'activation';
  return (
    <div className="bt bt-login">
      <ThemeToggle className="corner" />
      <form onSubmit={submit} className="card" data-testid="activar">
        <div className="brand"><BrandLogo /></div>
        <h2 className="ac-h" style={{ marginTop: 26 }} data-testid="activar-titulo">
          {activation
            ? `${WORD[info.greeting]} a Autonom${info.name ? `, ${info.name}` : ''}.`
            : `Hola${info.name ? `, ${info.name}` : ''}.`}
        </h2>
        <p className="ac-p">{activation ? 'Creá tu contraseña para comenzar.' : 'Creá una contraseña nueva para recuperar tu acceso.'}</p>

        <div className="ac-user">
          <span>Tu usuario para entrar</span>
          <b data-testid="activar-usuario">{info.username}</b>
        </div>
        {/* Para que el teléfono ofrezca guardar la contraseña con el usuario correcto. */}
        <input type="text" name="username" autoComplete="username" value={info.username} readOnly hidden />

        <div className="fields" style={{ marginTop: 16 }}>
          <div className="field full">
            <label htmlFor="ac-pw">Nueva contraseña</label>
            <div className="ac-pw">
              <input id="ac-pw" data-testid="activar-clave" type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" autoCorrect="off"
                spellCheck={false} value={pw} onChange={(e) => setPw(e.target.value)} autoFocus aria-describedby="ac-rules" />
              <button type="button" className="ac-eye" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-label={show ? 'Ocultar las contraseñas' : 'Mostrar las contraseñas'}>
                <Eye off={show} />
              </button>
            </div>
          </div>
          <div className="field full">
            <label htmlFor="ac-rep">Confirmar contraseña</label>
            <input id="ac-rep" data-testid="activar-clave2" type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" autoCorrect="off"
              spellCheck={false} value={rep} onChange={(e) => setRep(e.target.value)} aria-describedby="ac-rules" />
          </div>
        </div>
        <ul className="ac-rules" id="ac-rules">
          <li className={longEnough ? 'ok' : undefined}>Al menos {min} caracteres</li>
          <li className={same ? 'ok' : undefined}>Las dos contraseñas coinciden</li>
          <li className="tip">Mejor una frase que recuerdes que una palabra corta. No la compartas con nadie.</li>
        </ul>
        {error && <p className="err" data-testid="activar-error" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" data-testid="activar-crear" className="btn primary wide" disabled={busy || !pw || !rep}>
            {busy ? <span className="spin" aria-label="Guardando" /> : activation ? 'Crear contraseña y comenzar' : 'Guardar contraseña y entrar'}
          </button>
        </div>
      </form>
    </div>
  );
}
