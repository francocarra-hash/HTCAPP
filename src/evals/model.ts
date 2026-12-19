/**
 * Evaluaciones: «cada alumno, su evaluación».
 *
 * El entrenador decide qué evaluar, cómo y qué evidencia necesita. Los cinco
 * pilares sólo ordenan la biblioteca: omitir uno no genera alertas, puntajes
 * ni estados incompletos, y una evaluación puede tener una sola tarea.
 *
 * Una evaluación pasa por Borrador → Confirmada → Publicada. Sólo lo confirmado
 * alimenta el perfil del alumno, y el alumno sólo ve el resumen publicado.
 *
 * Es independiente del entrenamiento: lo único compartido son las fechas y, en
 * cada prueba, un vínculo opcional a capacidad y patrón (`link`) para poder
 * cruzar más adelante lo entrenado con lo evaluado.
 */
import { z } from 'zod';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida');
const text = (max: number) => z.string().trim().max(max).default('');
const url = z.string().trim().max(400).regex(/^https?:\/\/\S+$/i, 'El link tiene que empezar con https://').nullable().default(null);

// ── catálogos ───────────────────────────────────────────────────────────────

export const PILLARS = [
  { id: 'fuerza', label: 'Fuerza', hint: 'Patrón y variante. Repeticiones o segundos, carga, asistencia y lado.' },
  { id: 'movilidad', label: 'Movilidad', hint: 'Región y movimiento. Rango activo, control, compensaciones y síntomas; grados sólo con protocolo.' },
  { id: 'movimiento', label: 'Movimiento', hint: 'Disociación, integración u otra tarea de control.' },
  { id: 'acondicionamiento', label: 'Acondicionamiento', hint: 'Esfuerzo sostenido o intervalos. Modalidad, duración, ritmo o carga, esfuerzo percibido y recuperación.' },
  { id: 'autogestion', label: 'Autogestión', hint: 'Qué resuelve por su cuenta y con cuánta ayuda.' },
] as const;
export type Pillar = (typeof PILLARS)[number]['id'];
const PILLAR_IDS = PILLARS.map((p) => p.id) as [Pillar, ...Pillar[]];
export const pillarLabel = (p: string): string => PILLARS.find((x) => x.id === p)?.label ?? p;

export const METHODS = [
  { id: 'estandarizada', label: 'Prueba estandarizada', hint: 'Se hace siempre igual, con el protocolo escrito.' },
  { id: 'adaptada', label: 'Variante adaptada', hint: 'El protocolo cambiado para este alumno. No usa las referencias del original.' },
  { id: 'observacion', label: 'Observación', hint: 'Mirás cómo resuelve la tarea y lo describís.' },
  { id: 'entrevista', label: 'Entrevista', hint: 'Lo que cuenta el alumno.' },
] as const;
export type Method = (typeof METHODS)[number]['id'];
const METHOD_IDS = METHODS.map((m) => m.id) as [Method, ...Method[]];

/** Escala opcional de cuatro niveles (movimiento y autogestión, o cualquier tarea). */
export const LEVELS = [
  { id: 1, label: 'Con asistencia' },
  { id: 2, label: 'Con indicaciones' },
  { id: 3, label: 'Independiente' },
  { id: 4, label: 'Adaptable ante una variación' },
] as const;
export const levelLabel = (n: number | null): string | null => LEVELS.find((l) => l.id === n)?.label ?? null;

export const UNITS = ['reps', 's', 'min', 'kg', 'm', 'cm', 'grados'] as const;

export const PRIORITIES = [
  { id: 'p1', label: 'Desarrollar', hint: 'El foco principal del ciclo.' },
  { id: 'p2', label: 'Acompañar', hint: 'Lo que se trabaja al lado del foco.' },
  { id: 'p3', label: 'Mantener', hint: 'Lo que se sostiene sin buscar avance.' },
] as const;

// ── biblioteca ──────────────────────────────────────────────────────────────

const ExtraField = z.object({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(40),
  unit: z.string().trim().max(12).nullable().default(null),
});
export type ExtraField = z.infer<typeof ExtraField>;

/** Lo reutilizable de una prueba: nombre, protocolo y campos. Nunca datos ni videos de un alumno. */
export const TestInput = z.object({
  name: z.string().trim().min(2, 'Poné un nombre').max(80),
  pillar: z.enum(PILLAR_IDS),
  protocol: text(1200),
  /** Qué hay que controlar para que dos tomas sean comparables (agarre, recorrido, apoyo…). */
  conditions: text(300),
  /** Unidad de la medida principal; null = sin medida (sólo nivel u observación). */
  unit: z.string().trim().max(12).nullable().default(null),
  sided: z.boolean().default(false),
  levels: z.boolean().default(false),
  extras: z.array(ExtraField).max(8).default([]),
  /** Crear aunque haya otra parecida. */
  confirm_new: z.boolean().optional(),
});

export interface EvalTest {
  id: string;
  origin: 'estandar' | 'propia';
  name: string;
  pillar: Pillar;
  protocol: string;
  conditions: string;
  unit: string | null;
  sided: boolean;
  levels: boolean;
  extras: ExtraField[];
  /** Referencia orientativa de un estándar. No aprueba ni desaprueba. */
  reference: { value: number; unit: string } | null;
  /** Variante adaptada de otra prueba: no hereda sus referencias. */
  variant_of: string | null;
  /** Para cruzar más adelante con el entrenamiento (capacidad y patrón de Carga). */
  link: { capacity: string | null; pattern: string | null };
  archived: boolean;
  created_at: string;
  updated_at: string;
}

const std = (
  id: string, name: string, pillar: Pillar, p: Partial<Pick<EvalTest, 'protocol' | 'conditions' | 'unit' | 'sided' | 'levels' | 'extras' | 'reference'>>,
  link: EvalTest['link'],
): EvalTest => ({
  id: `std:${id}`, origin: 'estandar', name, pillar, protocol: p.protocol ?? '', conditions: p.conditions ?? '', unit: p.unit ?? null,
  sided: p.sided ?? false, levels: p.levels ?? false, extras: p.extras ?? [], reference: p.reference ?? null, variant_of: null, link,
  archived: false, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
});
const CARGA: ExtraField = { id: 'carga', label: 'Carga', unit: 'kg' };
const RPE: ExtraField = { id: 'esfuerzo', label: 'Esfuerzo percibido (0 a 10)', unit: null };

/**
 * Estándares. Las repeticiones de referencia de las unilaterales y varios
 * protocolos quedan por definir: se guarda el resultado sin aprobar ni desaprobar.
 */
export const STANDARDS: EvalTest[] = [
  std('dominadas', 'Dominadas', 'fuerza', {
    unit: 'reps', reference: { value: 10, unit: 'reps' }, conditions: 'Agarre, recorrido y asistencia.',
    protocol: 'Repeticiones seguidas con el recorrido acordado. Anotar el agarre y si usa asistencia.',
  }, { capacity: 'fuerza', pattern: 'traccion_vertical' }),
  std('flexiones', 'Flexiones de brazos', 'fuerza', {
    unit: 'reps', reference: { value: 30, unit: 'reps' }, conditions: 'Apoyo y profundidad.',
    protocol: 'Repeticiones seguidas. Anotar el apoyo (pies, rodillas, manos elevadas) y la profundidad.',
  }, { capacity: 'fuerza', pattern: 'empuje_horizontal' }),
  std('wall-sit', 'Wall sit', 'fuerza', {
    unit: 's', reference: { value: 120, unit: 's' }, conditions: 'Posición y altura de cadera.',
    protocol: 'Sostén contra la pared hasta perder la posición. Anotar la altura de la cadera.',
  }, { capacity: 'fuerza', pattern: 'dominante_rodilla' }),
  std('plancha', 'Plancha frontal', 'fuerza', {
    unit: 's', reference: { value: 120, unit: 's' }, conditions: 'Apoyos y posición del tronco.',
    protocol: 'Sostén hasta perder la posición del tronco. Anotar los apoyos.',
  }, { capacity: 'estabilidad', pattern: null }),
  std('skater-squat', 'Skater squat', 'fuerza', {
    unit: 'reps', sided: true, conditions: 'Rodilla al piso y asistencia.',
    protocol: 'Por lado. La referencia de repeticiones todavía no está definida: se guarda el resultado sin calificarlo.',
  }, { capacity: 'fuerza', pattern: 'dominante_rodilla' }),
  std('peso-muerto-una-pierna', 'Peso muerto a una pierna', 'fuerza', {
    unit: 'reps', sided: true, extras: [CARGA], conditions: 'Control unipodal, rango y carga.',
    protocol: 'Por lado. La referencia todavía no está definida: se guarda el resultado sin calificarlo.',
  }, { capacity: 'fuerza', pattern: 'dominante_cadera' }),
  std('rango-activo', 'Rango activo', 'movilidad', {
    conditions: 'Región y movimiento.', extras: [{ id: 'compensaciones', label: 'Compensaciones', unit: null }, { id: 'sintomas', label: 'Síntomas', unit: null }],
    protocol: 'Elegí la región y el movimiento. Describí el rango activo, el control y las compensaciones. Grados sólo si usás un protocolo de medición.',
  }, { capacity: 'movilidad', pattern: null }),
  std('disociacion', 'Disociación', 'movimiento', {
    levels: true, conditions: 'Tarea y consigna.',
    protocol: 'Una tarea donde una parte se mueve y otra se queda quieta. Elegí el nivel y describí lo que viste.',
  }, { capacity: 'control_motor', pattern: null }),
  std('integracion', 'Integración', 'movimiento', {
    levels: true, conditions: 'Tarea y consigna.',
    protocol: 'Una tarea que combina varias partes del cuerpo. Elegí el nivel y describí lo que viste.',
  }, { capacity: 'control_motor', pattern: null }),
  std('sostenido', 'Esfuerzo sostenido', 'acondicionamiento', {
    unit: 'min', conditions: 'Modalidad y ritmo o carga.', extras: [RPE, { id: 'recuperacion', label: 'Recuperación', unit: null }],
    protocol: 'Un esfuerzo continuo. Se compara sólo con el mismo protocolo: no hay un umbral universal.',
  }, { capacity: 'resistencia', pattern: null }),
  std('intervalos', 'Intervalos', 'acondicionamiento', {
    unit: 'reps', conditions: 'Modalidad, duración del intervalo y pausa.', extras: [RPE, { id: 'recuperacion', label: 'Recuperación', unit: null }],
    protocol: 'Cantidad de intervalos completos con el trabajo y la pausa acordados. Se compara sólo con el mismo protocolo.',
  }, { capacity: 'resistencia', pattern: null }),
  std('sesion-por-su-cuenta', 'Sesión por su cuenta', 'autogestion', {
    levels: true, conditions: 'Qué tenía que resolver.',
    protocol: 'Cómo arma, ajusta y sostiene una sesión sin el profe al lado. Elegí el nivel y describí lo que viste.',
  }, { capacity: null, pattern: null }),
];

export const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Pruebas con un nombre parecido, para sugerirlas antes de duplicar. */
export function similarTests(name: string, tests: EvalTest[]): EvalTest[] {
  const a = fold(name);
  if (a.length < 3) return [];
  const ta = new Set(a.split(' ').filter((w) => w.length > 2));
  return tests.filter((t) => {
    if (t.archived) return false;
    const b = fold(t.name);
    if (a === b || a.includes(b) || b.includes(a)) return true;
    const tb = b.split(' ').filter((w) => w.length > 2);
    const hit = tb.filter((w) => ta.has(w)).length;
    return hit > 0 && hit / Math.max(ta.size, tb.length) >= 0.6;
  });
}

// ── evaluación ──────────────────────────────────────────────────────────────

export const GoalInput = z.object({
  /** ¿Qué querés poder hacer? Una actividad concreta. */
  activity: text(200),
  /** ¿Qué te cuesta hoy? */
  difficulty: text(400),
  /** Punto de partida. */
  start: text(400),
  /** Frecuencia disponible. */
  frequency: text(120),
});
export type Goal = z.infer<typeof GoalInput>;

export const HealthInput = z.object({
  parq_positive: z.boolean().nullable().default(null),
  chest_pain: z.boolean().nullable().default(null),
  systolic_bp: z.number().min(50).max(300).nullable().default(null),
  diastolic_bp: z.number().min(30).max(200).nullable().default(null),
  pain: z.number().min(0).max(10).nullable().default(null),
  red_flags: z.array(z.string().max(60)).max(30).default([]),
  weeks_since: z.record(z.number().min(0).max(5000)).default({}),
  /** Seguimiento: qué cambió desde la última vez. */
  follow_up: text(600),
  restrictions: text(600),
  decision: z.enum(['continuar', 'adaptar', 'postergar']).nullable().default(null),
  /** Motivo de la decisión. Privado: nunca llega al alumno. */
  reason: text(600),
});
export type Health = z.infer<typeof HealthInput>;
export interface HealthCheck { status: 'PASS' | 'FLAGGED' | 'BLOCKED'; stops: string[]; flags: string[] }

const Side = z.number().min(0).max(100000).nullable().default(null);
export const TaskInput = z.object({
  id: z.string().trim().min(1).max(60),
  test_id: z.string().trim().max(80).nullable().default(null),
  name: z.string().trim().min(1, 'La tarea necesita un nombre').max(80),
  pillar: z.enum(PILLAR_IDS),
  method: z.enum(METHOD_IDS).default('estandarizada'),
  protocol: text(1200),
  unit: z.string().trim().max(12).nullable().default(null),
  sided: z.boolean().default(false),
  levels: z.boolean().default(false),
  extras: z.array(ExtraField).max(8).default([]),
  /** Condiciones de esta toma. Junto con asistencia y carga definen con qué se puede comparar. */
  conditions: text(300),
  assistance: text(80),
  load_kg: z.number().min(0).max(1000).nullable().default(null),
  /** «Sin evaluar» y «No aplica» no equivalen a cero: no guardan resultado. */
  status: z.enum(['pendiente', 'medida', 'sin_evaluar', 'no_aplica']).default('pendiente'),
  executed_on: DATE.nullable().default(null),
  value: Side, left: Side, right: Side,
  level: z.number().int().min(1).max(4).nullable().default(null),
  extra_values: z.record(z.string().max(120)).default({}),
  note: text(1200),
  video: z.object({ both: url, left: url, right: url }).default({ both: null, left: null, right: null }),
  /** El profe decide si este resultado se le muestra al alumno al publicar. */
  share: z.boolean().default(false),
  /** De qué tarea de la evaluación anterior viene, al reevaluar. */
  from: z.object({ evaluation_id: z.string(), task_id: z.string(), mode: z.enum(['repetir', 'cambiar']) }).nullable().default(null),
});
export type EvalTask = z.infer<typeof TaskInput>;

export const DecisionInput = z.object({
  /** Foco principal (P1 · Desarrollar). */
  focus: text(200),
  reason: text(600),
  /** Criterio de avance observable. */
  criterion: text(400),
  review_on: DATE.nullable().default(null),
  accompany: text(200),
  maintain: text(200),
});
export type Decision = z.infer<typeof DecisionInput>;

/** Lo que ve el alumno al publicar. */
export const SummaryInput = z.object({
  title: text(200),
  why: text(600),
  practice: text(600),
  how: text(600),
  review_on: DATE.nullable().default(null),
});
export type Summary = z.infer<typeof SummaryInput>;

export const EvalPatch = z.object({
  date: DATE.optional(),
  goal: GoalInput.optional(),
  health: HealthInput.optional(),
  /** ¿Qué decisión querés tomar para este alumno? */
  question: z.string().trim().max(300).optional(),
  tasks: z.array(TaskInput).max(30).optional(),
  decision: DecisionInput.optional(),
  summary: SummaryInput.optional(),
  /** Al corregir algo ya confirmado. */
  correction: z.string().trim().max(300).optional(),
});
export type EvalPatch = z.infer<typeof EvalPatch>;

export const CreateInput = z.object({
  mode: z.enum(['nueva', 'reevaluar', 'puntual']),
  based_on: z.string().optional(),
  /** Al reevaluar: qué se hace con cada tarea de la anterior. Sin dato = repetir. */
  carry: z.record(z.enum(['repetir', 'cambiar', 'fuera'])).optional(),
  date: DATE.optional(),
});

export type EvalStatus = 'borrador' | 'confirmada' | 'publicada';
export interface AuditEntry { at: string; action: 'creada' | 'confirmada' | 'publicada' | 'despublicada' | 'corregida'; detail: string | null }

export interface Evaluation {
  id: string;
  student_id: string;
  /** puntual: un registro suelto dentro del ciclo en curso; no cambia objetivo ni prioridades. */
  kind: 'evaluacion' | 'puntual';
  status: EvalStatus;
  date: string;
  cycle: number;
  based_on: string | null;
  goal: Goal;
  health: Health;
  health_check: HealthCheck | null;
  question: string;
  tasks: EvalTask[];
  decision: Decision;
  summary: Summary;
  version: number;
  audit: AuditEntry[];
  /** Versiones anteriores de lo confirmado (detalle técnico del entrenador). */
  versions: Array<{ version: number; at: string; reason: string | null; data: Pick<Evaluation, 'date' | 'goal' | 'health' | 'question' | 'tasks' | 'decision' | 'summary'> }>;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  published_at: string | null;
}

export const emptyGoal = (): Goal => GoalInput.parse({});
export const emptyHealth = (): Health => HealthInput.parse({});
export const emptyDecision = (): Decision => DecisionInput.parse({});
export const emptySummary = (): Summary => SummaryInput.parse({});

export const postponed = (e: Pick<Evaluation, 'health'>): boolean => e.health.decision === 'postergar';

/** ¿La tarea tiene algo anotado? Una medida, un nivel o una observación. */
export const hasResult = (t: EvalTask): boolean =>
  t.value != null || t.left != null || t.right != null || t.level != null || Boolean(t.note.trim())
  || Object.values(t.extra_values).some((v) => v.trim());

/** Deja la tarea coherente: los estados «sin evaluar» y «no aplica» no guardan números. */
export function normalizeTask(t: EvalTask): EvalTask {
  if (t.status === 'sin_evaluar' || t.status === 'no_aplica') {
    return { ...t, value: null, left: null, right: null, level: null, extra_values: {}, video: { both: null, left: null, right: null } };
  }
  const clean = { ...t, ...(t.sided ? { value: null } : { left: null, right: null }), ...(t.levels ? {} : { level: null }), ...(t.unit ? {} : { value: null, left: null, right: null }) };
  return { ...clean, status: hasResult(clean) ? 'medida' : 'pendiente' };
}

/** Tarea nueva a partir de una prueba de la biblioteca. */
export function taskFromTest(t: EvalTest, id: string): EvalTask {
  return TaskInput.parse({
    id, test_id: t.id, name: t.name, pillar: t.pillar,
    method: t.variant_of ? 'adaptada' : t.unit ? 'estandarizada' : t.pillar === 'autogestion' ? 'entrevista' : 'observacion',
    protocol: t.protocol, unit: t.unit, sided: t.sided, levels: t.levels, extras: t.extras, conditions: '',
  });
}

/** Lo que falta para confirmar. Vacío = se puede. */
export function confirmProblems(e: Evaluation): string[] {
  const out: string[] = [];
  if (postponed(e)) {
    if (!e.health.reason.trim()) out.push('Anotá el motivo por el que se posterga (queda privado).');
    return out;
  }
  if (e.health_check?.status === 'BLOCKED') out.push('El filtro de salud indica postergar y derivar: no se puede continuar con pruebas.');
  const done = e.tasks.filter((t) => t.status === 'medida');
  if (!done.length) out.push('Falta al menos una tarea con un resultado o una observación.');
  if (e.kind === 'evaluacion') {
    if (!e.health.decision) out.push('Falta la decisión de salud: continuar, adaptar o postergar.');
    if (!e.decision.focus.trim()) out.push('Falta el foco principal.');
    if (!e.decision.reason.trim()) out.push('Falta el motivo de la decisión.');
  }
  return out;
}

/** El resumen para el alumno sale de lo ya escrito: el profe sólo lo revisa. */
export function suggestSummary(e: Pick<Evaluation, 'goal' | 'decision' | 'summary'>): Summary {
  const s = e.summary;
  const practice = [e.decision.focus, e.decision.accompany].map((x) => x.trim()).filter(Boolean).join('. ');
  return {
    title: s.title.trim() || e.goal.activity.trim() || e.decision.focus.trim(),
    why: s.why.trim() || e.decision.reason.trim(),
    practice: s.practice.trim() || practice,
    how: s.how.trim() || e.decision.criterion.trim(),
    review_on: s.review_on ?? e.decision.review_on,
  };
}

export function publishProblems(e: Evaluation): string[] {
  const out: string[] = [];
  if (e.kind !== 'evaluacion') out.push('Un registro puntual no se publica: queda en el perfil del alumno para vos.');
  if (postponed(e)) out.push('Una evaluación postergada no tiene resumen para compartir.');
  const s = suggestSummary(e);
  if (!s.title) out.push('Falta el título: qué quiere poder hacer.');
  if (!s.why && !s.practice && !s.how) out.push('El resumen está vacío.');
  return out;
}

// ── perfil del alumno: lo último confirmado por prueba, variante y lado ─────

export type SideId = 'both' | 'L' | 'R';
export interface ProfilePoint { evaluation_id: string; task_id: string; date: string; value: number }
export interface ProfileSide {
  side: SideId;
  latest: ProfilePoint;
  previous: ProfilePoint | null;
  /** Cambio contra la toma anterior comparable. */
  change: number | null;
  pct: number | null;
  points: ProfilePoint[];
}
export interface ProfileItem {
  key: string;
  test_id: string | null;
  name: string;
  pillar: Pillar;
  unit: string;
  /** Con qué se hizo: asistencia, carga y condiciones. Dos tomas se comparan sólo si coincide. */
  conditions: string | null;
  sides: ProfileSide[];
  last_date: string;
  /** Última nota de ejecución. */
  note: string | null;
  reference: { value: number; unit: string } | null;
  /** La toma cambió de condiciones respecto de la anterior de la misma prueba: serie nueva, sin comparar. */
  changed: string | null;
}
export interface ProfileObservation {
  evaluation_id: string; task_id: string; date: string; name: string; pillar: Pillar; level: number | null; level_label: string | null; note: string;
}
export interface Profile { items: ProfileItem[]; observations: ProfileObservation[] }

const conditionParts = (t: EvalTask): Array<[string, string]> => [
  ['asistencia', t.assistance.trim()],
  ['carga', t.load_kg != null && t.load_kg > 0 ? `${String(t.load_kg).replace('.', ',')} kg` : ''],
  ['condiciones', t.conditions.trim()],
];
const signature = (t: EvalTask): string =>
  [t.test_id ?? `n:${fold(t.name)}`, t.unit ?? '', ...conditionParts(t).map(([, v]) => fold(v))].join('|');
export const conditionsLabel = (t: EvalTask): string | null => conditionParts(t).map(([, v]) => v).filter(Boolean).join(' · ') || null;

const r1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * Perfil del alumno. Entra sólo lo confirmado o publicado; los borradores y las
 * tareas «sin evaluar» o «no aplica» no lo tocan. Se ordena por fecha de
 * ejecución, así corregir una fecha o un valor lo recalcula sin duplicar.
 */
export function buildProfile(evaluations: Evaluation[], tests: EvalTest[] = []): Profile {
  const refs = new Map(tests.map((t) => [t.id, t.reference]));
  const rows = evaluations
    // Una evaluación postergada por salud no aporta mediciones aunque haya quedado algo cargado.
    .filter((e) => e.status !== 'borrador' && !postponed(e))
    .flatMap((e) => e.tasks.filter((t) => t.status === 'medida').map((t) => ({ e, t, date: t.executed_on ?? e.date })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.e.created_at.localeCompare(b.e.created_at));

  const items = new Map<string, ProfileItem & { _last: EvalTask }>();
  const lastByTest = new Map<string, EvalTask>();
  const observations: ProfileObservation[] = [];

  for (const { e, t, date } of rows) {
    const values: Array<[SideId, number]> = t.sided
      ? ([['L', t.left], ['R', t.right]] as Array<[SideId, number | null]>).filter((x): x is [SideId, number] => x[1] != null)
      : t.value != null ? [['both', t.value]] : [];
    if (t.note.trim() || t.level != null) {
      observations.push({ evaluation_id: e.id, task_id: t.id, date, name: t.name, pillar: t.pillar, level: t.level, level_label: levelLabel(t.level), note: t.note.trim() });
    }
    if (!values.length || !t.unit) continue;
    const key = signature(t);
    const testKey = t.test_id ?? `n:${fold(t.name)}`;
    let item = items.get(key);
    if (!item) {
      // Misma prueba con otras condiciones: se identifica el cambio y arranca otra serie.
      const prev = lastByTest.get(testKey);
      let changed: string | null = null;
      if (prev && signature(prev) !== key) {
        const before = new Map(conditionParts(prev)); const diffs: string[] = [];
        if ((prev.unit ?? '') !== (t.unit ?? '')) diffs.push(`unidad: ${prev.unit ?? '—'} → ${t.unit}`);
        for (const [k, v] of conditionParts(t)) if (fold(before.get(k) ?? '') !== fold(v)) diffs.push(`${k}: ${before.get(k) || 'ninguna'} → ${v || 'ninguna'}`);
        changed = `Cambió respecto de la toma anterior (${diffs.join('; ')}). Se sigue como una serie aparte, sin comparar.`;
      }
      item = {
        key, test_id: t.test_id, name: t.name, pillar: t.pillar, unit: t.unit, conditions: conditionsLabel(t), sides: [], last_date: date,
        note: null, reference: t.test_id && t.method !== 'adaptada' ? refs.get(t.test_id) ?? null : null, changed, _last: t,
      };
      items.set(key, item);
    }
    for (const [side, value] of values) {
      const point: ProfilePoint = { evaluation_id: e.id, task_id: t.id, date, value };
      const s = item.sides.find((x) => x.side === side);
      // Si hoy se evalúa un solo lado, el otro conserva su valor y su fecha.
      if (!s) item.sides.push({ side, latest: point, previous: null, change: null, pct: null, points: [point] });
      else {
        s.previous = s.latest; s.latest = point; s.points.push(point);
        s.change = r1(point.value - s.previous.value);
        s.pct = s.previous.value > 0 ? Math.round(((point.value - s.previous.value) / s.previous.value) * 100) : null;
      }
    }
    item.name = t.name; item.last_date = date; item._last = t;
    if (t.note.trim()) item.note = t.note.trim();
    lastByTest.set(testKey, t);
  }
  const order: SideId[] = ['both', 'R', 'L'];
  return {
    items: [...items.values()]
      .map(({ _last, ...x }) => ({ ...x, sides: [...x.sides].sort((a, b) => order.indexOf(a.side) - order.indexOf(b.side)) }))
      .sort((a, b) => b.last_date.localeCompare(a.last_date) || a.name.localeCompare(b.name)),
    observations: observations.sort((a, b) => b.date.localeCompare(a.date)),
  };
}

// ── vistas ──────────────────────────────────────────────────────────────────

export interface EvalRow {
  id: string; student_id: string; kind: Evaluation['kind']; status: EvalStatus; date: string; cycle: number;
  focus: string | null; title: string | null; tasks: number; measured: number; postponed: boolean; review_on: string | null; updated_at: string;
}
export const toRow = (e: Evaluation): EvalRow => ({
  id: e.id, student_id: e.student_id, kind: e.kind, status: e.status, date: e.date, cycle: e.cycle,
  focus: e.decision.focus.trim() || (e.kind === 'puntual' ? e.tasks[0]?.name ?? null : null), title: e.goal.activity.trim() || null,
  tasks: e.tasks.length, measured: e.tasks.filter((t) => t.status === 'medida').length, postponed: postponed(e),
  review_on: e.decision.review_on, updated_at: e.updated_at,
});

/** Lo único que ve el alumno: el resumen publicado y los resultados que el profe eligió mostrar. */
export interface StudentCycle {
  id: string; cycle: number; date: string; published_at: string | null;
  title: string; why: string; practice: string; how: string; review_on: string | null;
  results: Array<{ name: string; date: string; text: string }>;
}
const num = (v: number): string => String(v).replace('.', ',');
export function resultText(t: EvalTask): string {
  const u = t.unit ? ` ${t.unit}` : '';
  const parts: string[] = [];
  if (t.sided) {
    if (t.right != null) parts.push(`Derecha ${num(t.right)}${u}`);
    if (t.left != null) parts.push(`Izquierda ${num(t.left)}${u}`);
  } else if (t.value != null) parts.push(`${num(t.value)}${u}`);
  const level = levelLabel(t.level);
  if (level) parts.push(level);
  return parts.join(' · ');
}
export function studentCycle(e: Evaluation): StudentCycle {
  const s = suggestSummary(e);
  return {
    id: e.id, cycle: e.cycle, date: e.date, published_at: e.published_at, title: s.title, why: s.why, practice: s.practice, how: s.how, review_on: s.review_on,
    results: e.tasks.filter((t) => t.share && t.status === 'medida' && resultText(t))
      .map((t) => ({ name: t.name, date: t.executed_on ?? e.date, text: resultText(t) })),
  };
}

/**
 * Mejoras que el alumno puede ver: sólo entre resultados compartidos de
 * evaluaciones publicadas, con la misma prueba, unidad, lado y condiciones.
 * Se afirma una mejora únicamente donde «más» es mejor sin discusión: pruebas
 * de fuerza medidas en repeticiones, segundos o kilos. El resto se muestra
 * como resultado, sin compararlo.
 */
export interface StudentEvalAdvance {
  name: string; unit: string; side: SideId;
  from: { value: number; date: string }; to: { value: number; date: string }; delta: number;
  /** El resultado nuevo es del ciclo publicado más reciente. */
  current: boolean;
}
export function studentAdvances(published: Evaluation[]): StudentEvalAdvance[] {
  const shared = published.filter((e) => e.status === 'publicada' && e.kind === 'evaluacion')
    .map((e) => ({ ...e, tasks: e.tasks.filter((t) => t.share) }));
  const latest = [...shared].sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at)).pop()?.id ?? null;
  const out: StudentEvalAdvance[] = [];
  for (const item of buildProfile(shared).items) {
    if (item.pillar !== 'fuerza' || !['reps', 's', 'kg'].includes(item.unit)) continue;
    for (const s of item.sides) {
      if (!s.previous || s.change == null || s.change <= 0) continue;
      out.push({
        name: item.name, unit: item.unit, side: s.side,
        from: { value: s.previous.value, date: s.previous.date }, to: { value: s.latest.value, date: s.latest.date }, delta: s.change,
        current: s.latest.evaluation_id === latest,
      });
    }
  }
  return out.sort((a, b) => Number(b.current) - Number(a.current) || b.to.date.localeCompare(a.to.date));
}
