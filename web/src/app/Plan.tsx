import { ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../api';
import {
  cloneRoutine, keepIds, routineToText, coachApi, ExerciseEntry, longDate, PreviewSession, Profile, relDays, ReviewData, Routine, Session, shortDate,
  StudentListItem, todayIso, cap, firstName, CHANGE_CATEGORIES, ChangeCategory, DAY2, DAY_LONG_MON, dayNames, perWeek,
} from './data';
import { StudentPicker } from './StudentPicker';
import { Avatar } from './social';
import { RoutineCompact, SessionNotes } from './RoutineView';
import { DoneList, hasDone } from './Done';
import { cleanRoutine, newBlock, RoutineBuilder, routineCount } from './RoutineBuilder';
import { DateInput, Icon, Seg, Sheet, TopHeader } from './ui';
import { ask } from './dialog';
import { ClassReview } from './ClassReview';

type Start = 'prev' | 'blank' | 'paste';

/**
 * Borrador de lo que se está programando, guardado en el dispositivo a medida que se escribe.
 * Si la app se cierra, se recarga o se vence la sesión, al volver a Planificar está todo como quedó.
 */
interface Draft {
  v: 1; at: number; editingId: string | null; ids: string[]; date: string; status: 'planned' | 'done'; title: string;
  routine: Routine; start: Start | null; baseId: string | null; mode: 'bloques' | 'texto'; text: string; textDirty: boolean;
  why: ChangeCategory | null; whyText: string;
  /** Asignación semanal: se repite los días elegidos, desde la fecha y hasta `until` ('' = sin fecha de fin). */
  repeat?: boolean; days?: number[]; until?: string; est?: string;
}
const DRAFT_KEY = 'autonom-plan-borrador';
const DRAFT_DAYS = 14;
function readDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null;
    if (!d || d.v !== 1 || !d.routine || !Array.isArray(d.routine.blocks) || !Array.isArray(d.ids)) return null;
    if (Date.now() - d.at > DRAFT_DAYS * 86_400_000) { localStorage.removeItem(DRAFT_KEY); return null; }
    return d;
  } catch { return null; }
}
function writeDraft(d: Draft): void { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* sin lugar: se sigue sin borrador */ } }
function dropDraft(): void { try { localStorage.removeItem(DRAFT_KEY); } catch { /* nada */ } }
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
function draftWhen(at: number): string {
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = new Date();
  return d.toDateString() === today.toDateString() ? `hoy a las ${hm}` : `el ${d.getDate()}/${d.getMonth() + 1} a las ${hm}`;
}

export function PlanSession({ students, initialIds, editing, avatar, library, onSaved, onCancel, onExit, onWriting, toast }: {
  students: StudentListItem[];
  initialIds: string[];
  editing: Session | null;
  avatar: ReactNode;
  library: ExerciseEntry[];
  onSaved: (studentIds: string[], msg: string) => void;
  onCancel?: () => void;
  /** Salir de planificar (sin pestañas abajo mientras se escribe la rutina). */
  onExit?: () => void;
  /** Avisa cuando hay una rutina abierta: la app esconde la barra de abajo para dar lugar. */
  onWriting?: (on: boolean) => void;
  toast: (m: string) => void;
}) {
  // Borrador que quedó de antes. Se retoma solo si es de lo mismo que se abre ahora (la misma sesión en edición,
  // o una sesión nueva para los mismos alumnos o sin alumno elegido); si no, se ofrece arriba sin pisar nada.
  const [found] = useState<Draft | null>(() => {
    const d = readDraft();
    if (!d) return null;
    if (editing) return d.editingId === editing.id ? d : null;
    return d.editingId ? null : d.ids.every((id) => students.length === 0 || students.some((s) => s.id === id)) ? d : null;
  });
  const [d0] = useState<Draft | null>(() => (found && (editing || !initialIds.length || sameIds(initialIds, found.ids)) ? found : null));
  const [offer, setOffer] = useState<Draft | null>(found && !d0 ? found : null);
  const [ids, setIds] = useState<string[]>(d0?.ids ?? editing?.participant_ids ?? initialIds);
  // Últimos alumnos abiertos en Planificar (se guardan en el servidor: valen en cualquier dispositivo).
  const [recents, setRecents] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [why, setWhy] = useState<ChangeCategory | null>(d0?.why ?? null);
  const [whyText, setWhyText] = useState(d0?.whyText ?? '');
  const remember = (id: string) => { coachApi.pushPlanRecent(id).then((r) => setRecents(r.ids)).catch(() => undefined); };
  useEffect(() => {
    coachApi.planRecent().then((r) => setRecents(r.ids)).catch(() => undefined);
    if (!editing && initialIds[0]) remember(initialIds[0]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (id: string) => { setIds([id]); setAdding(false); remember(id); };
  const firstStudent = students.find((s) => s.id === ids[0]);
  const [date, setDate] = useState(d0?.date ?? editing?.date ?? todayIso());
  // Lo habitual es cargar la sesión que acaba de dar: arranca en "Registrar". Al editar, queda como estaba.
  const [status, setStatus] = useState<'planned' | 'done'>(d0?.status ?? editing?.status ?? 'done');
  const [title, setTitle] = useState(d0?.title ?? editing?.title ?? '');
  // Asignar: lo habitual es elegir los días de la semana; «un solo día» sigue estando.
  const [repeat, setRepeat] = useState(d0?.repeat ?? true);
  const [days, setDays] = useState<number[]>(d0?.days ?? []);
  const [until, setUntil] = useState(d0?.until ?? '');
  const [est, setEst] = useState(d0?.est ?? (editing?.routine.est_min ? String(editing.routine.est_min) : ''));
  const weekly = !editing && status === 'planned' && repeat;
  const toggleDay = (i: number) => setDays((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].sort((a, b) => a - b)));
  const estMin = est.trim() && Number.isFinite(Number(est)) ? Math.min(600, Math.max(1, Math.round(Number(est)))) : null;
  const [routine, setRoutine] = useState<Routine | null>(d0 ? d0.routine : editing ? cloneKeepIds(editing.routine) : null);
  const [start, setStart] = useState<Start | null>(d0 ? d0.start : editing ? 'prev' : null);
  // Sesión que se usó como base: no se repite en el panel de referencia (ya está en la hoja).
  const [baseId, setBaseId] = useState<string | null>(d0?.baseId ?? null);
  const [ref, setRef] = useState<Profile | null>(null);
  const writing = routine != null;
  useEffect(() => { onWriting?.(writing); }, [writing, onWriting]);
  useEffect(() => () => onWriting?.(false), [onWriting]);
  // Editar todo como texto (sin bloques), con el formato de siempre.
  const [mode, setMode] = useState<'bloques' | 'texto'>(d0?.mode ?? 'bloques');
  const [text, setText] = useState(d0?.text ?? '');
  const [textDirty, setTextDirty] = useState(d0?.textDirty ?? false);
  useEffect(() => { if (d0) toast(`Recuperé lo que estabas armando ${draftWhen(d0.at)}`); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Lo que se va armando queda guardado en el dispositivo (un instante después de cada cambio, y al salir de la app).
  // Al editar una sesión, recién cuando se le cambia algo: abrirla para mirar no deja borrador.
  const touched = useRef(Boolean(d0) || !editing);
  const first = useRef(true);
  const snapshot = useRef<Draft | null>(null);
  const saved = useRef(false);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    touched.current = true;
  }, [routine, text, title, date, status, ids, why, whyText, repeat, days, until, est]);
  useEffect(() => {
    snapshot.current = routine && ids.length && touched.current && (routineCount(routine) > 0 || (mode === 'texto' && text.trim() !== ''))
      ? { v: 1, at: Date.now(), editingId: editing?.id ?? null, ids, date, status, title, routine, start, baseId, mode, text, textDirty, why, whyText, repeat, days, until, est }
      : null;
    if (!snapshot.current) return;
    const t = window.setTimeout(() => { if (snapshot.current && !saved.current) writeDraft(snapshot.current); }, 400);
    return () => window.clearTimeout(t);
  }, [routine, ids, date, status, title, start, baseId, mode, text, textDirty, why, whyText, editing?.id, repeat, days, until, est]);
  useEffect(() => {
    const flush = () => { if (snapshot.current && !saved.current) writeDraft(snapshot.current); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', flush); flush(); };
  }, []);
  const discard = () => { saved.current = true; snapshot.current = null; dropDraft(); };

  const leave = onCancel ?? onExit;
  const back = leave && writing
    ? async () => {
        if (await ask({ title: '¿Salir sin guardar?', body: 'Se descarta la rutina que estabas armando.', confirm: 'Salir sin guardar', cancel: 'Seguir armando', danger: true })) { discard(); leave(); }
      }
    : leave;
  const [refIdx, setRefIdx] = useState(0);
  const [refOpen, setRefOpen] = useState(true);
  const [pasting, setPasting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toText = () => { if (routine) { setText(routineToText(routine)); setTextDirty(false); setMode('texto'); } };
  /** Cambia la rutina entera (usar otra sesión como base, pegar texto): si se está editando como texto, el texto también. */
  const replaceRoutine = (r: Routine) => {
    setRoutine(r);
    setText(routineToText(r));
    setTextDirty(false);
  };
  /** Lee el texto y devuelve la rutina (o null si no se pudo). */
  const readText = async (): Promise<Routine | null> => {
    if (!routine) return null;
    if (!textDirty) return routine;
    if (!text.trim()) { setErr('El texto está vacío.'); return null; }
    try {
      const r = await coachApi.preview(text, ids, date);
      const first = r.sessions[0];
      if (!first || r.sessions.length > 1) { setErr('Escribí una sola sesión (sin fechas en el medio).'); return null; }
      const next = editing ? keepIds(routine, first.routine) : cloneRoutine(first.routine);
      setRoutine(next);
      setTextDirty(false);
      return next;
    } catch (e) { setErr((e as ApiError).message); return null; }
  };
  const toBlocks = async () => {
    setBusy(true); setErr('');
    const r = await readText();
    setBusy(false);
    if (r) setMode('bloques');
  };

  // La sesión anterior del primer alumno elegido, como referencia.
  useEffect(() => {
    setRef(null);
    setRefIdx(0);
    if (!ids[0]) return;
    let live = true;
    coachApi.student(ids[0]).then((p) => { if (live) setRef(p); }).catch(() => undefined);
    return () => { live = false; };
  }, [ids[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  // La referencia es lo último que pasó: las fechas futuras de una programación semanal que todavía no empezó no cuentan.
  const refSessions = useMemo(
    () => (ref?.sessions ?? [])
      .filter((s) => s.id !== editing?.id && s.id !== baseId
        && !(s.plan_id && s.date > todayIso() && !s.completions.some((c) => c.completed_at || c.checks.length)))
      .slice(-4).reverse(),
    [ref, editing?.id, baseId],
  );
  useEffect(() => { setRefIdx(0); }, [baseId]);
  // Todas las sesiones anteriores del alumno, de la más vieja a la más nueva, para leerlas arriba de la hoja (como en sus notas).
  const history = useMemo(
    () => (ref?.sessions ?? []).filter((s) => s.id !== editing?.id && s.date <= (editing?.date ?? date)),
    [ref, editing, date],
  );
  const refSession = refSessions[refIdx];
  const participants = students.filter((s) => ids.includes(s.id)).map((s) => ({ id: s.id, name: s.name }));

  const pick = async (k: Start) => {
    if (routine && routineCount(routine) > 0 && !(await ask({ title: '¿Reemplazar lo que armaste?', body: 'Se pierde la rutina que tenés hasta ahora.', confirm: 'Reemplazar' }))) return;
    if (k === 'prev') {
      if (!refSession) { toast('Todavía no hay una sesión anterior: arrancá en blanco.'); return; }
      replaceRoutine(cloneRoutine(refSession.routine));
      setBaseId(refSession.id);
      if (!est && refSession.routine.est_min) setEst(String(refSession.routine.est_min));
    } else if (k === 'blank') {
      replaceRoutine({ blocks: [newBlock('list'), newBlock('circuit'), newBlock('superset')] });
      setBaseId(null);
    } else {
      setPasting(true);
      return;
    }
    setStart(k);
  };

  const toggle = (id: string) => setIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const count = routine ? routineCount(routine) : 0;

  // Con la rutina ya guardada: si usa ejercicios que el profe todavía no validó, se ofrece revisarlos.
  // Nunca frena el guardado: si no hay pendientes (o la consulta falla), sigue como siempre.
  const [review, setReview] = useState<{ data: ReviewData; msg: string } | null>(null);
  const finish = async (saved: Routine, msg: string) => {
    discard();
    let data: ReviewData | null = null;
    try { data = await coachApi.reviewExercises(saved); } catch { /* la revisión es opcional */ }
    if (data?.pending.length) setReview({ data, msg });
    else onSaved(ids, msg);
  };
  const closeReview = (validated: number) => {
    const msg = review?.msg ?? '';
    setReview(null);
    onSaved(ids, validated ? `${msg} · ${validated === 1 ? '1 ejercicio validado' : `${validated} ejercicios validados`}` : msg);
  };

  const save = async () => {
    if (!routine) return;
    setBusy(true); setErr('');
    try {
      const base = mode === 'texto' ? await readText() : routine;
      if (!base) return;
      const clean: Routine = { ...cleanRoutine(base), est_min: estMin };
      if (weekly) {
        if (!days.length) { setErr('Elegí al menos un día de entrenamiento.'); return; }
        if (until && until < date) { setErr('La fecha de fin no puede ser anterior al inicio.'); return; }
        await coachApi.createPlan({ student_ids: ids, title: title.trim() || null, routine: clean, weekdays: days, start_on: date, end_on: until || null });
        await finish(clean, `Rutina asignada: ${dayNames(days).toLowerCase()}, desde el ${shortDate(date)}`);
        return;
      }
      if (editing) {
        await coachApi.updateSession(editing.id, {
          date, title: title.trim() || null, status, participant_ids: ids, routine: clean,
          change_category: why, change_reason: whyText.trim() || null,
        });
        await finish(clean, 'Sesión actualizada');
      } else {
        await coachApi.createRoutine({ date, title: title.trim() || null, status, participant_ids: ids, routine: clean });
        await finish(clean, status === 'planned' ? `Rutina asignada para el ${shortDate(date)}` : 'Sesión registrada');
      }
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };

  const reference = (
    <section className="card plan-ref" style={{ marginTop: 0 }}>
      <div className="card-h">
        <div>
          <div className="label">Referencia</div>
          <h3 style={{ textTransform: 'uppercase' }}>{refSession ? `Sesión ${refSession.status === 'planned' && !refSession.completions.some((c) => c.completed_at) ? 'asignada' : 'anterior'}` : 'Sin sesiones previas'}</h3>
        </div>
        <button className="btn ghost sm" onClick={() => setRefOpen(!refOpen)} aria-expanded={refOpen}>{refOpen ? 'Ocultar' : 'Ver'}</button>
      </div>
      {refOpen && refSession && (
        <>
          {refSessions.length > 1 && (
            <Seg small value={String(refIdx)} onChange={(v) => setRefIdx(Number(v))}
              options={refSessions.map((s, i): [string, string] => [String(i), shortDate(s.date)])} />
          )}
          <p className="hint">{cap(longDate(refSession.date))} · {relDays(refSession.date)}{firstStudent ? ` · ${firstName(firstStudent.name)}` : ''}</p>
          {firstStudent && hasDone(refSession, firstStudent.id, ref?.done?.[refSession.id]) ? (
            <div style={{ marginTop: 10 }}>
              <DoneList session={refSession} studentId={firstStudent.id} done={ref?.done?.[refSession.id]} name={firstStudent.name} />
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gap: 8, marginTop: 8 }}><RoutineCompact routine={refSession.routine} viewer={undefined} /></div>
              <SessionNotes session={refSession} names={new Map(students.map((x) => [x.id, x.name]))} />
            </>
          )}
          <div className="actions">
            <button className="btn sm" onClick={async () => {
              if (routine && routineCount(routine) > 0 && !(await ask({ title: '¿Reemplazar lo que armaste?', body: 'Se pierde la rutina que tenés hasta ahora.', confirm: 'Reemplazar' }))) return;
              replaceRoutine(cloneRoutine(refSession.routine));
              setBaseId(refSession.id);
              setStart('prev');
            }}>{Icon.copyPrev} Usar como base</button>
          </div>
        </>
      )}
      {refOpen && !refSession && ids.length > 0 && <p className="hint">Cuando tenga sesiones, la última aparece acá para que la tengas a mano.</p>}
    </section>
  );

  return (
    <>
      <TopHeader title={editing ? 'Editar sesión' : 'Planificar'} onBack={writing ? back : onCancel} right={avatar}
        sub={<span>{editing ? cap(longDate(editing.date)) : 'Armá la próxima sesión por bloques'}</span>} />

      {offer && (
        <div className="phase warn" style={{ marginTop: 4, marginBottom: 10 }}>
          <span className="ph-tag">Sin guardar</span>
          <div>
            Quedó una rutina a medio armar {draftWhen(offer.at)}
            {(() => { const n = students.filter((s) => offer.ids.includes(s.id)).map((s) => firstName(s.name)); return n.length ? ` para ${n.join(' y ')}` : ''; })()}.
            <div className="actions" style={{ marginTop: 8 }}>
              <button className="btn sm primary" onClick={() => {
                setIds(offer.ids); setDate(offer.date); setStatus(offer.status); setTitle(offer.title); setRoutine(offer.routine); setStart(offer.start);
                setRepeat(offer.repeat ?? true); setDays(offer.days ?? []); setUntil(offer.until ?? ''); setEst(offer.est ?? '');
                setBaseId(offer.baseId); setMode(offer.mode); setText(offer.text); setTextDirty(offer.textDirty); setOffer(null);
              }}>Seguir con esa</button>
              <button className="btn sm ghost" onClick={() => { dropDraft(); setOffer(null); }}>Descartarla</button>
            </div>
          </div>
        </div>
      )}

      <section className="card" style={{ marginTop: 4 }}>
        {!ids.length ? (
          <>
            <h2>¿Con quién trabajás?</h2>
            {students.length
              ? <div style={{ marginTop: 10 }}><StudentPicker students={students} recents={recents} onPick={choose} /></div>
              : <p className="hint">Primero creá un alumno en la pestaña Alumnos.</p>}
          </>
        ) : (
        <>
        <div className="who-sel">
          {participants.map((p) => (
            <span key={p.id} className="who-chip">
              <Avatar id={p.id} name={p.name} size={30} />
              <b>{p.name}</b>
              {ids.length > 1 && <button className="xbtn" aria-label={`Quitar a ${p.name}`} onClick={() => toggle(p.id)}>{Icon.x}</button>}
            </span>
          ))}
          <button className="linkbtn" onClick={() => { setIds([]); setAdding(false); }}>Cambiar</button>
        </div>
        {adding
          ? <div style={{ marginTop: 8 }}><StudentPicker students={students} exclude={ids} label="Sumar un alumno a la sesión" autoFocus
              onPick={(id) => { setIds((p) => [...p, id]); setAdding(false); }} /></div>
          : <button className="btn sm ghost" style={{ marginTop: 6, paddingLeft: 0 }} onClick={() => setAdding(true)}>{Icon.plus} Entrena con alguien más</button>}
        <div className="fields">
          <div className="field full">
            <span className="lab">¿Cómo queda?</span>
            <Seg small value={status} onChange={setStatus}
              options={[['done', 'Registrar: ya la hicieron'], ['planned', 'Asignar: la hace y la tilda']]} />
          </div>
          {weekly && (
            <div className="field full">
              <span className="lab">Días de entrenamiento</span>
              <div className="daychips" role="group" aria-label="Días de entrenamiento">
                {DAY2.map((l, i) => <button key={i} type="button" aria-pressed={days.includes(i)} aria-label={DAY_LONG_MON[i]} onClick={() => toggleDay(i)}>{l}</button>)}
              </div>
              <small className={days.length ? 'daysum' : undefined}>{days.length ? <><b>{perWeek(days.length)}</b>{days.length < 7 ? ` · ${dayNames(days)}` : ''}</> : 'Elegí al menos un día.'}</small>
            </div>
          )}
          <div className="field">
            <label htmlFor="pl-date">{weekly ? 'Desde' : 'Fecha'}</label>
            <DateInput id="pl-date" value={date} onChange={(e) => setDate(e.target.value)} />
            {firstStudent?.next_session && !editing && !weekly && <small>Próxima en su agenda: {shortDate(firstStudent.next_session.date)}{firstStudent.next_session.time ? ` ${firstStudent.next_session.time}` : ''}</small>}
          </div>
          {weekly && (
            <div className="field">
              <label htmlFor="pl-until">Hasta</label>
              <DateInput id="pl-until" value={until} min={date} onChange={(e) => setUntil(e.target.value)} />
              <small>{until ? <button type="button" className="linkbtn" onClick={() => setUntil('')}>Dejar sin fecha de fin</button> : 'Sin fecha de fin'}</small>
            </div>
          )}
          <div className="field">
            <label htmlFor="pl-title">Título (opcional)</label>
            <input id="pl-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej. Hombros" />
          </div>
          <div className="field">
            <label htmlFor="pl-est">Duración estimada (opcional)</label>
            <input id="pl-est" type="number" inputMode="numeric" min={1} max={600} value={est} onChange={(e) => setEst(e.target.value)} placeholder="Minutos, ej. 55" />
          </div>
          {!editing && status === 'planned' && (
            <div className="field full">
              <button type="button" className="linkbtn" onClick={() => setRepeat(!repeat)}>{repeat ? 'Asignarla para un solo día' : 'Repetirla cada semana'}</button>
            </div>
          )}
        </div>
        </>
        )}
      </section>

      {ids.length > 0 && (
      <div className="plan-grid" style={{ marginTop: 12 }}>
        <div>
          {!editing && (
            <section className="card" style={{ marginTop: 0 }}>
              <h2>Empezar desde</h2>
              <div className="startrow">
                <button className="startopt" aria-pressed={start === 'prev'} onClick={() => pick('prev')}>
                  {Icon.copyPrev}<b>Sesión anterior</b><span>La copia para ajustarla</span>
                </button>
                <button className="startopt" aria-pressed={start === 'blank'} onClick={() => pick('blank')}>
                  {Icon.blank}<b>Canvas en blanco</b><span>Bloques vacíos para armar</span>
                </button>
                <button className="startopt" aria-pressed={start === 'paste'} onClick={() => pick('paste')}>
                  {Icon.paste}<b>Pegar texto</b><span>Con tu formato de siempre</span>
                </button>
              </div>
            </section>
          )}
          <div className="plan-side-mobile">{reference}</div>
          {routine && (
            <div className="modebar">
              <Seg small value={mode} onChange={(m) => { if (m === 'texto') toText(); else void toBlocks(); }}
                options={[['bloques', 'Bloques'], ['texto', 'Texto']]} />
            </div>
          )}
          {routine && mode === 'bloques' && (
            <RoutineBuilder value={routine} onChange={setRoutine} library={library} participants={participants} />
          )}
          {routine && mode === 'texto' && (
            <section className="card textmode">
              <TextSheet history={history} date={editing?.date ?? date} who={firstStudent ? firstName(firstStudent.name) : null}
                value={text} onChange={(v) => { setText(v); setTextDirty(true); }} />
              <p className="hint" style={{ fontSize: 12 }}>
                Como en tus notas: movilidad separada con " - ", circuitos entre [ ] con "x2" al final (estaciones con " - ", alternados con "/"),
                bloque principal en renglones A1, A2… y "x3" abajo. Al volver a Bloques o al guardar se lee el texto; los nombres de los bloques vuelven a los de siempre.
              </p>
            </section>
          )}
        </div>
        <div className="plan-side-desk">{reference}</div>
      </div>
      )}

      {editing && routine && ids.length > 0 && (
        <section className="card">
          <h2>¿Por qué el cambio?</h2>
          <p className="hint">Opcional. Queda en el registro de cambios del alumno, junto con lo que había antes.</p>
          <div className="chipset" style={{ marginTop: 8 }}>
            {CHANGE_CATEGORIES.map(([k, l]) => (
              <button key={k} className="tog" aria-pressed={why === k} onClick={() => setWhy(why === k ? null : k)}>{l}</button>
            ))}
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="pl-why">Motivo</label>
            <input id="pl-why" value={whyText} maxLength={300} onChange={(e) => setWhyText(e.target.value)} placeholder="Ej.: molestia en la rodilla, bajo la profundidad" />
          </div>
        </section>
      )}

      {err && <p className="err">{err}</p>}
      {routine && ids.length > 0 && (
        <div className="savebar">
          <div className="meta">
            <span>{mode === 'texto' ? (textDirty ? 'Texto con cambios' : 'Texto') : `${routine.blocks.length} bloques · ${count} ejercicios`}</span>
            <span>{participants.map((p) => firstName(p.name)).join(' y ') || 'Elegí alumnos'} · {weekly ? (days.length ? perWeek(days.length).toLowerCase() : 'sin días') : shortDate(date)}</span>
          </div>
          <button className="btn primary wide" disabled={busy || !ids.length || (mode === 'bloques' && !count) || (weekly && !days.length)} onClick={save}>
            {busy ? 'Guardando…' : editing ? 'Guardar cambios' : weekly ? 'Asignar rutina' : status === 'planned' ? `Asignar rutina para el ${shortDate(date)}` : 'Guardar como hecha'}
          </button>
        </div>
      )}

      {pasting && (
        <PasteSheet ids={ids} date={date} onClose={() => setPasting(false)}
          onRoutine={(r) => { replaceRoutine(r); setBaseId(null); setStart('paste'); setPasting(false); }}
          onImported={(n) => { setPasting(false); onSaved(ids, `${n} sesiones importadas`); }} />
      )}
      {review && <ClassReview data={review.data} onClose={closeReview} />}
    </>
  );
}

/** Al editar se conservan los ids: las notas y checks de los alumnos siguen apuntando bien. */
/**
 * La hoja del modo Texto, como sus notas de siempre: arriba (subiendo) todas las
 * sesiones anteriores del alumno, para leer y copiar; abajo, la sesión que se
 * está escribiendo. Abre mostrando la sesión nueva.
 */
function TextSheet({ history, date, who, value, onChange }: {
  history: Session[]; date: string; who: string | null; value: string; onChange: (v: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const mine = useRef<HTMLDivElement>(null);
  // El cuadro crece con el texto: la que scrollea es la hoja entera.
  useLayoutEffect(() => {
    const t = area.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${Math.max(t.scrollHeight + 4, 280)}px`;
  }, [value]);
  // Al abrir (o cuando llega el historial): la hoja entera a la vista, sin quedar tapada por la barra de guardar,
  // y adentro, la sesión nueva (el historial queda arriba, para subir).
  useLayoutEffect(() => {
    const b = box.current, m = mine.current;
    if (!b || !m) return;
    b.scrollTop = Math.max(0, m.offsetTop - b.offsetTop - 8);
    const bar = document.querySelector('.savebar')?.getBoundingClientRect().height ?? 0;
    const r = b.getBoundingClientRect();
    const room = window.innerHeight - bar - 16;
    if (r.bottom > room) window.scrollBy({ top: Math.min(r.bottom - room, r.top - 12) });
  }, [history.length]);
  return (
    <div className="tsheet" ref={box}>
      {history.length > 0 && (
        <div className="tsheet-hist" aria-label="Sesiones anteriores">
          <p className="tsheet-top">{history.length === 1 ? '1 sesión anterior' : `${history.length} sesiones anteriores`}{who ? ` de ${who}` : ''} · de la más vieja a la más nueva</p>
          {history.map((s) => (
            <div key={s.id} className="tsheet-s">
              <div className="tsheet-h">{cap(longDate(s.date))}{s.title ? ` · ${s.title}` : ''}{s.status === 'planned' ? ' · asignada' : ''}</div>
              <pre>{routineToText(s.routine) || '(sin rutina)'}</pre>
            </div>
          ))}
        </div>
      )}
      <div className="tsheet-new" ref={mine}>
        <div className="tsheet-h now">Esta sesión · {cap(longDate(date))}</div>
        <textarea ref={area} className="mono" value={value} spellCheck={false} aria-label="Rutina en texto"
          onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}

function cloneKeepIds(r: Routine): Routine {
  return JSON.parse(JSON.stringify(r)) as Routine;
}

function PasteSheet({ ids, date, onClose, onRoutine, onImported }: {
  ids: string[]; date: string; onClose: () => void; onRoutine: (r: Routine) => void; onImported: (n: number) => void;
}) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<{ sessions: PreviewSession[]; warnings: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const read = async () => {
    setBusy(true); setErr('');
    try {
      const r = await coachApi.preview(text, ids, date);
      if (r.sessions.length === 1) onRoutine(cloneRoutine(r.sessions[0]!.routine));
      else setPreview(r);
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  const importAll = async () => {
    setBusy(true); setErr('');
    try {
      const r = await coachApi.saveSessions(text, ids, date);
      onImported(r.sessions.length);
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Pegar texto" onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>
        Pegá la sesión como la escribís siempre. Si pegás varias (cada una con su fecha), las podés importar todas de una como sesiones hechas.
      </p>
      <div className="field">
        <textarea className="mono" value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} spellCheck={false} autoFocus
          placeholder={'Cat/Cow - Spinal Bridge - Hip CARs\n[Rotational Plank 45s/ Crawling 1min - Copenhagen 30s+10r] x2\nA1 - Skater sq 12 + CMJ 3\nx3'} />
      </div>
      {!ids.length && <p className="err">Elegí primero para quién es.</p>}
      {err && <p className="err">{err}</p>}
      {preview ? (() => {
        const all = preview.sessions;
        const fresh = all.filter((s) => !s.existing);
        const dates = all.map((s) => s.date).sort();
        return (
        <>
          <p style={{ margin: 0 }}>
            Encontré <b>{all.length} sesiones</b> ({all.length > 6 ? `del ${shortDate(dates[0]!)} al ${shortDate(dates[dates.length - 1]!)}` : all.map((s) => shortDate(s.date)).join(', ')}).
            {fresh.length < all.length && <> <b>{all.length - fresh.length}</b> ya estaban cargadas y no se repiten.</>}
          </p>
          <button className="btn primary wide" disabled={busy || !fresh.length} onClick={importAll}>
            {busy ? 'Importando…' : !fresh.length ? 'Ya estaban todas cargadas' : fresh.length === all.length ? `Importar las ${all.length} como hechas` : `Importar las ${fresh.length} nuevas como hechas`}
          </button>
          <button className="btn wide" onClick={() => onRoutine(cloneRoutine(preview.sessions[preview.sessions.length - 1]!.routine))}>
            Usar sólo la última para editarla
          </button>
        </>
        );
      })() : (
        <button className="btn primary wide" disabled={busy || !text.trim() || !ids.length} onClick={read}>{busy ? 'Leyendo…' : 'Convertir en bloques'}</button>
      )}
    </Sheet>
  );
}
