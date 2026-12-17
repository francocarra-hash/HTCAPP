/** Wellness: tipos y llamadas al servidor. Cada cambio devuelve el estado completo ya guardado. */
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
export interface WellnessState {
  today: string; week: string; reflection_week: string; dimensions: Dimension[]; recommended_max: number; coach: { name: string };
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

const S = '/me/wellness';
export const wellnessApi = {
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
};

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

const C = '/training/wellness';
export const wellnessCoachApi = {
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
