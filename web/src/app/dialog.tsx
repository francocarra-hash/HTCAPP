/*
 * Preguntas y avisos propios, en lugar de los cuadros del navegador (confirm / alert):
 * se ven como el resto de la app, en claro y oscuro, y se pueden cerrar con Esc o tocando afuera.
 *
 *   if (!(await ask({ title: '¿Borrar la sesión?', confirm: 'Borrar', danger: true }))) return;
 *   await tell('No se pudo guardar', mensaje);
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface AskOptions {
  title: string;
  /** Qué pasa si acepta: una o dos frases. */
  body?: string;
  /** Texto del botón que confirma: el verbo de la acción ("Borrar", "Salir"). */
  confirm?: string;
  cancel?: string;
  /** La acción no se puede deshacer: el botón va en rojo. */
  danger?: boolean;
}
interface Request extends AskOptions { only?: boolean; resolve: (ok: boolean) => void }

let open: ((r: Request) => void) | null = null;

export function ask(o: AskOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (open) open({ ...o, resolve });
    else resolve(window.confirm([o.title, o.body].filter(Boolean).join('\n\n')));
  });
}

/** Aviso con un solo botón. */
export function tell(title: string, body?: string): Promise<void> {
  return new Promise((resolve) => {
    if (open) open({ title, body, confirm: 'Entendido', only: true, resolve: () => resolve() });
    else { window.alert([title, body].filter(Boolean).join('\n\n')); resolve(); }
  });
}

const OUT_MS = 160;

/** Va una sola vez, en la raíz de la app. */
export function DialogHost() {
  const [req, setReq] = useState<Request | null>(null);
  const [out, setOut] = useState(false);
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    open = (r) => { setOut(false); setReq(r); };
    return () => { open = null; };
  }, []);

  const answer = (ok: boolean) => {
    if (!req || out) return;
    setOut(true);
    window.setTimeout(() => { setReq(null); setOut(false); req.resolve(ok); }, OUT_MS);
  };

  useEffect(() => {
    if (!req) return;
    const back = document.activeElement as HTMLElement | null;
    okRef.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); answer(false); } };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); back?.focus?.(); };
  }, [req]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!req) return null;
  return createPortal(
    <div className={`bt dlg-back${out ? ' out' : ''}`} onClick={(e) => e.target === e.currentTarget && answer(false)}>
      <div className="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t" aria-describedby={req.body ? 'dlg-b' : undefined}>
        <h2 id="dlg-t">{req.title}</h2>
        {req.body && <p id="dlg-b">{req.body}</p>}
        <div className="dlg-a">
          {!req.only && <button className="btn" onClick={() => answer(false)}>{req.cancel ?? 'Cancelar'}</button>}
          <button ref={okRef} className={`btn ${req.danger ? 'solid-danger' : 'primary'}`} onClick={() => answer(true)}>{req.confirm ?? 'Aceptar'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
