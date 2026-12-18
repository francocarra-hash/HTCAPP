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

export function suggestPattern(name: string): string | null {
  const n = fold(name);
  for (const [p, re] of PATTERN_RULES) if (re.test(n)) return p;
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
  return pattern ? MUSCLES_BY_PATTERN[pattern] ?? null : null;
}

/** Lo que el profe dejó guardado en la biblioteca (null = sin definir, se sugiere). */
export interface StoredClass {
  capacity?: CapacityId | null;
  pattern?: string | null;
  laterality?: Laterality | null;
  muscles?: MuscleSet | null;
  contacts_per_rep?: number | null;
  applies?: boolean;
}

/** Clasificación que rige: lo guardado y, donde falta, lo sugerido por el nombre. */
export function resolveClass(name: string, stored?: StoredClass | null): Classification & { auto: { capacity: boolean; pattern: boolean; laterality: boolean; muscles: boolean } } {
  const capacity = stored?.capacity ?? suggestCapacity(name);
  // El patrón sólo se sugiere para el trabajo de fuerza y potencia.
  const patterned = capacity === 'fuerza' || capacity === 'potencia';
  const pattern = stored?.pattern ?? (patterned ? suggestPattern(name) : null);
  const laterality = stored?.laterality ?? suggestLaterality(name);
  const muscles = stored?.muscles ?? (patterned ? suggestMuscles(name, pattern) : null);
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
  };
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
