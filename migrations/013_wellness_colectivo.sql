-- 013 — Ampliación de Wellness (v1.1): el profe también practica y prácticas colectivas.
-- No toca ningún dato cargado: agrega dos tablas y cambia cómo se limpia Wellness al borrar un alumno.

-- Los hábitos, el cuestionario y la reflexión ahora también pueden ser del profe, que no es
-- un alumno: se saca la referencia a la tabla de alumnos y el «al borrar el alumno se va con
-- él» pasa a un disparador que hace lo mismo.
ALTER TABLE wellness_assessments DROP CONSTRAINT IF EXISTS wellness_assessments_student_id_fkey;
ALTER TABLE wellness_habits      DROP CONSTRAINT IF EXISTS wellness_habits_student_id_fkey;
ALTER TABLE wellness_reflections DROP CONSTRAINT IF EXISTS wellness_reflections_student_id_fkey;

CREATE TABLE IF NOT EXISTS wellness_challenges (
  id           uuid PRIMARY KEY,
  status       text NOT NULL CHECK (status IN ('draft', 'published', 'cancelled')),
  name         text NOT NULL,
  dimension    text NOT NULL,
  start_on     date,
  days         integer CHECK (days IS NULL OR days >= 1),
  data         jsonb NOT NULL,
  published_at timestamptz,
  cancelled_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Una inscripción une la práctica con un hábito personal. Los registros siguen siendo los del
-- hábito: acá no se guarda ninguno. Si el hábito se borra, la inscripción queda sin hábito.
CREATE TABLE IF NOT EXISTS wellness_enrollments (
  id           uuid PRIMARY KEY,
  challenge_id uuid NOT NULL REFERENCES wellness_challenges(id) ON DELETE CASCADE,
  owner_id     uuid NOT NULL,
  habit_id     uuid REFERENCES wellness_habits(id) ON DELETE SET NULL,
  status       text NOT NULL CHECK (status IN ('active', 'cancelled', 'left')),
  show_name    boolean NOT NULL DEFAULT false,
  data         jsonb NOT NULL,
  joined_on    date NOT NULL,
  left_on      date,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (challenge_id, owner_id)
);
CREATE INDEX IF NOT EXISTS wellness_enrollments_owner ON wellness_enrollments (owner_id);

CREATE OR REPLACE FUNCTION wellness_forget_student() RETURNS trigger AS $$
BEGIN
  DELETE FROM wellness_enrollments WHERE owner_id = OLD.id;
  DELETE FROM wellness_habits      WHERE student_id = OLD.id;
  DELETE FROM wellness_assessments WHERE student_id = OLD.id;
  DELETE FROM wellness_reflections WHERE student_id = OLD.id;
  RETURN OLD;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS wellness_forget_student ON training_students;
CREATE TRIGGER wellness_forget_student AFTER DELETE ON training_students
  FOR EACH ROW EXECUTE FUNCTION wellness_forget_student();
