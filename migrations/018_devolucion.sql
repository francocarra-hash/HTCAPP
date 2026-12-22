-- Devolución del profe sobre una sesión que el alumno terminó por su cuenta.
-- Una por alumno y sesión (va junto al registro de «terminada»); el alumno la ve en Hoy.
ALTER TABLE training_completions ADD COLUMN IF NOT EXISTS coach_feedback text;
ALTER TABLE training_completions ADD COLUMN IF NOT EXISTS coach_feedback_at timestamptz;
ALTER TABLE training_completions ADD COLUMN IF NOT EXISTS feedback_seen_at timestamptz;
