-- 015 — Evaluaciones: «cada alumno, su evaluación».
-- Sólo agrega. Las evaluaciones del modelo anterior (assessments, v3_assessments)
-- quedan como están.

-- Mis pruebas: lo reutilizable de una prueba propia (nombre, protocolo, campos).
-- Los estándares viven en el código. Nunca guarda datos ni videos de un alumno.
CREATE TABLE IF NOT EXISTS eval_tests (
  id         uuid PRIMARY KEY,
  data       jsonb NOT NULL,
  archived   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Una evaluación (o un registro puntual) de un alumno. Todo cuelga del alumno:
-- al borrarlo se va con él. `data` guarda objetivo, salud, tareas, decisión,
-- resumen, auditoría y versiones anteriores de lo confirmado.
CREATE TABLE IF NOT EXISTS eval_evaluations (
  id         uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES training_students(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('evaluacion', 'puntual')),
  status     text NOT NULL CHECK (status IN ('borrador', 'confirmada', 'publicada')),
  eval_date  date NOT NULL,
  data       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS eval_evaluations_student ON eval_evaluations(student_id, eval_date);
