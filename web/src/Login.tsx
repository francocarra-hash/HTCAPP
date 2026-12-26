import { useState } from 'react';
import { api, ApiError, Role, setToken } from './api';
import { BrandLogo } from './app/Brand';
import { ThemeToggle } from './app/ui';

export default function Login({ onDone, forgot = false }: { onDone: (role: Role) => void; forgot?: boolean }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(forgot);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.login(username.trim(), password);
      if (res.token) setToken(res.token);
      onDone(res.role);
    } catch (err) {
      const status = (err as ApiError).status;
      setError(status === 401 ? 'Usuario o contraseña incorrectos.' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (recovering) return <Forgot initial={username.includes('@') ? username.trim() : ''} onBack={() => setRecovering(false)} />;

  return (
    <div className="bt bt-login">
      <ThemeToggle className="corner" />
      <form onSubmit={submit} className="card" data-testid="login">
        <div className="brand">
          <BrandLogo />
          <p>Tu cuerpo, en constante desarrollo</p>
        </div>
        <div className="fields" style={{ marginTop: 24 }}>
          <div className="field full">
            <label htmlFor="lg-user">Usuario o correo</label>
            <input id="lg-user" data-testid="login-usuario" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
          </div>
          <div className="field full">
            <label htmlFor="lg-pass">Contraseña</label>
            <input id="lg-pass" data-testid="login-clave" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="ac-forgot" data-testid="login-olvide" onClick={() => { setError(''); setRecovering(true); }}>
              ¿Olvidaste tu contraseña?
            </button>
          </div>
        </div>
        {error && <p className="err" data-testid="login-error">{error}</p>}
        <div className="actions">
          <button type="submit" data-testid="login-entrar" className="btn primary wide" disabled={!username.trim() || !password || busy}>
            {busy ? <span className="spin" aria-label="Ingresando" /> : 'Entrar'}
          </button>
        </div>
        <p className="hint" style={{ textAlign: 'center', marginTop: 14 }}>
          ¿No tenés usuario? Pedíselo a tu profe.
        </p>
      </form>
    </div>
  );
}

/** Pedir el enlace para poner una contraseña nueva. La respuesta es siempre la misma, exista o no el correo. */
function Forgot({ initial, onBack }: { initial: string; onBack: () => void }) {
  const [email, setEmail] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.recover(email.trim());
      setSent(r.message);
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.status === 400 ? 'Revisá el correo: no parece una dirección válida.' : e2.status === 429 ? e2.message : 'No se pudo enviar. Revisá tu conexión y probá de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bt bt-login">
      <ThemeToggle className="corner" />
      <form onSubmit={submit} className="card" data-testid="recuperar">
        <div className="brand"><BrandLogo /></div>
        <h2 className="ac-h" style={{ marginTop: 26 }}>Recuperá tu acceso</h2>
        {sent ? (
          <>
            <p className="ac-p" data-testid="recuperar-ok" role="status">{sent}</p>
            <p className="ac-p">El enlace vale 30 minutos. Si no lo ves, revisá la carpeta de correo no deseado.</p>
            <div className="actions">
              <button type="button" className="btn primary wide" onClick={onBack}>Volver a iniciar sesión</button>
            </div>
          </>
        ) : (
          <>
            <p className="ac-p">Escribí el correo con el que te registró tu profe y te mandamos un enlace para crear una contraseña nueva.</p>
            <div className="fields" style={{ marginTop: 16 }}>
              <div className="field full">
                <label htmlFor="rc-mail">Correo</label>
                <input id="rc-mail" data-testid="recuperar-correo" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
              </div>
            </div>
            {error && <p className="err" role="alert">{error}</p>}
            <div className="actions">
              <button type="submit" data-testid="recuperar-enviar" className="btn primary wide" disabled={!email.trim() || busy}>
                {busy ? <span className="spin" aria-label="Enviando" /> : 'Enviarme el enlace'}
              </button>
            </div>
            <button type="button" className="btn ghost wide" style={{ marginTop: 6 }} onClick={onBack}>Volver</button>
          </>
        )}
      </form>
    </div>
  );
}
