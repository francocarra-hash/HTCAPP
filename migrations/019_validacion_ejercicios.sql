-- Validación de la clasificación de cada ejercicio por el profe.
-- NULL = pendiente (rige lo guardado y, donde falta, lo sugerido). Con fecha = validado:
-- rige exactamente lo guardado y ninguna sugerencia lo cambia.
-- Los ejercicios que ya existían quedan pendientes, con su clasificación actual como punto de partida.
ALTER TABLE training_exercises ADD COLUMN IF NOT EXISTS validated_at timestamptz;
