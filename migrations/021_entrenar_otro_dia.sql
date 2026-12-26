-- El alumno puede hacer una rutina asignada en otro día. Al terminarla, la sesión queda en el día
-- en que la hizo y acá se guarda para qué día estaba indicada (así la programación no la repite).
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS moved_from date;
