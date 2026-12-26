/*
 * Modo claro / oscuro. Los colores viven en los tokens de bitacora.css, que ya responden a
 * `data-theme` en <html>; acá sólo se decide qué valor poner y se recuerda lo que eligió la persona.
 *
 * Orden: pantalla que sólo existe en claro (evaluaciones) → lo elegido con el botón →
 * lo que corresponde al rol (el panel del profe arranca claro) → el tema del teléfono.
 */
import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const KEY = 'autonom-tema';           // también lo lee el script de index.html, antes del primer pintado
const EVENT = 'autonom-tema';
const BASE_BG: Record<Theme, string> = { light: '#EDEAE3', dark: '#16181A' };
/** Fondos de la identidad nueva (panel del alumno); los colores están en identidad.css. */
const PANEL_BG: Record<Theme, string> = { light: '#F8F6EF', dark: '#101C17' };
let BG = BASE_BG;

let roleDefault: Theme | null = null;
let forced: Theme | null = null;

function chosen(): Theme | null {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : null;
  } catch { return null; }
}
const system = (): Theme => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export const currentTheme = (): Theme => forced ?? chosen() ?? roleDefault ?? system();

function apply(): void {
  const explicit = forced ?? chosen() ?? roleDefault;
  const root = document.documentElement;
  if (explicit) root.dataset.theme = explicit; else delete root.dataset.theme;
  // La barra del navegador / del teléfono acompaña al fondo.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const own: Theme = m.media.includes('dark') ? 'dark' : 'light';
    m.content = BG[explicit ?? own];
  });
  window.dispatchEvent(new Event(EVENT));
}

/**
 * Qué identidad visual usa la pantalla: `alumno` aplica la paleta nueva (marfil, verde bosque y
 * dorado) a toda la página; `null` deja la de siempre. Es un atributo en <html>, como el tema.
 */
export function setPanel(panel: 'alumno' | null): void {
  const root = document.documentElement;
  if (panel) root.dataset.panel = panel; else delete root.dataset.panel;
  BG = panel ? PANEL_BG : BASE_BG;
  apply();
}

/** Tema de arranque según quién entró, mientras no haya elegido con el botón. */
export function setRoleDefault(t: Theme | null): void { roleDefault = t; apply(); }

/** Para pantallas que sólo están diseñadas en un tema; `null` vuelve a lo elegido. */
export function forceTheme(t: Theme | null): void { forced = t; apply(); }

type Transition = { ready: Promise<void>; finished: Promise<void> };

/**
 * Cambia entre día y noche. Si el navegador lo permite, el tema nuevo se abre como un círculo
 * desde el botón (`from`); si no, cambia de una. Durante el cambio se apagan las transiciones
 * de color para que no se animen todas a la vez.
 */
export function toggleTheme(from?: { x: number; y: number }): void {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  const flip = () => {
    try { localStorage.setItem(KEY, next); } catch { /* sin almacenamiento: dura hasta recargar */ roleDefault = next; }
    apply();
  };
  const root = document.documentElement;
  const start = (document as Document & { startViewTransition?: (cb: () => void) => Transition }).startViewTransition;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  root.dataset.themeSwitching = '';
  const done = () => { delete root.dataset.themeSwitching; };
  if (!start || !from || calm) {
    flip();
    void root.offsetHeight;
    requestAnimationFrame(done);
    return;
  }
  const r = Math.hypot(Math.max(from.x, window.innerWidth - from.x), Math.max(from.y, window.innerHeight - from.y));
  const t = start.call(document, flip);
  t.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${r}px at ${from.x}px ${from.y}px)`] },
      { duration: 480, easing: 'cubic-bezier(.22, 1, .36, 1)', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => undefined);
  t.finished.then(done, done);
}

export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  useEffect(() => {
    const on = () => setTheme(currentTheme());
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    window.addEventListener(EVENT, on);
    mq?.addEventListener?.('change', on);
    on();
    return () => { window.removeEventListener(EVENT, on); mq?.removeEventListener?.('change', on); };
  }, []);
  return theme;
}
