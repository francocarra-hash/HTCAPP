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
const BG: Record<Theme, string> = { light: '#EDEAE3', dark: '#16181A' };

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

/** Tema de arranque según quién entró, mientras no haya elegido con el botón. */
export function setRoleDefault(t: Theme | null): void { roleDefault = t; apply(); }

/** Para pantallas que sólo están diseñadas en un tema; `null` vuelve a lo elegido. */
export function forceTheme(t: Theme | null): void { forced = t; apply(); }

export function toggleTheme(): void {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(KEY, next); } catch { /* sin almacenamiento: dura hasta recargar */ roleDefault = next; }
  apply();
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
