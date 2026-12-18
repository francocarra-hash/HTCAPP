/**
 * Evaluaciones: «cada alumno, su evaluación».
 * El profe decide qué evaluar y cómo; los pilares sólo ordenan la biblioteca.
 * Recorrido: objetivo → salud → tareas → decisión → compartir. Se guarda por
 * bloque, y el alumno sólo ve el resumen cuando se publica.
 */
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../api';
import {
  dmy, EvalDecision, EvalHealth, EvalLibrary, EvalPatch, EvalProfileItem, EvalRow, EvalStudent, EvalSummary, EvalTask, EvalTest, EvalTestBody,
  Evaluation, evalApi, EvalView, firstName, fold, longDate, Pillar, shortDate, StudentCycle, todayIso, uid,
} from './data';
import { ask } from './dialog';
import { Enter, Icon, Seg, Sheet, Skeleton, TopHeader } from './ui';

const nf = (v: number): string => v.toLocaleString('es-AR', { maximumFractionDigits: 1 });
const num = (s: string): number | null => { const v = Number(s.replace(',', '.')); return s.trim() && Number.isFinite(v) && v >= 0 ? v : null; };
const str = (v: number | null): string => (v == null ? '' : String(v).replace('.', ','));
const STATUS: Record<string, [string, string]> = { borrador: ['Borrador', 'low'], confirmada: ['Confirmada', 'ok'], publicada: ['Publicada', 'accent'] };
const SIDE = { both: '', R: 'Derecha', L: 'Izquierda' } as const;
const PILLAR_CAP: Record<Pillar, string> = { fuerza: 'fuerza', movilidad: 'movilidad', movimiento: 'control_motor', acondicionamiento: 'resistencia', autogestion: 'estabilidad' };

function StatusPill({ row }: { row: Pick<EvalRow, 'status' | 'postponed'> }) {
  if (row.postponed && row.status !== 'borrador') return <span className="pill low">Postergada</span>;
  const [label, cls] = STATUS[row.status]!;
  return <span className={`pill ${cls}`}>{label}</span>;
}
function PillarTag({ id, lib }: { id: Pillar; lib: EvalLibrary | null }) {
  return <span className="cap" style={{ ['--c' as string]: `var(--cap-${PILLAR_CAP[id]})` }}><i />{lib?.pillars.find((p) => p.id === id)?.label ?? id}</span>;
}
const taskResult = (t: EvalTask): string => {
  const u = t.unit ? ` ${t.unit}` : '';
  const parts: string[] = [];
  if (t.sided) { if (t.right != null) parts.push(`Derecha ${nf(t.right)}${u}`); if (t.left != null) parts.push(`Izquierda ${nf(t.left)}${u}`); }
  else if (t.value != null) parts.push(`${nf(t.value)}${u}`);
  return parts.join(' · ');
};
const condText = (t: Pick<EvalTask, 'assistance' | 'load_kg' | 'conditions'>): string =>
  [t.assistance.trim(), t.load_kg ? `${nf(t.load_kg)} kg` : '', t.conditions.trim()].filter(Boolean).join(' · ');

// ── Más → Evaluaciones ──────────────────────────────────────────────────────

export function EvalsHome({ avatar, toast, preselect, onLegacy }: {
  avatar: ReactNode; toast: (m: string) => void; preselect?: string | null; onLegacy: () => void;
}) {
  const [list, setList] = useState<Array<{ id: string; name: string; last: EvalRow | null; draft: EvalRow | null }> | null>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(preselect ?? null);
  const [library, setLibrary] = useState(false);
  const load = useCallback(() => { evalApi.overview().then((r) => setList(r.students)).catch(() => setList([])); }, []);
  useEffect(load, [load]);
  const shown = (list ?? []).filter((s) => !q || fold(s.name).includes(fold(q)));
  const current = list?.find((s) => s.id === sel);

  if (sel) {
    return (
      <>
        <TopHeader title={current ? firstName(current.name) : 'Evaluaciones'} onBack={() => { setSel(null); load(); window.scrollTo(0, 0); }} right={avatar}
          sub={<span>Evaluaciones</span>} />
        <Enter><StudentEvals studentId={sel} toast={toast} /></Enter>
      </>
    );
  }
  return (
    <>
      <TopHeader title="Evaluaciones" right={avatar} sub={<span>Cada alumno, su evaluación</span>} />
      {!list ? <Skeleton /> : (
        <Enter>
          <p className="hint" style={{ margin: '4px 0 0' }}>Vos decidís qué evaluar y cómo. Elegí un alumno para ver su última evaluación o empezar una.</p>
          <div className="actions" style={{ marginTop: 10 }}>
            <button className="btn wide" onClick={() => setLibrary(true)}>{Icon.book} Mi biblioteca de pruebas</button>
          </div>
          {list.length > 6 && <input className="search" type="search" placeholder="Buscar alumno…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar alumno" style={{ marginTop: 12 }} />}
          <section className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {!shown.length && <p className="empty">No hay alumnos con ese nombre.</p>}
            <div className="rows">
              {shown.map((s) => (
                <button key={s.id} className="frow ev-stu" onClick={() => { setSel(s.id); window.scrollTo(0, 0); }}>
                  <span className="fw">
                    <b>{s.name}</b>
                    <small>
                      {s.draft ? 'Tiene una evaluación en borrador' : s.last ? `${shortDate(s.last.date)}${s.last.focus ? ` · ${s.last.focus}` : ''}` : 'Sin evaluaciones'}
                    </small>
                  </span>
                  {s.draft ? <span className="pill low">Borrador</span> : s.last ? <StatusPill row={s.last} /> : null}
                </button>
              ))}
            </div>
          </section>
          <button className="linkbtn" style={{ marginTop: 14 }} onClick={onLegacy}>Modelo anterior de evaluación {Icon.chev}</button>
        </Enter>
      )}
      {library && <LibrarySheet onClose={() => setLibrary(false)} toast={toast} />}
    </>
  );
}

// ── las evaluaciones de un alumno ───────────────────────────────────────────

export function StudentEvals({ studentId, toast }: { studentId: string; toast: (m: string) => void }) {
  const [data, setData] = useState<EvalStudent | null>(null);
  const [lib, setLib] = useState<EvalLibrary | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [redo, setRedo] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    evalApi.student(studentId).then((r) => { setData(r); setErr(''); }).catch((e: Error) => setErr(e.message));
  }, [studentId]);
  useEffect(load, [load]);
  useEffect(() => { evalApi.library().then(setLib).catch(() => setLib(null)); }, []);
  const reloadLib = useCallback(() => { evalApi.library().then(setLib).catch(() => undefined); }, []);

  const start = async (mode: 'nueva' | 'reevaluar' | 'puntual', carry?: Record<string, 'repetir' | 'cambiar' | 'fuera'>) => {
    setBusy(true);
    try {
      const r = await evalApi.create(studentId, { mode, carry });
      if (r.resumed) toast('Seguís con el borrador que ya estaba empezado');
      setRedo(false);
      setOpen(r.evaluation.id);
      window.scrollTo(0, 0);
    } catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };

  if (err) return <p className="err">No se pudo cargar: {err}</p>;
  if (!data) return <Skeleton />;
  const name = firstName(data.student.name);
  if (open) {
    return <EvalEditor id={open} lib={lib} reloadLib={reloadLib} studentName={name} lastId={data.last?.id ?? null} toast={toast}
      onClose={() => { setOpen(null); load(); window.scrollTo(0, 0); }} />;
  }
  const last = data.last;
  return (
    <>
      <section className="card">
        <div className="card-h">
          <h2>{last ? 'Última evaluación' : 'Evaluaciones'}</h2>
          {last && <StatusPill row={last} />}
        </div>
        {last ? (
          <>
            <p className="ev-focus">{last.postponed ? 'Postergada por salud' : last.focus || last.title || 'Sin foco definido'}</p>
            <p className="hint" style={{ marginTop: 2 }}>
              Ciclo {last.cycle} · {longDate(last.date)}{last.review_on ? ` · próxima revisión ${shortDate(last.review_on)}` : ''}
            </p>
            {last.status === 'confirmada' && !last.postponed && <p className="hint">Todavía no la publicaste: {name} no la ve.</p>}
          </>
        ) : <p className="hint">Todavía no tiene. Empezá por lo que {name} quiere poder hacer: alcanza con una sola tarea.</p>}
        <div className="actions">
          {data.draft
            ? <button className="btn primary" onClick={() => setOpen(data.draft)}>Seguir con el borrador</button>
            : (
              <>
                {last && <button className="btn primary" disabled={busy} onClick={() => setRedo(true)}>Reevaluar</button>}
                <button className={`btn${last ? '' : ' primary'}`} disabled={busy} onClick={() => start('nueva')}>{Icon.plus} Nueva evaluación</button>
              </>
            )}
          <button className="btn" disabled={busy} onClick={() => start('puntual')}>Registro puntual</button>
          {last && <button className="btn ghost" onClick={() => setOpen(last.id)}>Abrir</button>}
        </div>
        <p className="hint" style={{ marginTop: 8 }}>Registro puntual: anotar una sola prueba suelta, sin cambiar el objetivo ni las prioridades del ciclo.</p>
      </section>

      <ProfileCard items={data.profile.items} lib={lib} />

      {data.profile.observations.length > 0 && (
        <details className="card ld-det">
          <summary><b>Observaciones</b><span>+</span></summary>
          <div className="rows" style={{ marginTop: 6 }}>
            {data.profile.observations.map((o) => (
              <div key={o.evaluation_id + o.task_id} className="ev-obs">
                <b>{o.name}</b><small>{shortDate(o.date)}{o.level_label ? ` · ${o.level_label}` : ''}</small>
                {o.note && <p>{o.note}</p>}
              </div>
            ))}
          </div>
        </details>
      )}

      {data.evaluations.length > 0 && (
        <section className="card">
          <div className="card-h"><h2>Historial</h2></div>
          <div className="rows">
            {data.evaluations.map((e) => (
              <button key={e.id} className="frow ev-stu" onClick={() => { setOpen(e.id); window.scrollTo(0, 0); }}>
                <span className="fw">
                  <b>{shortDate(e.date)} {e.date.slice(0, 4)} · {e.kind === 'puntual' ? 'Registro puntual' : `Ciclo ${e.cycle}`}</b>
                  <small>{e.postponed ? 'Postergada por salud' : e.focus || e.title || 'Sin foco'} · {e.measured} {e.measured === 1 ? 'tarea medida' : 'tareas medidas'}</small>
                </span>
                <StatusPill row={e} />
              </button>
            ))}
          </div>
        </section>
      )}
      {redo && last && (
        <RedoSheet tasks={last.tasks_list} date={last.date} busy={busy} onClose={() => setRedo(false)} onStart={(carry) => start('reevaluar', carry)} />
      )}
    </>
  );
}

/** Lo último confirmado por prueba, variante y lado. Sólo compara tomas iguales. */
function ProfileCard({ items, lib }: { items: EvalProfileItem[]; lib: EvalLibrary | null }) {
  if (!items.length) return null;
  return (
    <section className="card">
      <div className="card-h"><h2>Resultados</h2><span className="mini">lo último confirmado</span></div>
      <div className="rows">
        {items.map((it) => (
          <div key={it.key} className="ev-item">
            <div className="ev-item-h"><b>{it.name}</b><PillarTag id={it.pillar} lib={lib} /></div>
            {it.conditions && <small className="ev-cond">{it.conditions}</small>}
            <div className="ev-sides">
              {it.sides.map((s) => (
                <div key={s.side} className="ev-side">
                  {SIDE[s.side] && <span className="lab">{SIDE[s.side]}</span>}
                  <b>{nf(s.latest.value)} <i>{it.unit}</i></b>
                  <small>{shortDate(s.latest.date)}</small>
                  {s.change != null && s.previous && (
                    <small className="ev-chg">{s.change > 0 ? '+' : ''}{nf(s.change)} desde el {shortDate(s.previous.date)}</small>
                  )}
                </div>
              ))}
            </div>
            {it.changed && <p className="hint ev-warn">{it.changed}</p>}
            {it.reference && <small className="ev-cond">Referencia: {nf(it.reference.value)} {it.reference.unit}. Es una guía, no un aprobado.</small>}
            {it.note && <small className="ev-cond">Nota: {it.note}</small>}
          </div>
        ))}
      </div>
      <p className="hint" style={{ marginTop: 10 }}>Sólo se comparan tomas de la misma prueba, lado, unidad y condiciones. Si cambia algo, arranca una serie nueva.</p>
    </section>
  );
}

function RedoSheet({ tasks, date, busy, onClose, onStart }: {
  tasks: Array<{ id: string; name: string; pillar: Pillar; status: string }>; date: string; busy: boolean;
  onClose: () => void; onStart: (carry: Record<string, 'repetir' | 'cambiar' | 'fuera'>) => void;
}) {
  const [carry, setCarry] = useState<Record<string, 'repetir' | 'cambiar' | 'fuera'>>({});
  return (
    <Sheet title="Reevaluar" onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>De la evaluación del {shortDate(date)}, elegí qué hacer con cada tarea. La anterior queda como está.</p>
      {!tasks.length && <p className="empty">La anterior no tenía tareas: vas a empezar con la lista vacía.</p>}
      {tasks.map((t) => (
        <div key={t.id} className="ev-redo">
          <b>{t.name}</b>
          <Seg small value={carry[t.id] ?? 'repetir'} onChange={(v) => setCarry({ ...carry, [t.id]: v })}
            options={[['repetir', 'Repetir'], ['cambiar', 'Cambiar'], ['fuera', 'Dejar afuera']]} />
        </div>
      ))}
      <p className="hint">Repetir: mismas condiciones, resultado vacío. Cambiar: la traés para ajustarla; no se compara con la anterior.</p>
      <button className="btn primary wide" disabled={busy} onClick={() => onStart(carry)}>{busy ? 'Armando…' : 'Empezar la reevaluación'}</button>
    </Sheet>
  );
}

// ── editor ──────────────────────────────────────────────────────────────────

type Step = 'objetivo' | 'salud' | 'tareas' | 'decision' | 'compartir';
const STEPS: Array<[Step, string]> = [['objetivo', 'Objetivo'], ['salud', 'Salud'], ['tareas', 'Tareas'], ['decision', 'Decisión'], ['compartir', 'Compartir']];
type Block = keyof EvalPatch;

function EvalEditor({ id, lib, reloadLib, studentName, lastId, toast, onClose }: {
  id: string; lib: EvalLibrary | null; reloadLib: () => void; studentName: string; lastId: string | null; toast: (m: string) => void; onClose: () => void;
}) {
  const [v, setV] = useState<EvalView | null>(null);
  const [e, setE] = useState<Evaluation | null>(null);
  const [dirty, setDirty] = useState<Block[]>([]);
  const [step, setStep] = useState<Step>('objetivo');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [picker, setPicker] = useState<{ replace: string | null } | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    evalApi.get(id).then((r) => {
      setV(r); setE(r.evaluation);
      const x = r.evaluation;
      setStep(x.kind === 'puntual' ? 'tareas' : x.status !== 'borrador' ? 'compartir' : !x.goal.activity ? 'objetivo' : !x.health.decision ? 'salud' : !x.tasks.length ? 'tareas' : 'decision');
    }).catch((er: Error) => setErr(er.message));
  }, [id]);

  // Si se sale por otro lado (pestañas, flecha de arriba) con un borrador a medio escribir, se guarda igual.
  const live = useRef<{ e: Evaluation | null; dirty: Block[]; gone: boolean }>({ e: null, dirty: [], gone: false });
  live.current.e = e; live.current.dirty = dirty;
  useEffect(() => () => {
    const { e: cur, dirty: d, gone } = live.current;
    if (gone || !cur || cur.status !== 'borrador' || !d.length) return;
    const body: EvalPatch = {};
    for (const k of d) (body as Record<string, unknown>)[k] = cur[k as keyof Evaluation];
    void evalApi.save(id, body).catch(() => undefined);
  }, [id]);

  const edit = <K extends Block>(block: K, value: NonNullable<EvalPatch[K]>) => {
    setE((prev) => (prev ? { ...prev, [block]: value } : prev));
    setDirty((d) => (d.includes(block) ? d : [...d, block]));
  };
  /** Guarda sólo los bloques tocados. Devuelve la vista nueva o null si falló. */
  const save = async (over?: { tasks: EvalTask[] }): Promise<EvalView | null> => {
    if (!e || !v) return null;
    const blocks = over && !dirty.includes('tasks') ? [...dirty, 'tasks' as Block] : dirty;
    if (!blocks.length) return v;
    setBusy(true);
    try {
      const body: EvalPatch = {};
      const src = { ...e, ...over };
      for (const b of blocks) (body as Record<string, unknown>)[b] = src[b as keyof Evaluation];
      const r = await evalApi.save(id, body);
      setV(r); setE(r.evaluation); setDirty([]);
      return r;
    } catch (er) { toast((er as ApiError).message); return null; } finally { setBusy(false); }
  };
  const go = async (s: Step) => {
    const r = await save();
    if (!r) return;
    setStep(s);
    window.scrollTo(0, 0);
  };
  const act = async (fn: (id: string) => Promise<EvalView>, done: string, next?: Step) => {
    const saved = await save();
    if (!saved) return;
    setBusy(true);
    try {
      const r = await fn(id);
      setV(r); setE(r.evaluation); toast(done);
      if (next) { setStep(next); window.scrollTo(0, 0); }
    } catch (er) { toast((er as ApiError).message); } finally { setBusy(false); }
  };
  const close = async () => {
    if (dirty.length && !(await save())) {
      if (!(await ask({ title: 'No se pudo guardar', body: 'Si salís ahora se pierden los últimos cambios.', confirm: 'Salir igual', danger: true }))) return;
    }
    live.current.gone = true;
    onClose();
  };
  const remove = async () => {
    if (!(await ask({ title: '¿Borrar este borrador?', body: 'Todavía no estaba confirmado: no cambia nada del perfil.', confirm: 'Borrar', danger: true }))) return;
    await evalApi.remove(id);
    live.current.gone = true;
    toast('Borrador eliminado');
    onClose();
  };

  if (err) return <p className="err">No se pudo abrir: {err}</p>;
  if (!e || !v) return <Skeleton />;
  const locked = e.health.decision === 'postergar';
  const draft = e.status === 'borrador';
  const puntual = e.kind === 'puntual';

  /** Suma (o cambia) una tarea y la guarda en el momento, así vuelve con la toma anterior de esa prueba. */
  const addFromTest = async (t: EvalTest) => {
    const fresh = taskOf(t);
    const replace = picker?.replace ?? null;
    const old = replace ? e.tasks.find((x) => x.id === replace) : null;
    const added = replace ? { ...fresh, id: replace, from: old?.from ? { ...old.from, mode: 'cambiar' as const } : null } : fresh;
    const tasks = replace ? e.tasks.map((x) => (x.id === replace ? added : x)) : [...e.tasks, added];
    setPicker(null); setCreating(false);
    edit('tasks', tasks);
    if (e.status !== 'borrador') return; // lo ya confirmado se corrige con «Guardar corrección»
    const r = await save({ tasks });
    const prev = r?.previous[added.id]?.task;
    // Las condiciones de la última vez vienen sugeridas: si no se tocan, la toma nueva se compara con aquélla.
    if (r && prev && condText(prev)) {
      edit('tasks', r.evaluation.tasks.map((x) => (x.id === added.id ? { ...x, conditions: prev.conditions, assistance: prev.assistance, load_kg: prev.load_kg } : x)));
    }
  };
  const usePrevious = async () => {
    if (!lastId) return;
    try {
      const prev = (await evalApi.get(lastId)).evaluation;
      const tasks = prev.tasks.map((t) => ({
        ...t, id: uid(), status: 'pendiente' as const, executed_on: null, value: null, left: null, right: null, level: null, extra_values: {}, note: '',
        video: { both: null, left: null, right: null }, share: false, from: { evaluation_id: prev.id, task_id: t.id, mode: 'repetir' as const },
      }));
      edit('tasks', tasks);
      if (e.status === 'borrador') await save({ tasks });
      toast('Traje las tareas de la evaluación anterior, con el resultado vacío');
    } catch (er) { toast((er as ApiError).message); }
  };

  const tasksBlock = (
    <>
      {locked && <div className="phase warn"><span className="ph-tag">Salud</span><div>Está postergada por salud: no se cargan pruebas hasta cambiar esa decisión.</div></div>}
      {e.tasks.map((t) => (
        <TaskCard key={t.id} t={t} lib={lib} prev={v.previous[t.id] ?? null} locked={locked} date={e.date}
          onChange={(nt) => edit('tasks', e.tasks.map((x) => (x.id === t.id ? nt : x)))}
          onSwap={() => setPicker({ replace: t.id })}
          onRemove={() => edit('tasks', e.tasks.filter((x) => x.id !== t.id))} />
      ))}
      {!locked && (!puntual || !e.tasks.length) && (
        <section className="card">
          <h3 style={{ margin: 0 }}>{e.tasks.length ? 'Agregar otra tarea' : puntual ? '¿Qué prueba vas a anotar?' : 'Elegí la primera tarea'}</h3>
          <div className="actions">
            <button className="btn primary" onClick={() => setPicker({ replace: null })}>{Icon.book} Elegir de biblioteca</button>
            <button className="btn" onClick={() => setCreating(true)}>{Icon.plus} Crear tarea propia</button>
            {!puntual && !e.tasks.length && lastId && lastId !== e.id && <button className="btn" onClick={usePrevious}>{Icon.copyPrev} Usar evaluación anterior</button>}
          </div>
          {!puntual && <p className="hint" style={{ marginTop: 8 }}>Alcanza con una. No hace falta cubrir todos los pilares.</p>}
        </section>
      )}
    </>
  );

  return (
    <>
      <button className="linkbtn back" onClick={close}>{Icon.back} Volver</button>
      <section className="card ev-head">
        <div className="card-h">
          <h2>{puntual ? 'Registro puntual' : `Evaluación · ciclo ${e.cycle}`}</h2>
          <StatusPill row={{ status: e.status, postponed: locked }} />
        </div>
        <p className="hint" style={{ marginTop: 2 }}>{studentName}{e.decision.focus ? ` · ${e.decision.focus}` : ''}</p>
        <div className="field" style={{ marginTop: 10, maxWidth: 200 }}>
          <label htmlFor="ev-date">Fecha</label>
          <input id="ev-date" type="date" value={e.date} max={todayIso()} onChange={(x) => x.target.value && edit('date', x.target.value)} />
        </div>
      </section>

      {puntual ? (
        <>
          {tasksBlock}
          <div className="actions">
            {draft
              ? <button className="btn primary wide" disabled={busy || !e.tasks.length} onClick={() => act(evalApi.confirm, 'Registro confirmado: ya está en su perfil')}>Confirmar registro</button>
              : <button className="btn primary wide" disabled={busy || !dirty.length} onClick={async () => { if (await save()) toast('Corrección guardada'); }}>Guardar corrección</button>}
          </div>
          {draft && <button className="linkbtn" onClick={remove}>Borrar este borrador</button>}
        </>
      ) : (
        <>
          <div className="subnav ev-steps" role="tablist" aria-label="Pasos de la evaluación">
            {STEPS.map(([k, l], i) => (
              <button key={k} role="tab" aria-selected={step === k} onClick={() => go(k)}><span className="n">{i + 1}</span>{l}</button>
            ))}
          </div>

          {step === 'objetivo' && (
            <section className="card">
              <h3 style={{ margin: 0 }}>¿Para qué entrena {studentName}?</h3>
              <p className="hint">Una actividad concreta que quiera mejorar. De acá sale todo lo demás.</p>
              <div className="fields">
                <div className="field full">
                  <label htmlFor="ev-act">¿Qué querés poder hacer?</label>
                  <input id="ev-act" value={e.goal.activity} maxLength={200} onChange={(x) => edit('goal', { ...e.goal, activity: x.target.value })} placeholder="Ej. subir escaleras sin agarrarme de la baranda" />
                </div>
                <div className="field full">
                  <label htmlFor="ev-dif">¿Qué te cuesta hoy?</label>
                  <textarea id="ev-dif" rows={2} value={e.goal.difficulty} onChange={(x) => edit('goal', { ...e.goal, difficulty: x.target.value })} />
                </div>
                <div className="field full">
                  <label htmlFor="ev-start">Punto de partida</label>
                  <textarea id="ev-start" rows={2} value={e.goal.start} onChange={(x) => edit('goal', { ...e.goal, start: x.target.value })} placeholder="Qué hace hoy, desde dónde arranca" />
                </div>
                <div className="field full">
                  <label htmlFor="ev-freq">Frecuencia disponible</label>
                  <input id="ev-freq" value={e.goal.frequency} maxLength={120} onChange={(x) => edit('goal', { ...e.goal, frequency: x.target.value })} placeholder="Ej. 2 veces por semana" />
                </div>
              </div>
              <div className="actions"><button className="btn primary wide" disabled={busy} onClick={() => go('salud')}>Guardar y seguir</button></div>
            </section>
          )}

          {step === 'salud' && (
            <HealthStep h={e.health} check={e.health_check} lib={lib} busy={busy} onChange={(h) => edit('health', h)}
              onNext={async () => {
                const r = await save();
                if (!r) return;
                if (r.evaluation.health.decision === 'postergar') {
                  if (e.health.decision !== 'postergar') toast('El filtro de salud indica frenar: quedó postergada');
                  return;
                }
                setStep('tareas'); window.scrollTo(0, 0);
              }}
              onPostpone={() => act(evalApi.confirm, 'Guardada como postergada')} canConfirm={draft} />
          )}

          {step === 'tareas' && (
            <>
              <section className="card">
                <div className="field">
                  <label htmlFor="ev-q">¿Qué decisión querés tomar para este alumno?</label>
                  <input id="ev-q" value={e.question} maxLength={300} onChange={(x) => edit('question', x.target.value)} placeholder="Ej. ¿empezamos por fuerza a una pierna?" />
                  <small>Elegí sólo las tareas que te ayuden a decidir eso.</small>
                </div>
              </section>
              {tasksBlock}
              <div className="actions"><button className="btn primary wide" disabled={busy} onClick={() => go('decision')}>Revisar y decidir</button></div>
            </>
          )}

          {step === 'decision' && (
            <DecisionStep d={e.decision} lib={lib} onChange={(d) => edit('decision', d)} missing={v.missing.confirm} dirty={dirty.length > 0} busy={busy}
              draft={draft} locked={locked} tasks={e.tasks}
              onConfirm={() => act(evalApi.confirm, 'Evaluación confirmada', 'compartir')}
              onSave={async () => { if (await save()) toast('Corrección guardada'); }} />
          )}

          {step === 'compartir' && (
            <ShareStep e={e} suggested={v.suggested_summary} studentName={studentName} busy={busy} missing={v.missing.publish}
              onSummary={(s) => edit('summary', s)} onTasks={(t) => edit('tasks', t)}
              onPublish={() => act(evalApi.publish, `Publicada: ${studentName} ya la ve en su Progreso`)}
              onUnpublish={() => act(evalApi.unpublish, `${studentName} dejó de verla`)}
              onSave={async () => { if (await save()) toast('Cambios guardados'); }} dirty={dirty.length > 0} />
          )}
          {draft && <button className="linkbtn" style={{ marginTop: 12 }} onClick={remove}>Borrar este borrador</button>}
        </>
      )}

      {!draft && (
        <details className="card ld-det">
          <summary><b>Detalle técnico</b><span>+</span></summary>
          <dl className="dl">
            <dt>Versión</dt><dd>{e.version}{e.versions.length ? ` · ${e.versions.length} ${e.versions.length === 1 ? 'corrección guardada' : 'correcciones guardadas'}` : ''}</dd>
            {e.health_check && <><dt>Filtro de salud</dt><dd>{e.health_check.status === 'PASS' ? 'Sin motivos para frenar' : [...e.health_check.stops, ...e.health_check.flags].join(' · ')}</dd></>}
            {e.audit.map((a, i) => (
              <div key={i} style={{ display: 'contents' }}><dt>{dmy(a.at.slice(0, 10))}</dt><dd>{a.action}{a.detail ? ` · ${a.detail}` : ''}</dd></div>
            ))}
          </dl>
        </details>
      )}

      {picker && <PickerSheet lib={lib} onClose={() => setPicker(null)} onPick={addFromTest} onCreate={() => { setCreating(true); }} />}
      {creating && lib && (
        <TestSheet lib={lib} onClose={() => setCreating(false)} toast={toast}
          onSaved={(t) => { reloadLib(); addFromTest(t); }} onUse={addFromTest} />
      )}
    </>
  );
}

const taskOf = (t: EvalTest): EvalTask => ({
  id: uid(), test_id: t.id, name: t.name, pillar: t.pillar,
  method: t.variant_of ? 'adaptada' : t.unit ? 'estandarizada' : t.pillar === 'autogestion' ? 'entrevista' : 'observacion',
  protocol: t.protocol, unit: t.unit, sided: t.sided, levels: t.levels, extras: t.extras, conditions: '', assistance: '', load_kg: null,
  status: 'pendiente', executed_on: null, value: null, left: null, right: null, level: null, extra_values: {}, note: '',
  video: { both: null, left: null, right: null }, share: false, from: null,
});

function YesNo({ value, onChange, label }: { value: boolean | null; onChange: (v: boolean | null) => void; label: string }) {
  return (
    <div className="ev-yn">
      <span>{label}</span>
      <div role="group" aria-label={label}>
        <button type="button" className="tog sm" aria-pressed={value === false} onClick={() => onChange(value === false ? null : false)}>No</button>
        <button type="button" className="tog sm" aria-pressed={value === true} onClick={() => onChange(value === true ? null : true)}>Sí</button>
      </div>
    </div>
  );
}

function HealthStep({ h, check, lib, busy, canConfirm, onChange, onNext, onPostpone }: {
  h: EvalHealth; check: Evaluation['health_check']; lib: EvalLibrary | null; busy: boolean; canConfirm: boolean;
  onChange: (h: EvalHealth) => void; onNext: () => void; onPostpone: () => void;
}) {
  const flags = lib?.health.red_flags ?? [];
  const stopNow = h.parq_positive === true || h.chest_pain === true;
  const toggleFlag = (id: string) => onChange({ ...h, red_flags: h.red_flags.includes(id) ? h.red_flags.filter((x) => x !== id) : [...h.red_flags, id] });
  const postpone = h.decision === 'postergar';
  return (
    <section className="card">
      <h3 style={{ margin: 0 }}>Salud y seguridad</h3>
      <p className="hint">Se revisa antes de medir. Nada de esto llega al alumno.</p>
      <YesNo label="¿Respondió «sí» a alguna pregunta del cuestionario de salud?" value={h.parq_positive} onChange={(x) => onChange({ ...h, parq_positive: x })} />
      <YesNo label="¿Tiene dolor de pecho?" value={h.chest_pain} onChange={(x) => onChange({ ...h, chest_pain: x })} />
      <div className="fields">
        <div className="field">
          <label htmlFor="ev-pain">Dolor hoy (0 a 10)</label>
          <input id="ev-pain" inputMode="numeric" value={str(h.pain)} onChange={(x) => { const n = num(x.target.value); onChange({ ...h, pain: n != null && n <= 10 ? n : null }); }} placeholder="Sin dolor: 0" />
        </div>
        <div className="field">
          <label htmlFor="ev-sbp">Presión (opcional)</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input id="ev-sbp" inputMode="numeric" aria-label="Presión máxima" value={str(h.systolic_bp)} onChange={(x) => { const n = num(x.target.value); onChange({ ...h, systolic_bp: n != null && n >= 50 && n <= 300 ? n : n == null ? null : h.systolic_bp }); }} placeholder="120" />
            <input inputMode="numeric" aria-label="Presión mínima" value={str(h.diastolic_bp)} onChange={(x) => { const n = num(x.target.value); onChange({ ...h, diastolic_bp: n != null && n >= 30 && n <= 200 ? n : n == null ? null : h.diastolic_bp }); }} placeholder="80" />
          </div>
        </div>
      </div>
      {flags.length > 0 && (
        <details className="ex-mus" style={{ marginTop: 14 }} open={h.red_flags.length > 0 || undefined}>
          <summary><span className="lab" style={{ margin: 0 }}>Condiciones a tener en cuenta</span><span className="mini">{h.red_flags.length ? `${h.red_flags.length} marcadas` : 'ninguna'}</span></summary>
          <div className="chipset" style={{ marginTop: 10 }}>
            {flags.map((f) => <button key={f.id} type="button" className="tog sm" aria-pressed={h.red_flags.includes(f.id)} onClick={() => toggleFlag(f.id)}>{f.label}</button>)}
          </div>
          {flags.filter((f) => f.window_weeks && h.red_flags.includes(f.id)).map((f) => (
            <div className="field" key={f.id} style={{ marginTop: 10 }}>
              <label htmlFor={`ev-w-${f.id}`}>{f.label}: ¿hace cuántas semanas?</label>
              <input id={`ev-w-${f.id}`} inputMode="numeric" value={h.weeks_since[f.id] != null ? String(h.weeks_since[f.id]) : ''}
                onChange={(x) => { const n = num(x.target.value); const w = { ...h.weeks_since }; if (n == null) delete w[f.id]; else w[f.id] = n; onChange({ ...h, weeks_since: w }); }} />
            </div>
          ))}
        </details>
      )}
      <div className="fields">
        <div className="field full">
          <label htmlFor="ev-fu">Seguimiento: ¿cambió algo desde la última vez?</label>
          <textarea id="ev-fu" rows={2} value={h.follow_up} onChange={(x) => onChange({ ...h, follow_up: x.target.value })} />
        </div>
        <div className="field full">
          <label htmlFor="ev-res">Restricciones</label>
          <textarea id="ev-res" rows={2} value={h.restrictions} onChange={(x) => onChange({ ...h, restrictions: x.target.value })} placeholder="Qué evitar o cuidar hoy" />
        </div>
      </div>

      {(stopNow || check?.status === 'BLOCKED') && (
        <div className="phase warn"><span className="ph-tag">Frenar</span><div>
          {check?.stops.length ? `${check.stops.join(' · ')}. ` : ''}Corresponde postergar las pruebas y derivar a un médico antes de seguir.
        </div></div>
      )}
      {!stopNow && check?.status === 'FLAGGED' && (
        <div className="phase"><span className="ph-tag">Ojo</span><div>{check.flags.join(' · ')}. Podés continuar o adaptar: lo decidís vos.</div></div>
      )}

      <div className="field" style={{ marginTop: 16 }}>
        <span className="lab">Decisión</span>
        <div className="chipset" role="group" aria-label="Decisión de salud">
          {(['continuar', 'adaptar', 'postergar'] as const).map((d) => (
            <button key={d} type="button" className="tog" aria-pressed={h.decision === d} disabled={stopNow && d !== 'postergar'}
              onClick={() => onChange({ ...h, decision: d })}>{d === 'continuar' ? 'Continuar' : d === 'adaptar' ? 'Adaptar' : 'Postergar'}</button>
          ))}
        </div>
        <small>{postpone ? 'Postergar bloquea las pruebas. El motivo queda guardado sólo para vos.' : h.decision === 'adaptar' ? 'Seguís, cuidando las restricciones que anotaste.' : 'Elegí una para poder seguir.'}</small>
      </div>
      {(postpone || h.decision === 'adaptar') && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="ev-why">Motivo (privado)</label>
          <textarea id="ev-why" rows={2} value={h.reason} onChange={(x) => onChange({ ...h, reason: x.target.value })} />
        </div>
      )}
      <div className="actions">
        {postpone && canConfirm
          ? <button className="btn primary wide" disabled={busy || !h.reason.trim()} onClick={onPostpone}>Guardar como postergada</button>
          : <button className="btn primary wide" disabled={busy || !h.decision} onClick={onNext}>Guardar y seguir</button>}
      </div>
    </section>
  );
}

function TaskCard({ t, lib, prev, locked, date, onChange, onSwap, onRemove }: {
  t: EvalTask; lib: EvalLibrary | null; prev: { date: string; task: EvalTask } | null; locked: boolean; date: string;
  onChange: (t: EvalTask) => void; onSwap: () => void; onRemove: () => void;
}) {
  const mode = t.status === 'sin_evaluar' || t.status === 'no_aplica' ? t.status : 'medir';
  const set = (p: Partial<EvalTask>) => onChange({ ...t, ...p });
  const test = lib ? [...lib.standards, ...lib.mine].find((x) => x.id === t.test_id) : null;
  const changedCond = prev && fold(condText(prev.task)) !== fold(condText(t));
  const u = t.unit ?? '';
  const side = (k: 'value' | 'left' | 'right', label: string) => (
    <div className="field">
      <label htmlFor={`${t.id}-${k}`}>{label}</label>
      <div className="ev-num"><input id={`${t.id}-${k}`} inputMode="decimal" value={str(t[k])} onChange={(x) => set({ [k]: num(x.target.value) })} /><span>{u}</span></div>
    </div>
  );
  return (
    <section className="card ev-task">
      <div className="ev-item-h">
        <b>{t.name}</b>
        <PillarTag id={t.pillar} lib={lib} />
      </div>
      {t.from?.mode === 'cambiar' && <p className="hint ev-warn">La marcaste para cambiar: ajustá las condiciones o elegí otra prueba.</p>}
      {prev && (
        <p className="hint" style={{ marginTop: 4 }}>
          Toma anterior ({shortDate(prev.date)}): {taskResult(prev.task) || 'sólo observación'}{condText(prev.task) ? ` · ${condText(prev.task)}` : ''}
        </p>
      )}
      {t.protocol && <details className="ev-proto"><summary>Cómo se hace</summary><p>{t.protocol}</p></details>}

      <div style={{ marginTop: 10 }}>
        <Seg small value={mode} onChange={(m) => set({ status: m === 'medir' ? 'pendiente' : m })}
          options={[['medir', 'Registrar'], ['sin_evaluar', 'Sin evaluar'], ['no_aplica', 'No aplica']]} />
      </div>
      {mode !== 'medir' ? (
        <p className="hint" style={{ marginTop: 8 }}>{mode === 'sin_evaluar' ? 'Queda anotado que hoy no se evaluó. No es un cero.' : 'No corresponde para este alumno. No es un cero ni un faltante.'}</p>
      ) : (
        <fieldset disabled={locked} className="ev-fs">
          <div className="fields">
            <div className="field full">
              <label htmlFor={`${t.id}-m`}>Método</label>
              <select id={`${t.id}-m`} value={t.method} onChange={(x) => set({ method: x.target.value as EvalTask['method'] })}>
                {(lib?.methods ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              {t.method === 'adaptada' && test?.origin === 'estandar' && <small>Se guarda en «Mis pruebas» como variante, sin la referencia del estándar.</small>}
            </div>
            <div className="field full">
              <label htmlFor={`${t.id}-c`}>Condiciones</label>
              <input id={`${t.id}-c`} value={t.conditions} maxLength={300} onChange={(x) => set({ conditions: x.target.value })} placeholder={test?.conditions || 'Cómo se hizo: posición, recorrido, apoyo…'} />
            </div>
            <div className="field">
              <label htmlFor={`${t.id}-a`}>Asistencia</label>
              <input id={`${t.id}-a`} value={t.assistance} maxLength={80} onChange={(x) => set({ assistance: x.target.value })} placeholder="Sin asistencia" />
            </div>
            <div className="field">
              <label htmlFor={`${t.id}-l`}>Carga extra</label>
              <div className="ev-num"><input id={`${t.id}-l`} inputMode="decimal" value={str(t.load_kg)} onChange={(x) => set({ load_kg: num(x.target.value) })} /><span>kg</span></div>
            </div>
            {changedCond && <p className="hint ev-warn" style={{ gridColumn: '1 / -1', margin: 0 }}>Cambian las condiciones respecto de la toma anterior: se sigue como serie aparte, sin calcular mejora.</p>}
            {t.unit && (t.sided ? <>{side('right', 'Derecha')}{side('left', 'Izquierda')}</> : <div className="field full" style={{ maxWidth: 220 }}>{side('value', 'Resultado').props.children}</div>)}
            {t.levels && (
              <div className="field full">
                <span className="lab">Nivel</span>
                <div className="chipset" role="group" aria-label="Nivel">
                  {(lib?.levels ?? []).map((l) => <button key={l.id} type="button" className="tog sm" aria-pressed={t.level === l.id} onClick={() => set({ level: t.level === l.id ? null : l.id })}>{l.label}</button>)}
                </div>
              </div>
            )}
            {t.extras.map((x) => (
              <div className="field" key={x.id}>
                <label htmlFor={`${t.id}-x-${x.id}`}>{x.label}{x.unit ? ` (${x.unit})` : ''}</label>
                <input id={`${t.id}-x-${x.id}`} value={t.extra_values[x.id] ?? ''} maxLength={120} onChange={(ev) => set({ extra_values: { ...t.extra_values, [x.id]: ev.target.value } })} />
              </div>
            ))}
            <div className="field full">
              <label htmlFor={`${t.id}-n`}>Observación</label>
              <textarea id={`${t.id}-n`} rows={2} value={t.note} onChange={(x) => set({ note: x.target.value })} placeholder="Lo que viste: control, compensaciones, síntomas…" />
            </div>
          </div>
          <details className="ev-proto">
            <summary>Fecha y video</summary>
            <div className="fields" style={{ marginTop: 8 }}>
              <div className="field full" style={{ maxWidth: 220 }}>
                <label htmlFor={`${t.id}-d`}>Fecha en que se hizo</label>
                <input id={`${t.id}-d`} type="date" value={t.executed_on ?? date} max={todayIso()} onChange={(x) => set({ executed_on: x.target.value || null })} />
              </div>
              {(t.sided ? (['right', 'left'] as const) : (['both'] as const)).map((k) => (
                <div className="field full" key={k}>
                  <label htmlFor={`${t.id}-v-${k}`}>Video{k === 'right' ? ' · derecha' : k === 'left' ? ' · izquierda' : ''} (link, opcional)</label>
                  <input id={`${t.id}-v-${k}`} type="url" inputMode="url" value={t.video[k] ?? ''} onChange={(x) => set({ video: { ...t.video, [k]: x.target.value.trim() || null } })} placeholder="https://…" />
                </div>
              ))}
            </div>
          </details>
        </fieldset>
      )}
      <div className="actions">
        <button className="btn sm" onClick={onSwap}>Cambiar</button>
        <button className="btn sm ghost" onClick={onRemove}>Quitar</button>
      </div>
    </section>
  );
}

function DecisionStep({ d, lib, missing, dirty, busy, draft, locked, tasks, onChange, onConfirm, onSave }: {
  d: EvalDecision; lib: EvalLibrary | null; missing: string[]; dirty: boolean; busy: boolean; draft: boolean; locked: boolean; tasks: EvalTask[];
  onChange: (d: EvalDecision) => void; onConfirm: () => void; onSave: () => void;
}) {
  const done = tasks.filter((t) => t.status === 'medida');
  const pr = (id: string) => lib?.priorities.find((p) => p.id === id);
  // Lo que falta se recalcula en el servidor al guardar; mientras se escribe, se mira lo básico acá.
  const local = [
    !done.length ? 'Falta al menos una tarea con un resultado o una observación.' : '',
    !d.focus.trim() ? 'Falta el foco principal.' : '', !d.reason.trim() ? 'Falta el motivo de la decisión.' : '',
  ].filter(Boolean);
  const pending = dirty ? [...new Set([...missing.filter((m) => !/tarea|foco|motivo de la decisión/i.test(m)), ...local])] : missing;
  if (locked) {
    return <section className="card"><h3 style={{ margin: 0 }}>Decisión</h3><p className="hint">Está postergada por salud. Para decidir un foco, primero cambiá la decisión en el paso Salud.</p></section>;
  }
  return (
    <section className="card">
      <h3 style={{ margin: 0 }}>¿Qué decidís?</h3>
      {done.length > 0 && (
        <div className="ev-recap">
          {done.map((t) => <div key={t.id}><b>{t.name}</b><span>{taskResult(t) || (lib?.levels.find((l) => l.id === t.level)?.label ?? 'observación')}</span></div>)}
        </div>
      )}
      <div className="fields">
        <div className="field full">
          <label htmlFor="ev-focus">Foco principal · {pr('p1')?.label ?? 'Desarrollar'}</label>
          <input id="ev-focus" value={d.focus} maxLength={200} onChange={(x) => onChange({ ...d, focus: x.target.value })} placeholder="Ej. fuerza a una pierna" />
        </div>
        <div className="field full">
          <label htmlFor="ev-reason">Motivo</label>
          <textarea id="ev-reason" rows={2} value={d.reason} onChange={(x) => onChange({ ...d, reason: x.target.value })} placeholder="Por qué esto y no otra cosa" />
        </div>
        <div className="field full">
          <label htmlFor="ev-crit">¿Cómo vas a saber que avanzó?</label>
          <textarea id="ev-crit" rows={2} value={d.criterion} onChange={(x) => onChange({ ...d, criterion: x.target.value })} placeholder="Algo que se pueda ver: «baja 10 veces por lado sin apoyarse»" />
        </div>
        <div className="field full" style={{ maxWidth: 220 }}>
          <label htmlFor="ev-rev">Fecha de revisión</label>
          <input id="ev-rev" type="date" value={d.review_on ?? ''} onChange={(x) => onChange({ ...d, review_on: x.target.value || null })} />
        </div>
      </div>
      <details className="ev-proto" open={Boolean(d.accompany || d.maintain) || undefined}>
        <summary>Acompañar y mantener (opcional)</summary>
        <div className="fields" style={{ marginTop: 8 }}>
          <div className="field full">
            <label htmlFor="ev-p2">{pr('p2')?.label ?? 'Acompañar'}</label>
            <input id="ev-p2" value={d.accompany} maxLength={200} onChange={(x) => onChange({ ...d, accompany: x.target.value })} placeholder={pr('p2')?.hint} />
          </div>
          <div className="field full">
            <label htmlFor="ev-p3">{pr('p3')?.label ?? 'Mantener'}</label>
            <input id="ev-p3" value={d.maintain} maxLength={200} onChange={(x) => onChange({ ...d, maintain: x.target.value })} placeholder={pr('p3')?.hint} />
          </div>
        </div>
      </details>
      {pending.length > 0 && <ul className="ev-missing">{pending.map((m) => <li key={m}>{m}</li>)}</ul>}
      <div className="actions">
        {draft
          ? <button className="btn primary wide" disabled={busy || pending.length > 0} onClick={onConfirm}>Confirmar evaluación</button>
          : <button className="btn primary wide" disabled={busy || !dirty || pending.length > 0} onClick={onSave}>Guardar corrección</button>}
      </div>
      {draft && <p className="hint" style={{ marginTop: 8 }}>Al confirmar, los resultados pasan al perfil. El alumno no ve nada hasta que la publiques.</p>}
    </section>
  );
}

/** La tarjeta que ve el alumno. */
export function ProcessCard({ c, preview }: { c: Pick<StudentCycle, 'cycle' | 'title' | 'why' | 'practice' | 'how' | 'review_on' | 'results'>; preview?: boolean }) {
  return (
    <section className={`card proc${preview ? ' preview' : ''}`}>
      <span className="proc-tag">Mi proceso · Ciclo {c.cycle}</span>
      <h2>{c.title || 'Tu objetivo'}</h2>
      {c.why && <div className="proc-q"><span>¿Por qué hacemos esto?</span><p>{c.why}</p></div>}
      {c.practice && <div className="proc-q"><span>¿Qué vamos a practicar?</span><p>{c.practice}</p></div>}
      {c.how && <div className="proc-q"><span>¿Cómo sabremos que avanzaste?</span><p>{c.how}</p></div>}
      {c.results.length > 0 && (
        <div className="proc-q"><span>Tu punto de partida</span>
          {c.results.map((r) => <p key={r.name + r.date}><b>{r.name}</b>: {r.text} <small>({shortDate(r.date)})</small></p>)}
        </div>
      )}
      {c.review_on && <div className="proc-rev"><span>Próxima revisión</span><b>{longDate(c.review_on)}</b></div>}
    </section>
  );
}

function ShareStep({ e, suggested, studentName, busy, missing, dirty, onSummary, onTasks, onPublish, onUnpublish, onSave }: {
  e: Evaluation; suggested: EvalSummary; studentName: string; busy: boolean; missing: string[]; dirty: boolean;
  onSummary: (s: EvalSummary) => void; onTasks: (t: EvalTask[]) => void; onPublish: () => void; onUnpublish: () => void; onSave: () => void;
}) {
  if (e.status === 'borrador') {
    return <section className="card"><h3 style={{ margin: 0 }}>Compartir</h3><p className="hint">Primero confirmá la evaluación en el paso Decisión. Después revisás acá lo que va a ver {studentName}.</p></section>;
  }
  if (e.health.decision === 'postergar') {
    return <section className="card"><h3 style={{ margin: 0 }}>Compartir</h3><p className="hint">Una evaluación postergada no tiene resumen para mostrar.</p></section>;
  }
  // Lo vacío se completa con lo que ya escribiste en objetivo y decisión.
  const s: EvalSummary = {
    title: e.summary.title || suggested.title, why: e.summary.why || suggested.why, practice: e.summary.practice || suggested.practice,
    how: e.summary.how || suggested.how, review_on: e.summary.review_on ?? suggested.review_on,
  };
  const set = (p: Partial<EvalSummary>) => onSummary({ ...s, ...p });
  const shareable = e.tasks.filter((t) => t.status === 'medida' && (taskResult(t) || t.level != null));
  const published = e.status === 'publicada';
  return (
    <>
      <section className="card">
        <h3 style={{ margin: 0 }}>Lo que va a ver {studentName}</h3>
        <p className="hint">Salió de lo que ya escribiste. Revisalo y ajustá las palabras si hace falta. Las notas de salud y tus observaciones no se muestran.</p>
        <div className="fields">
          <div className="field full"><label htmlFor="sh-t">Título</label><input id="sh-t" value={s.title} maxLength={200} onChange={(x) => set({ title: x.target.value })} /></div>
          <div className="field full"><label htmlFor="sh-w">¿Por qué hacemos esto?</label><textarea id="sh-w" rows={2} value={s.why} onChange={(x) => set({ why: x.target.value })} /></div>
          <div className="field full"><label htmlFor="sh-p">¿Qué vamos a practicar?</label><textarea id="sh-p" rows={2} value={s.practice} onChange={(x) => set({ practice: x.target.value })} /></div>
          <div className="field full"><label htmlFor="sh-h">¿Cómo sabremos que avanzaste?</label><textarea id="sh-h" rows={2} value={s.how} onChange={(x) => set({ how: x.target.value })} /></div>
          <div className="field full" style={{ maxWidth: 220 }}><label htmlFor="sh-r">Próxima revisión</label><input id="sh-r" type="date" value={s.review_on ?? ''} onChange={(x) => set({ review_on: x.target.value || null })} /></div>
        </div>
        {shareable.length > 0 && (
          <div className="field" style={{ marginTop: 14 }}>
            <span className="lab">Mostrarle también estos resultados (opcional)</span>
            {shareable.map((t) => (
              <label key={t.id} className="chk-inline">
                <input type="checkbox" checked={t.share} onChange={() => onTasks(e.tasks.map((x) => (x.id === t.id ? { ...x, share: !x.share } : x)))} /> {t.name}: {taskResult(t) || 'nivel'}
              </label>
            ))}
          </div>
        )}
      </section>
      <p className="sect-lab" style={{ margin: '16px 0 6px' }}>Vista previa</p>
      <ProcessCard preview c={{ cycle: e.cycle, ...s, results: e.tasks.filter((t) => t.share && t.status === 'medida').map((t) => ({ name: t.name, date: t.executed_on ?? e.date, text: taskResult(t) })) }} />
      {missing.length > 0 && !s.title && <ul className="ev-missing">{missing.map((m) => <li key={m}>{m}</li>)}</ul>}
      <div className="actions">
        {published ? (
          <>
            <button className="btn primary" disabled={busy || !dirty} onClick={onSave}>Guardar cambios</button>
            <button className="btn" disabled={busy} onClick={onUnpublish}>Dejar de mostrarla</button>
          </>
        ) : <button className="btn primary wide" disabled={busy || !s.title.trim()} onClick={onPublish}>Publicar para {studentName}</button>}
      </div>
      <p className="hint" style={{ marginTop: 8 }}>{published ? `${studentName} la ve en su Progreso.` : `Al publicar aparece en el Progreso de ${studentName}.`} Este mismo resumen se puede usar en el informe de cuatro semanas.</p>
    </>
  );
}

// ── biblioteca ──────────────────────────────────────────────────────────────

function TestRow({ t, lib, onClick }: { t: EvalTest; lib: EvalLibrary | null; onClick: () => void }) {
  return (
    <button className="frow ev-stu" onClick={onClick}>
      <span className="fw">
        <b>{t.name}</b>
        <small>
          {[t.unit ? `se mide en ${t.unit}` : t.levels ? 'por nivel' : 'observación', t.sided ? 'por lado' : '', t.reference ? `referencia ${nf(t.reference.value)} ${t.reference.unit}` : '', t.variant_of ? 'variante' : ''].filter(Boolean).join(' · ')}
        </small>
      </span>
      <PillarTag id={t.pillar} lib={lib} />
    </button>
  );
}

function TestList({ lib, onPick }: { lib: EvalLibrary; onPick: (t: EvalTest) => void }) {
  const [tab, setTab] = useState<'estandar' | 'propia'>('estandar');
  const [pillar, setPillar] = useState<Pillar | null>(null);
  const list = (tab === 'estandar' ? lib.standards : lib.mine).filter((t) => !pillar || t.pillar === pillar);
  return (
    <>
      <Seg small value={tab} onChange={setTab} options={[['estandar', 'Estándares'], ['propia', `Mis pruebas${lib.mine.length ? ` · ${lib.mine.length}` : ''}`]]} />
      <div className="filters" role="group" aria-label="Filtrar por pilar">
        <button className="tog" aria-pressed={!pillar} onClick={() => setPillar(null)}>Todas</button>
        {lib.pillars.map((p) => <button key={p.id} className="tog" aria-pressed={pillar === p.id} onClick={() => setPillar(pillar === p.id ? null : p.id)}>{p.label}</button>)}
      </div>
      {pillar && <p className="hint" style={{ margin: '0 0 6px' }}>{lib.pillars.find((p) => p.id === pillar)?.hint}</p>}
      <div className="rows">
        {list.map((t) => <TestRow key={t.id} t={t} lib={lib} onClick={() => onPick(t)} />)}
        {!list.length && <p className="empty">{tab === 'propia' ? 'Todavía no creaste pruebas propias.' : 'No hay estándares en este pilar.'}</p>}
      </div>
    </>
  );
}

function PickerSheet({ lib, onClose, onPick, onCreate }: { lib: EvalLibrary | null; onClose: () => void; onPick: (t: EvalTest) => void; onCreate: () => void }) {
  return (
    <Sheet title="Elegir de biblioteca" onClose={onClose}>
      {!lib ? <Skeleton /> : <TestList lib={lib} onPick={onPick} />}
      <button className="btn wide" style={{ marginTop: 12 }} onClick={() => { onClose(); onCreate(); }}>{Icon.plus} Crear tarea propia</button>
    </Sheet>
  );
}

function LibrarySheet({ onClose, toast }: { onClose: () => void; toast: (m: string) => void }) {
  const [lib, setLib] = useState<EvalLibrary | null>(null);
  const [edit, setEdit] = useState<EvalTest | 'new' | null>(null);
  const load = useCallback(() => { evalApi.library().then(setLib).catch(() => undefined); }, []);
  useEffect(load, [load]);
  if (edit && lib) {
    return <TestSheet lib={lib} entry={edit === 'new' ? null : edit} onClose={() => setEdit(null)} toast={toast} onSaved={() => { setEdit(null); load(); }} onUse={(t) => setEdit(t)} />;
  }
  return (
    <Sheet title="Mi biblioteca" onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>Los estándares vienen armados. «Mis pruebas» son las que creás vos: se guardan el nombre, el protocolo y los campos, nunca datos de un alumno.</p>
      {!lib ? <Skeleton /> : <TestList lib={lib} onPick={setEdit} />}
      <button className="btn primary wide" style={{ marginTop: 12 }} onClick={() => setEdit('new')}>{Icon.plus} Crear prueba propia</button>
    </Sheet>
  );
}

/** Crear o editar una prueba propia. Un estándar se ve, pero no se edita: se adapta como variante al usarlo. */
function TestSheet({ lib, entry, onClose, onSaved, onUse, toast }: {
  lib: EvalLibrary; entry?: EvalTest | null; onClose: () => void; onSaved: (t: EvalTest) => void; onUse: (t: EvalTest) => void; toast: (m: string) => void;
}) {
  const readOnly = entry?.origin === 'estandar';
  const [name, setName] = useState(entry?.name ?? '');
  const [pillar, setPillar] = useState<Pillar>(entry?.pillar ?? 'fuerza');
  const [unit, setUnit] = useState<string>(entry ? entry.unit ?? '' : 'reps');
  const [sided, setSided] = useState(entry?.sided ?? false);
  const [levels, setLevels] = useState(entry?.levels ?? false);
  const [protocol, setProtocol] = useState(entry?.protocol ?? '');
  const [conditions, setConditions] = useState(entry?.conditions ?? '');
  const [extras, setExtras] = useState(entry?.extras ?? []);
  const [extra, setExtra] = useState('');
  const [similar, setSimilar] = useState<EvalTest[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Antes de duplicar: se buscan parecidas mientras se escribe el nombre.
  useEffect(() => {
    if (entry || name.trim().length < 3) { setSimilar([]); return; }
    const h = window.setTimeout(() => { evalApi.similar(name).then((r) => setSimilar(r.similar)).catch(() => setSimilar([])); }, 350);
    return () => window.clearTimeout(h);
  }, [name, entry]);
  const body: EvalTestBody = useMemo(() => ({ name: name.trim(), pillar, unit: unit || null, sided, levels, protocol: protocol.trim(), conditions: conditions.trim(), extras }),
    [name, pillar, unit, sided, levels, protocol, conditions, extras]);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = entry ? await evalApi.saveTest(entry.id, body) : await evalApi.createTest({ ...body, confirm_new: true });
      toast(entry ? 'Prueba actualizada' : 'Guardada en Mis pruebas');
      onSaved(r.test);
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  const archive = async () => {
    if (!entry || !(await ask({ title: `¿Quitar «${entry.name}» de Mis pruebas?`, body: 'Lo ya evaluado con esta prueba queda como está.', confirm: 'Quitar', danger: true }))) return;
    await evalApi.archiveTest(entry.id);
    toast('Prueba quitada');
    onSaved(entry);
  };
  const addExtra = () => {
    const label = extra.trim();
    if (!label || extras.length >= 8) return;
    setExtras([...extras, { id: fold(label).replace(/\s+/g, '_').slice(0, 40) || uid(), label, unit: null }]);
    setExtra('');
  };
  return (
    <Sheet title={readOnly ? entry!.name : entry ? 'Editar prueba' : 'Crear tarea propia'} onClose={onClose}>
      {readOnly ? (
        <>
          <PillarTag id={entry!.pillar} lib={lib} />
          <p style={{ margin: '10px 0 0' }}>{entry!.protocol}</p>
          <dl className="dl">
            <dt>Se registra</dt><dd>{[entry!.unit ? `medida en ${entry!.unit}` : '', entry!.levels ? 'nivel (4 escalones)' : '', 'observación'].filter(Boolean).join(' + ')}{entry!.sided ? ', por lado' : ''}</dd>
            {entry!.conditions && <><dt>Controlar</dt><dd>{entry!.conditions}</dd></>}
            <dt>Referencia</dt><dd>{entry!.reference ? `${nf(entry!.reference.value)} ${entry!.reference.unit}. Es una guía: no aprueba ni desaprueba.` : 'Todavía sin definir: se guarda el resultado sin calificarlo.'}</dd>
          </dl>
          <p className="hint">Los estándares no se editan. Si necesitás cambiar el protocolo, al usarla elegí el método «Variante adaptada» y queda guardada en Mis pruebas.</p>
        </>
      ) : (
        <>
          <div className="fields" style={{ marginTop: 0 }}>
            <div className="field full">
              <label htmlFor="tx-name">Nombre</label>
              <input id="tx-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Ej. Subida a un escalón" />
            </div>
            {similar.length > 0 && (
              <div className="field full ev-sim">
                <span className="lab">Ya hay parecidas. ¿Es alguna de estas?</span>
                {similar.map((t) => <button key={t.id} type="button" className="btn sm" onClick={() => onUse(t)}>Usar «{t.name}»{t.origin === 'estandar' ? ' (estándar)' : ''}</button>)}
                <small>Si es otra cosa, seguí: se guarda como prueba nueva.</small>
              </div>
            )}
            <div className="field full">
              <span className="lab">Pilar</span>
              <div className="chipset" role="group" aria-label="Pilar">
                {lib.pillars.map((p) => <button key={p.id} type="button" className="tog sm" aria-pressed={pillar === p.id} onClick={() => setPillar(p.id)}>{p.label}</button>)}
              </div>
              <small>{lib.pillars.find((p) => p.id === pillar)?.hint}</small>
            </div>
            <div className="field full">
              <span className="lab">¿Cómo se registra?</span>
              <div className="chipset" role="group" aria-label="Unidad de medida">
                <button type="button" className="tog sm" aria-pressed={!unit} onClick={() => setUnit('')}>Sin número</button>
                {lib.units.map((u) => <button key={u} type="button" className="tog sm" aria-pressed={unit === u} onClick={() => setUnit(u)}>{u}</button>)}
              </div>
              <label className="chk-inline" style={{ marginTop: 8 }}><input type="checkbox" checked={sided} disabled={!unit} onChange={() => setSided(!sided)} /> Se mide de un lado por vez (derecha e izquierda)</label>
              <label className="chk-inline"><input type="checkbox" checked={levels} onChange={() => setLevels(!levels)} /> Usar la escala de 4 niveles (con asistencia → adaptable)</label>
              <small>Siempre se puede sumar una observación escrita.</small>
            </div>
            <div className="field full">
              <label htmlFor="tx-proto">Protocolo: cómo se hace</label>
              <textarea id="tx-proto" rows={3} value={protocol} onChange={(e) => setProtocol(e.target.value)} />
            </div>
            <div className="field full">
              <label htmlFor="tx-cond">Qué controlar para poder comparar</label>
              <input id="tx-cond" value={conditions} maxLength={300} onChange={(e) => setConditions(e.target.value)} placeholder="Ej. altura del escalón y apoyo de manos" />
            </div>
            <div className="field full">
              <span className="lab">Otros datos para anotar (opcional)</span>
              {extras.length > 0 && <div className="chipset">{extras.map((x) => <button key={x.id} type="button" className="tog sm" aria-pressed="true" onClick={() => setExtras(extras.filter((y) => y.id !== x.id))}>{x.label} ✕</button>)}</div>}
              <div style={{ display: 'flex', gap: 8 }}>
                <input value={extra} maxLength={40} onChange={(e) => setExtra(e.target.value)} placeholder="Ej. esfuerzo percibido" aria-label="Nombre del dato" style={{ flex: 1, minWidth: 0 }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addExtra(); } }} />
                <button type="button" className="btn sm" onClick={addExtra} disabled={!extra.trim()}>Agregar</button>
              </div>
            </div>
          </div>
          {err && <p className="err">{err}</p>}
          <button className="btn primary wide" disabled={busy || name.trim().length < 2} onClick={save}>{busy ? 'Guardando…' : entry ? 'Guardar' : 'Guardar y usar'}</button>
          {entry && <button className="linkbtn" style={{ marginTop: 10 }} onClick={archive}>Quitar de Mis pruebas</button>}
          {!entry && <p className="hint" style={{ marginTop: 8 }}>Queda en Mis pruebas para reutilizarla. No se convierte en estándar ni cambia las prioridades de nadie.</p>}
        </>
      )}
    </Sheet>
  );
}

// ── alumno ──────────────────────────────────────────────────────────────────

/** Progreso del alumno: sólo los resúmenes publicados. */
export function MyProcess() {
  const [cycles, setCycles] = useState<StudentCycle[] | null>(null);
  useEffect(() => { evalApi.mine().then((r) => setCycles(r.cycles)).catch(() => setCycles([])); }, []);
  if (!cycles?.length) return null;
  const [current, ...older] = cycles;
  return (
    <>
      <ProcessCard c={current!} />
      {older.length > 0 && (
        <details className="card ld-det">
          <summary><b>Ciclos anteriores</b><span>+</span></summary>
          {older.map((c) => <ProcessCard key={c.id} c={c} preview />)}
        </details>
      )}
    </>
  );
}

/** Ficha → Datos: acceso corto a las evaluaciones del alumno. */
export function EvalSummaryCard({ studentId, onOpen }: { studentId: string; onOpen: () => void }) {
  const [d, setD] = useState<EvalStudent | null>(null);
  useEffect(() => { evalApi.student(studentId).then(setD).catch(() => setD(null)); }, [studentId]);
  return (
    <section className="card">
      <div className="card-h"><h2>Evaluaciones</h2>{d?.last && <StatusPill row={d.last} />}</div>
      {!d ? <div className="skel"><i style={{ height: 40 }} /></div> : d.last ? (
        <p className="hint">{d.last.postponed ? 'Postergada por salud' : d.last.focus || d.last.title || 'Sin foco'} · {shortDate(d.last.date)}{d.last.review_on ? ` · revisión ${shortDate(d.last.review_on)}` : ''}</p>
      ) : <p className="hint">{d.draft ? 'Tiene una evaluación en borrador.' : 'Todavía no tiene evaluaciones.'}</p>}
      <div className="actions"><button className="btn primary" onClick={onOpen}>{Icon.eval} {d?.draft ? 'Seguir con la evaluación' : d?.last ? 'Ver o reevaluar' : 'Nueva evaluación'}</button></div>
    </section>
  );
}
