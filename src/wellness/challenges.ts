/**
 * Prácticas colectivas (ampliación de Wellness, v1.1): una práctica compartida con fecha de
 * inicio y duración, a la que cada persona se suma si quiere con un hábito personal propio.
 *
 * El registro es uno solo: el del hábito personal. La práctica no guarda registros; mira los
 * del hábito vinculado dentro de sus fechas. Sin rankings: al grupo sólo le llegan sumas, y
 * ni siquiera eso cuando el grupo es tan chico que la suma delataría a alguien.
 */
import { z } from 'zod';
import { addDays, inLife, versionAt, weekdayMon } from './metrics';
import { DATE, Dimension, DimensionId, Habit, HabitLog, HabitVersion, normalizeVersion, VersionFields, VersionInput } from './model';

/** Dueño de los hábitos personales del profe. No es un alumno: no aparece en ninguna lista. */
export const COACH_OWNER = '00000000-0000-4000-8000-00000000c0ac';
/** «Ampliación: pendiente» — con menos participantes no se muestran sumas del grupo. */
export const MIN_GROUP = 3;

export type ChallengeStatus = 'draft' | 'published' | 'cancelled';
/** Lo que ve la gente: próxima → en curso → finalizada sale de las fechas, no se guarda. */
export type Phase = 'draft' | 'upcoming' | 'active' | 'finished' | 'cancelled';
export type HabitConfig = Omit<HabitVersion, 'n' | 'from'>;

export interface ChallengeMessage { id: string; at: string; text: string }
export interface Challenge {
  id: string;
  status: ChallengeStatus;
  name: string;
  dimension: DimensionId;
  purpose: string | null;
  description: string | null;
  instructions: string | null;
  video_url: string | null;
  /** Nombre del hábito personal que se crea al sumarse. */
  habit_name: string;
  /** Acción, meta, unidad, frecuencia y versión mínima: lo mismo que un hábito. */
  habit: HabitConfig;
  start_on: string | null;
  days: number | null;
  messages: ChallengeMessage[];
  cancel_note: string | null;
  published_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export const DECISIONS = ['keep', 'adapt', 'integrate', 'finish'] as const;
export type Decision = (typeof DECISIONS)[number];
export interface FinalReflection { learned: string | null; benefit: string | null; difficulties: string | null; decision: Decision; at: string }
export interface Enrollment {
  id: string;
  challenge_id: string;
  /** Un alumno o el profe (COACH_OWNER). */
  owner_id: string;
  habit_id: string | null;
  /** cancelled: se bajó antes de empezar · left: dejó la práctica en curso. */
  status: 'active' | 'cancelled' | 'left';
  /** Mostrar el nombre al grupo. Apagado por defecto. */
  show_name: boolean;
  /** El hábito se creó al sumarse (no era uno que ya tenía). */
  habit_created: boolean;
  joined_on: string;
  left_on: string | null;
  reflection: FinalReflection | null;
  updated_at: string;
}

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
export const ChallengeInput = VersionFields.extend({
  name: z.string().trim().min(1, 'Ponele un nombre a la práctica.').max(80),
  dimension: Dimension,
  purpose: text(300),
  description: text(2000),
  instructions: text(2000),
  video_url: z.string().trim().max(500).regex(/^https:\/\/\S+$/, 'El video tiene que ser un link que empiece con https://').nullable().optional()
    .or(z.literal('').transform(() => null)),
  habit_name: text(80),
  start_on: DATE.nullable().optional(),
  /** Cuántos días dura (no confundir con `days`, los días de la semana del hábito). */
  duration: z.number().int().min(1, 'La duración es de al menos un día.').max(366).nullable().optional(),
});
export const EnrollInput = z.object({ show_name: z.boolean().default(false), habit_id: z.string().uuid().nullable().optional() });
export const LeaveInput = z.object({ keep_habit: z.boolean().default(true) });
export const VisibilityInput = z.object({ show_name: z.boolean() });
export const FinalReflectionInput = z.object({ learned: text(1500), benefit: text(1500), difficulties: text(1500), decision: z.enum(DECISIONS) });
export const MessageInput = z.object({ text: z.string().trim().min(1, 'El mensaje está vacío.').max(600) });
export const CancelInput = z.object({ note: text(600) });

export const endOn = (c: Pick<Challenge, 'start_on' | 'days'>): string | null => (c.start_on && c.days ? addDays(c.start_on, c.days - 1) : null);

export function phaseOf(c: Challenge, today: string): Phase {
  if (c.status !== 'published') return c.status;
  const end = endOn(c);
  if (!c.start_on || !end || today < c.start_on) return 'upcoming';
  return today > end ? 'finished' : 'active';
}
/** «Ampliación: MVP» — la inscripción cierra cuando empieza (el día de inicio todavía se puede). */
export const isOpen = (c: Challenge, today: string): boolean => c.status === 'published' && Boolean(c.start_on) && today <= c.start_on!;

const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Tiempo transcurrido. No es adherencia: sólo dice por qué día va la práctica. */
export function timeOf(c: Challenge, today: string): { day: number; days: number; pct: number } | null {
  if (!c.start_on || !c.days) return null;
  const day = Math.min(c.days, Math.max(0, daysBetween(c.start_on, today) + 1));
  return { day, days: c.days, pct: Math.round((day / c.days) * 100) };
}

/** Los días de la práctica en los que esta persona participó (hasta hoy). null = todavía ninguno. */
export function windowOf(c: Challenge, e: Enrollment, today: string): { from: string; to: string } | null {
  const end = endOn(c);
  if (!c.start_on || !end) return null;
  const from = e.joined_on > c.start_on ? e.joined_on : c.start_on;
  let to = today < end ? today : end;
  if (e.left_on && e.left_on < to) to = e.left_on;
  return from <= to ? { from, to } : null;
}

export interface Practice {
  /** Días que tocaban y ya pasaron. null con cuota semanal: ahí ningún día es obligatorio. */
  opportunities: number | null;
  done: number;
  partial: number;
  missed: number;
}
/** Lo registrado en el hábito vinculado dentro de la ventana. Sin registro no es «no realizado». */
export function practiceOf(h: Habit | undefined, logs: Map<string, HabitLog> | undefined, win: { from: string; to: string } | null): Practice {
  const out: Practice = { opportunities: 0, done: 0, partial: 0, missed: 0 };
  if (!h || !win) return out;
  for (let d = win.from; d <= win.to; d = addDays(d, 1)) {
    if (!inLife(h, d)) continue;
    const v = versionAt(h, d);
    const fixed = v.schedule === 'days';
    if (!fixed) out.opportunities = null;
    else if (!v.days.includes(weekdayMon(d))) continue;
    else if (out.opportunities != null) out.opportunities++;
    const log = logs?.get(d);
    if (log) out[log.state]++;
  }
  return out;
}

/** Deja la práctica lista para guardar, o explica qué falta. */
export function challengeFields(input: z.infer<typeof ChallengeInput>): Pick<Challenge, 'name' | 'dimension' | 'purpose' | 'description' | 'instructions' | 'video_url' | 'habit_name' | 'habit' | 'start_on' | 'days'> {
  const { name, dimension, purpose, description, instructions, video_url, habit_name, start_on, duration, ...version } = input;
  return {
    name, dimension, purpose: purpose ?? null, description: description ?? null, instructions: instructions ?? null, video_url: video_url ?? null,
    habit_name: habit_name ?? name, habit: normalizeVersion(version as VersionInput), start_on: start_on ?? null, days: duration ?? null,
  };
}

const EVERY = [0, 1, 2, 3, 4, 5, 6];
const idea = (name: string, dimension: DimensionId, habit_name: string, purpose: string, duration: number, rest: Partial<HabitConfig>) => ({
  name, dimension, habit_name, purpose, duration,
  kind: 'binary' as HabitConfig['kind'], target: null as number | null, unit: null as string | null, schedule: 'days' as HabitConfig['schedule'], days: EVERY,
  quota: null as number | null, action: null as string | null, cue: null as string | null, minimum: null as string | null, ...rest,
});
/** Ideas para empezar (las del documento). Son ejemplos editables, no prescripciones ni plazos validados. */
export const PRACTICE_IDEAS = [
  idea('Mindful Mornings', 'mental', 'Meditación', 'Cultivar atención consciente al empezar el día.', 21, { kind: 'duration', target: 5, unit: 'min', action: 'Meditar', cue: 'Cada mañana', minimum: '1 minuto' }),
  idea('Move Every Day', 'movimiento', 'Movimiento diario', 'Que moverte sea parte de todos tus días.', 30, { kind: 'duration', target: 20, unit: 'min', action: 'Moverme', minimum: '5 minutos' }),
  idea('Digital Sunset', 'sueno', 'Sin pantallas antes de dormir', 'Llegar a la cama con la cabeza más tranquila.', 14, { kind: 'duration', target: 30, unit: 'min', action: 'Dejar las pantallas', cue: 'Antes de dormir', minimum: '10 minutos sin pantallas' }),
  idea('Daily Mobility', 'movimiento', 'Movilidad', 'Cuidar cómo te movés con un rato corto por día.', 30, { kind: 'duration', target: 10, unit: 'min', action: 'Hacer movilidad', minimum: '2 minutos' }),
  idea('Read & Reflect', 'desarrollo', 'Lectura', 'Darte un momento diario para leer y pensar.', 30, { kind: 'quantity', target: 10, unit: 'páginas', action: 'Leer', minimum: 'Una página' }),
  idea('Outdoor Practice', 'estilo', 'Caminar al aire libre', 'Pasar un rato afuera todos los días.', 21, { action: 'Caminar al aire libre', minimum: 'Salir 5 minutos' }),
  idea('Meaningful Connections', 'vinculos', 'Tiempo con mis vínculos', 'Dedicar tiempo de calidad a las personas que te importan.', 14, { schedule: 'weekly', days: [], quota: 3, action: 'Compartir un rato de calidad', minimum: 'Mandar un mensaje' }),
];
