/**
 * Wellness del alumno: Hoy · Hábitos · Progreso · Reflexión (PRD v1.0 §03–§07).
 *
 * Reglas de la pantalla: nada se da por guardado hasta que el servidor responde; si falla,
 * el dato queda a la vista con «Reintentar». No hay puntaje, ranking ni rachas.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../api';
import { cap, longDate } from '../data';
import { ask } from '../dialog';
import { Icon, Seg, Sheet, Skeleton } from '../ui';
import {
  Answer, Change, DayView, Dimension, DimensionId, Habit, HabitStatus, LogInput, Reflection, Review, Template, useWellnessApi, wellnessApi, WellnessApi, WellnessState,
} from './api';
import { collectiveNotes, CollectiveView } from './Collective';
import {
  AdherenceLine, dayValueText, DayMark, dimLabel, Draft, draftFromHabit, draftFromTemplate, emptyDraft, goalText, HABIT_STATUS, HabitEditor,
  Legend, LogSheet, Scale, scheduleText, STATUS_LABEL, WeekDots, weekRange, weekText, changeLines, clean, LibrarySheet,
} from './parts';

type View = 'hoy' | 'habitos' | 'progreso' | 'reflexion' | 'juntos';
const SKIP_KEY = 'autonom-wellness-omitido';
const BARRIERS: Array<[string, string]> = [['tiempo', 'Tiempo'], ['entorno', 'Entorno'], ['olvido', 'Olvido'], ['otra', 'Otra']];
const stored = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const store = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

/** Estado de Wellness del alumno: se pide una vez al entrar (también alimenta el aviso de la pestaña). */
export function useWellness(enabled: boolean, api: WellnessApi = wellnessApi): [WellnessState | null, (s: WellnessState) => void, string | null, () => void] {
  const [state, setState] = useState<WellnessState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    api.state().then(setState).catch((e: Error) => setError(e.message));
  }, [api]);
  useEffect(() => { if (enabled) load(); }, [enabled, load]);
  return [state, setState, error, load];
}

type EditorState =
  | { kind: 'new'; draft: Draft }
  | { kind: 'edit'; habit: Habit }
  | { kind: 'accept'; habit: Habit }
  | { kind: 'modify'; habit: Habit; review: Review };

export function WellnessTab({ state, onState, error, reload, toast }: {
  state: WellnessState | null; onState: (s: WellnessState) => void; error: string | null; reload: () => void; toast: (m: string) => void;
}) {
  const api = useWellnessApi();
  const [view, setView] = useState<View>('hoy');
  const [quiz, setQuiz] = useState(false);
  const [result, setResult] = useState(false);
  const [skippedNow, setSkipped] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [library, setLibrary] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [log, setLog] = useState<{ id: string; date: string } | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [reflWeek, setReflWeek] = useState<string | null>(null);

  if (error) return <div className="empty"><p>No se pudo cargar Wellness: {error}</p><button className="btn" onClick={reload}>Reintentar</button></div>;
  if (!state) return <Skeleton />;

  const dims = state.dimensions;
  /** El profe en su espacio personal: mismas herramientas, sin nada de «compartir con el profe». */
  const self = Boolean(state.self);
  const mode = self ? 'coach' : 'student';
  const skipKey = self ? `${SKIP_KEY}-profe` : SKIP_KEY;
  const skipped = skippedNow || stored(skipKey) === '1';
  const byId = (id: string | null) => state.habits.find((h) => h.id === id);
  /** Aplica un cambio: sólo si el servidor lo guardó se actualiza la pantalla. */
  const run = async (fn: () => Promise<WellnessState>, ok?: string): Promise<void> => { onState(await fn()); if (ok) toast(ok); };
  const setStatus = async (h: Habit, status: HabitStatus, ok: string) => {
    try { await run(() => api.setStatus(h.id, status), ok); } catch (e) { toast((e as ApiError).message); }
  };
  const newHabit = (draft: Draft) => {
    const active = state.habits.filter((h) => h.status === 'active').length;
    setLibrary(false);
    setEditor({ kind: 'new', draft });
    if (active >= state.recommended_max) toast(`Ya tenés ${active} hábitos activos. Suele funcionar mejor con pocos a la vez.`);
  };

  const sheets = (
    <>
      {library && <LibrarySheet templates={state.templates} dimensions={dims} priorities={state.assessment?.priorities ?? []} onPick={(t) => newHabit(draftFromTemplate(t))} onFree={() => newHabit(emptyDraft())} onClose={() => setLibrary(false)} />}
      {editor?.kind === 'new' && (
        <HabitEditor title="Nuevo hábito" initial={editor.draft} dimensions={dims} mode={mode} submit="Activar hábito" onClose={() => setEditor(null)}
          onSave={async (d) => { await run(() => api.createHabit(d), 'Hábito activado'); setEditor(null); setResult(false); setView('hoy'); }} />
      )}
      {editor?.kind === 'edit' && (
        <HabitEditor title="Ajustar hábito" initial={draftFromHabit(editor.habit)} dimensions={dims} mode={mode} submit="Guardar cambios" lockKind onClose={() => setEditor(null)}
          note={editor.habit.status === 'active' && <p className="hint" style={{ marginTop: -6 }}>Los cambios de meta o de días valen de acá en adelante: lo que ya registraste queda como está.</p>}
          onSave={async ({ kind: _k, id: _i, template_id: _t, draft: _d, ...d }) => { await run(() => api.updateHabit(editor.habit.id, d), 'Cambios guardados'); setEditor(null); }} />
      )}
      {editor?.kind === 'accept' && (
        <HabitEditor title="Propuesta de tu profe" initial={draftFromHabit(editor.habit)} dimensions={dims} mode={mode} submit="Aceptar y activar" lockKind onClose={() => setEditor(null)}
          note={<p className="hint" style={{ marginTop: -6 }}>Podés cambiar lo que quieras antes de activarlo. Es tu hábito.</p>}
          onSave={async ({ kind: _k, id: _i, template_id: _t, draft: _d, ...d }) => {
            await api.updateHabit(editor.habit.id, d);
            await run(() => api.setStatus(editor.habit.id, 'active'), 'Hábito activado');
            setEditor(null); setDetail(null);
          }} />
      )}
      {editor?.kind === 'modify' && (
        <HabitEditor title="Modificar la propuesta" initial={{ ...draftFromHabit(editor.habit), ...clean(editor.review.proposal?.change) }} dimensions={dims} mode={mode} submit="Aplicar así" lockKind onClose={() => setEditor(null)}
          note={<p className="hint" style={{ marginTop: -6 }}>Partís de lo que propuso {editor.review.author}. Dejalo como te sirva.</p>}
          onSave={async (d) => {
            const change: Change = { target: d.target, unit: d.unit, schedule: d.schedule, days: d.days, quota: d.quota, action: d.action, cue: d.cue, minimum: d.minimum, if_then: d.if_then, environment: d.environment };
            await run(() => api.decide(editor.review.id, 'modified', change), 'Ajuste aplicado');
            setEditor(null);
          }} />
      )}
      {detail && byId(detail) && (
        <HabitDetail habit={byId(detail)!} dimensions={dims} today={state.today} coach={state.coach.name} self={self} onClose={() => setDetail(null)}
          onEdit={(h) => setEditor({ kind: h.status === 'proposed' ? 'accept' : 'edit', habit: h })}
          onHistory={(h) => { setDetail(null); setFocus(h.id); setView('progreso'); }}
          onStatus={setStatus}
          onDelete={async (h) => {
            if (!(await ask({ title: `¿Borrar «${h.name}»?`, body: 'Se borra con todos sus registros. No se puede deshacer.', confirm: 'Borrar', danger: true }))) return;
            try { await run(() => api.deleteHabit(h.id), 'Hábito borrado'); setDetail(null); } catch (e) { toast((e as ApiError).message); }
          }} />
      )}
      {log && byId(log.id) && (() => {
        const h = byId(log.id)!;
        const day = h.weeks.flatMap((w) => w.days).find((d) => d.date === log.date) ?? h.today;
        return (
          <LogSheet habit={h} day={day} today={state.today} onClose={() => setLog(null)}
            onLog={(b) => run(() => api.log(h.id, log.date, b), 'Guardado')}
            onUndo={() => run(() => api.unlog(h.id, log.date), 'Registro deshecho')} />
        );
      })()}
    </>
  );

  if (quiz) {
    return (
      <Questionnaire state={state} onClose={() => setQuiz(false)}
        onSave={async (b) => { await run(() => api.saveAssessment(b), b.complete ? undefined : 'Guardado para seguir después'); setQuiz(false); if (b.complete) setResult(true); }} />
    );
  }
  if (result) {
    return (
      <>
        <ResultView state={state} onPick={(t) => newHabit(draftFromTemplate(t))} onFree={() => newHabit(emptyDraft(state.assessment?.priorities[0]))}
          onLibrary={() => setLibrary(true)} onLater={() => setResult(false)} />
        {sheets}
      </>
    );
  }
  if (!state.assessment && !state.habits.length && !skipped) {
    return (
      <div className="wintro">
        <span className="wintro-ic" aria-hidden="true">{Icon.leaf}</span>
        <h2>Construí hábitos que puedas sostener</h2>
        <p>{self
          ? 'Las mismas herramientas que usan tus alumnos, para tu propia práctica. Lo que registres acá es tuyo: no se mezcla con sus datos ni lo ve nadie más.'
          : 'Wellness acompaña tu entrenamiento con lo que hacés el resto del día: dormir, comer, moverte, parar. Vos elegís qué trabajar y a qué ritmo.'}</p>
        <ul>
          <li>Unas preguntas cortas para ver por dónde empezar. Podés saltear las que quieras.</li>
          <li>Diseñás uno o dos hábitos concretos, con una versión mínima para los días difíciles.</li>
          <li>{self ? 'Una vez por semana mirás cómo te fue y decidís qué mantener o ajustar.' : `Una vez por semana mirás cómo te fue y, si querés, lo compartís con ${state.coach.name}.`}</li>
        </ul>
        <div className="wstack">
          <button className="btn primary wide" onClick={() => setQuiz(true)}>Empezar</button>
          <button className="btn ghost wide" onClick={() => { store(skipKey, '1'); setSkipped(true); }}>Omitir por ahora</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <Seg options={[['hoy', 'Hoy'], ['habitos', 'Hábitos'], ['progreso', 'Progreso'], ['reflexion', 'Reflexión'], ['juntos', 'Juntos']]} value={view} onChange={setView} small />
      <div className="wview" key={view}>
        {view === 'hoy' && (
          <TodayView state={state} onState={onState} toast={toast} onOpenLog={(h) => setLog({ id: h.id, date: state.today })} onDetail={(h) => setDetail(h.id)}
            onNew={() => setLibrary(true)} onQuiz={() => setQuiz(true)} onReviews={() => setView('reflexion')} onJuntos={() => setView('juntos')} onIntegrate={(h) => setStatus(h, 'integrated', 'Hábito integrado')} />
        )}
        {view === 'habitos' && (
          <HabitsView state={state} onDetail={(h) => setDetail(h.id)} onLibrary={() => setLibrary(true)} onFree={() => newHabit(emptyDraft())} onQuiz={() => setQuiz(true)} />
        )}
        {view === 'progreso' && (
          <ProgressTab state={state} focus={focus} onFocus={setFocus} onDay={(h, d) => setLog({ id: h.id, date: d.date })}
            onReflection={(week) => { setReflWeek(week); setView('reflexion'); }} />
        )}
        {view === 'reflexion' && (
          <ReflectionView state={state} week={reflWeek ?? state.reflection_week} onWeek={setReflWeek} run={run} toast={toast}
            onModify={(review, habit) => setEditor({ kind: 'modify', habit, review })} />
        )}
        {view === 'juntos' && (
          <CollectiveView state={state} run={run} toast={toast} onLog={(h) => setLog({ id: h.id, date: state.today })} onAdapt={(h) => setEditor({ kind: 'edit', habit: h })} />
        )}
      </div>
      {sheets}
    </>
  );
}


// ── Hoy ─────────────────────────────────────────────────────────────────────

function TodayView({ state, onState, toast, onOpenLog, onDetail, onNew, onQuiz, onReviews, onJuntos, onIntegrate }: {
  state: WellnessState; onState: (s: WellnessState) => void; toast: (m: string) => void; onOpenLog: (h: Habit) => void; onDetail: (h: Habit) => void;
  onNew: () => void; onQuiz: () => void; onReviews: () => void; onJuntos: () => void; onIntegrate: (h: Habit) => void;
}) {
  const api = useWellnessApi();
  const together = collectiveNotes(state);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, LogInput>>({});
  const [kept, setKept] = useState<string[]>(() => (stored('autonom-wellness-sigo') ?? '').split(',').filter(Boolean));
  const active = state.habits.filter((h) => h.status === 'active');
  const list = active.filter((h) => h.today.scheduled);
  const off = active.filter((h) => !h.today.scheduled && h.start_on <= state.today);
  /** Hábitos que ya están listos pero arrancan más adelante (los de una práctica colectiva por empezar). */
  const soon = active.filter((h) => h.start_on > state.today);
  const proposals = state.habits.filter((h) => h.status === 'proposed');
  const unread = state.reviews.filter((r) => !r.read_at || r.proposal_status === 'pending');
  const done = list.filter((h) => h.today.status === 'done').length;
  const stable = active.find((h) => h.stable && !kept.includes(`${h.id}:${state.week}`));

  /** Registro de un toque. Si falla, el dato queda en la fila con «Reintentar». */
  const quick = async (h: Habit, body: LogInput) => {
    setBusy((b) => ({ ...b, [h.id]: true }));
    setFailed(({ [h.id]: _x, ...rest }) => rest);
    try { onState(await api.log(h.id, state.today, body)); }
    catch { setFailed((f) => ({ ...f, [h.id]: body })); toast('No se pudo guardar. Tu registro quedó pendiente.'); }
    finally { setBusy((b) => ({ ...b, [h.id]: false })); }
  };

  return (
    <>
      {(proposals.length > 0 || unread.length > 0 || together.length > 0) && (
        <div className="wnotes">
          {proposals.map((h) => (
            <button key={h.id} className="wnote" onClick={() => onDetail(h)}>
              <span><small>{state.coach.name} te propone un hábito</small><b>{h.name}</b></span>{Icon.chev}
            </button>
          ))}
          {unread.length > 0 && (
            <button className="wnote" onClick={onReviews}>
              <span><small>Devolución de {unread[0]!.author}</small><b>{unread.some((r) => r.proposal_status === 'pending') ? 'Tiene una propuesta para vos' : 'Sin leer'}</b></span>{Icon.chev}
            </button>
          )}
          {together.map((n) => (
            <button key={n.key} className="wnote" onClick={onJuntos}><span><small>{n.small}</small><b>{n.title}</b></span>{Icon.chev}</button>
          ))}
        </div>
      )}

      <div className="card-h" style={{ marginTop: 16 }}>
        <h2>Tu práctica de hoy</h2>
        {list.length > 0 && <span className="mini">{done} de {list.length} {list.length === 1 ? 'completado' : 'completados'}</span>}
      </div>
      <p className="hint" style={{ marginTop: 2 }}>{cap(longDate(state.today))}</p>

      {!active.length ? (
        <div className="wempty">
          <p>{state.habits.length ? 'No tenés hábitos activos en este momento.' : 'Todavía no tenés hábitos. Empezá por uno: chico y concreto.'}</p>
          <button className="btn primary" onClick={onNew}>{Icon.plus} Nuevo hábito</button>
          {!state.assessment?.completed_at && <button className="btn ghost" onClick={onQuiz}>Hacer el cuestionario inicial</button>}
        </div>
      ) : !list.length ? (
        <p className="wempty">Hoy no tenés prácticas programadas.</p>
      ) : (
        <div className="wlist">
          {list.map((h) => {
            const d = h.today;
            const v = h.current;
            const todo = d.status === 'pending' || d.status === 'open';
            const sub = [dayValueText(h, d) ?? goalText(v), v.schedule === 'weekly' ? `Semana: ${weekText(h.week, h)}` : d.status === 'pending' ? v.cue : STATUS_LABEL[d.status] + (d.minimum ? ' (versión mínima)' : '')].filter(Boolean).join(' · ');
            return (
              <div className={`wrow ${d.status}`} key={h.id}>
                <button className="wrow-main" onClick={() => onOpenLog(h)} aria-label={`${h.name}: ${STATUS_LABEL[d.status]}. Abrir registro`}>
                  <DayMark status={d.status} />
                  <span><b>{h.name}</b><small>{sub}{h.challenge ? ` · ${h.challenge.name}` : ''}</small></span>
                </button>
                {failed[h.id] ? <button className="btn sm danger" onClick={() => quick(h, failed[h.id]!)}>Reintentar</button>
                  : busy[h.id] ? <span className="wsaving">Guardando…</span>
                  : v.kind === 'frequency' && d.status !== 'done' ? <button className="btn sm primary" aria-label={`Sumar una vez a ${h.name}`} onClick={() => quick(h, { add: 1 })}>+1</button>
                  : todo && v.kind === 'binary' ? <button className="btn sm primary" onClick={() => quick(h, { state: 'done' })}>Hecho</button>
                  : todo || d.status === 'partial' ? <button className="btn sm primary" onClick={() => onOpenLog(h)}>Registrar</button>
                  : <button className="btn sm ghost" onClick={() => onOpenLog(h)}>Cambiar</button>}
              </div>
            );
          })}
        </div>
      )}
      {off.length > 0 && <p className="hint" style={{ marginTop: 10 }}>Hoy no toca: {off.map((h) => h.name).join(', ')}.</p>}
      {soon.map((h) => <p className="hint" key={h.id} style={{ marginTop: 10 }}>«{h.name}» empieza el {longDate(h.start_on)}.</p>)}

      {stable && (
        <div className="wrecog">
          <b>Encontraste una rutina que te funciona.</b>
          <p>«{stable.name}» ya te sale sin esfuerzo hace varias semanas. ¿Querés dejar de registrarlo? Queda como integrado, con todo su historial.</p>
          <div className="actions">
            <button className="btn primary" onClick={() => onIntegrate(stable)}>Marcar integrado</button>
            <button className="btn" onClick={() => { const next = [...kept, `${stable.id}:${state.week}`]; store('autonom-wellness-sigo', next.slice(-20).join(',')); setKept(next); }}>Seguir registrando</button>
          </div>
        </div>
      )}

      {active.length > 0 && <div className="actions" style={{ marginTop: 16 }}><button className="btn wide" onClick={onNew}>{Icon.plus} Nuevo hábito</button></div>}
      {state.reassess && <p className="hint" style={{ marginTop: 14 }}>Pasaron unas semanas desde tu cuestionario. Si cambió algo, <button className="wlink" onClick={onQuiz}>podés actualizarlo</button>.</p>}
    </>
  );
}

// ── Hábitos ─────────────────────────────────────────────────────────────────

function HabitsView({ state, onDetail, onLibrary, onFree, onQuiz }: {
  state: WellnessState; onDetail: (h: Habit) => void; onLibrary: () => void; onFree: () => void; onQuiz: () => void;
}) {
  const groups: Array<[string, HabitStatus[], string?]> = [
    [`Propuestas de ${state.coach.name}`, ['proposed'], 'Todavía no están activas: las aceptás, las cambiás o las rechazás.'],
    ['Activos', ['active']], ['Pausados', ['paused']], ['Borradores', ['draft']],
    ['Integrados', ['integrated'], 'Ya son parte de tu rutina: no hace falta registrarlos.'], ['Archivados', ['archived']],
  ];
  const a = state.assessment;
  return (
    <>
      {!state.habits.length && <p className="wempty">Todavía no diseñaste ningún hábito.</p>}
      {groups.map(([title, statuses, hint]) => {
        const list = state.habits.filter((h) => statuses.includes(h.status));
        if (!list.length) return null;
        return (
          <section key={title} style={{ marginTop: 18 }}>
            <div className="card-h"><h2>{title}</h2><span className="mini">{list.length}</span></div>
            {hint && <p className="hint">{hint}</p>}
            <div className="wlist">
              {list.map((h) => (
                <button className="wrow link" key={h.id} onClick={() => onDetail(h)}>
                  <span><b>{h.name}</b><small>{goalText(h.current)} · {scheduleText(h.current)}{h.challenge ? ` · ${h.challenge.name}` : ''}{h.shared || state.self ? '' : ' · privado'}</small></span>{Icon.chev}
                </button>
              ))}
            </div>
          </section>
        );
      })}
      <div className="actions" style={{ marginTop: 18 }}>
        <button className="btn" onClick={onLibrary}>{Icon.book} Explorar biblioteca</button>
        <button className="btn primary" onClick={onFree}>{Icon.plus} Crear hábito</button>
      </div>
      <section className="card" style={{ marginTop: 18 }}>
        <h2>Tu cuestionario</h2>
        {a?.completed_at ? (
          <>
            <p className="hint">Versión {a.version} · {longDate(a.completed_at.slice(0, 10))}{state.self ? '' : ` · ${a.shared ? `compartido con ${state.coach.name}` : 'privado'}`}</p>
            {a.priorities.length > 0 && <div className="wchips static">{a.priorities.map((p) => <span key={p}>{dimLabel(state.dimensions, p)}</span>)}</div>}
          </>
        ) : <p className="hint">{a ? 'Lo dejaste a medias: podés seguirlo cuando quieras.' : 'Unas preguntas cortas para elegir por dónde empezar.'}</p>}
        <div className="actions"><button className="btn" onClick={onQuiz}>{a?.completed_at ? 'Actualizar respuestas' : a ? 'Continuar' : 'Hacer el cuestionario'}</button></div>
      </section>
    </>
  );
}

function HabitDetail({ habit: h, dimensions, today, coach, self, onClose, onEdit, onHistory, onStatus, onDelete }: {
  habit: Habit; dimensions: Dimension[]; today: string; coach: string; self: boolean; onClose: () => void; onEdit: (h: Habit) => void; onHistory: (h: Habit) => void;
  onStatus: (h: Habit, s: HabitStatus, ok: string) => Promise<void>; onDelete: (h: Habit) => void;
}) {
  const v = h.current;
  const rows: Array<[string, string | null]> = [
    ['Propósito', h.purpose], ['Meta', `${goalText(v)} · ${scheduleText(v)}`], ['Señal', v.cue], ['Versión mínima', v.minimum],
    ['Si–entonces', v.if_then], ['Entorno', v.environment], ['Revisión', h.review_on && cap(longDate(h.review_on))],
    ['Práctica colectiva', h.challenge?.name ?? null],
    ['Visibilidad', self ? null : h.shared ? `Compartido con ${coach}` : 'Privado: sólo lo ves vos'],
  ];
  const archive = async () => {
    if (await ask({ title: `¿Archivar «${h.name}»?`, body: 'Deja de aparecer en Hoy. El historial se conserva y lo podés reactivar.', confirm: 'Archivar' })) await onStatus(h, 'archived', 'Hábito archivado');
  };
  return (
    <Sheet title={h.name} onClose={onClose}>
      <div className="wchips static" style={{ marginTop: -6 }}><span className={`st ${h.status}`}>{HABIT_STATUS[h.status]}</span><span>{dimLabel(dimensions, h.dimension)}</span></div>
      {h.status === 'proposed' && <p className="hint">Lo propuso {coach}. No se activa hasta que lo aceptes; podés cambiarlo o rechazarlo.</p>}
      <dl className="wdl">{rows.filter(([, val]) => val).map(([k, val]) => <div key={k}><dt>{k}</dt><dd>{val}</dd></div>)}</dl>
      {(h.status === 'active' || h.status === 'paused') && (
        <div className="wweek">
          <div className="card-h"><span className="label">Esta semana</span><b>{weekText(h.week, h)}</b></div>
          <WeekDots week={h.week} today={today} />
          <button className="btn ghost" onClick={() => onHistory(h)}>Ver historial</button>
        </div>
      )}
      <div className="wstack">
        {h.status === 'proposed' && (
          <>
            <button className="btn primary wide" onClick={() => onStatus(h, 'active', 'Hábito activado').then(onClose)}>Aceptar y activar</button>
            <button className="btn wide" onClick={() => onEdit(h)}>Cambiarlo antes de aceptar</button>
            <button className="btn ghost wide" onClick={() => onStatus(h, 'rejected', 'Propuesta rechazada').then(onClose)}>Rechazar</button>
          </>
        )}
        {h.status === 'draft' && <button className="btn primary wide" onClick={() => onStatus(h, 'active', 'Hábito activado')}>Activar</button>}
        {(h.status === 'active' || h.status === 'paused' || h.status === 'draft') && <button className="btn wide" onClick={() => onEdit(h)}>{Icon.edit} Ajustar hábito</button>}
        {h.status === 'active' && <button className="btn wide" onClick={() => onStatus(h, 'paused', 'Hábito en pausa')}>{Icon.pause} Pausar</button>}
        {h.status === 'paused' && <button className="btn primary wide" onClick={() => onStatus(h, 'active', 'Hábito reanudado')}>Reanudar</button>}
        {(h.status === 'active' || h.status === 'paused') && <button className="btn wide" onClick={() => onStatus(h, 'integrated', 'Hábito integrado')}>{Icon.check} Marcar integrado</button>}
        {(h.status === 'integrated' || h.status === 'archived') && <button className="btn wide" onClick={() => onStatus(h, 'active', 'Hábito reactivado')}>Volver a registrarlo</button>}
        {(h.status === 'active' || h.status === 'paused' || h.status === 'integrated') && <button className="btn ghost wide" onClick={archive}>Archivar</button>}
        {(h.status === 'draft' || h.status === 'archived' || h.status === 'integrated') && <button className="btn ghost danger wide" onClick={() => onDelete(h)}>{Icon.trash} Borrar con su historial</button>}
      </div>
      {h.status === 'paused' && <p className="hint">En pausa no se cuentan oportunidades: los días que pasen no figuran como pendientes.</p>}
    </Sheet>
  );
}

// ── Progreso ────────────────────────────────────────────────────────────────

function ProgressTab({ state, focus, onFocus, onDay, onReflection }: {
  state: WellnessState; focus: string | null; onFocus: (id: string) => void; onDay: (h: Habit, d: DayView) => void; onReflection: (week: string) => void;
}) {
  const [period, setPeriod] = useState<'semana' | 'mes'>('semana');
  const [data, setData] = useState(false);
  const list = state.habits.filter((h) => ['active', 'paused', 'integrated'].includes(h.status));
  const h = list.find((x) => x.id === focus) ?? list[0];
  if (!h) return <p className="wempty">Cuando tengas un hábito activo, acá vas a ver cómo viene.</p>;
  const w = h.week;
  const fixed = w.schedule === 'days';
  const logged = h.weeks.some((x) => x.days.some((d) => d.status === 'done' || d.status === 'partial' || d.status === 'missed'));
  const prev = state.reflections.filter((r) => r.week < state.week).pop();
  const month = h.weeks.slice(-5);
  return (
    <>
      {list.length > 1 && (
        <div className="wchips" role="group" aria-label="Hábito" style={{ marginTop: 14 }}>
          {list.map((x) => <button key={x.id} aria-pressed={x.id === h.id} onClick={() => onFocus(x.id)}>{x.name}</button>)}
        </div>
      )}
      <div className="card-h" style={{ marginTop: 16 }}><h2>{h.name}</h2><span className="mini">{HABIT_STATUS[h.status]}</span></div>
      <p className="hint" style={{ marginTop: 2 }}>{goalText(h.current)} · {scheduleText(h.current)}</p>
      <Seg small options={[['semana', 'Semana'], ['mes', 'Mes']]} value={period} onChange={setPeriod} />

      {period === 'semana' ? (
        <section className="card">
          <div className="label">Semana del {weekRange(w.week)}</div>
          <WeekDots week={w} today={state.today} onDay={h.status === 'integrated' ? undefined : (d) => onDay(h, d)} />
          <dl className="wstats">
            {fixed ? (
              <>
                <div><dt>Programados hasta hoy</dt><dd>{w.scheduled}</dd></div>
                <div><dt>Realizados</dt><dd>{w.done}</dd></div>
                <div><dt>Parciales</dt><dd>{w.partial}</dd></div>
                <div><dt>Sin registro</dt><dd>{w.no_data}</dd></div>
              </>
            ) : (
              <>
                <div><dt>Meta semanal</dt><dd>{w.goal ?? '—'}</dd></div>
                <div><dt>Llevás</dt><dd>{w.units ?? 0}</dd></div>
                <div><dt>Parciales</dt><dd>{w.partial}</dd></div>
                {w.excess > 0 && <div><dt>De más</dt><dd>+{w.excess}</dd></div>}
              </>
            )}
          </dl>
          {fixed && w.scheduled > 0 && (
            <p className="hint">Completaste {w.adherence}% de los días que tocaban y registraste {w.coverage}%. Un día sin registro no cuenta como no hecho.</p>
          )}
          <Legend fixed={fixed} />
        </section>
      ) : (
        <section className="card">
          <div className="label">{month.length === 1 ? 'Esta semana' : `Últimas ${month.length} semanas`}</div>
          <div className="wmonth">
            {month.map((x) => (
              <div key={x.week}><small>{weekRange(x.week)}</small><WeekDots week={x} today={state.today} onDay={h.status === 'integrated' ? undefined : (d) => onDay(h, d)} /></div>
            ))}
          </div>
          <Legend fixed={fixed} />
        </section>
      )}

      <section className="card">
        <h2>Semanas cerradas</h2>
        <div className="hint">Cuánto de lo que te propusiste hiciste cada semana.</div>
        {logged ? <AdherenceLine weeks={h.weeks} /> : <p className="wempty">Todavía no hay registros para mostrar.</p>}
        <div className="actions">
          {logged && <button className="btn" onClick={() => setData(!data)}>{data ? 'Ocultar datos' : 'Ver datos'}</button>}
          {prev && <button className="btn" onClick={() => onReflection(prev.week)}>Ver reflexión anterior</button>}
        </div>
        {data && (
          <table className="wtable">
            <thead><tr><th>Semana</th><th>Hecho</th><th>Registro</th></tr></thead>
            <tbody>
              {[...h.weeks].reverse().map((x) => (
                <tr key={x.week}>
                  <td>{weekRange(x.week)}{x.closed ? '' : ' (en curso)'}</td>
                  <td>{weekText(x, h)}</td>
                  <td>{x.coverage != null ? `${x.coverage}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

// ── Reflexión semanal y devoluciones ────────────────────────────────────────

function ReflectionView({ state, week, onWeek, run, toast, onModify }: {
  state: WellnessState; week: string; onWeek: (w: string) => void; run: (fn: () => Promise<WellnessState>, ok?: string) => Promise<void>;
  toast: (m: string) => void; onModify: (r: Review, h: Habit) => void;
}) {
  const api = useWellnessApi();
  const self = Boolean(state.self);
  const saved = state.reflections.find((r) => r.week === week);
  const blank = { helped: '', barriers: [] as string[], barrier_other: '', habits: {} as Reflection['habits'], next: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    setF(saved ? { helped: saved.helped ?? '', barriers: saved.barriers, barrier_other: saved.barrier_other ?? '', habits: saved.habits, next: saved.next ?? '' } : blank);
  }, [week, saved?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = useMemo(() => { const d = new Date(`${week}T12:00:00`); d.setDate(d.getDate() + 6); return d.toISOString().slice(0, 10); }, [week]);
  const habits = state.habits.filter((h) => ['active', 'paused', 'integrated'].includes(h.status) && h.start_on <= end);
  const prevWeek = useMemo(() => { const d = new Date(`${state.week}T12:00:00`); d.setDate(d.getDate() - 7); return d.toISOString().slice(0, 10); }, [state.week]);
  const rate = (id: string, k: 'difficulty' | 'utility', v: number | null) =>
    setF((x) => ({ ...x, habits: { ...x.habits, [id]: { difficulty: null, utility: null, ...x.habits[id], [k]: v } } }));
  const save = async (share: boolean) => {
    if (share && !saved?.shared && !(await ask({ title: `¿Compartir con ${state.coach.name}?`, body: 'Va a poder leer esta reflexión y responderte. Una vez compartida no vuelve a ser privada.', confirm: 'Compartir' }))) return;
    setBusy(share ? 'share' : 'draft');
    try {
      await run(() => api.saveReflection(week, { helped: f.helped || null, barriers: f.barriers, barrier_other: f.barrier_other || null, habits: f.habits, next: f.next || null, share }),
        share ? `Compartida con ${state.coach.name}` : self ? 'Reflexión guardada' : 'Borrador guardado');
    } catch (e) { toast(`${(e as ApiError).message || 'No se pudo guardar.'} Lo que escribiste sigue acá.`); }
    finally { setBusy(''); }
  };
  const others = state.reflections.filter((r) => r.week !== state.week && r.week !== prevWeek);

  return (
    <>
      {state.reviews.length > 0 && (
        <section style={{ marginTop: 16 }}>
          <h2>Devoluciones de {state.coach.name}</h2>
          {[...state.reviews].reverse().map((r) => <ReviewCard key={r.id} review={r} state={state} run={run} toast={toast} onModify={onModify} />)}
        </section>
      )}

      <div className="card-h" style={{ marginTop: 20 }}><h2>Reflexión semanal</h2><span className="mini">{saved?.shared ? 'Compartida' : saved ? (self ? 'Guardada' : 'Borrador privado') : 'Sin empezar'}</span></div>
      <Seg small options={[[prevWeek, 'Semana pasada'], [state.week, 'Esta semana'], ...others.slice(-1).map((r) => [r.week, weekRange(r.week)] as [string, string])]} value={week} onChange={onWeek} />
      <p className="hint">Semana del {weekRange(week)}. Es para vos: no hay respuestas correctas y podés dejar en blanco lo que quieras.</p>

      <div className="fields">
        <div className="field full">
          <label htmlFor="wr-helped">¿Qué te ayudó a sostener tus hábitos?</label>
          <textarea id="wr-helped" rows={3} value={f.helped} maxLength={1000} onChange={(e) => setF({ ...f, helped: e.target.value })} />
        </div>
        <div className="field full">
          <span className="lab">¿Qué barreras aparecieron?</span>
          <div className="wchips" role="group" aria-label="Barreras">
            {BARRIERS.map(([id, label]) => (
              <button key={id} aria-pressed={f.barriers.includes(id)} onClick={() => setF({ ...f, barriers: f.barriers.includes(id) ? f.barriers.filter((b) => b !== id) : [...f.barriers, id] })}>{label}</button>
            ))}
          </div>
          {f.barriers.includes('otra') && <input aria-label="¿Cuál?" placeholder="¿Cuál?" value={f.barrier_other} maxLength={300} onChange={(e) => setF({ ...f, barrier_other: e.target.value })} />}
        </div>
      </div>

      {habits.map((h) => (
        <section className="card" key={h.id}>
          <div className="card-h"><h2>{h.name}</h2><span className="mini">{weekText(h.weeks.find((x) => x.week === week) ?? h.week, h)}</span></div>
          <div className="label" style={{ marginTop: 12 }}>¿Qué tan difícil te resultó?</div>
          <Scale label={`Dificultad de ${h.name}`} low="Muy fácil" high="Muy difícil" value={f.habits[h.id]?.difficulty ?? null} onChange={(v) => rate(h.id, 'difficulty', v)} />
          <div className="label" style={{ marginTop: 12 }}>¿Qué tan útil lo sentís?</div>
          <Scale label={`Utilidad de ${h.name}`} low="Nada útil" high="Muy útil" value={f.habits[h.id]?.utility ?? null} onChange={(v) => rate(h.id, 'utility', v)} />
          {!h.shared && !self && <p className="hint wpriv">{Icon.lock} Hábito privado: aunque compartas la reflexión, esto no le llega a {state.coach.name}.</p>}
        </section>
      ))}

      <div className="fields">
        <div className="field full">
          <label htmlFor="wr-next">¿Qué querés mantener o modificar la próxima semana?</label>
          <textarea id="wr-next" rows={3} value={f.next} maxLength={1000} onChange={(e) => setF({ ...f, next: e.target.value })} />
        </div>
      </div>
      <div className="actions">
        <button className="btn" disabled={Boolean(busy)} onClick={() => save(false)}>{busy === 'draft' ? 'Guardando…' : saved?.shared ? 'Guardar cambios' : self ? 'Guardar reflexión' : 'Guardar borrador'}</button>
        {!saved?.shared && !self && <button className="btn primary" disabled={Boolean(busy)} onClick={() => save(true)}>{busy === 'share' ? 'Compartiendo…' : `Compartir con ${state.coach.name}`}</button>}
      </div>
      {saved?.shared && saved.shared_at && <p className="hint">Compartida el {longDate(saved.shared_at.slice(0, 10))}.</p>}
    </>
  );
}

function ReviewCard({ review: r, state, run, toast, onModify }: {
  review: Review; state: WellnessState; run: (fn: () => Promise<WellnessState>, ok?: string) => Promise<void>; toast: (m: string) => void; onModify: (r: Review, h: Habit) => void;
}) {
  const api = useWellnessApi();
  const [open, setOpen] = useState(!r.read_at || r.proposal_status === 'pending');
  const habit = state.habits.find((h) => h.id === r.proposal?.habit_id);
  useEffect(() => { if (open && !r.read_at) void api.readReview(r.id).then((s) => run(async () => s)).catch(() => undefined); }, [open, r.id, r.read_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const decide = async (d: 'accepted' | 'rejected') => {
    try { await run(() => api.decide(r.id, d), d === 'accepted' ? 'Propuesta aceptada' : 'Propuesta rechazada'); } catch (e) { toast((e as ApiError).message); }
  };
  const STATUS = { pending: 'Esperando tu respuesta', accepted: 'Aceptada', modified: 'La ajustaste a tu manera', rejected: 'Rechazada' } as const;
  return (
    <article className={`wreview${open ? ' open' : ''}`}>
      <button className="wreview-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span><b>Semana del {weekRange(r.week)}</b><small>{r.author} · {r.sent_at ? longDate(r.sent_at.slice(0, 10)) : ''} · {r.read_at ? 'Leída' : 'Pendiente de leer'}</small></span>{Icon.chev}
      </button>
      {open && (
        <div className="wreview-b">
          {r.observation && <><div className="label">Lo que vio</div><p>{r.observation}</p></>}
          {r.question && <><div className="label">Para pensar</div><p>{r.question}</p></>}
          {r.proposal && (
            <div className="wprop">
              <div className="label">Propuesta de ajuste{habit ? ` · ${habit.name}` : ''}</div>
              {r.proposal.text && <p>{r.proposal.text}</p>}
              {r.proposal.change && <ul>{changeLines(r.proposal.change, habit, r.proposal_status === 'pending').map((l) => <li key={l}>{l}</li>)}</ul>}
              {r.proposal_status === 'pending' ? (
                <div className="actions">
                  <button className="btn primary" onClick={() => decide('accepted')}>Aceptar</button>
                  {habit && r.proposal.change && <button className="btn" onClick={() => onModify(r, habit)}>Modificar</button>}
                  <button className="btn ghost" onClick={() => decide('rejected')}>Rechazar</button>
                </div>
              ) : r.proposal_status && <p className="hint">{STATUS[r.proposal_status]}.</p>}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

// ── cuestionario inicial ────────────────────────────────────────────────────

function Questionnaire({ state, onSave, onClose }: {
  state: WellnessState; onClose: () => void;
  onSave: (b: { answers: Partial<Record<DimensionId, Answer>>; priorities: DimensionId[]; change_first: string | null; obstacles: string | null; time_available: string | null; shared: boolean; complete: boolean }) => Promise<void>;
}) {
  const a = state.assessment;
  const dims = state.dimensions;
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Partial<Record<DimensionId, Answer>>>(a?.answers ?? {});
  const [priorities, setPriorities] = useState<DimensionId[]>(a?.priorities ?? []);
  const [touched, setTouched] = useState(Boolean(a?.priorities.length));
  const [text, setText] = useState({ change_first: a?.change_first ?? '', obstacles: a?.obstacles ?? '', time_available: a?.time_available ?? '' });
  const [shared, setShared] = useState(a?.shared ?? false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const N = dims.length;
  const dim = dims[step];
  const cur: Answer = (dim && answers[dim.id]) || { satisfaction: null, importance: null, current: null };
  const setAns = (p: Partial<Answer>) => dim && setAnswers({ ...answers, [dim.id]: { ...cur, ...p } });
  // Al llegar a prioridades se proponen las que marcó como importantes; después manda lo que elija.
  const goPriorities = () => {
    if (!touched) setPriorities(dims.filter((d) => (answers[d.id]?.importance ?? 0) >= 4).map((d) => d.id));
    setStep(N);
  };
  const send = async (complete: boolean) => {
    setErr(''); setBusy(complete ? 'done' : 'later');
    try {
      await onSave({ answers, priorities, change_first: text.change_first || null, obstacles: text.obstacles || null, time_available: text.time_available || null, shared, complete });
    } catch (e) { setErr(`${(e as ApiError).message || 'No se pudo guardar.'} Tus respuestas siguen acá.`); setBusy(''); }
  };
  const total = N + 2;
  return (
    <div className="wquiz">
      <div className="wquiz-top">
        <button className="btn ghost" onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>{Icon.back} {step === 0 ? 'Salir' : 'Atrás'}</button>
        <span className="mini">{step + 1} de {total}</span>
      </div>
      <div className="pbar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={step + 1} aria-label="Avance del cuestionario"><i style={{ width: `${((step + 1) / total) * 100}%` }} /></div>

      <div className="wquiz-body" key={step}>
        {dim ? (
          <>
            <h2>{dim.label}</h2>
            <div className="label">¿Qué tan conforme estás hoy?</div>
            <Scale label="Satisfacción actual" low="Nada conforme" high="Muy conforme" value={cur.satisfaction} onChange={(v) => setAns({ satisfaction: v })} />
            <div className="label" style={{ marginTop: 18 }}>¿Qué tan importante es mejorarlo?</div>
            <Scale label="Importancia de mejorar" low="Poco" high="Mucho" value={cur.importance} onChange={(v) => setAns({ importance: v })} />
            <div className="field" style={{ marginTop: 18 }}>
              <label htmlFor="wq-cur">¿Qué hacés hoy? <i>(opcional)</i></label>
              <textarea id="wq-cur" rows={2} maxLength={500} value={cur.current ?? ''} onChange={(e) => setAns({ current: e.target.value || null })} />
            </div>
            <p className="hint">Tocá un número de nuevo para dejarlo sin responder.</p>
          </>
        ) : step === N ? (
          <>
            <h2>¿Qué querés mejorar?</h2>
            <p className="hint">Elegí lo que te importe ahora. No hace falta que sea todo: con una alcanza para empezar.</p>
            <div className="wchips col" role="group" aria-label="Prioridades">
              {dims.map((d) => (
                <button key={d.id} aria-pressed={priorities.includes(d.id)}
                  onClick={() => { setTouched(true); setPriorities(priorities.includes(d.id) ? priorities.filter((x) => x !== d.id) : [...priorities, d.id]); }}>{d.label}</button>
              ))}
            </div>
          </>
        ) : (
          <>
            <h2>Para terminar</h2>
            <div className="fields">
              <div className="field full"><label htmlFor="wq-1">¿Qué te gustaría cambiar primero?</label><textarea id="wq-1" rows={2} maxLength={500} value={text.change_first} onChange={(e) => setText({ ...text, change_first: e.target.value })} /></div>
              <div className="field full"><label htmlFor="wq-2">¿Qué te dificulta hacerlo?</label><textarea id="wq-2" rows={2} maxLength={500} value={text.obstacles} onChange={(e) => setText({ ...text, obstacles: e.target.value })} /></div>
              <div className="field full"><label htmlFor="wq-3">¿Cuánto tiempo real podés dedicar?</label><input id="wq-3" maxLength={200} placeholder="Ej.: 15 minutos por día" value={text.time_available} onChange={(e) => setText({ ...text, time_available: e.target.value })} /></div>
              {!state.self && (
                <label className="wcheck field full">
                  <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
                  <span><b>Compartir mis respuestas con {state.coach.name}</b><small>Si no, quedan sólo para vos. Lo podés cambiar después.</small></span>
                </label>
              )}
            </div>
          </>
        )}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="wstack">
        {step < total - 1
          ? <button className="btn primary wide" onClick={() => (step === N - 1 ? goPriorities() : setStep(step + 1))}>{dim && cur.satisfaction == null && cur.importance == null && !cur.current ? 'Omitir esta' : 'Continuar'}</button>
          : <button className="btn primary wide" disabled={Boolean(busy)} onClick={() => send(true)}>{busy === 'done' ? 'Guardando…' : 'Terminar'}</button>}
        <button className="btn ghost wide" disabled={Boolean(busy)} onClick={() => send(false)}>{busy === 'later' ? 'Guardando…' : 'Guardar y seguir después'}</button>
      </div>
    </div>
  );
}

function ResultView({ state, onPick, onFree, onLibrary, onLater }: {
  state: WellnessState; onPick: (t: Template) => void; onFree: () => void; onLibrary: () => void; onLater: () => void;
}) {
  const picks = state.suggested.map((id) => state.templates.find((t) => t.id === id)).filter((t): t is Template => Boolean(t));
  const priorities = state.assessment?.priorities ?? [];
  return (
    <div className="wquiz">
      <div className="wquiz-body">
        <h2>{priorities.length ? 'Lo que elegiste trabajar' : 'Listo'}</h2>
        {priorities.length > 0
          ? <div className="wchips static">{priorities.map((p) => <span key={p}>{dimLabel(state.dimensions, p)}</span>)}</div>
          : <p className="hint">No marcaste prioridades, y está bien. Podés explorar la biblioteca o crear tu propio hábito.</p>}
        {picks.length > 0 && (
          <>
            <div className="label" style={{ marginTop: 20 }}>Para empezar, podrías probar con uno de estos</div>
            <div className="wlist">
              {picks.map((t) => (
                <button className="wrow link" key={t.id} onClick={() => onPick(t)}>
                  <span><b>{t.name}</b><small>{dimLabel(state.dimensions, t.dimension)} · {goalText(t)} · {scheduleText(t)}</small></span>{Icon.chev}
                </button>
              ))}
            </div>
            <p className="hint">Son sugerencias. Elegí uno, cambialo a tu medida, o no elijas ninguno.</p>
          </>
        )}
      </div>
      <div className="wstack">
        <button className="btn wide" onClick={onFree}>{Icon.plus} Crear otro hábito</button>
        <button className="btn wide" onClick={onLibrary}>{Icon.book} Explorar la biblioteca</button>
        <button className="btn ghost wide" onClick={onLater}>Más adelante</button>
      </div>
    </div>
  );
}

/** Resumen de Wellness en el Perfil del alumno. */
export function WellnessProfileCard({ state, onOpen }: { state: WellnessState | null; onOpen: () => void }) {
  if (!state) return null;
  const active = state.habits.filter((h) => h.status === 'active').length;
  const integrated = state.habits.filter((h) => h.status === 'integrated').length;
  const text = active || integrated
    ? [active ? `${active} ${active === 1 ? 'hábito activo' : 'hábitos activos'}` : null, integrated ? `${integrated} ${integrated === 1 ? 'integrado' : 'integrados'}` : null].filter(Boolean).join(' · ')
    : 'Hábitos que acompañan tu entrenamiento';
  return (
    <section className="card" style={{ paddingBlock: 6 }}>
      <button className="rowlink" onClick={onOpen}><b>Wellness</b><span className="v">{text}</span>{Icon.chev}</button>
    </section>
  );
}
