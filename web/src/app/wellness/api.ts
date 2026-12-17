/** Wellness: tipos y llamadas al servidor. Cada cambio devuelve el estado completo ya guardado. */
import { createContext, useContext } from 'react';
import { req } from '../../api';

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export type DimensionId = 'sueno' | 'alimentacion' | 'movimiento' | 'mental' | 'estilo' | 'desarrollo' | 'vinculos';
export interface Dimension { id: DimensionId; label: string }
export type Kind = 'binary' | 'duration' | 'quantity' | 'frequency';
export type ScheduleKind = 'days' | 'weekly';
export type HabitStatus = 'draft' | 'proposed' | 'active' | 'paused' | 'integrated' | 'archived' | 'rejected';

export interface VersionFields {
  kind: Kind; target: number | null; unit: string | null; schedule: ScheduleKind; days: number[]; quota: number | null;
  action: string | null; cue: string | null; minimum: string | null; if_then: string | null; environment: string | null;
}
export interface HabitVersion extends VersionFields { n: number; from: string }
export type DayStatus = 'done' | 'partial' | 'missed' | 'pending' | 'open' | 'off' | 'future';
export interface DayView { date: string; status: DayStatus; value: number | null; minimum: boolean; extra: boolean }
export interface WeekSummary {
  week: string; closed: boolean; full: boolean; schedule: ScheduleKind; days: DayView[];
  scheduled: number; done: number; partial: number; missed: number; no_data: number;
  adherence: number | null; coverage: number | null; goal: number | null; units: number | null; excess: number; extra: number;
}
export interface Habit {
  id: string; student_id: string; created_by: 'student' | 'coach'; status: HabitStatus; shared: boolean; dimension: DimensionId;
  name: string; purpose: string | null; template_id: string | null; start_on: string; end_on: string | null; review_on: string | null;
  versions: HabitVersion[]; current: HabitVersion; today: DayView & { scheduled: boolean }; week: WeekSummary; weeks: WeekSummary[]; stable: boolean;
  /** Práctica colectiva vigente a la que está vinculado. El registro sigue siendo uno solo: el del hábito. */
  challenge?: { id: string; name: string } | null;
}
export interface Template extends Omit<VersionFields, 'if_then' | 'environment'> {
  id: string; dimension: DimensionId; name: string; purpose: string | null; version: number; archived: boolean;
}
export interface Answer { satisfaction: number | null; importance: number | null; current: string | null }
export interface Assessment {
  id: string; version: number; answers: Partial<Record<DimensionId, Answer>>; priorities: DimensionId[];
  change_first: string | null; obstacles: string | null; time_available: string | null; shared: boolean; completed_at: string | null; updated_at: string;
}
export interface Reflection {
  week: string; helped: string | null; barriers: string[]; barrier_other: string | null;
  habits: Record<string, { difficulty: number | null; utility: number | null }>; next: string | null; shared: boolean; shared_at: string | null; updated_at: string;
}
export type Change = Partial<Omit<VersionFields, 'kind'>>;
export interface Review {
  id: string; week: string; author: string; observation: string | null; question: string | null;
  proposal: { text: string | null; habit_id: string | null; change: Change | null } | null;
  proposal_status: 'pending' | 'accepted' | 'modified' | 'rejected' | null;
  decided_at: string | null; sent_at: string | null; read_at: string | null; closed_at: string | null;
}
// ── prácticas colectivas ──
export type Phase = 'upcoming' | 'active' | 'finished' | 'cancelled';
export type Decision = 'keep' | 'adapt' | 'integrate' | 'finish';
export interface ChallengeMessage { id: string; at: string; text: string }
export interface FinalReflection { learned: string | null; benefit: string | null; difficulties: string | null; decision: Decision; at: string }
/** Lo registrado en el hábito vinculado, dentro de la práctica. `opportunities` null = meta semanal flexible. */
export interface Practice { opportunities: number | null; done: number; partial: number; missed: number }
export interface ChallengeTime { day: number; days: number; pct: number }
export interface ChallengeBase {
  id: string; name: string; dimension: DimensionId; purpose: string | null; description: string | null; instructions: string | null; video_url: string | null;
  habit_name: string; habit: VersionFields; start_on: string | null; end_on: string | null; days: number | null;
  messages: ChallengeMessage[]; cancel_note: string | null; time: ChallengeTime | null; enrolled: number;
  /** Suma del grupo. null si son pocos: la suma delataría lo que registró otra persona. */
  collective: { done: number; partial: number } | null;
}
export interface ChallengeView extends ChallengeBase {
  phase: Phase; guide: string; open: boolean; names: string[]; min_group: number;
  mine: {
    status: 'active' | 'left'; show_name: boolean; habit_id: string | null; habit_created: boolean; joined_on: string; left_on: string | null;
    reflection: FinalReflection | null; practice: Practice;
  } | null;
}

export interface WellnessState {
  today: string; week: string; reflection_week: string; dimensions: Dimension[]; recommended_max: number; coach: { name: string };
  /** El profe en su espacio personal: no hay a quién compartirle ni devoluciones. */
  self?: boolean; challenges?: ChallengeView[];
  assessment: Assessment | null; reassess: boolean; templates: Template[]; suggested: string[]; habits: Habit[];
  reflections: Reflection[]; reviews: Review[]; pending: number;
}
export interface HabitInput extends VersionFields {
  name: string; dimension: DimensionId; purpose: string | null; template_id?: string | null; shared?: boolean; review_on?: string | null; draft?: boolean;
}
export interface AssessmentInput {
  answers: Partial<Record<DimensionId, Partial<Answer>>>; priorities: DimensionId[]; change_first?: string | null; obstacles?: string | null;
  time_available?: string | null; shared: boolean; complete: boolean;
}
export interface ReflectionInput {
  helped: string | null; barriers: string[]; barrier_other: string | null; habits: Reflection['habits']; next: string | null; share: boolean;
}
export interface LogInput { state?: 'done' | 'missed'; value?: number; add?: number; minimum?: boolean }

export interface FinalReflectionInput { learned: string | null; benefit: string | null; difficulties: string | null; decision: Decision }

/** Las mismas llamadas sirven para el alumno y para el Wellness personal del profe: sólo cambia la base. */
export const makeWellnessApi = (S: string) => ({
  state: () => req<WellnessState>(S),
  saveAssessment: (b: AssessmentInput) => req<WellnessState>(`${S}/assessment`, json('PUT', b)),
  createHabit: (b: HabitInput) => req<WellnessState>(`${S}/habits`, json('POST', b)),
  updateHabit: (id: string, b: Partial<HabitInput>) => req<WellnessState>(`${S}/habits/${id}`, json('PATCH', b)),
  setStatus: (id: string, status: HabitStatus) => req<WellnessState>(`${S}/habits/${id}/status`, json('POST', { status })),
  deleteHabit: (id: string) => req<WellnessState>(`${S}/habits/${id}`, { method: 'DELETE' }),
  log: (id: string, date: string, b: LogInput) => req<WellnessState>(`${S}/habits/${id}/logs/${date}`, json('PUT', b)),
  unlog: (id: string, date: string) => req<WellnessState>(`${S}/habits/${id}/logs/${date}`, { method: 'DELETE' }),
  saveReflection: (week: string, b: ReflectionInput) => req<WellnessState>(`${S}/reflections/${week}`, json('PUT', b)),
  readReview: (id: string) => req<WellnessState>(`${S}/reviews/${id}/read`, json('POST', {})),
  decide: (id: string, decision: 'accepted' | 'modified' | 'rejected', change?: Change) =>
    req<WellnessState>(`${S}/reviews/${id}/decision`, json('POST', { decision, change })),
  enroll: (id: string, b: { show_name: boolean; habit_id?: string | null }) => req<WellnessState>(`${S}/challenges/${id}/enroll`, json('POST', b)),
  setVisibility: (id: string, show_name: boolean) => req<WellnessState>(`${S}/challenges/${id}/enrollment`, json('PUT', { show_name })),
  leave: (id: string, keep_habit: boolean) => req<WellnessState>(`${S}/challenges/${id}/leave`, json('POST', { keep_habit })),
  finalReflection: (id: string, b: FinalReflectionInput) => req<WellnessState>(`${S}/challenges/${id}/reflection`, json('PUT', b)),
});
export type WellnessApi = ReturnType<typeof makeWellnessApi>;
export const wellnessApi = makeWellnessApi('/me/wellness');
/** Mi Wellness del profe: sus propios hábitos, aparte de los de los alumnos. */
export const wellnessSelfApi = makeWellnessApi('/training/wellness/me');
export const WellnessApiContext = createContext<WellnessApi>(wellnessApi);
export const useWellnessApi = (): WellnessApi => useContext(WellnessApiContext);

// ── profe ──
export interface CoachRow {
  id: string; name: string; habits_active: number; habits_integrated: number; proposals_pending: number;
  reflection: { week: string; shared_at: string | null } | null; review_pending: boolean; data_enough: boolean | null;
  last_review_at: string | null; started: boolean;
}
export interface CoachPanel { today: string; week: string; dimensions: Dimension[]; students: CoachRow[]; templates: Template[] }
export interface CoachHabit extends Habit {
  review_week: WeekSummary; rating: { difficulty: number | null; utility: number | null } | null; suggestions: Array<{ code: string; text: string }>;
}
export interface CoachDetail {
  today: string; week: string; student: { id: string; name: string }; dimensions: Dimension[]; weeks: string[]; habits: CoachHabit[];
  reflection: Reflection | null; assessment: Assessment | null; review: Review | null; reviews: Review[];
}
export interface ReviewInput {
  observation: string | null; question: string | null;
  proposal: { text: string | null; habit_id: string | null; change: Change | null } | null; send?: boolean; close?: boolean;
}
export type TemplateInput = Omit<VersionFields, 'if_then' | 'environment'> & { name: string; dimension: DimensionId; purpose: string | null };

// gestión de prácticas colectivas
export type AdminPhase = Phase | 'draft';
export interface AdminChallenge extends ChallengeBase {
  status: 'draft' | 'published' | 'cancelled'; phase: AdminPhase; left: number;
  participants: Array<{ name: string; me: boolean; show_name: boolean; joined_on: string }>;
  /** Cuántos cerraron con su reflexión final (el texto no llega acá). */
  reflections: number;
  /** Con inscriptos o ya empezada: no se cambian objetivo, frecuencia ni fechas. */
  locked: boolean;
}
export interface PracticeIdea extends Omit<VersionFields, 'if_then' | 'environment'> { name: string; dimension: DimensionId; habit_name: string; purpose: string; duration: number }
export interface AdminBoard { today: string; guide: string; dimensions: Dimension[]; ideas: PracticeIdea[]; min_group: number; challenges: AdminChallenge[] }
export interface ChallengeInput extends VersionFields {
  name: string; dimension: DimensionId; purpose: string | null; description: string | null; instructions: string | null; video_url: string | null;
  habit_name: string | null; start_on: string | null; duration: number | null;
}

const C = '/training/wellness';
export const wellnessCoachApi = {
  challenges: () => req<AdminBoard>(`${C}/challenges`),
  createChallenge: (b: ChallengeInput) => req<AdminBoard>(`${C}/challenges`, json('POST', b)),
  saveChallenge: (id: string, b: ChallengeInput) => req<AdminBoard>(`${C}/challenges/${id}`, json('PUT', b)),
  publishChallenge: (id: string) => req<AdminBoard>(`${C}/challenges/${id}/publish`, json('POST', {})),
  cancelChallenge: (id: string, note: string | null) => req<AdminBoard>(`${C}/challenges/${id}/cancel`, json('POST', { note })),
  removeChallenge: (id: string) => req<AdminBoard>(`${C}/challenges/${id}`, { method: 'DELETE' }),
  addMessage: (id: string, text: string) => req<AdminBoard>(`${C}/challenges/${id}/messages`, json('POST', { text })),
  removeMessage: (id: string, mid: string) => req<AdminBoard>(`${C}/challenges/${id}/messages/${mid}`, { method: 'DELETE' }),
  panel: () => req<CoachPanel>(C),
  summary: (id: string) => req<CoachRow & { priorities: DimensionId[] }>(`${C}/students/${id}/summary`),
  detail: (id: string, week?: string) => req<CoachDetail>(`${C}/students/${id}${week ? `?week=${week}` : ''}`),
  propose: (id: string, b: HabitInput) => req<CoachDetail>(`${C}/students/${id}/habits`, json('POST', b)),
  withdraw: (habitId: string) => req<{ ok: true }>(`${C}/habits/${habitId}`, { method: 'DELETE' }),
  saveReview: (id: string, week: string, b: ReviewInput) => req<CoachDetail>(`${C}/students/${id}/reviews/${week}`, json('PUT', b)),
  addTemplate: (b: TemplateInput) => req<{ templates: Template[] }>(`${C}/templates`, json('POST', b)),
  saveTemplate: (id: string, b: TemplateInput) => req<{ templates: Template[] }>(`${C}/templates/${id}`, json('PUT', b)),
  removeTemplate: (id: string) => req<{ templates: Template[] }>(`${C}/templates/${id}`, { method: 'DELETE' }),
};
