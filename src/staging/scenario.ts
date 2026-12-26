/**
 * Escenario ficticio del entorno de pruebas: quiénes son los alumnos, qué rutinas
 * hacen y en qué situación está cada uno. Todo es inventado: ningún nombre, usuario,
 * teléfono ni dato sale de la app real.
 *
 * Las fechas no están escritas: se calculan desde «hoy» al cargar, para que el
 * escenario siempre tenga historia reciente, cosas para hoy y cosas programadas.
 */

/** Días de la semana: 0 = lunes … 6 = domingo. */
export type Dia = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Situación de pago que tiene que mostrar el alumno después de cargar:
 *   aldia     pagó y le quedan clases / tiene el mes pago
 *   pronto    pagó, pero está por terminar el paquete o el ciclo
 *   pendiente tiene un período sin pagar que empezó hace pocos días
 *   vencido   debe un período de hace más de una semana
 *   parcial   pagó una parte y el resto está vencido
 */
export type Cobro = 'aldia' | 'pronto' | 'pendiente' | 'vencido' | 'parcial' | 'ninguno';

export interface Persona {
  key: string;
  name: string;
  username: string;
  age: number;
  sex: 'MALE' | 'FEMALE';
  goal: string;
  notes: string;
  about: string | null;
  modalidad: 'presencial' | 'virtual_sinc' | 'virtual_asinc';
  pago: 'clases' | 'mensual';
  dias: Dia[];
  hora: string | null;
  cuota: number;
  moneda: 'USD' | 'ARS';
  cobro: Cobro;
  /** Comparten clase los que tienen el mismo grupo (misma sesión, cada uno con sus cargas). */
  grupo: string | null;
  /** Cuánto levanta respecto de la carga de referencia de cada ejercicio. */
  nivel: number;
  /** De qué día a qué día (contando hacia atrás desde hoy) tiene historia. */
  desde: number;
  hasta: number;
  estado: 'activo' | 'pausa' | null;
}

const P = (p: Partial<Persona> & Pick<Persona, 'key' | 'name' | 'age' | 'sex' | 'goal'>): Persona => ({
  username: `demo.${p.key}`, notes: 'Alumno ficticio del entorno de pruebas.', about: null,
  modalidad: 'presencial', pago: 'clases', dias: [], hora: null, cuota: 100, moneda: 'USD', cobro: 'aldia',
  grupo: null, nivel: 1, desde: 56, hasta: 1, estado: 'activo', ...p,
});

export const PERSONAS: Persona[] = [
  // ── Presenciales, paquete de clases ──
  P({ key: 'lucia', name: 'Lucía Demo', age: 34, sex: 'FEMALE', goal: 'Ganar fuerza general y sostener dos entrenamientos por semana.',
    dias: [0, 3], hora: '09:00', cuota: 120, cobro: 'aldia', grupo: 'manana', nivel: 0.8,
    about: 'Trabajo sentada muchas horas. Me gusta entrenar a la mañana.' }),
  P({ key: 'diego', name: 'Diego Prueba', age: 41, sex: 'MALE', goal: 'Volver a correr sin molestias en la rodilla.',
    dias: [0, 3], hora: '09:00', cuota: 120, cobro: 'parcial', grupo: 'manana', nivel: 1.1 }),
  P({ key: 'martin', name: 'Martín Ejemplo', age: 29, sex: 'MALE', goal: 'Llegar a 10 dominadas seguidas.',
    dias: [0, 2, 4], hora: '18:00', cuota: 160, cobro: 'pronto', nivel: 1.3 }),
  P({ key: 'sofia', name: 'Sofía Ensayo', age: 52, sex: 'FEMALE', goal: 'Mantenerse activa y mejorar el equilibrio.',
    dias: [5], hora: '10:00', cuota: 60, cobro: 'pendiente', nivel: 0.6 }),
  // ── Presenciales, cuota mensual ──
  P({ key: 'valentina', name: 'Valentina Muestra', age: 38, sex: 'FEMALE', goal: 'Preparar una travesía de montaña.',
    pago: 'mensual', dias: [1, 4], hora: '07:30', cuota: 90000, moneda: 'ARS', cobro: 'aldia', nivel: 0.9,
    about: 'Salgo a caminar a la montaña los fines de semana.' }),
  P({ key: 'joaquin', name: 'Joaquín Simulado', age: 25, sex: 'MALE', goal: 'Sumar masa muscular.',
    pago: 'mensual', dias: [0, 2, 4], hora: '19:00', cuota: 110000, moneda: 'ARS', cobro: 'vencido', nivel: 1.4 }),
  P({ key: 'camila', name: 'Camila Ficticia', age: 46, sex: 'FEMALE', goal: 'Recuperar movilidad de hombro.',
    pago: 'mensual', dias: [2], hora: '11:00', cuota: 50000, moneda: 'ARS', cobro: 'pendiente', nivel: 0.5 }),
  // ── Virtual en vivo ──
  P({ key: 'elena', name: 'Elena Modelo', age: 31, sex: 'FEMALE', goal: 'Entrenar cuatro veces por semana desde casa.',
    modalidad: 'virtual_sinc', dias: [0, 1, 3, 4], hora: '13:00', cuota: 200, cobro: 'aldia', nivel: 0.7 }),
  // ── Virtuales asincrónicos: entrenan por su cuenta con la rutina programada ──
  P({ key: 'tomas', name: 'Tomás Inventado', age: 36, sex: 'MALE', goal: 'Entrenar tres veces por semana viajando por trabajo.',
    modalidad: 'virtual_asinc', dias: [0, 2, 4], cuota: 60, cobro: 'aldia', nivel: 1.0,
    about: 'Viajo seguido: entreno en hoteles con lo que haya.' }),
  P({ key: 'paula', name: 'Paula Imaginaria', age: 27, sex: 'FEMALE', goal: 'Primer año de entrenamiento de fuerza.',
    modalidad: 'virtual_asinc', dias: [1, 3], cuota: 50, cobro: 'pronto', nivel: 0.6 }),
  P({ key: 'ramiro', name: 'Ramiro Supuesto', age: 44, sex: 'MALE', goal: 'Bajar el dolor lumbar y volver a jugar al tenis.',
    modalidad: 'virtual_asinc', dias: [0, 2, 4, 5], cuota: 70, cobro: 'vencido', nivel: 0.9 }),
  // ── Casos de borde ──
  P({ key: 'hugo', name: 'Hugo Pausado', age: 58, sex: 'MALE', goal: 'Retomar después de una pausa.',
    dias: [1, 3], hora: '16:00', cuota: 120, cobro: 'ninguno', nivel: 0.7, desde: 56, hasta: 38, estado: 'pausa',
    notes: 'Alumno ficticio en pausa: dejó de venir hace más de un mes.' }),
  P({ key: 'ines', name: 'Inés Nueva', age: 23, sex: 'FEMALE', goal: 'Empezar a entrenar: nunca hizo fuerza.',
    dias: [1, 4], hora: '17:00', cuota: 120, cobro: 'ninguno', nivel: 0.5, desde: 0, hasta: 1, estado: null,
    notes: 'Alumna ficticia recién llegada: todavía no tiene historia.' }),
];

// ── Ejercicios y rutinas ─────────────────────────────────────────────────────

export interface Ejercicio {
  name: string;
  capacity: 'fuerza' | 'movilidad' | 'estabilidad' | 'control_motor' | 'resistencia';
  pattern: string | null;
  laterality: 'bilateral' | 'unilateral';
  main: string[];
  secondary?: string[];
  tracking: 'dinamica' | 'isometrica' | 'movilidad';
  config: 'barra' | 'mancuerna' | 'dos_mancuernas' | 'kettlebell' | 'banda' | 'peso_corporal' | 'asistida' | null;
  /** Carga de referencia en kg (null = sin carga externa). */
  kg: number | null;
}

const E = (name: string, e: Omit<Ejercicio, 'name'>): Ejercicio => ({ name, ...e });

export const EJERCICIOS: Record<string, Ejercicio> = {
  goblet: E('Sentadilla goblet', { capacity: 'fuerza', pattern: 'dominante_rodilla', laterality: 'bilateral', main: ['cuadriceps'], secondary: ['gluteos'], tracking: 'dinamica', config: 'kettlebell', kg: 16 }),
  rumano: E('Peso muerto rumano', { capacity: 'fuerza', pattern: 'dominante_cadera', laterality: 'bilateral', main: ['isquiotibiales', 'gluteos'], secondary: ['lumbares'], tracking: 'dinamica', config: 'barra', kg: 40 }),
  estocada: E('Estocada atrás', { capacity: 'fuerza', pattern: 'dominante_rodilla', laterality: 'unilateral', main: ['cuadriceps', 'gluteos'], tracking: 'dinamica', config: 'dos_mancuernas', kg: 10 }),
  puente: E('Puente de glúteos', { capacity: 'fuerza', pattern: 'dominante_cadera', laterality: 'bilateral', main: ['gluteos'], secondary: ['isquiotibiales'], tracking: 'dinamica', config: 'peso_corporal', kg: null }),
  banca: E('Press de banca con mancuernas', { capacity: 'fuerza', pattern: 'empuje_horizontal', laterality: 'bilateral', main: ['pectorales'], secondary: ['triceps', 'deltoides'], tracking: 'dinamica', config: 'dos_mancuernas', kg: 14 }),
  remo: E('Remo con mancuerna', { capacity: 'fuerza', pattern: 'traccion_horizontal', laterality: 'unilateral', main: ['dorsales'], secondary: ['biceps', 'espalda_alta'], tracking: 'dinamica', config: 'mancuerna', kg: 16 }),
  militar: E('Press militar', { capacity: 'fuerza', pattern: 'empuje_vertical', laterality: 'bilateral', main: ['deltoides'], secondary: ['triceps'], tracking: 'dinamica', config: 'barra', kg: 25 }),
  dominada: E('Dominadas asistidas', { capacity: 'fuerza', pattern: 'traccion_vertical', laterality: 'bilateral', main: ['dorsales'], secondary: ['biceps'], tracking: 'dinamica', config: 'asistida', kg: null }),
  flexion: E('Flexiones de brazos', { capacity: 'fuerza', pattern: 'empuje_horizontal', laterality: 'bilateral', main: ['pectorales'], secondary: ['triceps'], tracking: 'dinamica', config: 'peso_corporal', kg: null }),
  plancha: E('Plancha frontal', { capacity: 'estabilidad', pattern: 'antirrotacion', laterality: 'bilateral', main: ['abdominales'], tracking: 'isometrica', config: 'peso_corporal', kg: null }),
  lateral: E('Plancha lateral', { capacity: 'estabilidad', pattern: 'antirrotacion', laterality: 'unilateral', main: ['oblicuos'], tracking: 'isometrica', config: 'peso_corporal', kg: null }),
  cadera: E('Movilidad de cadera', { capacity: 'movilidad', pattern: null, laterality: 'unilateral', main: ['flexores_cadera'], tracking: 'movilidad', config: null, kg: null }),
  toracica: E('Rotaciones torácicas', { capacity: 'movilidad', pattern: 'rotacion', laterality: 'unilateral', main: ['espalda_alta'], tracking: 'movilidad', config: null, kg: null }),
  banda: E('Aperturas con banda', { capacity: 'control_motor', pattern: 'traccion_horizontal', laterality: 'bilateral', main: ['espalda_alta'], secondary: ['deltoides'], tracking: 'dinamica', config: 'banda', kg: null }),
};

export interface Renglon { ej: keyof typeof EJERCICIOS; reps?: number; secs?: number; lado?: boolean }
export interface Bloque {
  kind: 'list' | 'circuit' | 'superset' | 'notes';
  title: string;
  rounds: number | null;
  warmup?: boolean;
  why?: string;
  items: Renglon[];
  /** Sólo en bloques de notas: el texto. */
  text?: string;
}
export interface Rutina { key: string; title: string; est_min: number; note: string | null; blocks: Bloque[] }

export const RUTINAS: Record<string, Rutina> = {
  inferior: {
    key: 'inferior', title: 'Fuerza A · Tren inferior', est_min: 55, note: 'Subí la carga sólo si las últimas dos repeticiones salen limpias.',
    blocks: [
      { kind: 'list', title: 'Entrada en calor', rounds: null, warmup: true, items: [{ ej: 'cadera', reps: 8, lado: true }, { ej: 'puente', reps: 12 }] },
      { kind: 'superset', title: 'Bloque principal', rounds: 3, why: 'Es la parte que más suma a tu objetivo: hacela descansada.',
        items: [{ ej: 'goblet', reps: 10 }, { ej: 'plancha', secs: 30 }] },
      { kind: 'list', title: 'Cadena posterior', rounds: 3, items: [{ ej: 'rumano', reps: 8 }, { ej: 'estocada', reps: 8, lado: true }] },
      { kind: 'notes', title: 'Vuelta a la calma', rounds: null, items: [], text: 'Caminar 5 minutos y respirar por la nariz.' },
    ],
  },
  superior: {
    key: 'superior', title: 'Fuerza B · Tren superior', est_min: 50, note: null,
    blocks: [
      { kind: 'list', title: 'Entrada en calor', rounds: null, warmup: true, items: [{ ej: 'toracica', reps: 8, lado: true }, { ej: 'banda', reps: 12 }] },
      { kind: 'superset', title: 'Empuje y tracción', rounds: 3, items: [{ ej: 'banca', reps: 10 }, { ej: 'remo', reps: 10, lado: true }] },
      { kind: 'list', title: 'Vertical', rounds: 3, items: [{ ej: 'militar', reps: 8 }, { ej: 'dominada', reps: 6 }] },
      { kind: 'circuit', title: 'Cierre', rounds: 2, items: [{ ej: 'flexion', reps: 10 }, { ej: 'lateral', secs: 20, lado: true }] },
    ],
  },
  casa: {
    key: 'casa', title: 'Cuerpo completo en casa', est_min: 40, note: 'Si no tenés mancuernas, usá una mochila con peso.',
    blocks: [
      { kind: 'list', title: 'Entrada en calor', rounds: null, warmup: true, items: [{ ej: 'cadera', reps: 8, lado: true }, { ej: 'toracica', reps: 8, lado: true }] },
      { kind: 'circuit', title: 'Circuito', rounds: 3, items: [{ ej: 'goblet', reps: 12 }, { ej: 'flexion', reps: 8 }, { ej: 'remo', reps: 10, lado: true }, { ej: 'plancha', secs: 30 }] },
      { kind: 'list', title: 'Accesorios', rounds: 2, items: [{ ej: 'puente', reps: 15 }, { ej: 'lateral', secs: 20, lado: true }] },
    ],
  },
  casa2: {
    key: 'casa2', title: 'Cuerpo completo en casa · Bloque 2', est_min: 45, note: null,
    blocks: [
      { kind: 'list', title: 'Entrada en calor', rounds: null, warmup: true, items: [{ ej: 'cadera', reps: 8, lado: true }, { ej: 'banda', reps: 12 }] },
      { kind: 'superset', title: 'Piernas', rounds: 3, items: [{ ej: 'estocada', reps: 10, lado: true }, { ej: 'rumano', reps: 10 }] },
      { kind: 'superset', title: 'Tronco y brazos', rounds: 3, items: [{ ej: 'flexion', reps: 10 }, { ej: 'remo', reps: 10, lado: true }] },
      { kind: 'list', title: 'Cierre', rounds: 2, items: [{ ej: 'plancha', secs: 40 }] },
    ],
  },
  movilidad: {
    key: 'movilidad', title: 'Movilidad del fin de semana', est_min: 20, note: 'Suave: es para soltar, no para cansarse.',
    blocks: [
      { kind: 'list', title: 'Recorrido', rounds: 2, items: [{ ej: 'cadera', reps: 10, lado: true }, { ej: 'toracica', reps: 10, lado: true }, { ej: 'puente', reps: 12 }] },
    ],
  },
};

// ── Evaluaciones ─────────────────────────────────────────────────────────────

/** Tareas estándar que se usan en las evaluaciones ficticias (los mismos ids que la app). */
export const TAREAS = [
  { test_id: 'std:flexiones', name: 'Flexiones de brazos', pillar: 'fuerza', unit: 'reps', base: 14 },
  { test_id: 'std:plancha', name: 'Plancha frontal', pillar: 'fuerza', unit: 's', base: 55 },
  { test_id: 'std:wall-sit', name: 'Wall sit', pillar: 'fuerza', unit: 's', base: 50 },
  { test_id: 'std:skater-squat', name: 'Skater squat', pillar: 'fuerza', unit: 'reps', sided: true, base: 6 },
  { test_id: 'std:disociacion', name: 'Disociación', pillar: 'movimiento', unit: null, levels: true, method: 'observacion', base: 2 },
] as const;

/** Quién tiene qué evaluación. `dias` = hace cuántos días se hizo. */
export const EVALUACIONES: Array<{ key: string; pasos: Array<{ mode: 'nueva' | 'reevaluar' | 'puntual'; dias: number; hasta: 'borrador' | 'confirmada' | 'publicada'; postergar?: boolean }> }> = [
  { key: 'lucia', pasos: [{ mode: 'nueva', dias: 56, hasta: 'publicada' }, { mode: 'reevaluar', dias: 7, hasta: 'publicada' }] },
  { key: 'martin', pasos: [{ mode: 'nueva', dias: 56, hasta: 'publicada' }, { mode: 'reevaluar', dias: 10, hasta: 'publicada' }] },
  { key: 'valentina', pasos: [{ mode: 'nueva', dias: 54, hasta: 'publicada' }, { mode: 'reevaluar', dias: 5, hasta: 'confirmada' }] },
  { key: 'tomas', pasos: [{ mode: 'nueva', dias: 50, hasta: 'publicada' }, { mode: 'reevaluar', dias: 8, hasta: 'publicada' }] },
  { key: 'diego', pasos: [{ mode: 'nueva', dias: 55, hasta: 'publicada' }, { mode: 'reevaluar', dias: 2, hasta: 'borrador' }] },
  { key: 'joaquin', pasos: [{ mode: 'nueva', dias: 49, hasta: 'confirmada' }] },
  { key: 'sofia', pasos: [{ mode: 'puntual', dias: 20, hasta: 'confirmada' }] },
  { key: 'hugo', pasos: [{ mode: 'nueva', dias: 56, hasta: 'confirmada', postergar: true }] },
  { key: 'ines', pasos: [{ mode: 'nueva', dias: 0, hasta: 'borrador' }] },
];

// ── Hábitos ──────────────────────────────────────────────────────────────────

export interface Habito {
  key: string;
  body: Record<string, unknown>;
  /** Qué proporción de los días que tocaba lo cumplió. */
  cumple: number;
  /** Valor que registra cuando lo cumple (hábitos con cantidad o duración). */
  valor?: number;
  luego?: 'paused';
}

export const HABITOS: Habito[] = [
  { key: 'lucia', cumple: 0.85, valor: 20, body: { name: 'Caminar 20 minutos', dimension: 'movimiento', kind: 'duration', target: 20, schedule: 'days', days: [0, 1, 2, 3, 4], purpose: 'Cortar las horas de silla.', cue: 'Después de almorzar', minimum: '5 minutos alrededor de la manzana' } },
  { key: 'lucia', cumple: 0.6, body: { name: 'Acostarme antes de las 23', dimension: 'sueno', kind: 'binary', schedule: 'days', days: [0, 1, 2, 3, 6], purpose: 'Llegar descansada a entrenar.' } },
  { key: 'valentina', cumple: 0.9, valor: 8, body: { name: 'Tomar agua', dimension: 'alimentacion', kind: 'quantity', target: 8, unit: 'vasos', schedule: 'days', days: [0, 1, 2, 3, 4, 5, 6] } },
  { key: 'valentina', cumple: 0.7, body: { name: 'Respirar 5 minutos', dimension: 'mental', kind: 'binary', schedule: 'weekly', quota: 3, days: [] } },
  { key: 'tomas', cumple: 0.75, body: { name: 'Estirar al levantarme', dimension: 'movimiento', kind: 'binary', schedule: 'days', days: [0, 1, 2, 3, 4] } },
  { key: 'tomas', cumple: 0.5, valor: 1, body: { name: 'Llamar a un amigo', dimension: 'vinculos', kind: 'frequency', target: 2, schedule: 'weekly', days: [] } },
  { key: 'paula', cumple: 0.8, valor: 15, body: { name: 'Leer 15 minutos', dimension: 'desarrollo', kind: 'duration', target: 15, schedule: 'days', days: [0, 1, 2, 3, 4, 5, 6] } },
  { key: 'paula', cumple: 0.4, luego: 'paused', body: { name: 'Sin pantallas en la cama', dimension: 'sueno', kind: 'binary', schedule: 'days', days: [0, 1, 2, 3, 4, 5, 6] } },
];

/** Hace cuántos días arrancaron los hábitos. */
export const HABITOS_DESDE = 35;

export const MENSAJES: Array<{ de: 'profe' | string; body: string; dias: number }> = [
  { de: 'profe', body: '¡Bienvenidos al entorno de pruebas! Todo lo que ven acá es ficticio.', dias: 20 },
  { de: 'lucia', body: 'Hoy llegué a 20 kg en la sentadilla goblet.', dias: 9 },
  { de: 'tomas', body: 'Entrenando desde un hotel: se puede.', dias: 4 },
  { de: 'profe', body: 'La semana que viene arranca la práctica colectiva de respiración. Los que quieran sumarse, anótense.', dias: 1 },
];
