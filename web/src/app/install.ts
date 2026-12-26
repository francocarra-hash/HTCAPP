/**
 * Agregar Autonom a la pantalla de inicio (como una app).
 *
 * En Android y en Chrome/Edge de escritorio el navegador avisa cuando se puede instalar
 * (evento `beforeinstallprompt`): se guarda ese aviso y el botón lo dispara. En iPhone y iPad
 * no existe esa posibilidad: se explica el paso a paso de Safari. En el resto, el menú del navegador.
 */
import { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallMode =
  /** Ya está abierta como app. */
  | 'installed'
  /** El navegador deja instalarla con un botón. */
  | 'prompt'
  /** iPhone / iPad: Compartir → Agregar a inicio. */
  | 'ios'
  /** Otro navegador: desde su menú. */
  | 'manual';

let saved: InstallPromptEvent | null = null;
let done = false;
const listeners = new Set<() => void>();
const notify = (): void => { for (const l of listeners) l(); };

if (typeof window !== 'undefined') {
  // El aviso llega muy temprano, antes de que exista la pantalla que lo usa: por eso se escucha desde el arranque.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    saved = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    saved = null;
    done = true;
    notify();
  });
}

const standalone = (): boolean =>
  typeof window !== 'undefined'
  && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

const isIos = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // Los iPad nuevos se presentan como Mac: se reconocen por la pantalla táctil.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
};

/**
 * En iPhone no hay forma de instalar con un botón (Apple no lo permite a ninguna web):
 * lo más que se puede es mostrar los pasos exactos del navegador que tiene abierto.
 *  - 'safari-menu'  Safari desde iOS 26: el botón ⋯ junto a la barra de direcciones y, adentro, Compartir.
 *  - 'safari-share' Safari anterior (o con las pestañas arriba/abajo): el botón Compartir a la vista.
 *  - 'chrome'       Chrome en iPhone: Compartir está arriba, en la barra de direcciones.
 *  - 'other'        Navegador de otra app (Instagram, Gmail…): primero hay que abrirla en Safari.
 */
export type IosGuide = 'safari-menu' | 'safari-share' | 'chrome' | 'other';
export function iosGuide(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): IosGuide {
  if (/CriOS/.test(ua)) return 'chrome';
  if (/FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|Instagram|Line\/|WhatsApp|LinkedInApp/.test(ua) || !/Safari\//.test(ua)) return 'other';
  const v = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  return v >= 26 ? 'safari-menu' : 'safari-share';
}

export function installMode(): InstallMode {
  if (done || standalone()) return 'installed';
  if (saved) return 'prompt';
  return isIos() ? 'ios' : 'manual';
}

/** Muestra el cartel del navegador para instalar. Devuelve true si la persona aceptó. */
export async function promptInstall(): Promise<boolean> {
  const ev = saved;
  if (!ev) return false;
  await ev.prompt();
  const choice = await ev.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
  // El aviso sirve una sola vez.
  saved = null;
  if (choice.outcome === 'accepted') done = true;
  notify();
  return choice.outcome === 'accepted';
}

export function useInstallMode(): InstallMode {
  const [mode, setMode] = useState<InstallMode>(installMode);
  useEffect(() => {
    const on = () => setMode(installMode());
    listeners.add(on);
    on();
    return () => { listeners.delete(on); };
  }, []);
  return mode;
}
