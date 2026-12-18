-- 014 — Carga v2: trabajo por capacidad y patrón.
-- Sólo agrega: no modifica ni reinterpreta nada de lo cargado hasta 013.

-- Biblioteca: patrón principal, lateralidad y músculos de cada ejercicio.
-- `applies = false` es «No aplica»: el renglón no es trabajo que se cuente
-- (una indicación, una pausa). `contacts_per_rep` es la equivalencia de
-- contactos por repetición en ejercicios reactivos (sin definir = no se convierte).
ALTER TABLE training_exercises ADD COLUMN IF NOT EXISTS pattern text;
ALTER TABLE training_exercises ADD COLUMN IF NOT EXISTS laterality text;
ALTER TABLE training_exercises ADD COLUMN IF NOT EXISTS muscles jsonb;
ALTER TABLE training_exercises ADD COLUMN IF NOT EXISTS contacts_per_rep numeric(5, 2);
ALTER TABLE training_exercises ADD COLUMN IF NOT EXISTS applies boolean NOT NULL DEFAULT true;

-- Clasificaciones anteriores de un ejercicio. Un cambio en la biblioteca que
-- rige «desde hoy» deja acá la clasificación que valía antes, para que las
-- sesiones anteriores a `valid_until` se sigan leyendo como estaban.
CREATE TABLE IF NOT EXISTS training_exercise_history (
  id             uuid PRIMARY KEY,
  key            text NOT NULL,
  valid_until    date NOT NULL,
  classification jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_exercise_history_key ON training_exercise_history(key, valid_until);

-- Una sesión se puede anular para un alumno (no la hizo): deja de aportar a lo
-- realizado sin borrar la rutina ni lo que estaba previsto.
ALTER TABLE training_session_responses DROP CONSTRAINT IF EXISTS training_session_responses_status_check;
ALTER TABLE training_session_responses ADD CONSTRAINT training_session_responses_status_check
  CHECK (status IN ('completa', 'parcial', 'modificada', 'anulada'));

-- Capacidad nueva: potencia (repeticiones explosivas).
ALTER TABLE training_exercises DROP CONSTRAINT IF EXISTS training_exercises_capacity_check;
ALTER TABLE training_exercises ADD CONSTRAINT training_exercises_capacity_check
  CHECK (capacity IN ('fuerza', 'potencia', 'reactividad', 'movilidad', 'estabilidad', 'control_motor', 'resistencia'));
