import { Component, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { api, clearToken, getToken, Role, setToken, setUnauthorizedHandler } from './api';
import Login from './Login';
import Activate, { AccessLink, linkFromLocation } from './Activate';
import CoachApp from './app/CoachApp';
import StudentApp from './app/StudentApp';
import { setRoleDefault } from './app/theme';
import { DialogHost } from './app/dialog';
import { BrandSymbol } from './app/Brand';

type State =
  | { kind: 'loading' }
  | { kind: 'login'; forgot?: boolean }
  /** Llegó por el enlace de un correo: activar la cuenta o poner una contraseña nueva. */
  | { kind: 'link'; link: AccessLink }
  | { kind: 'coach'; authEnabled: boolean }
  | { kind: 'student' };

/** Entrada única: el rol del token decide si se abre el panel del profe o la app del alumno. */
export default function App() {
  const [state, setState] = useState<State>(() => {
    const link = linkFromLocation();
    return link ? { kind: 'link', link } : { kind: 'loading' };
  });
  const onLink = state.kind === 'link';

  const bootstrap = useCallback(() => {
    api.session()
      .then((s) => {
        // La sesión se renueva sola al abrir la app: no vence mientras se la use.
        if (s.token) setToken(s.token);
        renewed.current = Date.now();
        setState(s.role === 'student' ? { kind: 'student' } : { kind: 'coach', authEnabled: s.auth_enabled });
      })
      .catch(() => setState({ kind: 'login' }));
  }, []);

  // Con la app abierta varios días (sin recargar): al volver a ella, se renueva una vez por día.
  const renewed = useRef(0);
  useEffect(() => {
    const on = () => {
      if (document.visibilityState !== 'visible' || !getToken() || Date.now() - renewed.current < 12 * 3600_000) return;
      renewed.current = Date.now();
      api.session().then((s) => { if (s.token) setToken(s.token); }).catch(() => undefined);
    };
    document.addEventListener('visibilitychange', on);
    window.addEventListener('focus', on);
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on); };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setState((s) => (s.kind === 'link' ? s : { kind: 'login' })));
    // Con un enlace del correo no se abre la sesión que hubiera en el dispositivo: primero la contraseña.
    if (!onLink) bootstrap();
  }, [bootstrap, onLink]);

  // Mientras no elijan con el botón de día/noche: el panel del profe arranca claro
  // y el alumno (y la entrada) siguen el tema del teléfono.
  useEffect(() => {
    setRoleDefault(state.kind === 'coach' ? 'light' : null);
  }, [state.kind]);

  const logout = () => {
    clearToken();
    setState({ kind: 'login' });
    window.scrollTo(0, 0);
  };

  // Para las pruebas automáticas: qué pantalla está abierta (login, coach o student), sin depender del diseño.
  useEffect(() => { document.documentElement.dataset.rol = state.kind; }, [state.kind]);

  // Mientras se averigua quién entra: el símbolo, con los puntos latiendo.
  if (state.kind === 'loading') return <div className="bt bt-splash"><BrandSymbol pulse /></div>;
  return (
    <>
      <Guard>
        {state.kind === 'link' ? (
          <Activate link={state.link}
            onDone={() => { setState({ kind: 'loading' }); bootstrap(); }}
            onLogin={(forgot) => { window.history.replaceState(null, '', '/'); clearToken(); setState({ kind: 'login', forgot }); }} />
        )
          : state.kind === 'login' ? <Login forgot={state.forgot} onDone={(_role: Role) => bootstrap()} />
          : state.kind === 'student' ? <StudentApp onLogout={logout} />
          : <CoachApp onLogout={logout} authEnabled={state.authEnabled} />}
      </Guard>
      <DialogHost />
      <EnvBadge />
    </>
  );
}

/** Cartel fijo cuando la app no es la real (staging o pruebas): ahí todos los datos son ficticios. */
function EnvBadge() {
  const [env, setEnv] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/entorno')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { env?: string } | null) => { if (j?.env && j.env !== 'production') setEnv(j.env); })
      .catch(() => undefined);
  }, []);
  if (!env) return null;
  return <div className="env-badge" data-testid="entorno" role="status">Entorno de pruebas · datos ficticios</div>;
}

/**
 * Si una pantalla falla, la app no queda en blanco: avisa y ofrece recargar.
 * Lo que se estaba programando ya está guardado como borrador en el dispositivo.
 */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error('Pantalla caída', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="bt bt-splash" style={{ padding: 24, textAlign: 'center' }}>
        <div style={{ maxWidth: 340, color: 'var(--ink)' }}>
          <BrandSymbol />
          <h2 style={{ marginTop: 18 }}>Algo falló en esta pantalla</h2>
          <p className="hint" style={{ marginTop: 8 }}>No se perdió nada de lo guardado. Si estabas armando una rutina, queda como borrador y la recuperás al volver a Planificar.</p>
          <div className="actions" style={{ justifyContent: 'center', marginTop: 16 }}>
            <button className="btn primary" onClick={() => window.location.reload()}>Volver a abrir la app</button>
          </div>
        </div>
      </div>
    );
  }
}
