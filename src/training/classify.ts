/**
 * Clasificación de un ejercicio para la carga: patrón principal de movimiento,
 * lateralidad y músculos. Igual que con las capacidades, lo que sale del nombre
 * es sólo una sugerencia: lo que elige el profe en la biblioteca prevalece.
 *
 * Un cambio en la biblioteca puede regir «desde hoy»: las sesiones anteriores
 * conservan la clasificación que valía cuando se hicieron (ver `classAt`).
 */
import { CapacityId, suggestCapacity } from './capacities';
import { fold } from './parser';

export const PATTERNS = [
  { id: 'dominante_rodilla', label: 'Dominante de rodilla' },
  { id: 'dominante_cadera', label: 'Dominante de cadera' },
  { id: 'empuje_horizontal', label: 'Empuje horizontal' },
  { id: 'empuje_vertical', label: 'Empuje vertical' },
  { id: 'traccion_horizontal', label: 'Tracción horizontal' },
  { id: 'traccion_vertical', label: 'Tracción vertical' },
  { id: 'rotacion', label: 'Rotación' },
  { id: 'antirrotacion', label: 'Antirrotación' },
  { id: 'locomocion', label: 'Locomoción' },
  { id: 'aterrizaje', label: 'Aterrizaje' },
] as const;
const PATTERN_LABEL = new Map<string, string>(PATTERNS.map((p) => [p.id, p.label]));
/** Un patrón propio del profe se guarda con su nombre ("Flexión plantar"). */
export const patternLabel = (p: string): string => PATTERN_LABEL.get(p) ?? p;

export const MUSCLES = [
  { id: 'cuadriceps', label: 'Cuádriceps' },
  { id: 'isquiotibiales', label: 'Isquiotibiales' },
  { id: 'gluteos', label: 'Glúteos' },
  { id: 'aductores', label: 'Aductores' },
  { id: 'pantorrillas', label: 'Pantorrillas' },
  { id: 'pectorales', label: 'Pectorales' },
  { id: 'dorsales', label: 'Dorsales' },
  { id: 'espalda_alta', label: 'Espalda alta' },
  { id: 'deltoides', label: 'Deltoides' },
  { id: 'biceps', label: 'Bíceps' },
  { id: 'triceps', label: 'Tríceps' },
  { id: 'antebrazos', label: 'Antebrazos' },
  { id: 'abdominales', label: 'Abdominales' },
  { id: 'oblicuos', label: 'Oblicuos' },
  { id: 'lumbares', label: 'Lumbares' },
  { id: 'flexores_cadera', label: 'Flexores de cadera' },
] as const;
const MUSCLE_LABEL = new Map<string, string>(MUSCLES.map((m) => [m.id, m.label]));
export const muscleLabel = (m: string): string => MUSCLE_LABEL.get(m) ?? m;

export type Laterality = 'bilateral' | 'unilateral';
export const LATERALITIES: Laterality[] = ['bilateral', 'unilateral'];
export interface MuscleSet { main: string[]; secondary: string[] }

/** Aporte de una serie a un músculo secundario en la vista estimada del profe. */
export const SECONDARY_FACTOR = 0.5;

/** Lo que define cómo cuenta un ejercicio en la carga. */
export interface Classification {
  capacity: CapacityId | null;
  pattern: string | null;
  laterality: Laterality | null;
  muscles: MuscleSet | null;
  /** Contactos por repetición (ejercicios reactivos). Sin definir, las repeticiones no se convierten. */
  contacts_per_rep: number | null;
  /** false = «No aplica»: el renglón no es trabajo que se cuente. */
  applies: boolean;
}

// El orden importa: la primera regla que coincide gana.
const PATTERN_RULES: Array<[string, RegExp]> = [
  ['aterrizaje', /\b(landing|landings|aterrizajes?|drop (jump|squat|landing)|stick)\b/],
  ['antirrotacion', /\b(pallof|anti ?rot\w*|bird ?dog|dead ?bug|bicho muerto|shoulder taps?|suitcase)\b/],
  ['rotacion', /\b(rotation|rotational|rotacion\w*|wood ?chop|lenador|russian twist|twists?|windmill)\b/],
  ['locomocion', /\b(carry|carries|farmer|walks?|caminata|crawl|gateo|bear|sled|trineo|skipping)\b/],
  ['traccion_vertical', /\b(pull ?ups?|chin ?ups?|dominadas?|lat pull\w*|jalon\w*|dead hang|hang)\b/],
  ['traccion_horizontal', /\b(rows?|remos?|face pull|iywto|yiwto|inverted bridge row)\b/],
  ['empuje_vertical', /\b(overhead|ohp|press militar|military|pike|handstand|pino|landmine press|shoulder press|press de hombros?)\b/],
  ['empuje_horizontal', /\b(push ?ups?|flexiones|bench|press banca|press de pecho|chest press|dips?|fondos)\b/],
  ['dominante_cadera', /\b(deadlift|peso muerto|rdl|hinge|hip thr?u?st|bridge|puente|nordic|leg curl|good morning|gm|swing|kickstand|reverse hyper|hamstring)\b/],
  ['dominante_rodilla', /\b(squats?|sq|sentadillas?|bulgar\w*|pistol|lunges?|estocadas?|step ?ups?|step ?downs?|wall sit|skater|cossack|knight|leg press|leg extension|horse stance|split)\b/],
];

// De respaldo: sólo cuando ninguna regla de arriba coincide (no cambian lo ya clasificado).
const PATTERN_FALLBACK: Array<[string, RegExp]> = [
  ['empuje_horizontal', /\b(press de banca|press inclinado|incline press)\b/],
];

export function suggestPattern(name: string): string | null {
  const n = fold(name);
  // Un trabajo de bíceps «en banco» no es un press de banca: no lleva patrón de la lista.
  if (/\bbiceps?\b/.test(n) && !/\b(press|push|rows?|remo|pull)\b/.test(n)) return null;
  for (const [p, re] of PATTERN_RULES) if (re.test(n)) return p;
  for (const [p, re] of PATTERN_FALLBACK) if (re.test(n)) return p;
  return null;
}

const UNILATERAL = /\b(sl|sa|single leg|single arm|1 pierna|una pierna|1 brazo|un brazo|unilateral|bulgar\w*|pistol|lunges?|estocadas?|split|step ?ups?|step ?downs?|skater|cossack|kickstand|copenhagen|knight|side plank|star)\b/;
/** Sólo se sugiere lo que el nombre deja claro; lo demás queda sin definir. */
export const suggestLaterality = (name: string): Laterality | null => (UNILATERAL.test(fold(name)) ? 'unilateral' : null);

const MUSCLES_BY_PATTERN: Record<string, MuscleSet> = {
  dominante_rodilla: { main: ['cuadriceps', 'gluteos'], secondary: ['aductores'] },
  dominante_cadera: { main: ['isquiotibiales', 'gluteos'], secondary: ['lumbares'] },
  empuje_horizontal: { main: ['pectorales'], secondary: ['triceps', 'deltoides'] },
  empuje_vertical: { main: ['deltoides'], secondary: ['triceps'] },
  traccion_horizontal: { main: ['dorsales', 'espalda_alta'], secondary: ['biceps'] },
  traccion_vertical: { main: ['dorsales'], secondary: ['biceps', 'antebrazos'] },
};
export function suggestMuscles(name: string, pattern: string | null): MuscleSet | null {
  const n = fold(name);
  if (/\b(calf|gemelos?|soleo|pantorrillas?)\b/.test(n)) return { main: ['pantorrillas'], secondary: [] };
  if (/\b(curl de biceps|biceps curl|bicep)\b/.test(n)) return { main: ['biceps'], secondary: ['antebrazos'] };
  if (/\btriceps?\b/.test(n)) return { main: ['triceps'], secondary: [] };
  const byPattern = pattern ? MUSCLES_BY_PATTERN[pattern] ?? null : null;
  if (byPattern) return byPattern;
  // De respaldo: ejercicios sin patrón de la lista, cuyo nombre deja claro qué trabajan.
  if (/\b(clam ?shells?)\b/.test(n)) return { main: ['gluteos'], secondary: [] };
  if (/\b(add(uctor)?|aductor(es)?) slider\b|\b(adductors?|aductores)\b/.test(n)) return { main: ['aductores'], secondary: [] };
  if (/\bpsoas\b/.test(n)) return { main: ['flexores_cadera'], secondary: [] };
  if (/\b(hanging (knee|leg) raises?|leg raises?|levantamientos? (de )?piernas?)\b/.test(n)) return { main: ['abdominales'], secondary: ['flexores_cadera'] };
  if (/\bbiceps?\b/.test(n)) return { main: ['biceps'], secondary: ['antebrazos'] };
  if (/\b(vuelos? laterales?|lateral raises?)\b/.test(n)) return { main: ['deltoides'], secondary: [] };
  if (/\b(vuelos? posteriores?|rear delt\w*|reverse fl(y|ies))\b/.test(n)) return { main: ['deltoides'], secondary: ['espalda_alta'] };
  return null;
}

/** Lo que el profe dejó guardado en la biblioteca (null = sin definir, se sugiere). */
export interface StoredClass {
  capacity?: CapacityId | null;
  pattern?: string | null;
  laterality?: Laterality | null;
  muscles?: MuscleSet | null;
  contacts_per_rep?: number | null;
  applies?: boolean;
  /** Cuándo la validó el profe. Con fecha, rige tal cual está guardada: no se le suma ni se le cambia nada. */
  validated_at?: string | null;
}

/**
 * Pista para un ejercicio todavía sin validar: la clasificación que el profe ya validó en
 * otro ejercicio de la misma familia (una variante: «Push up inclinado» ← «Push up»).
 * Sólo lo que es del movimiento: si se hace por lado o cuántos contactos tiene cambia entre variantes.
 */
export interface ClassHint {
  /** Nombre del ejercicio validado del que sale la pista. */
  from: string;
  capacity: CapacityId | null;
  pattern: string | null;
  muscles: MuscleSet | null;
}

export type Resolved = Classification & {
  auto: { capacity: boolean; pattern: boolean; laterality: boolean; muscles: boolean };
  /** Validada por el profe: nada de lo que se ve es una sugerencia. */
  validated: boolean;
  validated_at: string | null;
  /** Si algo salió de un ejercicio validado de la misma familia, cuál. */
  hint_from: string | null;
};

/**
 * Clasificación que rige.
 *  - Validada por el profe: exactamente lo guardado. Ninguna sugerencia la completa ni la pisa.
 *  - Pendiente: lo guardado y, donde falta, lo sugerido: primero lo que el profe ya validó en una
 *    variante del mismo ejercicio, después lo que deja ver el nombre.
 */
export function resolveClass(name: string, stored?: StoredClass | null, hint?: ClassHint | null): Resolved {
  if (stored?.validated_at) {
    return {
      capacity: stored.capacity ?? null, pattern: stored.pattern ?? null, laterality: stored.laterality ?? null, muscles: stored.muscles ?? null,
      contacts_per_rep: stored.contacts_per_rep ?? null, applies: stored.applies ?? true,
      auto: { capacity: false, pattern: false, laterality: false, muscles: false },
      validated: true, validated_at: stored.validated_at, hint_from: null,
    };
  }
  // La capacidad puede cambiar entre variantes (isométrica, a una pierna, con salto): manda el nombre.
  const byName = suggestCapacity(name);
  const capacity = stored?.capacity ?? byName ?? hint?.capacity ?? null;
  // El patrón sólo se sugiere para el trabajo de fuerza y potencia.
  const patterned = capacity === 'fuerza' || capacity === 'potencia';
  // Patrón y músculos son del movimiento: los de la variante ya validada valen más que una regla por nombre.
  const pattern = stored?.pattern ?? (patterned ? hint?.pattern ?? suggestPattern(name) : null);
  const laterality = stored?.laterality ?? suggestLaterality(name);
  const muscles = stored?.muscles ?? (patterned ? hint?.muscles ?? suggestMuscles(name, pattern) : null);
  const used = Boolean(hint) && (
    (!stored?.capacity && !byName && hint!.capacity != null)
    || (!stored?.pattern && patterned && hint!.pattern != null)
    || (!stored?.muscles && patterned && hint!.muscles != null)
  );
  return {
    capacity, pattern, laterality, muscles,
    contacts_per_rep: stored?.contacts_per_rep ?? null,
    applies: stored?.applies ?? true,
    auto: {
      capacity: !stored?.capacity && capacity != null,
      pattern: !stored?.pattern && pattern != null,
      laterality: !stored?.laterality && laterality != null,
      muscles: !stored?.muscles && muscles != null,
    },
    validated: false, validated_at: null, hint_from: used ? hint!.from : null,
  };
}

/**
 * ¿Le falta algo a la clasificación para contar bien en la carga? Sin capacidad no entra en
 * ninguna; el trabajo de fuerza necesita además un músculo principal y un patrón. Si el profe
 * la validó sin patrón, es su decisión (un curl de bíceps no tiene patrón de la lista): no falta.
 * Lo que marcó como «No aplica» no cuenta: no le falta nada.
 */
export function isIncomplete(c: Classification, validated = false): boolean {
  if (!c.applies) return false;
  if (!c.capacity) return true;
  // Sólo el trabajo de fuerza se cuenta por patrón y por músculo.
  if (c.capacity !== 'fuerza') return false;
  return !c.muscles?.main.length || (!c.pattern && !validated);
}

export interface ClassHistory { key: string; valid_until: string; classification: Classification }

/**
 * Clasificación de un ejercicio en una fecha: si hay una versión anterior que
 * valía ese día (la primera cuyo `valid_until` es posterior), es esa; si no, la
 * actual.
 */
export function classAt<T extends Classification>(current: T, history: ClassHistory[] | undefined, day?: string): Classification {
  if (!day || !history?.length) return current;
  const old = history.filter((h) => h.valid_until > day).sort((a, b) => a.valid_until.localeCompare(b.valid_until))[0];
  return old ? old.classification : current;
}

export const sameClass = (a: Classification, b: Classification): boolean =>
  a.capacity === b.capacity && a.pattern === b.pattern && a.laterality === b.laterality && a.applies === b.applies
  && (a.contacts_per_rep ?? null) === (b.contacts_per_rep ?? null)
  && JSON.stringify([[...(a.muscles?.main ?? [])].sort(), [...(a.muscles?.secondary ?? [])].sort()])
    === JSON.stringify([[...(b.muscles?.main ?? [])].sort(), [...(b.muscles?.secondary ?? [])].sort()]);
