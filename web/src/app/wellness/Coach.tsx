/**
 * Wellness del profe (PRD v1.0 §08): panel con lo que hay para revisar, revisión semanal
 * de cada alumno, devolución con propuesta de ajuste, propuestas de hábito y biblioteca.
 *
 * El profe sólo ve lo que el alumno compartió: el servidor ya filtra los hábitos privados.
 * Las sugerencias son orientaciones para la conversación, no un puntaje.
 */
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api';
import { firstName, longDate } from '../data';
import { ask } from '../dialog';
import { Enter, Icon, Seg, Sheet, Skeleton, TopHeader } from '../ui';
import {
  Change, CoachDetail, CoachHabit, CoachPanel, CoachRow, Dimension, DimensionId, Review, Template, WellnessApiContext, wellnessCoachApi, wellnessSelfApi,
} from './api';
import { PracticesAdmin } from './Practices';
import { useWellness, WellnessTab } from './Student';
import {
  changeLines, dimLabel, Draft, draftFromHabit, draftFromTemplate, emptyDraft, goalText, HABIT_STATUS, HabitEditor, LibrarySheet,
  scheduleText, WeekDots, weekRange, weekText,
} from './parts';

type Toast = (m: string) => void;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const txt = (v: string): string | null => v.trim() || null;
const BARRIER_LABEL: Record<string, string> = { tiempo: 'Tiempo', entorno: 'Entorno', olvido: 'Olvido' };

/** Cuántos alumnos esperan algo del profe. Sirve para el aviso en «Más». */
export function useWellnessPending(): [number, () => void] {
  const [n, setN] = useState(0);
  const load = useCallback(() => {
    wellnessCoachApi.panel().then((p) => setN(p.students.filter((s) => s.review_pending).length)).catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  return [n, load];
}

// ── panel ───────────────────────────────────────────────────────────────────

type Filter = 'todos' | 'revisar' | 'propuestas' | 'activos';
/** Las tres caras de Wellness para el profe, sin cambiar de cuenta. */
type Area = 'mio' | 'supervision' | 'practicas';
const AREA_KEY = 'autonom-wellness-area';

/** Mi Wellness: el profe usa las mismas pantallas que un alumno, con sus propios datos aparte. */
function MyWellness({ toast }: { toast: Toast }) {
  const [state, setState, error, reload] = useWellness(true, wellnessSelfApi);
  return (
    <WellnessApiContext.Provider value={wellnessSelfApi}>
      <div className="wmine"><WellnessTab state={state} onState={setState} error={error} reload={reload} toast={toast} /></div>
    </WellnessApiContext.Provider>
  );
}

function rowState(s: CoachRow): { text: string; todo: boolean } {
  if (s.review_pending) return { text: 'Revisar', todo: true };
  if (s.proposals_pending) return { text: 'Propuesta sin responder', todo: false };
  if (s.data_enough === false) return { text: 'Pocos registros', todo: false };
  return { text: '', todo: false };
}
function rowSub(s: CoachRow): string {
  if (!s.started) return 'Todavía no compartió nada';
  const parts = [plural(s.habits_active, 'hábito activo', 'hábitos activos')];
  if (s.habits_integrated) parts.push(plural(s.habits_integrated, 'integrado', 'integrados'));
  if (s.review_pending && s.reflection) parts.push(`reflexión del ${weekRange(s.reflection.week)}`);
  else if (s.last_review_at) parts.push(`última devolución ${longDate(s.last_review_at.slice(0, 10))}`);
  return parts.join(' · ');
}

export function WellnessCoach({ right, toast, onBack, initial, onChanged }: {
  right: ReactNode; toast: Toast; onBack: () => void; initial?: string | null; onChanged?: () => void;
}) {
  const [panel, setPanel] = useState<CoachPanel | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState<string | null>(initial ?? null);
  const [area, setAreaState] = useState<Area>(() => {
    let last: string | null = null;
    try { last = localStorage.getItem(AREA_KEY); } catch { /* sin almacenamiento */ }
    return !initial && (last === 'mio' || last === 'practicas') ? last : 'supervision';
  });
  const setArea = (a: Area) => { setAreaState(a); try { localStorage.setItem(AREA_KEY, a); } catch { /* sin almacenamiento */ } };
  const [filter, setFilter] = useState<Filter>('todos');
  const [q, setQ] = useState('');
  const [library, setLibrary] = useState(false);

  const load = useCallback(() => {
    wellnessCoachApi.panel().then((p) => { setPanel(p); setError(''); }).catch((e: Error) => setError(e.message));
    onChanged?.();
  }, [onChanged]);
  useEffect(load, [load]);

  if (sel) {
    return <StudentReview id={sel} right={right} toast={toast} templates={panel?.templates ?? []} onBack={() => { setSel(null); load(); window.scrollTo(0, 0); }} />;
  }

  const all = panel?.students ?? [];
  const count = { revisar: all.filter((s) => s.review_pending).length, propuestas: all.filter((s) => s.proposals_pending).length };
  const list = all
    .filter((s) => (filter === 'revisar' ? s.review_pending : filter === 'propuestas' ? s.proposals_pending > 0 : filter === 'activos' ? s.habits_active > 0 : true))
    .filter((s) => s.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(b.review_pending) - Number(a.review_pending) || Number(b.started) - Number(a.started) || a.name.localeCompare(b.name));

  return (
    <>
      <TopHeader title="Wellness" onBack={onBack} right={right} />
      <Seg options={[['mio', 'Mi Wellness'], ['supervision', 'Supervisión'], ['practicas', 'Prácticas']]} value={area} onChange={setArea} />
      {area === 'mio' ? <MyWellness toast={toast} />
        : area === 'practicas' ? <PracticesAdmin toast={toast} onParticipate={() => setArea('mio')} />
        : error ? <p className="empty">No se pudo cargar: {error} <button className="wlink" onClick={load}>Reintentar</button></p> : !panel ? <Skeleton /> : (
        <Enter>
          <p className="hint" style={{ marginTop: 12 }}>Acá aparece sólo lo que cada alumno decidió compartir con vos.</p>
          <div className="field full" style={{ marginTop: 10 }}>
            <input aria-label="Buscar alumno" type="search" placeholder="Buscar alumno" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="wchips" role="group" aria-label="Filtro">
            <button aria-pressed={filter === 'todos'} onClick={() => setFilter('todos')}>Todos</button>
            <button aria-pressed={filter === 'revisar'} onClick={() => setFilter('revisar')}>Para revisar{count.revisar ? ` · ${count.revisar}` : ''}</button>
            <button aria-pressed={filter === 'propuestas'} onClick={() => setFilter('propuestas')}>Propuestas pendientes{count.propuestas ? ` · ${count.propuestas}` : ''}</button>
            <button aria-pressed={filter === 'activos'} onClick={() => setFilter('activos')}>Con hábitos</button>
          </div>
          {list.length ? (
            <div className="wlist">
              {list.map((s) => {
                const st = rowState(s);
                return (
                  <button key={s.id} className={`wprow${st.todo ? ' todo' : ''}`} onClick={() => { setSel(s.id); window.scrollTo(0, 0); }}>
                    <span><b>{s.name}</b><small>{rowSub(s)}</small></span>
                    {st.text && <span className={st.todo ? 'go' : 'mini'}>{st.text}</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="wempty">
              {filter === 'revisar' ? 'No hay reflexiones esperando tu devolución.' : filter === 'propuestas' ? 'No hay propuestas sin responder.' : 'Ningún alumno coincide.'}
            </p>
          )}
          <div className="actions" style={{ marginTop: 18 }}>
            <button className="btn wide" onClick={() => setLibrary(true)}>{Icon.book} Biblioteca de hábitos</button>
          </div>
        </Enter>
      )}
      {library && panel && (
        <LibraryEditor templates={panel.templates} dimensions={panel.dimensions} toast={toast}
          onTemplates={(templates) => setPanel({ ...panel, templates })} onClose={() => setLibrary(false)} />
      )}
    </>
  );
}

// ── biblioteca editable ─────────────────────────────────────────────────────

function LibraryEditor({ templates, dimensions, toast, onTemplates, onClose }: {
  templates: Template[]; dimensions: Dimension[]; toast: Toast; onTemplates: (t: Template[]) => void; onClose: () => void;
}) {
  const [edit, setEdit] = useState<{ draft: Draft; id: string | null } | null>(null);
  const remove = async (t: Template) => {
    if (!(await ask({ title: `¿Quitar «${t.name}» de la biblioteca?`, body: 'Los hábitos que ya se crearon a partir de esta plantilla no cambian.', confirm: 'Quitar', danger: true }))) return;
    try { onTemplates((await wellnessCoachApi.removeTemplate(t.id)).templates); toast('Plantilla quitada'); setEdit(null); } catch (e) { toast((e as ApiError).message); }
  };
  if (edit) {
    const t = templates.find((x) => x.id === edit.id);
    return (
      <HabitEditor title={edit.id ? 'Editar plantilla' : 'Nueva plantilla'} initial={edit.draft} dimensions={dimensions} mode="template" submit="Guardar en la biblioteca"
        note={t && <div className="actions" style={{ marginTop: 0, marginBottom: 12 }}><button className="btn sm danger" onClick={() => remove(t)}>{Icon.trash} Quitar de la biblioteca</button></div>}
        onClose={() => setEdit(null)}
        onSave={async (d) => {
          const body = { name: d.name, dimension: d.dimension, purpose: d.purpose, kind: d.kind, target: d.target, unit: d.unit, schedule: d.schedule, days: d.days, quota: d.quota, action: d.action, cue: d.cue, minimum: d.minimum };
          onTemplates((edit.id ? await wellnessCoachApi.saveTemplate(edit.id, body) : await wellnessCoachApi.addTemplate(body)).templates);
          toast('Biblioteca actualizada');
          setEdit(null);
        }} />
    );
  }
  return (
    <Sheet title="Biblioteca de hábitos" onClose={onClose}>
      <p className="hint" style={{ marginTop: -6 }}>Los puntos de partida que ven tus alumnos al crear un hábito. Tocá uno para editarlo.</p>
      {dimensions.map((d) => {
        const list = templates.filter((t) => t.dimension === d.id && !t.archived);
        return (
          <section key={d.id}>
            <div className="label" style={{ marginTop: 16 }}>{d.label}</div>
            {list.length ? (
              <div className="wlist" style={{ marginTop: 6 }}>
                {list.map((t) => (
                  <button className="wrow link" key={t.id} onClick={() => setEdit({ draft: draftFromTemplate(t), id: t.id })}>
                    <span><b>{t.name}</b><small>{goalText(t)} · {scheduleText(t)}</small></span>{Icon.chev}
                  </button>
                ))}
              </div>
            ) : <p className="hint" style={{ marginTop: 4 }}>Sin plantillas.</p>}
          </section>
        );
      })}
      <div className="actions"><button className="btn primary wide" onClick={() => setEdit({ draft: emptyDraft(), id: null })}>{Icon.plus} Nueva plantilla</button></div>
    </Sheet>
  );
}

// ── revisión de un alumno ───────────────────────────────────────────────────

/** Lo que cambia entre el hábito de hoy y lo que el profe armó en el formulario. */
function diff(h: CoachHabit, d: Draft): Change | null {
  const b = h.current;
  const c: Change = {};
  if (d.target !== b.target) c.target = d.target;
  if (d.unit !== b.unit && d.unit) c.unit = d.unit;
  if (d.schedule !== b.schedule) { c.schedule = d.schedule; if (d.schedule === 'days') c.days = d.days; else if (d.quota != null) c.quota = d.quota; }
  else if (d.schedule === 'days' && d.days.join() !== b.days.join()) c.days = d.days;
  else if (d.schedule === 'weekly' && d.quota != null && d.quota !== b.quota) c.quota = d.quota;
  for (const k of ['cue', 'minimum', 'if_then', 'environment'] as const) if (d[k] && d[k] !== b[k]) c[k] = d[k];
  return Object.keys(c).length ? c : null;
}

const PROPOSAL_STATUS = { pending: 'todavía no respondió', accepted: 'la aceptó', modified: 'la ajustó a su manera', rejected: 'la rechazó' } as const;

function StudentReview({ id, right, toast, templates, onBack }: { id: string; right: ReactNode; toast: Toast; templates: Template[]; onBack: () => void }) {
  const [d, setD] = useState<CoachDetail | null>(null);
  const [error, setError] = useState('');
  const [propose, setPropose] = useState<'library' | Draft | null>(null);
  const [start, setStart] = useState(false);

  const load = useCallback((week?: string) => {
    wellnessCoachApi.detail(id, week).then((x) => { setD(x); setError(''); }).catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => load(), [load]);

  if (error) return <><TopHeader title="Wellness" onBack={onBack} right={right} /><p className="empty">No se pudo cargar: {error}</p></>;
  if (!d) return <><TopHeader title="Wellness" onBack={onBack} right={right} /><Skeleton /></>;

  const name = firstName(d.student.name);
  const i = d.weeks.indexOf(d.week);
  const active = d.habits.filter((h) => h.status === 'active' || h.status === 'paused');
  const proposed = d.habits.filter((h) => h.status === 'proposed');
  const integrated = d.habits.filter((h) => h.status === 'integrated');
  const r = d.reflection;
  const a = d.assessment;
  const barriers = r ? [...r.barriers.filter((b) => b !== 'otra').map((b) => BARRIER_LABEL[b] ?? b), ...(r.barrier_other ? [r.barrier_other] : r.barriers.includes('otra') ? ['Otra'] : [])] : [];
  const past = d.reviews.filter((x) => x.week !== d.week).reverse();

  const withdraw = async (h: CoachHabit) => {
    if (!(await ask({ title: `¿Retirar la propuesta «${h.name}»?`, body: `${name} deja de verla.`, confirm: 'Retirar', danger: true }))) return;
    try { await wellnessCoachApi.withdraw(h.id); toast('Propuesta retirada'); load(d.week); } catch (e) { toast((e as ApiError).message); }
  };

  return (
    <>
      <TopHeader title={d.student.name} onBack={onBack} right={right} sub={<span>Wellness · revisión semanal</span>} />
      <div className="wnav">
        <button aria-label="Semana anterior" disabled={i <= 0} onClick={() => load(d.weeks[i - 1])}>{Icon.back}</button>
        <b>Semana del {weekRange(d.week)}{d.week === d.weeks[d.weeks.length - 1] ? ' · en curso' : ''}</b>
        <button aria-label="Semana siguiente" disabled={i < 0 || i >= d.weeks.length - 1} onClick={() => load(d.weeks[i + 1])}>{Icon.back}</button>
      </div>

      <Enter k={d.week}>
        <div className="card-h" style={{ marginTop: 20 }}><h2>Reflexión de {name}</h2>{r?.shared_at && <span className="mini">{longDate(r.shared_at.slice(0, 10))}</span>}</div>
        {r ? (
          <>
            {r.helped && <><div className="label" style={{ marginTop: 8 }}>Qué le ayudó</div><p className="wquote">{r.helped}</p></>}
            {barriers.length > 0 && <><div className="label" style={{ marginTop: 12 }}>Qué se interpuso</div><div className="wchips static">{barriers.map((b) => <span key={b}>{b}</span>)}</div></>}
            {r.next && <><div className="label" style={{ marginTop: 12 }}>Qué quiere mantener o cambiar</div><p className="wquote">{r.next}</p></>}
            {!r.helped && !barriers.length && !r.next && <p className="hint">Compartió la valoración de sus hábitos, sin texto.</p>}
          </>
        ) : <p className="hint" style={{ marginTop: 6 }}>No compartió una reflexión de esta semana.</p>}

        <div className="card-h" style={{ marginTop: 24 }}><h2>Hábitos compartidos</h2><span className="mini">{active.length}</span></div>
        {active.length ? active.map((h) => (
          <article className="wch" key={h.id}>
            <header>
              <span><b>{h.name}</b><small>{dimLabel(d.dimensions, h.dimension)} · {goalText(h.current)} · {scheduleText(h.current)}</small></span>
              {h.status === 'paused' && <span className="mini">{HABIT_STATUS.paused}</span>}
            </header>
            <WeekDots week={h.review_week} today={d.today} />
            <dl className="wstats">
              <div><dt>Hizo</dt><dd>{weekText(h.review_week, h)}</dd></div>
              {h.review_week.schedule === 'days' && h.review_week.adherence != null && <div><dt>Adherencia</dt><dd>{h.review_week.adherence} %</dd></div>}
              {h.review_week.coverage != null && <div><dt>Con registro</dt><dd>{h.review_week.coverage} %</dd></div>}
              {h.rating?.difficulty != null && <div><dt>Dificultad</dt><dd>{h.rating.difficulty} de 5</dd></div>}
              {h.rating?.utility != null && <div><dt>Utilidad</dt><dd>{h.rating.utility} de 5</dd></div>}
            </dl>
            {h.current.minimum && <p className="hint" style={{ margin: '8px 0 0' }}>Versión mínima: {h.current.minimum}</p>}
            {h.suggestions.map((s) => <p className="wsugg" key={s.code}><b>Para conversar</b>{s.text}</p>)}
          </article>
        )) : (
          <p className="hint" style={{ marginTop: 6 }}>
            {d.habits.length ? 'No tiene hábitos activos compartidos.' : `${name} todavía no compartió hábitos con vos. Los que mantiene privados no aparecen acá.`}
          </p>
        )}
        {integrated.length > 0 && (
          <p className="hint" style={{ marginTop: 10 }}>Ya integró: {integrated.map((h) => h.name).join(', ')}.</p>
        )}

        {proposed.length > 0 && (
          <>
            <div className="card-h" style={{ marginTop: 24 }}><h2>Propuestas tuyas sin responder</h2></div>
            <div className="wlist" style={{ marginTop: 6 }}>
              {proposed.map((h) => (
                <div className="wrow" key={h.id} style={{ padding: '12px 12px 12px 14px' }}>
                  <span><b>{h.name}</b><small>{goalText(h.current)} · {scheduleText(h.current)}</small></span>
                  <button className="btn sm" onClick={() => withdraw(h)}>Retirar</button>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="actions" style={{ marginTop: 12 }}>
          <button className="btn wide" onClick={() => setPropose('library')}>{Icon.plus} Proponer un hábito</button>
        </div>

        <ReviewForm key={`${d.week}-${d.review?.id ?? 'nueva'}-${d.review?.sent_at ?? ''}`} detail={d} name={name} toast={toast} onSaved={setD} />

        {a && (
          <>
            <button className="wlink" style={{ marginTop: 22 }} aria-expanded={start} onClick={() => setStart(!start)}>{start ? 'Ocultar' : 'Ver'} el punto de partida de {name}</button>
            {start && (
              <div className="wch">
                {a.priorities.length > 0 && <><div className="label">Eligió trabajar</div><div className="wchips static">{a.priorities.map((p) => <span key={p}>{dimLabel(d.dimensions, p)}</span>)}</div></>}
                {a.change_first && <><div className="label" style={{ marginTop: 12 }}>Qué le gustaría cambiar primero</div><p className="wquote">{a.change_first}</p></>}
                {a.obstacles && <><div className="label" style={{ marginTop: 12 }}>Qué se lo dificulta</div><p className="wquote">{a.obstacles}</p></>}
                {a.time_available && <><div className="label" style={{ marginTop: 12 }}>Tiempo real que puede dedicar</div><p className="wquote">{a.time_available}</p></>}
                {(Object.entries(a.answers) as Array<[DimensionId, NonNullable<typeof a.answers[DimensionId]>]>).filter(([, v]) => v.current).map(([k, v]) => (
                  <div key={k}><div className="label" style={{ marginTop: 12 }}>{dimLabel(d.dimensions, k)} · hoy</div><p className="wquote">{v.current}</p></div>
                ))}
                <p className="hint" style={{ margin: '10px 0 0' }}>Respondido el {longDate((a.completed_at ?? a.updated_at).slice(0, 10))}. No es un diagnóstico: es lo que contó.</p>
              </div>
            )}
          </>
        )}

        {past.length > 0 && (
          <>
            <div className="card-h" style={{ marginTop: 24 }}><h2>Devoluciones anteriores</h2></div>
            {past.map((x) => <PastReview key={x.id} review={x} habits={d.habits} onOpen={() => { load(x.week); window.scrollTo(0, 0); }} />)}
          </>
        )}
      </Enter>

      {propose === 'library' && (
        <LibrarySheet templates={templates.filter((t) => !t.archived)} dimensions={d.dimensions} priorities={a?.priorities ?? []}
          onPick={(t) => setPropose(draftFromTemplate(t))} onFree={() => setPropose(emptyDraft(a?.priorities[0]))} onClose={() => setPropose(null)} />
      )}
      {propose && propose !== 'library' && (
        <HabitEditor title={`Proponer a ${name}`} initial={propose} dimensions={d.dimensions} mode="coach" submit="Enviar propuesta"
          note={<p className="hint" style={{ marginTop: -6 }}>No se activa solo: {name} lo puede aceptar, ajustar o rechazar.</p>}
          onClose={() => setPropose(null)}
          onSave={async (draft) => { await wellnessCoachApi.propose(id, { ...draft, shared: true }); setPropose(null); toast('Propuesta enviada'); load(d.week); }} />
      )}
    </>
  );
}

function PastReview({ review: r, habits, onOpen }: { review: Review; habits: CoachHabit[]; onOpen: () => void }) {
  const h = habits.find((x) => x.id === r.proposal?.habit_id);
  return (
    <button className="wprow" style={{ marginTop: 8 }} onClick={onOpen}>
      <span>
        <b>Semana del {weekRange(r.week)}</b>
        <small>
          {r.read_at ? 'Leída' : 'Sin leer'}
          {r.proposal && r.proposal_status ? ` · propuesta${h ? ` sobre ${h.name}` : ''}: ${PROPOSAL_STATUS[r.proposal_status]}` : ''}
        </small>
      </span>
      <span className="mini">Ver</span>
    </button>
  );
}

/** Devolución de la semana: observación, pregunta y, si hace falta, una propuesta de ajuste. */
function ReviewForm({ detail: d, name, toast, onSaved }: { detail: CoachDetail; name: string; toast: Toast; onSaved: (d: CoachDetail) => void }) {
  const rv = d.review;
  const sent = Boolean(rv?.sent_at);
  const decided = Boolean(rv?.proposal_status && rv.proposal_status !== 'pending');
  const [editing, setEditing] = useState(!sent);
  const [observation, setObservation] = useState(rv?.observation ?? '');
  const [question, setQuestion] = useState(rv?.question ?? '');
  const [withProposal, setWithProposal] = useState(Boolean(rv?.proposal));
  const [ptext, setPtext] = useState(rv?.proposal?.text ?? '');
  const [habitId, setHabitId] = useState(rv?.proposal?.habit_id ?? '');
  const [change, setChange] = useState<Change | null>(rv?.proposal?.change ?? null);
  const [defining, setDefining] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const options = d.habits.filter((h) => h.status === 'active' || h.status === 'paused');
  const habit = d.habits.find((h) => h.id === habitId);

  const save = async (mode: 'draft' | 'send' | 'close') => {
    setErr('');
    const proposal = withProposal && (txt(ptext) || (habit && change)) ? { text: txt(ptext), habit_id: habit ? habit.id : null, change: habit ? change : null } : null;
    if (mode === 'send' && !txt(observation) && !txt(question) && !proposal) { setErr('Escribí al menos una observación, una pregunta o una propuesta.'); return; }
    setBusy(mode);
    try {
      const next = await wellnessCoachApi.saveReview(d.student.id, d.week, {
        observation: txt(observation), question: txt(question), proposal, send: mode === 'send' || sent, close: mode === 'close' || Boolean(rv?.closed_at),
      });
      toast(mode === 'send' ? (sent ? 'Devolución actualizada' : `Devolución enviada a ${name}`) : mode === 'close' ? 'Revisión finalizada' : 'Borrador guardado');
      onSaved(next);
    } catch (e) {
      setErr((e as ApiError).message || 'No se pudo guardar. Probá de nuevo.');
    } finally { setBusy(''); }
  };

  if (!editing && rv) {
    return (
      <>
        <div className="card-h" style={{ marginTop: 24 }}>
          <h2>Tu devolución</h2>
          <span className="mini">{rv.closed_at ? 'Revisión finalizada' : rv.read_at ? 'Leída' : 'Enviada · sin leer'}</span>
        </div>
        <div className="wch">
          {rv.observation && <><div className="label">Observación</div><p className="wquote">{rv.observation}</p></>}
          {rv.question && <><div className="label" style={{ marginTop: 12 }}>Pregunta</div><p className="wquote">{rv.question}</p></>}
          {rv.proposal && (
            <div className="wprop" style={{ marginTop: 12 }}>
              <div className="label">Propuesta de ajuste{habit ? ` · ${habit.name}` : ''}</div>
              {rv.proposal.text && <p>{rv.proposal.text}</p>}
              {rv.proposal.change && <ul>{changeLines(rv.proposal.change, habit, rv.proposal_status === 'pending').map((l) => <li key={l}>{l}</li>)}</ul>}
              {rv.proposal_status && <p className="hint" style={{ margin: 0 }}>{name} {PROPOSAL_STATUS[rv.proposal_status]}.</p>}
            </div>
          )}
          <p className="hint" style={{ margin: '10px 0 0' }}>Enviada el {longDate(rv.sent_at!.slice(0, 10))}.</p>
        </div>
        {err && <p className="err" role="alert">{err}</p>}
        <div className="actions">
          {!rv.closed_at && <button className="btn primary" disabled={Boolean(busy)} onClick={() => save('close')}>{busy === 'close' ? 'Guardando…' : 'Finalizar revisión'}</button>}
          <button className="btn" onClick={() => setEditing(true)}>{Icon.edit} Corregir</button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="card-h" style={{ marginTop: 24 }}><h2>Tu devolución</h2>{rv && !sent && <span className="mini">Borrador</span>}</div>
      <div className="fields" style={{ marginTop: 8 }}>
        <div className="field full">
          <label htmlFor="wv-obs">Observación</label>
          <textarea id="wv-obs" rows={3} maxLength={2000} value={observation} placeholder="Lo que ves en la semana, sin juzgar" onChange={(e) => setObservation(e.target.value)} />
        </div>
        <div className="field full">
          <label htmlFor="wv-q">Pregunta para pensar <i>(opcional)</i></label>
          <textarea id="wv-q" rows={2} maxLength={1000} value={question} placeholder="Ej.: ¿qué hizo más fácil los días que saliste?" onChange={(e) => setQuestion(e.target.value)} />
        </div>
        {decided ? (
          <p className="hint field full" style={{ margin: 0 }}>La propuesta de ajuste ya tiene respuesta: {name} {PROPOSAL_STATUS[rv!.proposal_status!]}.</p>
        ) : withProposal ? (
          <>
            <div className="field full">
              <label htmlFor="wv-pt">Propuesta de ajuste</label>
              <textarea id="wv-pt" rows={2} maxLength={1000} value={ptext} placeholder="Ej.: probemos una versión más corta" onChange={(e) => setPtext(e.target.value)} />
            </div>
            {options.length > 0 && (
              <div className="field full">
                <label htmlFor="wv-h">Sobre qué hábito <i>(opcional)</i></label>
                <select id="wv-h" value={habitId} onChange={(e) => { setHabitId(e.target.value); setChange(null); }}>
                  <option value="">Ninguno en particular</option>
                  {options.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </select>
                {habit && (
                  change
                    ? <div className="wprop" style={{ marginTop: 8 }}><ul>{changeLines(change, habit).map((l) => <li key={l}>{l}</li>)}</ul><button className="wlink" onClick={() => setDefining(true)}>Cambiar el ajuste</button></div>
                    : <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setDefining(true)}>{Icon.edit} Definir el cambio</button>
                )}
                {habit && <small>Si define un cambio y {name} lo acepta, se aplica solo, desde ese día en adelante.</small>}
              </div>
            )}
            <div className="field full"><button className="wlink" onClick={() => { setWithProposal(false); setPtext(''); setHabitId(''); setChange(null); }}>Quitar la propuesta</button></div>
          </>
        ) : (
          <div className="field full"><button className="btn ghost" style={{ justifyContent: 'flex-start' }} onClick={() => setWithProposal(true)}>{Icon.plus} Proponer un ajuste</button></div>
        )}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button className="btn primary" disabled={Boolean(busy)} onClick={() => save('send')}>{busy === 'send' ? 'Enviando…' : sent ? 'Guardar cambios' : 'Enviar devolución'}</button>
        {!sent && <button className="btn" disabled={Boolean(busy)} onClick={() => save('draft')}>{busy === 'draft' ? 'Guardando…' : 'Guardar borrador'}</button>}
        {sent && <button className="btn ghost" onClick={() => setEditing(false)}>Cancelar</button>}
      </div>
      {!sent && (
        <p className="hint" style={{ marginTop: 8 }}>
          {name} la ve recién cuando la enviás.
          {d.reflection && (rv?.closed_at
            ? ' Esta revisión quedó finalizada sin devolución.'
            : <> Si esta semana no hace falta, <button className="wlink" disabled={Boolean(busy)} onClick={() => save('close')}>finalizá la revisión sin devolución</button>.</>)}
        </p>
      )}
      {defining && habit && (
        <HabitEditor title={`Ajuste de «${habit.name}»`} initial={draftFromHabit(habit)} dimensions={d.dimensions} mode="coach" lockKind submit="Usar este ajuste"
          note={<p className="hint" style={{ marginTop: -6 }}>Cambiá sólo lo que querés proponer: meta, días, señal o versión mínima.</p>}
          onClose={() => setDefining(false)}
          onSave={async (draft) => {
            const c = diff(habit, draft);
            if (!c) throw Object.assign(new Error('No cambiaste nada todavía.'), { status: 0 });
            setChange(c); setDefining(false);
          }} />
      )}
    </>
  );
}

// ── resumen en la ficha del alumno ──────────────────────────────────────────

/** Resumen de Wellness en la ficha del alumno. Aparte del rendimiento físico, y sólo con lo compartido. */
export function WellnessCoachCard({ id, onOpen }: { id: string; onOpen: () => void }) {
  const [s, setS] = useState<(CoachRow & { priorities: DimensionId[] }) | null>(null);
  useEffect(() => { wellnessCoachApi.summary(id).then(setS).catch(() => undefined); }, [id]);
  if (!s) return null;
  return (
    <button className={`wprow${s.review_pending ? ' todo' : ''}`} style={{ marginTop: 14 }} onClick={onOpen}>
      <span>
        <b>Wellness</b>
        <small>{s.review_pending ? 'Compartió una reflexión: espera tu devolución' : rowSub(s)}</small>
      </span>
      <span className={s.review_pending ? 'go' : 'mini'}>{s.review_pending ? 'Revisar' : s.started ? 'Ver' : 'Proponer'}</span>
    </button>
  );
}
