/**
 * Wellness: hábitos que el alumno diseña, practica y revisa con su profe.
 *
 * Sigue el PRD "Wellness Operating System" v1.0 (dic 2026). Lo que el PRD deja como
 * hipótesis o pendiente de aprobación está marcado con «PRD: pendiente».
 *
 * No hay puntaje global ni diagnóstico: cada hábito se mira por separado y un dato que
 * falta no es un incumplimiento.
 */
import { z } from 'zod';

export const DIMENSIONS = [
  { id: 'sueno', label: 'Sueño y recuperación' },
  { id: 'alimentacion', label: 'Alimentación e hidratación' },
  { id: 'movimiento', label: 'Movimiento diario' },
  { id: 'mental', label: 'Bienestar mental y emocional' },
  { id: 'estilo', label: 'Estilo de vida' },
  { id: 'desarrollo', label: 'Desarrollo personal' },
  { id: 'vinculos', label: 'Conexiones y relaciones sociales' },
] as const;
export type DimensionId = (typeof DIMENSIONS)[number]['id'];
const DIM_IDS = DIMENSIONS.map((d) => d.id) as [DimensionId, ...DimensionId[]];
export const Dimension = z.enum(DIM_IDS);

export const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha no es válida.');
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
const scale = z.number().int().min(1).max(5).nullable().optional();

// ── hábitos ─────────────────────────────────────────────────────────────────

export const KINDS = ['binary', 'duration', 'quantity', 'frequency'] as const;
export type Kind = (typeof KINDS)[number];
export type ScheduleKind = 'days' | 'weekly';
export type HabitStatus = 'draft' | 'proposed' | 'active' | 'paused' | 'integrated' | 'archived' | 'rejected';

/** La parte del hábito que puede cambiar con el tiempo. Cada cambio rige hacia adelante. */
export interface HabitVersion {
  n: number;
  /** Primer día en que rige (fecha local). */
  from: string;
  kind: Kind;
  /** Meta por día (minutos, cantidad o veces). En frecuencia con cuota semanal, veces por semana. Binario: null. */
  target: number | null;
  unit: string | null;
  schedule: ScheduleKind;
  /** Días fijos: 0 = lunes … 6 = domingo. */
  days: number[];
  /** Cuota flexible: cuántos días por semana. En frecuencia semanal no se usa (la meta es `target`). */
  quota: number | null;
  action: string | null;
  cue: string | null;
  minimum: string | null;
  if_then: string | null;
  environment: string | null;
}

export interface Habit {
  id: string;
  student_id: string;
  created_by: 'student' | 'coach';
  status: HabitStatus;
  /** Visible para el profe. Los hábitos privados no salen nunca en su panel. */
  shared: boolean;
  dimension: DimensionId;
  name: string;
  purpose: string | null;
  template_id: string | null;
  start_on: string;
  /** Último día con registro esperado (integrado o archivado). */
  end_on: string | null;
  /** Tramos sin oportunidades: pausas y el hueco entre archivar y reactivar. */
  pauses: Array<{ from: string; to: string | null }>;
  review_on: string | null;
  versions: HabitVersion[];
  created_at: string;
  updated_at: string;
}

export type LogState = 'done' | 'partial' | 'missed';
export interface HabitLog {
  habit_id: string;
  date: string;
  /** Versión del hábito con la que se evaluó: cambiar la meta no toca este resultado. */
  version: number;
  value: number | null;
  state: LogState;
  /** Hizo la versión mínima (cuenta como parcial, no como meta completa). */
  minimum: boolean;
  updated_at: string;
}

export const VersionFields = z.object({
  kind: z.enum(KINDS),
  target: z.number().positive('La meta tiene que ser mayor que cero.').max(100_000).nullable().optional(),
  unit: text(20),
  schedule: z.enum(['days', 'weekly']),
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  quota: z.number().int().min(1).max(7).nullable().optional(),
  action: text(200),
  cue: text(200),
  minimum: text(200),
  if_then: text(300),
  environment: text(300),
});
export type VersionInput = z.infer<typeof VersionFields>;

/** Deja la versión coherente con su tipo, o explica qué falta. */
export function normalizeVersion(v: VersionInput): Omit<HabitVersion, 'n' | 'from'> {
  const days = [...new Set(v.days)].sort((a, b) => a - b);
  let target = v.target ?? null;
  let unit = v.unit ?? null;
  let quota = v.quota ?? null;
  if (v.kind === 'binary') { target = null; unit = null; }
  if (v.kind === 'duration') { unit = 'min'; }
  if (v.kind === 'frequency') { unit = unit ?? 'veces'; if (target != null && !Number.isInteger(target)) throw new HabitError('En frecuencia la meta es un número entero de veces.'); }
  if (v.kind !== 'binary' && target == null) throw new HabitError('Falta la meta.');
  if (v.kind === 'quantity' && !unit) throw new HabitError('Falta la unidad (vasos, páginas, etc.).');
  if (v.schedule === 'days') {
    if (!days.length) throw new HabitError('Elegí al menos un día.');
    quota = null;
  } else if (v.kind === 'frequency') {
    quota = null; // la meta semanal es `target`
  } else if (quota == null) {
    throw new HabitError('Falta cuántos días por semana.');
  }
  return {
    kind: v.kind, target, unit, schedule: v.schedule, days: v.schedule === 'days' ? days : [], quota,
    action: v.action ?? null, cue: v.cue ?? null, minimum: v.minimum ?? null, if_then: v.if_then ?? null, environment: v.environment ?? null,
  };
}

export class HabitError extends Error {}

export const HabitInput = VersionFields.extend({
  name: z.string().trim().min(1, 'Ponele un nombre al hábito.').max(80),
  dimension: Dimension,
  purpose: text(300),
  template_id: z.string().max(60).nullable().optional(),
  shared: z.boolean().optional(),
  start_on: DATE.optional(),
  review_on: DATE.nullable().optional(),
  /** El alumno puede guardarlo como borrador para terminarlo después. */
  draft: z.boolean().optional(),
});
export const HabitPatch = VersionFields.omit({ kind: true }).partial().extend({
  name: z.string().trim().min(1).max(80).optional(),
  dimension: Dimension.optional(),
  purpose: text(300),
  shared: z.boolean().optional(),
  review_on: DATE.nullable().optional(),
});
export const StatusInput = z.object({ status: z.enum(['active', 'paused', 'integrated', 'archived', 'rejected']) });

export const LogInput = z.object({
  state: z.enum(['done', 'missed']).optional(),
  value: z.number().min(0, 'El valor no puede ser negativo.').max(100_000).optional(),
  /** Suma al valor del día (el «+1» de frecuencia). */
  add: z.number().min(0).max(100_000).optional(),
  minimum: z.boolean().optional(),
});

// ── biblioteca ──────────────────────────────────────────────────────────────

export interface HabitTemplate {
  id: string;
  dimension: DimensionId;
  name: string;
  purpose: string | null;
  kind: Kind;
  target: number | null;
  unit: string | null;
  schedule: ScheduleKind;
  days: number[];
  quota: number | null;
  action: string | null;
  cue: string | null;
  minimum: string | null;
  version: number;
  archived: boolean;
}
export const TemplateInput = VersionFields.omit({ if_then: true, environment: true }).extend({
  name: z.string().trim().min(1).max(80),
  dimension: Dimension,
  purpose: text(300),
});

const EVERY = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [0, 1, 2, 3, 4];
const tpl = (id: string, dimension: DimensionId, name: string, rest: Partial<HabitTemplate>): HabitTemplate => ({
  id, dimension, name, purpose: null, kind: 'binary', target: null, unit: null, schedule: 'days', days: EVERY, quota: null,
  action: null, cue: null, minimum: null, version: 1, archived: false, ...rest,
});
/** Biblioteca inicial: los ejemplos del PRD. Es un punto de partida; el profe la edita. */
export const DEFAULT_TEMPLATES: HabitTemplate[] = [
  tpl('base-sueno-rutina', 'sueno', 'Preparar la rutina nocturna', { cue: 'Una hora antes de acostarme', minimum: 'Dejar el teléfono fuera de la cama' }),
  tpl('base-sueno-horario', 'sueno', 'Acostarme en el horario elegido', { schedule: 'weekly', days: [], quota: 5, minimum: 'Acostarme no más de 30 minutos después' }),
  tpl('base-alim-comida', 'alimentacion', 'Preparar una comida', { schedule: 'weekly', days: [], quota: 4, minimum: 'Dejar lista una parte la noche anterior' }),
  tpl('base-alim-agua', 'alimentacion', 'Tomar agua con el almuerzo', { kind: 'quantity', target: 2, unit: 'vasos', days: EVERY, cue: 'Al sentarme a almorzar', minimum: 'Un vaso' }),
  tpl('base-mov-caminar', 'movimiento', 'Caminar al aire libre', { kind: 'duration', target: 20, unit: 'min', schedule: 'weekly', days: [], quota: 5, cue: 'Después de almorzar', minimum: 'Caminar 5 minutos' }),
  tpl('base-mov-pausas', 'movimiento', 'Hacer pausas activas', { kind: 'frequency', target: 3, unit: 'veces', days: WEEKDAYS, cue: 'Al terminar cada bloque de trabajo', minimum: 'Una pausa' }),
  tpl('base-mental-respirar', 'mental', 'Respiración consciente', { kind: 'duration', target: 5, unit: 'min', days: EVERY, cue: 'Al despertarme', minimum: 'Un minuto' }),
  tpl('base-mental-escribir', 'mental', 'Escribir una reflexión', { schedule: 'weekly', days: [], quota: 3, cue: 'Antes de dormir', minimum: 'Una frase' }),
  tpl('base-estilo-aire', 'estilo', 'Salir al aire libre', { kind: 'duration', target: 15, unit: 'min', schedule: 'weekly', days: [], quota: 4, minimum: 'Salir 5 minutos' }),
  tpl('base-estilo-orden', 'estilo', 'Ordenar mi entorno', { kind: 'duration', target: 10, unit: 'min', schedule: 'weekly', days: [], quota: 3, cue: 'Al terminar el día', minimum: 'Ordenar una sola superficie' }),
  tpl('base-des-leer', 'desarrollo', 'Leer', { kind: 'quantity', target: 10, unit: 'páginas', days: EVERY, cue: 'Antes de dormir', minimum: 'Una página' }),
  tpl('base-des-practicar', 'desarrollo', 'Practicar una habilidad', { kind: 'duration', target: 15, unit: 'min', schedule: 'weekly', days: [], quota: 3, minimum: '5 minutos' }),
  tpl('base-vinc-amigo', 'vinculos', 'Contactar a un amigo', { kind: 'frequency', target: 2, unit: 'veces', schedule: 'weekly', days: [], minimum: 'Mandar un mensaje' }),
  tpl('base-vinc-tiempo', 'vinculos', 'Reservar tiempo compartido', { schedule: 'weekly', days: [], quota: 1, minimum: 'Agendarlo para la semana que viene' }),
];

// ── cuestionario inicial ────────────────────────────────────────────────────

export interface Assessment {
  id: string;
  student_id: string;
  version: number;
  /** Por dimensión; cada respuesta se puede omitir. */
  answers: Partial<Record<DimensionId, { satisfaction: number | null; importance: number | null; current: string | null }>>;
  priorities: DimensionId[];
  change_first: string | null;
  obstacles: string | null;
  time_available: string | null;
  shared: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}
export const AssessmentInput = z.object({
  answers: z.record(Dimension, z.object({ satisfaction: scale, importance: scale, current: text(500) })).default({}),
  priorities: z.array(Dimension).max(7).default([]),
  change_first: text(500),
  obstacles: text(500),
  time_available: text(200),
  shared: z.boolean().default(false),
  /** false = guardar para continuar; true = cerrar esta versión. */
  complete: z.boolean().default(false),
});

// ── reflexión semanal y devolución ──────────────────────────────────────────

export const BARRIERS = ['tiempo', 'entorno', 'olvido', 'otra'] as const;
export interface Reflection {
  student_id: string;
  /** Lunes de la semana. */
  week: string;
  helped: string | null;
  barriers: string[];
  barrier_other: string | null;
  /** Dificultad (1 muy fácil – 5 muy difícil) y utilidad (1 nada útil – 5 muy útil) por hábito. */
  habits: Record<string, { difficulty: number | null; utility: number | null }>;
  next: string | null;
  shared: boolean;
  shared_at: string | null;
  updated_at: string;
}
export const ReflectionInput = z.object({
  helped: text(1000),
  barriers: z.array(z.enum(BARRIERS)).max(4).default([]),
  barrier_other: text(300),
  habits: z.record(z.string().uuid(), z.object({ difficulty: scale, utility: scale })).default({}),
  next: text(1000),
  /** Compartir es explícito: sin esto queda como borrador privado. */
  share: z.boolean().default(false),
});

export type ProposalStatus = 'pending' | 'accepted' | 'modified' | 'rejected';
export interface Review {
  id: string;
  student_id: string;
  week: string;
  author: string;
  observation: string | null;
  question: string | null;
  proposal: { text: string | null; habit_id: string | null; change: Partial<VersionInput> | null } | null;
  proposal_status: ProposalStatus | null;
  decided_at: string | null;
  sent_at: string | null;
  read_at: string | null;
  closed_at: string | null;
  updated_at: string;
}
export const ReviewInput = z.object({
  observation: text(2000),
  question: text(1000),
  proposal: z.object({
    text: text(1000),
    habit_id: z.string().uuid().nullable().optional(),
    change: VersionFields.omit({ kind: true }).partial().nullable().optional(),
  }).nullable().optional(),
  send: z.boolean().default(false),
  close: z.boolean().default(false),
});
export const DecisionInput = z.object({
  decision: z.enum(['accepted', 'modified', 'rejected']),
  /** Si el alumno la modifica, lo que finalmente aplica. */
  change: VersionFields.omit({ kind: true }).partial().optional(),
});
