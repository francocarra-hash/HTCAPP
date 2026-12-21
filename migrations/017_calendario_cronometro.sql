-- 017 — Asignación semanal de rutinas y cronómetro del entrenamiento.
--
-- Programación: el profe asigna una rutina a un alumno para ciertos días de la
-- semana (0 = lunes … 6 = domingo), desde una fecha y hasta otra o sin fin.
-- La app genera una sesión asignada por cada fecha (de a dos semanas por
-- delante); `synced_to` dice hasta dónde ya se generaron, para no repetirlas
-- ni recrear las que el profe borró a mano. Dar de baja = `ended_at`.
CREATE TABLE IF NOT EXISTS training_routine_plans (
  id         uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES training_students(id) ON DELETE CASCADE,
  title      text,
  routine    jsonb NOT NULL,
  weekdays   jsonb NOT NULL DEFAULT '[]',
  start_on   date NOT NULL,
  end_on     date,
  synced_to  date,
  ended_at   timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_routine_plans_student ON training_routine_plans(student_id);

-- Cada sesión generada apunta a su programación: una sola por programación y fecha.
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS plan_id uuid REFERENCES training_routine_plans(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS training_sessions_plan_day ON training_sessions(plan_id, session_date) WHERE plan_id IS NOT NULL;

-- Cronómetro: inicio, fin y cada intervalo de pausa ([{from, to}]; `to` null = en pausa).
-- El tiempo sin pausas se calcula con eso y, al guardar, queda como duración de la sesión.
ALTER TABLE training_completions ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE training_completions ADD COLUMN IF NOT EXISTS ended_at timestamptz;
ALTER TABLE training_completions ADD COLUMN IF NOT EXISTS pauses jsonb NOT NULL DEFAULT '[]';
