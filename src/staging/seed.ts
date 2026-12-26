/**
 * Generador del escenario ficticio y su reinicio.
 *
 * Carga los datos llamando a la propia app (las mismas rutas que usan el profe y los
 * alumnos), así pasan por las mismas validaciones y efectos que en el uso real. Lo único
 * que se ajusta directo en la base son fechas que la app siempre guarda como «ahora»
 * (ver `ajustarFechas`).
 *
 * Reiniciar borra TODO y vuelve a cargar. Por eso antes de tocar nada se pasa por
 * `assertStagingDatabase`: sólo corre en staging/test y sólo sobre una base de pruebas.
 */
import { randomBytes } from 'crypto';
import { Pool } from 'pg';
import { issueStudentToken, issueToken } from '../api/auth';
import { localNow } from '../training/schedule';
import { DEFAULT_TEMPLATES } from '../wellness/model';
import { assertStagingDatabase, MARKER_TABLE, hasStudents, markStaging } from './guard';
import {
  Bloque, EJERCICIOS, EVALUACIONES, HABITOS, HABITOS_DESDE, MENSAJES, Persona, PERSONAS, Rutina, RUTINAS, TAREAS,
} from './scenario';

export const SCENARIO = 'autonom-demo-v1';
const HISTORIA_DIAS = 56;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;
type Call = (method: string, path: string, body?: unknown) => Promise<Json>;

// ── utilidades ───────────────────────────────────────────────────────────────

const client = (base: string, token: string): Call => async (method, path, body) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};

const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** 0 = lunes … 6 = domingo. */
const diaSemana = (date: string): number => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
const lunesDe = (date: string): string => addDays(date, -diaSemana(date));
const mesDe = (date: string, k = 0): string => {
  const d = new Date(`${date.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + k);
  return d.toISOString().slice(0, 7);
};
const menor = (a: string, b: string): string => (a < b ? a : b);

/** Azar repetible: el mismo texto da siempre el mismo número (0..1). Así cada reinicio carga lo mismo. */
function azar(texto: string): number {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h += 0x6d2b79f5;
  let t = Math.imul(h ^ (h >>> 15), 1 | h);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const entre = (texto: string, min: number, max: number): number => min + Math.floor(azar(texto) * (max - min + 1));

function claveAlumno(): string {
  const v = process.env.STAGING_STUDENT_PASSWORD?.trim();
  // Sin clave configurada, cada alumno recibe una al azar que nadie conoce: el profe de pruebas la cambia desde la ficha.
  return v && v.length >= 6 ? v : randomBytes(12).toString('base64url');
}

// ── rutinas ──────────────────────────────────────────────────────────────────

const dosis = (b: Bloque, it: Bloque['items'][number]): string =>
  `${it.secs != null ? `${it.secs} s` : String(it.reps ?? '')}${it.lado ? ' por lado' : ''}`.trim();

/** Arma la rutina con ids fijos (`b2i1`): los registros de series apuntan a esos ids. */
export function armarRutina(r: Rutina): Json {
  return {
    note: r.note,
    est_min: r.est_min,
    blocks: r.blocks.map((b, bi) => {
      const id = `b${bi + 1}`;
      const items = b.kind === 'notes'
        ? [{ id: `${id}i1`, name: b.text ?? b.title, dose: '' }]
        : b.items.map((it, ii) => ({ id: `${id}i${ii + 1}`, name: EJERCICIOS[it.ej]!.name, dose: dosis(b, it) }));
      // Superserie: los ejercicios van seguidos en una línea. El resto: un renglón (o estación) por ejercicio.
      const groups = b.kind === 'superset'
        ? [{ id: `${id}g1`, items }]
        : items.map((it, ii) => ({ id: `${id}g${ii + 1}`, items: [it] }));
      return { id, kind: b.kind, title: b.title, rounds: b.rounds, ...(b.warmup ? { warmup: true } : {}), ...(b.why ? { why: b.why } : {}), groups };
    }),
  };
}

/** Lo que hizo el alumno en esa rutina: series con sus cargas, que suben un poco cada semana. */
function registro(r: Rutina, p: Persona, date: string, semana: number, extra: { quien: 'profe' | 'alumno' }): Json {
  const executions: Json[] = [];
  r.blocks.forEach((b, bi) => {
    if (b.kind === 'notes' || b.warmup) return;
    b.items.forEach((it, ii) => {
      const e = EJERCICIOS[it.ej]!;
      const series = b.rounds ?? 1;
      const paso = e.kg != null && e.kg >= 20 ? 2.5 : 1;
      const carga = e.kg == null ? null : Math.max(2, Math.round((e.kg * p.nivel * (1 + 0.025 * semana)) / paso) * paso);
      const sets = Array.from({ length: series }, (_, n) => {
        const flojo = n === series - 1 && azar(`${p.key}${date}${it.ej}flojo`) < 0.25;
        return e.tracking === 'isometrica'
          ? { n: n + 1, secs: (it.secs ?? 30) - (flojo ? 5 : 0), rpe: entre(`${p.key}${date}${it.ej}${n}`, 6, 8) }
          : { n: n + 1, reps: (it.reps ?? 10) - (flojo ? 1 : 0), load: carga, rir: flojo ? 0 : entre(`${p.key}${date}${it.ej}${n}`, 1, 3) };
      });
      executions.push({ item_id: `b${bi + 1}i${ii + 1}`, tracking: e.tracking, load_config: e.config, sets });
    });
  });
  const dolor = p.key === 'diego' ? entre(`${p.key}${date}dolor`, 1, 4) : p.key === 'ramiro' ? entre(`${p.key}${date}dolor`, 0, 3) : 0;
  return {
    executions,
    response: {
      srpe: entre(`${p.key}${date}srpe`, 5, 8),
      duration_min: r.est_min + entre(`${p.key}${date}min`, -8, 10),
      status: azar(`${p.key}${date}estado`) < 0.1 ? 'parcial' : 'completa',
      fatigue: entre(`${p.key}${date}fat`, 2, 6),
      soreness: entre(`${p.key}${date}sor`, 1, 5),
      pain: dolor,
      pain_area: dolor > 0 ? (p.key === 'diego' ? 'Rodilla derecha' : 'Zona lumbar') : null,
      recovery: entre(`${p.key}${date}rec`, 5, 9),
      note: extra.quien === 'profe' && azar(`${p.key}${date}nota`) < 0.15 ? 'Buena técnica, subimos carga la próxima.' : null,
    },
  };
}

// ── reinicio ─────────────────────────────────────────────────────────────────

/** Borra todos los datos (no la estructura ni el registro de migraciones) de una base de pruebas. */
export async function vaciar(pool: Pool): Promise<string[]> {
  await assertStagingDatabase(pool);
  const tablas: string[] = (await pool.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('schema_migrations', $1) ORDER BY tablename`,
    [MARKER_TABLE],
  )).rows.map((r: { tablename: string }) => r.tablename);
  if (tablas.length) await pool.query(`TRUNCATE ${tablas.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
  // La biblioteca inicial de hábitos la carga la app una sola vez por arranque: se repone acá.
  for (const t of DEFAULT_TEMPLATES) {
    await pool.query(
      'INSERT INTO wellness_templates (id, dimension, name, data, version, archived) VALUES ($1, $2, $3, $4, $5, false) ON CONFLICT (id) DO NOTHING',
      [t.id, t.dimension, t.name, JSON.stringify(t), t.version],
    );
  }
  return tablas;
}

export interface Resumen {
  scenario: string;
  today: string;
  ms: number;
  counts: Record<string, number>;
}

let enCurso: Promise<Resumen> | null = null;

/** Deja la base como recién cargada. `baseUrl` es la dirección de esta misma app. */
export function resetAndSeed(pool: Pool, baseUrl: string): Promise<Resumen> {
  // Dos reinicios a la vez se pisarían: el segundo espera el resultado del primero.
  enCurso ??= cargar(pool, baseUrl).finally(() => { enCurso = null; });
  return enCurso;
}

/** Staging recién creado: carga el escenario sólo si la base no tiene alumnos. */
export async function seedIfEmpty(pool: Pool, baseUrl: string): Promise<Resumen | null> {
  if (await hasStudents(pool)) return null;
  const r = await resetAndSeed(pool, baseUrl);
  console.log(`[staging] escenario ficticio cargado en ${Math.round(r.ms / 1000)} s: ${r.counts.alumnos} alumnos, ${r.counts.sesiones} sesiones`);
  return r;
}

/** Las cuentas ficticias que existen (sin contraseñas). */
export async function scenarioAccounts(pool: Pool): Promise<Array<{ username: string; name: string; perfil: string }>> {
  if (!(await hasStudents(pool))) return [];
  const rows = (await pool.query('SELECT username, name FROM training_students ORDER BY name')).rows as Array<{ username: string; name: string }>;
  const perfil = new Map(PERSONAS.map((p) => [p.username, describir(p)]));
  return rows.map((r) => ({ username: r.username, name: r.name, perfil: perfil.get(r.username) ?? 'creada a mano después de cargar' }));
}

const describir = (p: Persona): string => {
  const mod = p.modalidad === 'presencial' ? 'presencial' : p.modalidad === 'virtual_sinc' ? 'virtual en vivo' : 'virtual asincrónico';
  const pago = p.modalidad === 'virtual_asinc' ? 'programación' : p.pago === 'mensual' ? 'cuota mensual' : 'paquete de clases';
  const cobro = { aldia: 'al día', pronto: 'por renovar', pendiente: 'pago pendiente', vencido: 'pago vencido', parcial: 'pagó una parte, resto vencido', ninguno: 'sin cobros abiertos' }[p.cobro];
  return `${mod} · ${p.dias.length} por semana · ${pago} · ${cobro}${p.estado === 'pausa' ? ' · en pausa' : ''}`;
};

// ── carga ────────────────────────────────────────────────────────────────────

interface Ctx {
  pool: Pool;
  base: string;
  today: string;
  profe: Call;
  id: Map<string, string>;
  alumno: (key: string) => Call;
  /** Días con marca de asistencia por alumno (ordenados): de ahí sale el saldo de cada paquete. */
  marcas: Map<string, string[]>;
}

async function cargar(pool: Pool, base: string): Promise<Resumen> {
  const t0 = Date.now();
  await assertStagingDatabase(pool);
  // La marca va antes de cargar: si algo falla a mitad de camino, la base sigue siendo «de pruebas» y se puede reiniciar.
  await markStaging(pool, SCENARIO);
  await vaciar(pool);

  const today = localNow().date;
  const tokens = new Map<string, Call>();
  const ctx: Ctx = {
    pool, base, today,
    profe: client(base, issueToken()),
    id: new Map(),
    alumno: (key) => {
      if (!tokens.has(key)) tokens.set(key, client(base, issueStudentToken(ctx.id.get(key)!)));
      return tokens.get(key)!;
    },
    marcas: new Map(),
  };

  await ctx.profe('PUT', '/api/social/coach', { name: 'Profe Demo' });
  await biblioteca(ctx);
  await alumnos(ctx);
  await historia(ctx);
  await proximas(ctx);
  await programaciones(ctx);
  await cobros(ctx);
  await evaluaciones(ctx);
  await habitos(ctx);
  await extras(ctx);
  await ajustarFechas(ctx);

  const counts: Record<string, number> = {};
  for (const [nombre, tabla] of Object.entries({
    alumnos: 'training_students', sesiones: 'training_sessions', asistencias: 'training_attendance', periodos: 'training_charges',
    pagos: 'training_payments', series: 'training_executions', rutinas_completadas: 'training_completions', programaciones: 'training_routine_plans',
    evaluaciones: 'eval_evaluations', habitos: 'wellness_habits', registros_habitos: 'wellness_logs', mensajes: 'training_messages',
  })) counts[nombre] = Number((await pool.query(`SELECT count(*)::int AS n FROM ${tabla}`)).rows[0].n);
  return { scenario: SCENARIO, today, ms: Date.now() - t0, counts };
}

async function biblioteca(ctx: Ctx): Promise<void> {
  for (const e of Object.values(EJERCICIOS)) {
    await ctx.profe('POST', '/api/training/exercises', {
      name: e.name, capacity: e.capacity, pattern: e.pattern, laterality: e.laterality,
      muscles: { main: e.main, secondary: e.secondary ?? [] },
    });
  }
}

const facturacion = (p: Persona, mas: Record<string, unknown> = {}): Json => ({
  estado: p.estado,
  modalidad: p.modalidad,
  pago_modo: p.pago,
  clases_sem: p.dias.length,
  ciclo_sem: 4,
  cuota: p.cuota,
  moneda: p.moneda,
  enfoque: p.goal.slice(0, 200),
  rehab: p.key === 'diego' || p.key === 'camila',
  ...mas,
});

async function alumnos(ctx: Ctx): Promise<void> {
  for (const p of PERSONAS) {
    const { student } = await ctx.profe('POST', '/api/training/students', {
      name: p.name, username: p.username, password: claveAlumno(), age: p.age, sex: p.sex, goal: p.goal, notes: p.notes,
    });
    ctx.id.set(p.key, student.id);
    await ctx.profe('PATCH', `/api/training/students/${student.id}`, {
      // La agenda de la app numera 0 = domingo; el escenario, 0 = lunes.
      schedule: p.modalidad === 'virtual_asinc' ? { weekly: [], once: [], skip: [] }
        : { weekly: p.dias.map((d) => ({ weekday: (d + 1) % 7, time: p.hora })), once: [], skip: [] },
      billing: facturacion(p),
      process: [
        { id: 'f1', title: 'Base', description: 'Aprender los movimientos y sostener la frecuencia.', status: p.key === 'ines' ? 'current' : 'done' },
        { id: 'f2', title: 'Desarrollo', description: 'Subir cargas de a poco.', status: p.key === 'ines' ? 'next' : 'current' },
        { id: 'f3', title: 'Autonomía', description: 'Entrenar por su cuenta con criterio.', status: 'next' },
      ],
    });
    if (p.about) await ctx.alumno(p.key)('PATCH', '/api/me', { about: p.about });
  }
}

const conClase = (p: Persona): boolean => p.modalidad !== 'virtual_asinc';

/** Ocho semanas de clases: sesión realizada, series, respuesta y asistencia. */
async function historia(ctx: Ctx): Promise<void> {
  const clases = new Map<string, number>();
  const mesActual = mesDe(ctx.today);
  for (let k = HISTORIA_DIAS; k >= 1; k--) {
    const date = addDays(ctx.today, -k);
    const dia = diaSemana(date);
    const semana = Math.floor((HISTORIA_DIAS - k) / 7);
    const hoyClase = PERSONAS.filter((p) => conClase(p) && k <= p.desde && k >= p.hasta && (p.dias as number[]).includes(dia));
    if (!hoyClase.length) continue;
    const marca = new Map<string, 'p' | 'a' | 'e'>();
    for (const p of hoyClase) {
      const r = azar(`${p.key}${date}asistencia`);
      let m: 'p' | 'a' | 'e' = r < 0.1 ? 'a' : r < 0.13 ? 'e' : 'p';
      // Camila estuvo de viaje al principio del mes y volvió esta semana: así su cuota del mes queda pendiente, no vencida.
      if (p.key === 'camila') m = k <= 7 ? 'p' : mesDe(date) === mesActual ? 'a' : m;
      marca.set(p.key, m);
      ctx.marcas.set(p.key, [...(ctx.marcas.get(p.key) ?? []), date]);
    }
    // Los del mismo grupo comparten la sesión; cada uno registra sus cargas.
    const grupos = new Map<string, Persona[]>();
    for (const p of hoyClase) {
      if (marca.get(p.key) !== 'p') continue;
      const g = p.grupo ?? p.key;
      grupos.set(g, [...(grupos.get(g) ?? []), p]);
    }
    await Promise.all([...grupos.entries()].map(async ([g, gente]) => {
      const n = clases.get(g) ?? 0;
      clases.set(g, n + 1);
      const rutina = RUTINAS[n % 2 === 0 ? 'inferior' : 'superior']!;
      const { session } = await ctx.profe('POST', '/api/training/sessions/routine', {
        date, title: rutina.title, status: 'done', participant_ids: gente.map((p) => ctx.id.get(p.key)), routine: armarRutina(rutina),
      });
      for (const p of gente) {
        const r = await ctx.profe('PUT', `/api/training/sessions/${session.id}/record/${ctx.id.get(p.key)}`, registro(rutina, p, date, semana, { quien: 'profe' }));
        if (r.skipped?.length) throw new Error(`Registro con ejercicios desconocidos (${rutina.key}): ${JSON.stringify(r.skipped)}`);
      }
    }));
    for (const m of ['p', 'a', 'e'] as const) {
      const ids = hoyClase.filter((p) => marca.get(p.key) === m).map((p) => ctx.id.get(p.key));
      if (ids.length) await ctx.profe('PUT', '/api/training/attendance', { student_ids: ids, day: date, mark: m });
    }
  }
}

/** Las clases de hoy y de los próximos seis días, ya con su rutina planificada. */
async function proximas(ctx: Ctx): Promise<void> {
  const turno = new Map<string, number>();
  for (let k = 0; k <= 6; k++) {
    const date = addDays(ctx.today, k);
    const grupos = new Map<string, Persona[]>();
    for (const p of PERSONAS) {
      if (!conClase(p) || p.estado === 'pausa' || !(p.dias as number[]).includes(diaSemana(date))) continue;
      const g = p.grupo ?? p.key;
      grupos.set(g, [...(grupos.get(g) ?? []), p]);
    }
    for (const [g, gente] of grupos) {
      const n = turno.get(g) ?? 0;
      turno.set(g, n + 1);
      const rutina = RUTINAS[n % 2 === 0 ? 'inferior' : 'superior']!;
      await ctx.profe('POST', '/api/training/sessions/routine', {
        date, title: rutina.title, status: 'planned', participant_ids: gente.map((p) => ctx.id.get(p.key)), routine: armarRutina(rutina),
      });
    }
  }
}

/** Rutinas asignadas por día de la semana (calendario del alumno) y lo que cada uno ya hizo por su cuenta. */
async function programaciones(ctx: Ctx): Promise<void> {
  const asinc = PERSONAS.filter((p) => p.modalidad === 'virtual_asinc');
  const corte = addDays(ctx.today, -28);
  for (const p of asinc) {
    const id = ctx.id.get(p.key)!;
    await ctx.profe('POST', '/api/training/plans', {
      student_ids: [id], title: RUTINAS.casa!.title, weekdays: p.dias, start_on: addDays(ctx.today, -HISTORIA_DIAS), end_on: addDays(corte, -1),
      routine: armarRutina(RUTINAS.casa!),
    });
    await ctx.profe('POST', '/api/training/plans', {
      student_ids: [id], title: RUTINAS.casa2!.title, weekdays: p.dias, start_on: corte, end_on: null, routine: armarRutina(RUTINAS.casa2!),
    });
  }
  // Una alumna presencial que además tiene una rutina para hacer sola los sábados.
  await ctx.profe('POST', '/api/training/plans', {
    student_ids: [ctx.id.get('valentina')], title: RUTINAS.movilidad!.title, weekdays: [5], start_on: addDays(ctx.today, -21), end_on: null,
    routine: armarRutina(RUTINAS.movilidad!),
  });

  const cumple: Record<string, number> = { tomas: 0.9, paula: 0.75, ramiro: 0.6, valentina: 0.7 };
  const pendientes: Array<{ p: Persona; s: { id: string; date: string; title: string } }> = [];
  for (const p of [...asinc, PERSONAS.find((x) => x.key === 'valentina')!]) {
    const rows = (await ctx.pool.query(
      `SELECT s.id, to_char(s.session_date, 'YYYY-MM-DD') AS date, s.title FROM training_sessions s
         JOIN training_session_participants sp ON sp.session_id = s.id
        WHERE sp.student_id = $1 AND s.session_date < $2::date AND s.title = ANY($3) ORDER BY s.session_date`,
      [ctx.id.get(p.key), ctx.today, [RUTINAS.casa!.title, RUTINAS.casa2!.title, RUTINAS.movilidad!.title]],
    )).rows as Array<{ id: string; date: string; title: string }>;
    for (const s of rows) if (azar(`${p.key}${s.date}hizo`) < cumple[p.key]!) pendientes.push({ p, s });
  }
  pendientes.sort((a, b) => a.s.date.localeCompare(b.s.date));
  // Las dos últimas quedan como aviso sin revisar para el profe; el resto ya las vio.
  const viejas = pendientes.slice(0, -2);
  const nuevas = pendientes.slice(-2);
  for (const x of viejas) await completar(ctx, x.p, x.s);
  await ctx.profe('POST', '/api/training/activity/seen', {});
  for (const x of nuevas) await completar(ctx, x.p, x.s);
  // Una devolución del profe ya enviada (la del alumno más constante).
  const ultima = [...viejas].reverse().find((x) => x.p.key === 'tomas');
  if (ultima) {
    await ctx.profe('PUT', `/api/training/sessions/${ultima.s.id}/feedback/${ctx.id.get('tomas')}`, {
      text: 'Muy buena semana. En las estocadas bajá un poco más lento; el resto, impecable.',
    });
  }
}

async function completar(ctx: Ctx, p: Persona, s: { id: string; date: string; title: string }): Promise<void> {
  const rutina = Object.values(RUTINAS).find((r) => r.title === s.title)!;
  const semana = Math.max(0, Math.floor((HISTORIA_DIAS + Math.round((Date.parse(s.date) - Date.parse(ctx.today)) / 86400000)) / 7));
  const yo = ctx.alumno(p.key);
  const reg = registro(rutina, p, s.date, semana, { quien: 'alumno' });
  const r = await yo('PUT', `/api/me/sessions/${s.id}/record`, reg);
  if (r.skipped?.length) throw new Error(`Registro con ejercicios desconocidos (${rutina.key}): ${JSON.stringify(r.skipped)}`);
  const primero = reg.executions[0]?.item_id as string | undefined;
  const conNota = primero && azar(`${p.key}${s.date}nota`) < 0.3;
  await yo('POST', `/api/me/sessions/${s.id}/complete`, {
    checks: reg.executions.map((e: Json) => e.item_id),
    notes: conNota ? { [primero]: 'La última serie me costó: la próxima mantengo la carga.' } : {},
    feeling: entre(`${p.key}${s.date}feel`, 3, 5),
    srpe: reg.response.srpe,
    comment: azar(`${p.key}${s.date}coment`) < 0.25 ? 'La hice a la mañana, antes de trabajar.' : null,
  });
}

async function cobros(ctx: Ctx): Promise<void> {
  const periodo = async (p: Persona, kind: 'paquete' | 'mes' | 'programacion', starts_on: string, pagado: number, sessions?: number): Promise<void> => {
    const student_id = ctx.id.get(p.key)!;
    const { charge } = await ctx.profe('POST', '/api/training/charges', { student_id, kind, starts_on, amount: p.cuota, ...(sessions ? { sessions } : {}) });
    if (pagado > 0) {
      await ctx.profe('POST', '/api/training/payments', {
        student_id, charge_id: charge.id, paid_on: menor(addDays(starts_on, kind === 'mes' ? 3 : 0), ctx.today), amount: Math.round(p.cuota * pagado),
      });
    }
  };
  const mes = mesDe(ctx.today);
  for (const p of PERSONAS) {
    const id = ctx.id.get(p.key)!;
    if (p.modalidad === 'virtual_asinc') {
      // Programación cada 28 días. Lo que cambia es hace cuánto fue la última.
      const ultima = { aldia: 10, pronto: 24, vencido: 35 }[p.cobro as 'aldia' | 'pronto' | 'vencido'];
      for (const dias of [ultima + 56, ultima + 28, ultima]) await periodo(p, 'programacion', addDays(ctx.today, -dias), 1);
      await ctx.profe('PATCH', `/api/training/students/${id}`, { billing: facturacion(p, { prog_enviada: addDays(ctx.today, -ultima) }) });
    } else if (p.pago === 'mensual') {
      // Valentina tiene todo pago; a Joaquín le falta el mes pasado; a Camila, el de este mes.
      await periodo(p, 'mes', `${mesDe(mes, -2)}-01`, 1);
      await periodo(p, 'mes', `${mesDe(mes, -1)}-01`, p.cobro === 'vencido' ? 0 : 1);
      if (p.cobro !== 'vencido') await periodo(p, 'mes', `${mes}-01`, p.cobro === 'pendiente' ? 0 : 1);
    } else {
      const marcas = ctx.marcas.get(p.key) ?? [];
      if (!marcas.length) continue;
      const paquete = p.dias.length * 4;
      // Cuántas clases lleva usadas del paquete actual: de eso depende lo que muestra la app.
      const usadas = Math.min(marcas.length, { aldia: 3, pronto: paquete - 1, pendiente: 1, parcial: 4, vencido: 4, ninguno: marcas.length }[p.cobro]);
      const actual = marcas.length - usadas;
      const pagado = { aldia: 1, pronto: 1, pendiente: 0, parcial: 0.5, vencido: 0, ninguno: 1 }[p.cobro];
      // Paquetes anteriores, todos pagos.
      const inicios: number[] = [];
      for (let i = actual - paquete; i >= 0; i -= paquete) inicios.unshift(i);
      if (actual > 0 && (inicios[0] ?? actual) > 0) inicios.unshift(0);
      for (const i of inicios) await periodo(p, 'paquete', marcas[i]!, 1, paquete);
      await periodo(p, 'paquete', marcas[actual]!, pagado, paquete);
      await ctx.profe('PATCH', `/api/training/students/${id}`, { billing: facturacion(p, { cuenta_desde: marcas[actual], saldo_inicial: 0 }) });
    }
  }
}

async function evaluaciones(ctx: Ctx): Promise<void> {
  for (const plan of EVALUACIONES) {
    const p = PERSONAS.find((x) => x.key === plan.key)!;
    const id = ctx.id.get(p.key)!;
    let vuelta = 0;
    for (const paso of plan.pasos) {
      const date = addDays(ctx.today, -paso.dias);
      const { evaluation } = await ctx.profe('POST', `/api/training/evals/students/${id}`, { mode: paso.mode, date });
      const mejora = 1 + 0.18 * vuelta;
      const medir = (t: Json, def: (typeof TAREAS)[number]): Json => {
        const v = Math.max(1, Math.round(def.base * (0.6 + p.nivel * 0.5) * mejora));
        const { status: _status, ...resto } = t;
        if ('levels' in def && def.levels) return { ...resto, level: Math.min(4, def.base + vuelta), note: vuelta ? 'Ya lo resuelve sin indicaciones.' : 'Necesita indicaciones.', share: true, executed_on: date };
        if ('sided' in def && def.sided) return { ...resto, left: v, right: v + entre(`${p.key}${def.test_id}lado`, 0, 2), share: true, executed_on: date };
        return { ...resto, value: v, share: true, executed_on: date };
      };
      const nuevas = (cuales: ReadonlyArray<(typeof TAREAS)[number]>): Json[] => cuales.map((def, i) => medir({
        id: `t${i + 1}`, test_id: def.test_id, name: def.name, pillar: def.pillar, unit: def.unit,
        sided: 'sided' in def ? def.sided : false, levels: 'levels' in def ? def.levels : false, method: 'method' in def ? def.method : 'estandarizada',
      }, def));
      const salud = paso.postergar
        ? { parq_positive: true, chest_pain: false, decision: 'postergar', reason: 'Derivado a control médico antes de empezar.' }
        : { parq_positive: false, chest_pain: false, pain: p.key === 'diego' ? 3 : 0, decision: 'continuar', restrictions: p.key === 'diego' ? 'Evitar impacto en la rodilla derecha.' : '' };
      const objetivo = { activity: p.goal.slice(0, 200), difficulty: 'Le cuesta sostener la constancia.', start: 'Arranca desde lo básico.', frequency: `${p.dias.length} veces por semana` };
      const decision = { focus: 'Fuerza general', reason: 'Es la base de su objetivo.', criterion: 'Mejorar las marcas de la evaluación en la próxima.', review_on: addDays(date, 56), accompany: 'Movilidad', maintain: 'Acondicionamiento' };

      if (paso.postergar) {
        await ctx.profe('PATCH', `/api/training/evals/${evaluation.id}`, { goal: objetivo, health: salud });
      } else if (paso.mode === 'puntual') {
        await ctx.profe('PATCH', `/api/training/evals/${evaluation.id}`, { tasks: nuevas(TAREAS.slice(1, 3)) });
      } else if (paso.mode === 'nueva') {
        const body: Json = { goal: objetivo };
        if (paso.hasta !== 'borrador') Object.assign(body, { health: salud, question: '¿Por dónde conviene empezar?', tasks: nuevas(TAREAS), decision });
        await ctx.profe('PATCH', `/api/training/evals/${evaluation.id}`, body);
      } else {
        // Reevaluación: la app trae las tareas de la anterior, vacías. Un borrador queda a medio medir.
        const todas = evaluation.tasks as Json[];
        const tasks = todas.map((t, i) => {
          const def = TAREAS.find((d) => d.test_id === t.test_id);
          return def && (paso.hasta !== 'borrador' || i < 2) ? medir(t, def) : t;
        });
        await ctx.profe('PATCH', `/api/training/evals/${evaluation.id}`, { health: salud, tasks, decision });
      }
      if (paso.hasta !== 'borrador') await ctx.profe('POST', `/api/training/evals/${evaluation.id}/confirm`);
      if (paso.hasta === 'publicada') await ctx.profe('POST', `/api/training/evals/${evaluation.id}/publish`);
      vuelta++;
    }
  }
}

async function habitos(ctx: Ctx): Promise<void> {
  const desde = addDays(ctx.today, -HABITOS_DESDE);
  const dims = ['sueno', 'alimentacion', 'movimiento', 'mental', 'estilo', 'desarrollo', 'vinculos'];
  const porAlumno = new Map<string, string[]>();
  for (const key of [...new Set(HABITOS.map((h) => h.key))]) {
    await ctx.alumno(key)('PUT', '/api/me/wellness/assessment', {
      answers: Object.fromEntries(dims.map((d) => [d, { satisfaction: entre(`${key}${d}sat`, 2, 4), importance: entre(`${key}${d}imp`, 3, 5) }])),
      priorities: [dims[entre(`${key}prio`, 0, 3)], 'movimiento'].filter((v, i, a) => a.indexOf(v) === i),
      change_first: 'Ordenar los horarios de la semana.', obstacles: 'Poco tiempo entre el trabajo y la casa.', time_available: '20 minutos por día',
      shared: true, complete: true,
    });
  }
  for (const h of HABITOS) {
    const yo = ctx.alumno(h.key);
    const estado = await yo('POST', '/api/me/wellness/habits', { ...h.body, shared: true });
    const habito = (estado.habits as Json[]).find((x) => x.name === h.body.name);
    if (!habito) throw new Error(`No se creó el hábito ${String(h.body.name)}`);
    porAlumno.set(h.key, [...(porAlumno.get(h.key) ?? []), habito.id]);
    // La app siempre arranca un hábito «hoy»: para que tenga historia se corre el inicio hacia atrás.
    await ctx.pool.query(
      `UPDATE wellness_habits SET start_on = $2::date, versions = jsonb_set(versions, '{0,from}', to_jsonb($2::text)) WHERE id = $1`,
      [habito.id, desde],
    );
    const semanal = h.body.schedule === 'weekly';
    const porSemana = semanal ? Number(h.body.quota ?? h.body.target ?? 1) : 0;
    for (let k = HABITOS_DESDE; k >= 1; k--) {
      const date = addDays(ctx.today, -k);
      const toca = semanal ? azar(`${h.key}${h.body.name}${date}toca`) < (porSemana / 7) * 1.4 : (h.body.days as number[]).includes(diaSemana(date));
      if (!toca) continue;
      const r = azar(`${h.key}${h.body.name}${date}`);
      const binario = h.body.kind === 'binary';
      let body: Json | null = null;
      if (r < h.cumple) body = binario ? { state: 'done' } : { value: h.valor };
      else if (!semanal && r < h.cumple + 0.12) body = binario ? { minimum: true } : { value: Math.max(1, Math.floor((h.valor ?? 2) / 2)) };
      else if (!semanal && r < h.cumple + 0.22) body = { state: 'missed' };
      if (body) await yo('PUT', `/api/me/wellness/habits/${habito.id}/logs/${date}`, body);
    }
    if (h.luego) await yo('POST', `/api/me/wellness/habits/${habito.id}/status`, { status: h.luego });
  }
  // Reflexiones de las últimas tres semanas cerradas.
  const lunes = lunesDe(ctx.today);
  for (const [key, ids] of porAlumno) {
    for (const atras of [3, 2, 1]) {
      await ctx.alumno(key)('PUT', `/api/me/wellness/reflections/${addDays(lunes, -7 * atras)}`, {
        helped: 'Dejar todo preparado la noche anterior.',
        barriers: atras === 2 ? ['tiempo', 'olvido'] : ['tiempo'],
        habits: Object.fromEntries(ids.map((id) => [id, { difficulty: entre(`${key}${id}${atras}d`, 1, 4), utility: entre(`${key}${id}${atras}u`, 3, 5) }])),
        next: 'Sostener lo que ya sale y no sumar nada nuevo.',
        share: true,
      });
    }
  }
  // Devoluciones del profe sobre la semana pasada: una con propuesta para responder, una simple, una sin enviar.
  const semana = addDays(lunes, -7);
  const training = '/api/training/wellness';
  await ctx.profe('PUT', `${training}/students/${ctx.id.get('lucia')}/reviews/${semana}`, {
    observation: 'Muy constante con las caminatas.', question: '¿Te animás a sumar cinco minutos?',
    proposal: { text: 'Subir la caminata a 25 minutos.', habit_id: porAlumno.get('lucia')![0], change: { target: 25 } }, send: true,
  });
  await ctx.profe('PUT', `${training}/students/${ctx.id.get('valentina')}/reviews/${semana}`, { observation: 'Excelente con el agua. Seguí así.', send: true });
  await ctx.profe('PUT', `${training}/students/${ctx.id.get('tomas')}/reviews/${semana}`, { observation: 'Borrador: revisar las semanas de viaje.', send: false });
  // Un hábito propuesto por el profe, todavía sin aceptar.
  await ctx.profe('POST', `${training}/students/${ctx.id.get('martin')}/habits`, {
    name: 'Colgarse de la barra 30 segundos', dimension: 'movimiento', kind: 'binary', schedule: 'days', days: [0, 2, 4], purpose: 'Sumar agarre para las dominadas.',
  });
  // Una práctica colectiva publicada que empieza en unos días, con tres anotados.
  const nombre = 'Respirar antes de dormir';
  await ctx.profe('POST', `${training}/challenges`, {
    name: nombre, dimension: 'sueno', kind: 'duration', target: 5, schedule: 'days', days: [0, 1, 2, 3, 4, 5, 6],
    purpose: 'Bajar un cambio antes de acostarse.', description: 'Cinco minutos de respiración lenta, todas las noches, durante tres semanas.',
    instructions: 'Inhalar en 4, exhalar en 6. Sentado o acostado.', start_on: addDays(ctx.today, 3), duration: 21,
  });
  const practica = ((await ctx.profe('GET', `${training}/challenges`)).challenges as Json[]).find((c) => c.name === nombre);
  if (!practica) throw new Error('No se creó la práctica colectiva');
  await ctx.profe('POST', `${training}/challenges/${practica.id}/publish`);
  for (const key of ['lucia', 'valentina', 'tomas']) await ctx.alumno(key)('POST', `/api/me/wellness/challenges/${practica.id}/enroll`, { show_name: true });
  await ctx.profe('POST', `${training}/challenges/${practica.id}/messages`, { text: 'Arrancamos en tres días. Elijan un horario fijo.' });
}

async function extras(ctx: Ctx): Promise<void> {
  // Calidad de movimiento.
  for (const [key, ej] of [['lucia', 'goblet'], ['martin', 'dominada'], ['diego', 'estocada']] as const) {
    for (const dias of [40, 22, 6]) {
      await ctx.profe('POST', `/api/training/students/${ctx.id.get(key)}/quality`, {
        exercise_name: EJERCICIOS[ej]!.name, day: addDays(ctx.today, -dias), score: dias > 30 ? 2 : dias > 10 ? 3 : 4,
        aspects: dias > 30 ? ['control'] : ['control', 'rom'], note: dias > 30 ? 'Pierde la postura al final.' : null,
      });
    }
  }
  // Informe del primer ciclo.
  for (const key of ['lucia', 'valentina']) {
    await ctx.profe('POST', `/api/training/students/${ctx.id.get(key)}/reports`, {
      start: addDays(ctx.today, -HISTORIA_DIAS + 3), message: 'Primer ciclo completo: buena constancia y cargas en alza.', next_goal: 'Sostener la frecuencia y subir la carga de piernas.',
    });
  }
  for (const m of MENSAJES) await (m.de === 'profe' ? ctx.profe : ctx.alumno(m.de))('POST', '/api/social/community', { body: m.body });
}

/**
 * La app guarda «ahora» en estas fechas y no deja elegirlas. Para que el escenario tenga
 * historia creíble se corren hacia atrás, sólo acá y sólo en una base de pruebas.
 */
async function ajustarFechas(ctx: Ctx): Promise<void> {
  const tz = process.env.HTC_TZ ?? 'America/Argentina/Buenos_Aires';
  const q = (sql: string, params: unknown[] = []) => ctx.pool.query(sql, params);
  // Cada rutina hecha por el alumno, a la tarde del día que le tocaba.
  await q(
    `UPDATE training_completions c SET completed_at = ((s.session_date + time '19:10') AT TIME ZONE $1), updated_at = ((s.session_date + time '19:10') AT TIME ZONE $1)
       FROM training_sessions s WHERE s.id = c.session_id AND c.completed_at IS NOT NULL`, [tz],
  );
  await q(`UPDATE training_completions SET coach_seen_at = completed_at + interval '2 hours' WHERE coach_seen_at IS NOT NULL`);
  await q(`UPDATE training_completions SET coach_feedback_at = completed_at + interval '3 hours' WHERE coach_feedback_at IS NOT NULL`);
  // Los alumnos entrenan hace meses; la recién llegada, desde antes de ayer.
  await q(`UPDATE training_students SET created_at = now() - CASE WHEN username = 'demo.ines' THEN interval '2 days' ELSE interval '120 days' END`);
  // Acceso: todos entran hace meses y ya vieron la bienvenida; la recién llegada todavía no entró nunca.
  await q(
    `INSERT INTO training_student_access (student_id, activated_at, welcomed_at, last_login_at)
     SELECT id, now() - interval '119 days', now() - interval '119 days', now() - interval '1 day' FROM training_students WHERE username <> 'demo.ines'
     ON CONFLICT (student_id) DO UPDATE SET activated_at = EXCLUDED.activated_at, welcomed_at = EXCLUDED.welcomed_at, last_login_at = EXCLUDED.last_login_at`,
  );
  await q(`UPDATE training_payments SET created_at = ((paid_on + time '10:00') AT TIME ZONE $1)`, [tz]);
  for (const m of MENSAJES) await q(`UPDATE training_messages SET created_at = now() - ($2 || ' days')::interval WHERE body = $1`, [m.body, String(m.dias)]);
}
