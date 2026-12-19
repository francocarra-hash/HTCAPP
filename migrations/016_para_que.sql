-- 016 — «¿Para qué lo hacemos?»: explicación de un ejercicio pensada para el alumno.
-- Sólo agrega una columna opcional: no toca nada de lo cargado hasta 015.
-- `description` sigue siendo la nota del profe (cómo se hace, cues); `purpose`
-- es lo único de la biblioteca que se le muestra al alumno dentro de la rutina.
ALTER TABLE training_exercises ADD COLUMN IF NOT EXISTS purpose text;
