/**
 * Evaluaciones.
 *   /api/training/evals/*  → el profe: biblioteca, evaluaciones de cada alumno y su perfil
 *   /api/me/evals          → el alumno: sólo los resúmenes publicados
 *
 * La privacidad se resuelve acá: el alumno recibe `studentCycle`, que no lleva
 * salud, notas, motivos ni nada sin publicar.
 */
import { randomUUID } from 'crypto';
import { Request, Response, Router } from 'express';
import { ZodError } from 'zod';
import { authMiddleware } from './auth';
import { studentGuard } from '../access/service';
import { TrainingRepository } from '../training/repository';
import { localNow } from '../training/schedule';
import { CompiledV3 } from '../v3/canonical';
import { runHealthGates } from '../v3/health-gates';
import {
  AuditEntry, buildProfile, confirmProblems, CreateInput, emptyDecision, emptyGoal, emptyHealth, emptySummary, EvalPatch, EvalTask, EvalTest,
  Evaluation, Health, HealthCheck, LEVELS, METHODS, normalizeTask, PILLARS, postponed, PRIORITIES, publishProblems, similarTests, STANDARDS,
  studentAdvances, studentCycle, suggestSummary, TaskInput, TestInput, toRow, UNITS,
} from '../evals/model';
import { EvalRepository } from '../evals/repository';

const fail = (res: Response, status: number, error: string, message: string, extra: Record<string, unknown> = {}): void => {
  res.status(status).json({ error, message, ...extra });
};
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response): void => {
    fn(req, res).catch((err: unknown) => {
      if (err instanceof ZodError) { fail(res, 400, 'INVALID_INPUT', err.issues.map((i) => i.message).join('; ')); return; }
      console.error('[evals]', err);
      fail(res, 500, 'SYSTEM_ERROR', err instanceof Error ? err.message : 'unknown');
    });
  };
}

const GATE_ES: Record<string, string> = {
  PAR_Q_PLUS: 'Respondió «sí» en el cuestionario de salud',
  BP_SBP: 'Presión sistólica de 180 o más',
  BP_DBP: 'Presión diastólica de 110 o más',
  CHEST_PAIN: 'Dolor de pecho',
  PAIN_6: 'Dolor actual de 6 sobre 10 o más',
  PAIN_MONITOR: 'Dolor actual de 4 a 5 sobre 10: seguir de cerca',
};

/** El filtro de seguridad de siempre (health gates): acá sólo se consulta, no se redefine. */
export function checkHealth(compiled: CompiledV3 | null, h: Health): HealthCheck | null {
  if (!compiled) return null;
  const r = runHealthGates(compiled, {
    ...(h.parq_positive != null ? { parq_positive: h.parq_positive } : {}),
    ...(h.chest_pain != null ? { chest_pain: h.chest_pain } : {}),
    ...(h.systolic_bp != null ? { systolic_bp: h.systolic_bp } : {}),
    ...(h.diastolic_bp != null ? { diastolic_bp: h.diastolic_bp } : {}),
    ...(h.pain != null ? { current_pain_level: h.pain } : {}),
    red_flags: h.red_flags.filter((id) => compiled.redFlagById.has(id)),
    red_flag_weeks_since: h.weeks_since,
  });
  return {
    status: r.status,
    stops: r.triggered_stop_gates.map((g) => GATE_ES[g.gate_id] ?? g.name),
    flags: r.alert_flags.map((f) => GATE_ES[f.flag_id] ?? f.name),
  };
}

function healthCatalog(compiled: CompiledV3 | null) {
  if (!compiled) return { available: false, red_flags: [] };
  // Las contrapartes «crónicas» se eligen solas según las semanas: no se ofrecen sueltas.
  const derived = new Set(compiled.raw.redFlags.map((f) => f.conditional?.outside_window_flag_id).filter(Boolean));
  return {
    available: true,
    red_flags: compiled.raw.redFlags.filter((f) => !derived.has(f.id)).map((f) => ({
      id: f.id, label: f.label.es, severity: f.severity, window_weeks: f.conditional?.window_weeks ?? null,
    })),
  };
}

const audit = (action: AuditEntry['action'], detail: string | null = null): AuditEntry => ({ at: new Date().toISOString(), action, detail });
const snapshot = (e: Evaluation) => JSON.parse(JSON.stringify({
  date: e.date, goal: e.goal, health: e.health, question: e.question, tasks: e.tasks, decision: e.decision, summary: e.summary,
})) as Evaluation['versions'][number]['data'];
const BLOCK_ES: Record<string, string> = { date: 'fecha', goal: 'objetivo', health: 'salud', question: 'pregunta', tasks: 'tareas', decision: 'decisión', summary: 'resumen' };

export function createCoachEvalRouter(repo: TrainingRepository, evals: EvalRepository, compiled: CompiledV3 | null): Router {
  const router = Router();
  router.use(authMiddleware);

  const allTests = async (): Promise<EvalTest[]> => [...STANDARDS, ...(await evals.listTests())];
  const studentOr404 = async (id: string, res: Response) => {
    const s = await repo.getStudent(id);
    if (!s) fail(res, 404, 'NOT_FOUND', 'Alumno inexistente.');
    return s;
  };
  const evalOr404 = async (id: string, res: Response) => {
    const e = await evals.getEvaluation(id);
    if (!e) fail(res, 404, 'NOT_FOUND', 'Evaluación inexistente.');
    return e;
  };
  /** Lo que acompaña a una evaluación en pantalla: qué falta y con qué se compara cada tarea. */
  const view = async (e: Evaluation) => {
    const others = (await evals.listEvaluations(e.student_id)).filter((x) => x.id !== e.id);
    const prevTasks = new Map<string, { date: string; task: EvalTask }>();
    for (const o of others.filter((x) => x.status !== 'borrador' && x.date <= e.date)) {
      for (const t of o.tasks) if (t.status === 'medida' && t.test_id) prevTasks.set(t.test_id, { date: t.executed_on ?? o.date, task: t });
    }
    return {
      evaluation: e,
      missing: { confirm: confirmProblems(e), publish: publishProblems(e) },
      suggested_summary: suggestSummary(e),
      previous: Object.fromEntries(e.tasks.filter((t) => t.test_id && prevTasks.has(t.test_id)).map((t) => [t.id, prevTasks.get(t.test_id!)])),
    };
  };

  // ── biblioteca ──
  router.get('/library', handle(async (_req, res) => {
    const mine = await evals.listTests();
    const used = new Map<string, number>();
    for (const e of await evals.listEvaluations()) for (const t of e.tasks) if (t.test_id) used.set(t.test_id, (used.get(t.test_id) ?? 0) + 1);
    const withUses = (t: EvalTest) => ({ ...t, uses: used.get(t.id) ?? 0 });
    res.json({
      standards: STANDARDS.map(withUses), mine: mine.filter((t) => !t.archived).map(withUses),
      pillars: PILLARS, methods: METHODS, levels: LEVELS, units: UNITS, priorities: PRIORITIES, health: healthCatalog(compiled),
    });
  }));

  router.get('/library/similar', handle(async (req, res) => {
    res.json({ similar: similarTests(String(req.query.name ?? ''), await allTests()) });
  }));

  router.post('/library', handle(async (req, res) => {
    const input = TestInput.parse(req.body);
    const similar = similarTests(input.name, await allTests());
    if (similar.length && !input.confirm_new) {
      fail(res, 409, 'SIMILAR', 'Ya hay una prueba parecida en la biblioteca.', { similar });
      return;
    }
    const now = new Date().toISOString();
    const { confirm_new: _c, ...data } = input;
    // Crear una prueba no la convierte en estándar ni toca las prioridades de nadie.
    const test: EvalTest = { ...data, id: randomUUID(), origin: 'propia', reference: null, variant_of: null, link: { capacity: null, pattern: null }, archived: false, created_at: now, updated_at: now };
    await evals.saveTest(test);
    res.status(201).json({ test });
  }));

  router.put('/library/:id', handle(async (req, res) => {
    const prev = (await evals.listTests()).find((t) => t.id === req.params.id);
    if (!prev) { fail(res, 404, 'NOT_FOUND', 'Sólo se editan tus pruebas: los estándares se adaptan como variante.'); return; }
    const { confirm_new: _c, ...data } = TestInput.parse(req.body);
    const test: EvalTest = { ...prev, ...data, updated_at: new Date().toISOString() };
    await evals.saveTest(test);
    res.json({ test });
  }));

  /** Se archiva: lo ya evaluado con esa prueba queda como estaba. */
  router.delete('/library/:id', handle(async (req, res) => {
    const prev = (await evals.listTests()).find((t) => t.id === req.params.id);
    if (!prev) { fail(res, 404, 'NOT_FOUND', 'Prueba inexistente.'); return; }
    await evals.saveTest({ ...prev, archived: true, updated_at: new Date().toISOString() });
    res.json({ ok: true });
  }));

  // ── todos los alumnos: última evaluación de cada uno ──
  router.get('/overview', handle(async (_req, res) => {
    const [students, all] = await Promise.all([repo.listStudents(), evals.listEvaluations()]);
    const by = new Map<string, Evaluation[]>();
    for (const e of all) by.set(e.student_id, [...(by.get(e.student_id) ?? []), e]);
    res.json({
      students: students.map((s) => {
        const list = (by.get(s.id) ?? []).filter((e) => e.kind === 'evaluacion');
        const last = [...list].reverse().find((e) => e.status !== 'borrador') ?? null;
        const draft = list.find((e) => e.status === 'borrador') ?? null;
        return { id: s.id, name: s.name, last: last ? toRow(last) : null, draft: draft ? toRow(draft) : null };
      }).sort((a, b) => a.name.localeCompare(b.name)),
    });
  }));

  // ── un alumno ──
  router.get('/students/:id', handle(async (req, res) => {
    const s = await studentOr404(req.params.id!, res);
    if (!s) return;
    const list = await evals.listEvaluations(s.id);
    const full = list.filter((e) => e.kind === 'evaluacion');
    const last = [...full].reverse().find((e) => e.status !== 'borrador') ?? null;
    res.json({
      student: { id: s.id, name: s.name, goal: s.goal, about: s.about },
      evaluations: [...list].reverse().map(toRow),
      draft: full.find((e) => e.status === 'borrador')?.id ?? null,
      last: last ? { ...toRow(last), decision: last.decision, summary: suggestSummary(last), tasks_list: last.tasks.map((t) => ({ id: t.id, name: t.name, pillar: t.pillar, status: t.status })) } : null,
      cycle: Math.max(0, ...full.filter((e) => e.status !== 'borrador').map((e) => e.cycle)),
      profile: buildProfile(list, await allTests()),
    });
  }));

  router.post('/students/:id', handle(async (req, res) => {
    const s = await studentOr404(req.params.id!, res);
    if (!s) return;
    const input = CreateInput.parse(req.body);
    const list = await evals.listEvaluations(s.id);
    const full = list.filter((e) => e.kind === 'evaluacion');
    const today = localNow().date;
    const now = new Date().toISOString();
    const closed = full.filter((e) => e.status !== 'borrador');
    const cycle = Math.max(0, ...closed.map((e) => e.cycle));
    const base = {
      id: randomUUID(), student_id: s.id, status: 'borrador' as const, date: input.date ?? today, health_check: null, version: 1,
      audit: [audit('creada')], versions: [], created_at: now, updated_at: now, confirmed_at: null, published_at: null,
    };

    if (input.mode === 'puntual') {
      // Un registro suelto: queda dentro del ciclo en curso y no toca objetivo ni prioridades.
      const e: Evaluation = {
        ...base, kind: 'puntual', cycle: Math.max(1, cycle), based_on: null, goal: emptyGoal(), health: emptyHealth(), question: '', tasks: [],
        decision: emptyDecision(), summary: emptySummary(),
      };
      await evals.saveEvaluation(e);
      res.status(201).json(await view(e));
      return;
    }
    // Un solo borrador de evaluación por alumno: si ya hay uno, se sigue con ése.
    const open = full.find((e) => e.status === 'borrador');
    if (open) { res.json({ ...(await view(open)), resumed: true }); return; }

    let e: Evaluation;
    if (input.mode === 'reevaluar') {
      const prev = (input.based_on ? closed.find((x) => x.id === input.based_on) : closed[closed.length - 1]) ?? null;
      if (!prev) { fail(res, 400, 'NO_PREVIOUS', 'Todavía no hay una evaluación confirmada para reevaluar.'); return; }
      // Se elige qué repetir, cambiar o dejar afuera. Las condiciones vienen sugeridas y
      // el resultado vacío; el registro original no se toca.
      const tasks = prev.tasks.filter((t) => (input.carry?.[t.id] ?? 'repetir') !== 'fuera').map((t) => TaskInput.parse({
        id: randomUUID(), test_id: t.test_id, name: t.name, pillar: t.pillar, method: t.method, protocol: t.protocol, unit: t.unit, sided: t.sided,
        levels: t.levels, extras: t.extras, conditions: t.conditions, assistance: t.assistance, load_kg: t.load_kg,
        from: { evaluation_id: prev.id, task_id: t.id, mode: input.carry?.[t.id] === 'cambiar' ? 'cambiar' : 'repetir' },
      }));
      e = {
        ...base, kind: 'evaluacion', cycle: cycle + 1, based_on: prev.id, goal: { ...prev.goal },
        health: { ...prev.health, decision: null, reason: '', follow_up: '' }, question: prev.question, tasks,
        decision: { ...emptyDecision(), focus: prev.decision.focus, accompany: prev.decision.accompany, maintain: prev.decision.maintain },
        summary: emptySummary(),
      };
    } else {
      e = {
        ...base, kind: 'evaluacion', cycle: cycle + 1, based_on: null, goal: { ...emptyGoal(), activity: s.goal?.trim().slice(0, 200) ?? '' },
        health: emptyHealth(), question: '', tasks: [], decision: emptyDecision(), summary: emptySummary(),
      };
    }
    e.health_check = checkHealth(compiled, e.health);
    await evals.saveEvaluation(e);
    res.status(201).json(await view(e));
  }));

  // ── una evaluación ──
  router.get('/:id', handle(async (req, res) => {
    const e = await evalOr404(req.params.id!, res);
    if (e) res.json(await view(e));
  }));

  /** Guarda por bloque: sólo lo que llega. En borrador no pide nada; lo confirmado se corrige dejando la versión anterior. */
  router.patch('/:id', handle(async (req, res) => {
    const e = await evalOr404(req.params.id!, res);
    if (!e) return;
    const patch = EvalPatch.parse(req.body);
    const before = snapshot(e);
    if (patch.date) e.date = patch.date;
    if (patch.goal) e.goal = patch.goal;
    if (patch.question !== undefined) e.question = patch.question;
    if (patch.health) {
      e.health = patch.health;
      e.health_check = checkHealth(compiled, e.health);
      // Filtro de seguridad: si hay un motivo para frenar, no se continúa.
      if (e.health_check?.status === 'BLOCKED') e.health.decision = 'postergar';
    }
    if (patch.tasks) {
      const tasks = patch.tasks.map(normalizeTask);
      if (postponed(e) && tasks.some((t) => t.status === 'medida')) {
        fail(res, 400, 'POSTPONED', 'La evaluación está postergada por salud: no se cargan pruebas hasta cambiar esa decisión.');
        return;
      }
      // Protocolo adaptado de un estándar: se guarda como variante propia, sin las referencias del original.
      const tests = await allTests();
      for (const t of tasks) {
        const test = t.test_id ? tests.find((x) => x.id === t.test_id) : null;
        if (t.method === 'adaptada' && test && test.origin === 'estandar') {
          const name = t.name.trim() === test.name ? `${test.name} (variante)` : t.name.trim();
          const existing = tests.find((x) => x.variant_of === test.id && x.name === name && !x.archived);
          const now = new Date().toISOString();
          const variant: EvalTest = existing ?? {
            id: randomUUID(), origin: 'propia', name, pillar: t.pillar, protocol: t.protocol, conditions: test.conditions, unit: t.unit, sided: t.sided,
            levels: t.levels, extras: t.extras, reference: null, variant_of: test.id, link: test.link, archived: false, created_at: now, updated_at: now,
          };
          if (!existing) { await evals.saveTest(variant); tests.push(variant); }
          t.test_id = variant.id; t.name = variant.name;
        }
      }
      e.tasks = tasks;
    }
    if (patch.decision) e.decision = patch.decision;
    if (patch.summary) e.summary = patch.summary;

    if (e.status !== 'borrador') {
      const problems = confirmProblems(e);
      if (problems.length) { fail(res, 400, 'INCOMPLETE', problems.join(' ')); return; }
      const after = snapshot(e);
      const changed = (Object.keys(after) as Array<keyof typeof after>).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
      if (changed.length) {
        e.versions = [...e.versions, { version: e.version, at: new Date().toISOString(), reason: patch.correction || null, data: before }].slice(-20);
        e.version += 1;
        e.audit.push(audit('corregida', `${changed.map((k) => BLOCK_ES[k]).join(', ')}${patch.correction ? ` — ${patch.correction}` : ''}`));
      }
    }
    e.updated_at = new Date().toISOString();
    await evals.saveEvaluation(e);
    res.json(await view(e));
  }));

  router.post('/:id/confirm', handle(async (req, res) => {
    const e = await evalOr404(req.params.id!, res);
    if (!e) return;
    e.health_check = checkHealth(compiled, e.health);
    if (e.health_check?.status === 'BLOCKED') e.health.decision = 'postergar';
    const problems = confirmProblems(e);
    if (problems.length) { fail(res, 400, 'INCOMPLETE', problems.join(' '), { missing: problems }); return; }
    if (e.status === 'borrador') {
      e.status = 'confirmada';
      e.confirmed_at = new Date().toISOString();
      e.audit.push(audit('confirmada', postponed(e) ? 'postergada por salud' : null));
      // Lo «pendiente» que quedó sin medir pasa a «sin evaluar»: no es un cero ni un faltante.
      e.tasks = e.tasks.map((t) => (t.status === 'pendiente' ? { ...t, status: 'sin_evaluar' as const } : t));
    }
    e.updated_at = new Date().toISOString();
    await evals.saveEvaluation(e);
    res.json(await view(e));
  }));

  /** Publicar: el alumno pasa a ver el resumen en su Progreso. */
  router.post('/:id/publish', handle(async (req, res) => {
    const e = await evalOr404(req.params.id!, res);
    if (!e) return;
    if (e.status === 'borrador') { fail(res, 400, 'NOT_CONFIRMED', 'Primero confirmá la evaluación.'); return; }
    const problems = publishProblems(e);
    if (problems.length) { fail(res, 400, 'INCOMPLETE', problems.join(' '), { missing: problems }); return; }
    e.summary = suggestSummary(e);
    if (e.status !== 'publicada') { e.status = 'publicada'; e.published_at = new Date().toISOString(); e.audit.push(audit('publicada')); }
    e.updated_at = new Date().toISOString();
    await evals.saveEvaluation(e);
    res.json(await view(e));
  }));

  router.post('/:id/unpublish', handle(async (req, res) => {
    const e = await evalOr404(req.params.id!, res);
    if (!e) return;
    if (e.status === 'publicada') {
      e.status = 'confirmada'; e.published_at = null; e.audit.push(audit('despublicada')); e.updated_at = new Date().toISOString();
      await evals.saveEvaluation(e);
    }
    res.json(await view(e));
  }));

  /** Sólo se borra un borrador: lo confirmado es historial del alumno. */
  router.delete('/:id', handle(async (req, res) => {
    const e = await evalOr404(req.params.id!, res);
    if (!e) return;
    if (e.status !== 'borrador') { fail(res, 400, 'CONFIRMED', 'Una evaluación confirmada no se borra: se corrige.'); return; }
    await evals.deleteEvaluation(e.id);
    res.json({ ok: true });
  }));

  return router;
}

export function createStudentEvalRouter(repo: TrainingRepository, evals: EvalRepository): Router {
  const router = Router();
  router.use(studentGuard(repo));
  router.get('/', handle(async (_req, res) => {
    const student = await repo.getStudent(res.locals.studentId as string);
    if (!student) { fail(res, 401, 'UNAUTHORIZED', 'El alumno ya no existe.'); return; }
    const list = (await evals.listEvaluations(student.id)).filter((e) => e.status === 'publicada' && e.kind === 'evaluacion');
    res.json({ cycles: [...list].reverse().map(studentCycle), advances: studentAdvances(list) });
  }));
  return router;
}
