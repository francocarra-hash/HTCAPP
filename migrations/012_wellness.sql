-- 012 — Wellness: hábitos que el alumno diseña, practica y revisa con su profe.
-- (PRD "Wellness Operating System" v1.0.) Todo cuelga del alumno: al borrarlo se va con él.
-- La parte del hábito que cambia con el tiempo (meta, calendario, señal) vive en
-- `versions`: cada cambio rige hacia adelante y los registros guardan con qué versión
-- se evaluaron, así cambiar una meta no reescribe el historial.

CREATE TABLE IF NOT EXISTS wellness_templates (
  id         text PRIMARY KEY,
  dimension  text NOT NULL,
  name       text NOT NULL,
  data       jsonb NOT NULL,
  version    integer NOT NULL DEFAULT 1,
  archived   boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wellness_assessments (
  id           uuid PRIMARY KEY,
  student_id   uuid NOT NULL REFERENCES training_students(id) ON DELETE CASCADE,
  version      integer NOT NULL,
  data         jsonb NOT NULL,
  shared       boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, version)
);

CREATE TABLE IF NOT EXISTS wellness_habits (
  id          uuid PRIMARY KEY,
  student_id  uuid NOT NULL REFERENCES training_students(id) ON DELETE CASCADE,
  created_by  text NOT NULL CHECK (created_by IN ('student', 'coach')),
  status      text NOT NULL CHECK (status IN ('draft', 'proposed', 'active', 'paused', 'integrated', 'archived', 'rejected')),
  shared      boolean NOT NULL DEFAULT false,
  dimension   text NOT NULL,
  name        text NOT NULL,
  purpose     text,
  template_id text,
  start_on    date NOT NULL,
  end_on      date,
  pauses      jsonb NOT NULL DEFAULT '[]',
  review_on   date,
  versions    jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wellness_habits_student ON wellness_habits (student_id);

CREATE TABLE IF NOT EXISTS wellness_logs (
  habit_id   uuid NOT NULL REFERENCES wellness_habits(id) ON DELETE CASCADE,
  day        date NOT NULL,
  version    integer NOT NULL,
  value      numeric CHECK (value IS NULL OR value >= 0),
  state      text NOT NULL CHECK (state IN ('done', 'partial', 'missed')),
  minimum    boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (habit_id, day)
);

CREATE TABLE IF NOT EXISTS wellness_reflections (
  student_id uuid NOT NULL REFERENCES training_students(id) ON DELETE CASCADE,
  week       date NOT NULL,
  data       jsonb NOT NULL,
  shared     boolean NOT NULL DEFAULT false,
  shared_at  timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, week)
);

CREATE TABLE IF NOT EXISTS wellness_reviews (
  id         uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES training_students(id) ON DELETE CASCADE,
  week       date NOT NULL,
  data       jsonb NOT NULL,
  sent_at    timestamptz,
  read_at    timestamptz,
  closed_at  timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, week)
);
