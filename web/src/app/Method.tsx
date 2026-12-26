/*
 * El método, a la vista del alumno: los principios con los que se arma su entrenamiento,
 * qué es cada capacidad y la bienvenida de la primera vez.
 *
 * Las frases de los principios son las del canon (language_mapping, registro CLIENT) y de
 * textos que la app ya mostraba; no se redactan acá. Si Nico las cambia, se cambian en esta lista.
 */
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { BENEFITS } from './benefits';
import { BrandLogo, BrandSymbol } from './Brand';
import { CAP_INFO, CAP_LABEL, CAPACITIES, CapacityId, firstName, Greeting, studentApi, todayIso } from './data';
import { InstallMode, iosGuide, promptInstall, useInstallMode } from './install';
import { Icon, Sheet } from './ui';

export interface Principle { id: string; title: string; text: string }

export const PRINCIPLES: Principle[] = [
  { id: 'salud', title: 'La salud va primero', text: 'Primero recuperamos tu salud; el resto espera.' },
  { id: 'base', title: 'Primero la base', text: 'Primero construimos la base; lo demás viene después y con mejores resultados.' },
  { id: 'eslabon', title: 'El eslabón más débil', text: 'Tu nivel de movimiento lo define el eslabón más débil de la cadena.' },
  { id: 'causa', title: 'La causa, no el síntoma', text: 'Atacamos la causa del problema, no solo sus síntomas.' },
  { id: 'foco', title: 'Un foco por ciclo', text: 'Un foco principal por ciclo: así se progresa.' },
  { id: 'tiempo', title: 'Cada cosa a su tiempo', text: 'Esto importa, pero su momento llega después.' },
  { id: 'calidad', title: 'La calidad también cuenta', text: 'El avance no siempre está en los números.' },
];

const pad = (n: number) => String(n).padStart(2, '0');

/** El principio del día: cambia cada día y es el mismo para todos. */
export function principleOfDay(day = todayIso()): { p: Principle; n: number } {
  const days = Math.floor(new Date(`${day}T00:00:00Z`).getTime() / 86_400_000);
  const n = ((days % PRINCIPLES.length) + PRINCIPLES.length) % PRINCIPLES.length;
  return { p: PRINCIPLES[n]!, n };
}

/** Tarjeta del inicio: un principio por día; al tocarla se abren todos. */
export function PrincipleCard({ onOpen }: { onOpen: () => void }) {
  const { p, n } = useMemo(() => principleOfDay(), []);
  return (
    <button className="prin" onClick={onOpen}>
      <span className="prin-k"><BrandSymbol />Cómo trabajamos · {pad(n + 1)} de {pad(PRINCIPLES.length)}</span>
      <b>{p.title}</b>
      <span className="prin-t">{p.text}</span>
      <span className="prin-go">Ver todos los principios {Icon.chev}</span>
    </button>
  );
}

/** Todos los principios y las capacidades que se entrenan. */
export function MethodSheet({ onClose, onCapacity }: { onClose: () => void; onCapacity: (c: CapacityId) => void }) {
  return (
    <Sheet title="Cómo trabajamos" onClose={onClose}>
      <p className="hint" style={{ marginTop: -6 }}>Las ideas con las que tu profe arma cada sesión y cada ciclo.</p>
      <ol className="prin-list">
        {PRINCIPLES.map((p, i) => (
          <li key={p.id} style={{ ['--i' as string]: i }}>
            <span className="n">{pad(i + 1)}</span>
            <div><b>{p.title}</b><p>{p.text}</p></div>
          </li>
        ))}
      </ol>
      <h3 style={{ marginTop: 6 }}>Lo que entrenamos</h3>
      <div className="cap-grid">
        {CAPACITIES.map((c) => (
          <button key={c.id} className="cap-tile" style={{ ['--c' as string]: `var(--cap-${c.id})` }} onClick={() => onCapacity(c.id)}>
            <i aria-hidden="true" /><b>{c.label}</b>{Icon.chev}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/** Qué es una capacidad y para qué sirve entrenarla. */
export function CapSheet({ id, count, onClose }: { id: CapacityId; count?: number; onClose: () => void }) {
  const info = CAP_INFO[id];
  const benefit = BENEFITS[id][0];
  return (
    <Sheet title={CAP_LABEL[id]} onClose={onClose}>
      <div className="cap-sheet" style={{ ['--c' as string]: `var(--cap-${id})` }}>
        <span className="cap-band" aria-hidden="true" />
        {count != null && <p className="cap-count">{count === 1 ? '1 ejercicio de hoy la trabaja.' : `${count} ejercicios de hoy la trabajan.`}</p>}
        <div className="label">Qué es</div>
        <p>{info.def}</p>
        <small>{info.ref}</small>
        {benefit && (
          <>
            <div className="label" style={{ marginTop: 14 }}>Para qué sirve entrenarla</div>
            <p>{benefit.text}</p>
            <small>{benefit.ref}</small>
          </>
        )}
      </div>
    </Sheet>
  );
}

// ── bienvenida (una sola vez por dispositivo) ───────────────────────────────

const SEEN_KEY = 'autonom-bienvenida';
/** Marca anterior a las invitaciones: «en este dispositivo ya se vio la bienvenida». */
export function welcomeSeen(): boolean {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
}
/** Este alumno ya la terminó en este dispositivo (por si el aviso al servidor no llegó). */
export function welcomeDoneHere(studentId: string): boolean {
  try { return localStorage.getItem(`${SEEN_KEY}:${studentId}`) === '1'; } catch { return false; }
}
function markWelcome(studentId: string): void {
  try { localStorage.setItem(SEEN_KEY, '1'); localStorage.setItem(`${SEEN_KEY}:${studentId}`, '1'); } catch { /* se vuelve a mostrar */ }
}

const WL_WORD: Record<Greeting, string> = { m: 'Bienvenido', f: 'Bienvenida', n: 'Te damos la bienvenida' };

/** Último paso de la bienvenida (y tarjeta del Perfil): dejar Autonom en la pantalla de inicio. */
export function InstallSteps({ mode }: { mode: InstallMode }) {
  if (mode === 'installed') return <p className="wl-note" data-testid="instalar-listo">{Icon.check} Ya tenés Autonom instalada en este dispositivo.</p>;
  if (mode === 'ios') {
    const guide = iosGuide();
    const share = <span className="wl-ico" aria-hidden="true">{Icon.share}</span>;
    const dots = <span className="wl-dots3" aria-hidden="true">•••</span>;
    const steps: ReactNode[] = guide === 'safari-menu' ? [
      <>Tocá {dots} al lado de la barra de direcciones.</>,
      <>Tocá <b>Compartir</b> {share}.</>,
      <>Bajá en la lista, elegí <b>Agregar a inicio</b> y confirmá con <b>Agregar</b>.</>,
    ] : guide === 'safari-share' ? [
      <>Tocá <b>Compartir</b> {share}, en la barra de abajo.</>,
      <>Bajá en la lista y elegí <b>Agregar a inicio</b>.</>,
      <>Confirmá con <b>Agregar</b>.</>,
    ] : guide === 'chrome' ? [
      <>Tocá <b>Compartir</b> {share}, arriba, en la barra de direcciones.</>,
      <>Bajá en la lista y elegí <b>Agregar a inicio</b>.</>,
      <>Confirmá con <b>Agregar</b>.</>,
    ] : [
      <>Abrí <b>autonompractice.com</b> en <b>Safari</b> (desde acá no se puede agregar).</>,
      <>Tocá {dots} o <b>Compartir</b> {share}.</>,
      <>Elegí <b>Agregar a inicio</b> y confirmá con <b>Agregar</b>.</>,
    ];
    return (
      <>
        <ol className="wl-steps" data-testid="instalar-iphone" data-guia={guide}>
          {steps.map((t, k) => <li key={k}><span className="n">{k + 1}</span><div>{t}</div></li>)}
        </ol>
        <p className="wl-fine">En iPhone el ícono se agrega desde el navegador: son tres toques y queda para siempre.</p>
      </>
    );
  }
  if (mode === 'manual') {
    return (
      <ol className="wl-steps" data-testid="instalar-manual">
        <li><span className="n">1</span><div>Abrí el menú del navegador <b>(⋮)</b>.</div></li>
        <li><span className="n">2</span><div>Elegí <b>Instalar app</b> o <b>Agregar a la pantalla principal</b>.</div></li>
      </ol>
    );
  }
  return null;
}

/** Botón «Agregar Autonom»: donde el navegador lo permite, la instala con un toque. */
export function InstallButton({ mode, onResult, className = 'btn wide' }: { mode: InstallMode; onResult?: (ok: boolean) => void; className?: string }) {
  const [busy, setBusy] = useState(false);
  if (mode !== 'prompt') return null;
  return (
    <button className={className} data-testid="instalar-boton" disabled={busy} onClick={async () => {
      setBusy(true);
      try { onResult?.(await promptInstall()); } finally { setBusy(false); }
    }}>
      {Icon.plus} Agregar Autonom
    </button>
  );
}

export function Welcome({ name, greeting, studentId, onDone }: { name: string; greeting: Greeting; studentId: string; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const startX = useRef<number | null>(null);
  const mode = useInstallMode();
  const LAST = 2;
  const first = firstName(name);
  const finish = () => {
    markWelcome(studentId);
    // Queda guardado en su cuenta: no vuelve a aparecer en ningún dispositivo.
    studentApi.welcomeDone().catch(() => undefined);
    onDone();
  };
  const go = (to: number) => {
    if (to < 0 || to === step) return;
    if (to > LAST) { finish(); return; }
    setDir(to > step ? 1 : -1);
    setStep(to);
  };
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);
  return (
    <div className="bt welcome" role="dialog" aria-modal="true" aria-label="Bienvenida" data-testid="bienvenida" data-paso={step + 1}
      onPointerDown={(e) => { startX.current = e.clientX; }}
      onPointerUp={(e) => {
        const x0 = startX.current; startX.current = null;
        if (x0 == null) return;
        const dx = e.clientX - x0;
        if (Math.abs(dx) > 56) go(Math.min(LAST, step + (dx < 0 ? 1 : -1)));
      }}>
      <button className="btn ghost wl-skip" data-testid="bienvenida-saltar" onClick={finish}>Saltar</button>
      <div className="wl-stage" key={step} style={{ ['--dx' as string]: `${dir * 28}px` }}>
        {step === 0 && (
          <>
            <BrandLogo className="wl-logo" />
            <h1 className="wl-hi" data-testid="bienvenida-titulo">{WL_WORD[greeting]}{first ? `, ${first}` : ''}.</h1>
            <p className="wl-lead">Tu proceso comienza acá.</p>
            <p className="wl-body">Este es tu espacio de práctica, aprendizaje y desarrollo físico.</p>
            <p className="wl-body">Vamos a construir juntos un proceso que se adapte a vos y evolucione con vos.</p>
          </>
        )}
        {step === 1 && (
          <>
            <span className="wl-k">Tu app</span>
            <ul className="wl-how">
              <li><span className="ic">{Icon.routine}</span><div><b>Tu rutina</b><p>Tu profe te la asigna y aparece acá. La hacés y la tildás.</p></div></li>
              <li><span className="ic">{Icon.progress}</span><div><b>Tu progreso</b><p>Tus marcas y tu constancia, sesión por sesión.</p></div></li>
              <li><span className="ic">{Icon.chat}</span><div><b>Tu profe</b><p>Ve lo que hacés y lo que le anotás, y te escribe por acá.</p></div></li>
            </ul>
          </>
        )}
        {step === 2 && (
          <>
            <span className="wl-app" aria-hidden="true"><BrandSymbol /></span>
            <span className="wl-k">Agregá Autonom a tu pantalla de inicio</span>
            <p className="wl-body" style={{ marginTop: 0 }}>
              {mode === 'installed' ? 'Así la abrís con un toque, como cualquier app.' : 'Queda con su ícono, como cualquier app: la abrís con un toque y sin buscar el link.'}
            </p>
            <InstallButton mode={mode} className="btn wide wl-install" />
            <InstallSteps mode={mode} />
          </>
        )}
      </div>
      <div className="wl-foot">
        <div className="wl-dots" role="tablist" aria-label="Paso">
          {[0, 1, 2].map((i) => (
            <button key={i} role="tab" aria-selected={i === step} aria-label={`Paso ${i + 1} de 3`} onClick={() => go(i)} />
          ))}
        </div>
        <button className="btn primary wide" data-testid="bienvenida-seguir" onClick={() => go(step + 1)}>{step === LAST ? 'Comenzar' : 'Seguir'}</button>
      </div>
    </div>
  );
}
