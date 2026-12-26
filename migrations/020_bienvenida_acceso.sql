-- 020 — Bienvenida y acceso de los alumnos: correo, invitación, activación,
-- recuperación de contraseña y suspensión.
-- Sólo agrega tablas: no modifica training_students ni ninguna contraseña existente.

-- Un renglón por alumno con el estado de su acceso. Va aparte de training_students
-- para que lo comercial y la planificación no dependan de esto.
CREATE TABLE IF NOT EXISTS training_student_access (
  student_id        uuid PRIMARY KEY REFERENCES training_students(id) ON DELETE CASCADE,
  email             text,
  -- Cómo saludarlo: m (Bienvenido), f (Bienvenida), n (neutro). NULL = se deduce del nombre.
  greeting          text CHECK (greeting IN ('m', 'f', 'n')),
  suspended_at      timestamptz,
  activated_at      timestamptz,
  -- Alumno anterior a las invitaciones: ya tenía usuario y contraseña.
  legacy            boolean NOT NULL DEFAULT false,
  last_login_at     timestamptz,
  welcomed_at       timestamptz,
  -- Las sesiones abiertas antes de este momento dejan de valer (recuperación de contraseña, suspensión).
  sessions_from     timestamptz,
  invite_sent_at    timestamptz,
  invite_expires_at timestamptz,
  invite_error      text,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS training_student_access_email
  ON training_student_access (lower(email)) WHERE email IS NOT NULL;

-- Los alumnos que ya existen siguen entrando como siempre: cuenta activa, sin invitación.
INSERT INTO training_student_access (student_id, activated_at, legacy)
SELECT id, created_at, true FROM training_students
ON CONFLICT (student_id) DO NOTHING;

-- Enlaces de un solo uso (activación y recuperación). Sólo se guarda el hash del enlace.
CREATE TABLE IF NOT EXISTS training_access_tokens (
  id         uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES training_students(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('activation', 'recovery')),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS training_access_tokens_student ON training_access_tokens (student_id, kind);

-- Registro de los correos que se mandaron (o no se pudieron mandar).
CREATE TABLE IF NOT EXISTS training_mail_log (
  id          uuid PRIMARY KEY,
  student_id  uuid REFERENCES training_students(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  recipient   text NOT NULL,
  status      text NOT NULL,
  provider_id text,
  error       text,
  attempts    integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_mail_log_student ON training_mail_log (student_id, created_at DESC);
