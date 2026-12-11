/*
 * El método, a la vista del alumno: los principios con los que se arma su entrenamiento,
 * qué es cada capacidad y la bienvenida de la primera vez.
 *
 * Las frases de los principios son las del canon (language_mapping, registro CLIENT) y de
 * textos que la app ya mostraba; no se redactan acá. Si Nico las cambia, se cambian en esta lista.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BENEFITS } from './benefits';
import { BrandLogo, BrandSymbol } from './Brand';
import { CAP_INFO, CAP_LABEL, CAPACITIES, CapacityId, firstName, todayIso } from './data';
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
export function welcomeSeen(): boolean {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
}

export function Welcome({ name, onDone }: { name: string; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const startX = useRef<number | null>(null);
  const LAST = 2;
  const finish = () => { try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* se vuelve a mostrar */ } onDone(); };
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
  const three = [PRINCIPLES[1]!, PRINCIPLES[4]!, PRINCIPLES[6]!];
  return (
    <div className="bt welcome" role="dialog" aria-modal="true" aria-label="Bienvenida"
      onPointerDown={(e) => { startX.current = e.clientX; }}
      onPointerUp={(e) => {
        const x0 = startX.current; startX.current = null;
        if (x0 == null) return;
        const dx = e.clientX - x0;
        if (Math.abs(dx) > 56) go(step + (dx < 0 ? 1 : -1));
      }}>
      <button className="btn ghost wl-skip" onClick={finish}>Saltar</button>
      <div className="wl-stage" key={step} style={{ ['--dx' as string]: `${dir * 28}px` }}>
        {step === 0 && (
          <>
            <BrandLogo className="wl-logo" />
            <h1>Hola, {firstName(name)}.</h1>
            <p className="wl-lead">Tu cuerpo, en constante desarrollo.</p>
          </>
        )}
        {step === 1 && (
          <>
            <span className="wl-k">Cómo trabajamos</span>
            <ol className="prin-list">
              {three.map((p, i) => (
                <li key={p.id} style={{ ['--i' as string]: i }}>
                  <span className="n">{pad(i + 1)}</span>
                  <div><b>{p.title}</b><p>{p.text}</p></div>
                </li>
              ))}
            </ol>
          </>
        )}
        {step === 2 && (
          <>
            <span className="wl-k">Tu app</span>
            <ul className="wl-how">
              <li><span className="ic">{Icon.routine}</span><div><b>Tu rutina</b><p>Tu profe te la asigna y aparece acá. La hacés y la tildás.</p></div></li>
              <li><span className="ic">{Icon.progress}</span><div><b>Tu progreso</b><p>Tus marcas y tu constancia, sesión por sesión.</p></div></li>
              <li><span className="ic">{Icon.chat}</span><div><b>Tu profe</b><p>Ve lo que hacés y lo que le anotás, y te escribe por acá.</p></div></li>
            </ul>
          </>
        )}
      </div>
      <div className="wl-foot">
        <div className="wl-dots" role="tablist" aria-label="Paso">
          {[0, 1, 2].map((i) => (
            <button key={i} role="tab" aria-selected={i === step} aria-label={`Paso ${i + 1} de 3`} onClick={() => go(i)} />
          ))}
        </div>
        <button className="btn primary wide" onClick={() => go(step + 1)}>{step === LAST ? 'Empezar' : 'Seguir'}</button>
      </div>
    </div>
  );
}
