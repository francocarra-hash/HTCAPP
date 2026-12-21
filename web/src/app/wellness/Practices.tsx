/**
 * Prácticas colectivas, del lado del profe (ampliación v1.1): crearlas, publicarlas y acompañarlas.
 *
 * Como organizador ve quiénes se sumaron y la suma del grupo. Nunca lo que registra cada
 * persona ni lo que escribió en su cierre: eso no llega a esta pantalla. Con inscriptos o ya
 * empezada, el objetivo, la frecuencia y las fechas no se cambian.
 */
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api';
import { cap, longDate, shortDate } from '../data';
import { ask } from '../dialog';
import { DateInput, Enter, Icon, Sheet, Skeleton } from '../ui';
import { AdminBoard, AdminChallenge, ChallengeInput, Dimension, DimensionId, PracticeIdea, wellnessCoachApi } from './api';
import { ChallengeInfo, PHASE_LABEL, TimeBar, Together } from './Collective';
import { dimLabel, goalText, HabitShape, num, scheduleText, shapeError, shapeValues, txt } from './parts';

type Toast = (m: string) => void;
const EVERY = [0, 1, 2, 3, 4, 5, 6];
const people = (n: number): string => (n === 1 ? '1 persona' : `${n} personas`);
const addDays = (d: string, n: number): string => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

const emptyDraft = (): ChallengeInput => ({
  name: '', dimension: 'movimiento', purpose: null, description: null, instructions: null, video_url: null, habit_name: null, start_on: null, duration: 21,
  kind: 'binary', target: null, unit: null, schedule: 'days', days: EVERY, quota: 3, action: null, cue: null, minimum: null, if_then: null, environment: null,
});
const fromIdea = (i: PracticeIdea): ChallengeInput => ({
  ...emptyDraft(), name: i.name, dimension: i.dimension, purpose: i.purpose, habit_name: i.habit_name, duration: i.duration,
  kind: i.kind, target: i.target, unit: i.unit, schedule: i.schedule, days: i.schedule === 'days' ? i.days : EVERY, quota: i.quota ?? 3, action: i.action, cue: i.cue, minimum: i.minimum,
});
const fromChallenge = (c: AdminChallenge): ChallengeInput => ({
  name: c.name, dimension: c.dimension, purpose: c.purpose, description: c.description, instructions: c.instructions, video_url: c.video_url,
  habit_name: c.habit_name, start_on: c.start_on, duration: c.days, ...c.habit, days: c.habit.schedule === 'days' ? c.habit.days : EVERY, quota: c.habit.quota ?? 3,
});

const period = (c: AdminChallenge): string =>
  c.start_on && c.end_on ? `${shortDate(c.start_on)} al ${shortDate(c.end_on)} · ${c.days} ${c.days === 1 ? 'día' : 'días'}` : c.days ? `Sin fecha · ${c.days} días` : 'Sin fecha de inicio';

export function PracticesAdmin({ toast, onParticipate }: { toast: Toast; onParticipate: () => void }) {
  const [board, setBoard] = useState<AdminBoard | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [ideas, setIdeas] = useState(false);
  const [editor, setEditor] = useState<{ id: string | null; draft: ChallengeInput } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const load = useCallback(() => {
    wellnessCoachApi.challenges().then((b) => { setBoard(b); setError(''); }).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (error) return <p className="empty">No se pudo cargar: {error} <button className="wlink" onClick={load}>Reintentar</button></p>;
  if (!board) return <Skeleton />;

  const all = board.challenges;
  const of = (p: AdminChallenge['phase']) => all.filter((c) => c.phase === p);
  const groups: Array<[string, AdminChallenge[], string?]> = [
    ['Borradores', of('draft'), 'Sólo las ves vos hasta que las publiques.'],
    ['En curso', of('active')], ['Próximas', of('upcoming'), 'Publicadas: la inscripción está abierta hasta el día que empiezan.'],
    ['Finalizadas', of('finished')], ['Canceladas', of('cancelled')],
  ];
  const living = [...of('active'), ...of('upcoming')];
  const cur = all.find((c) => c.id === sel);
  const prev = all.find((c) => c.id === preview);
  const editing = editor && all.find((c) => c.id === editor.id);

  return (
    <Enter>
      <p className="hint" style={{ marginTop: 12 }}>Propuestas abiertas para quien quiera sumarse. Ves quiénes participan y la suma del grupo; nunca lo que registra cada persona.</p>
      <dl className="wstats wc-kpis">
        <div><dd>{of('active').length}</dd><dt>En curso</dt></div>
        <div><dd>{of('upcoming').length}</dd><dt>Próximas</dt></div>
        <div><dd>{of('draft').length}</dd><dt>Borradores</dt></div>
        <div><dd>{living.reduce((n, c) => n + c.enrolled, 0)}</dd><dt>Inscripciones vigentes</dt></div>
      </dl>
      <div className="actions"><button className="btn primary wide" onClick={() => setIdeas(true)}>{Icon.plus} Nueva práctica</button></div>

      {!all.length && <p className="wempty">Todavía no armaste ninguna práctica. Podés partir de una idea o empezar de cero.</p>}
      {groups.map(([title, list, hint]) => (list.length ? (
        <section key={title} style={{ marginTop: 20 }}>
          <div className="card-h"><h2>{title}</h2><span className="mini">{list.length}</span></div>
          {hint && <p className="hint">{hint}</p>}
          <div className="wlist">
            {list.map((c) => (
              <button key={c.id} className="wprow" onClick={() => setSel(c.id)}>
                <span>
                  <b>{c.name}</b>
                  <small>{period(c)}</small>
                  <small>{c.phase === 'active' && c.time ? `Día ${c.time.day} de ${c.time.days} · ` : ''}{dimLabel(board.dimensions, c.dimension)}</small>
                </span>
                {c.phase !== 'draft' && <span className="mini">{people(c.enrolled)}</span>}
              </button>
            ))}
          </div>
        </section>
      ) : null))}

      {ideas && (
        <Sheet title="Nueva práctica" onClose={() => setIdeas(false)}>
          <p className="hint" style={{ marginTop: -6 }}>Ideas para empezar. Son ejemplos: cambiales lo que quieras antes de publicar.</p>
          <div className="wlist">
            {board.ideas.map((i) => (
              <button className="wrow link" key={i.name} onClick={() => { setIdeas(false); setEditor({ id: null, draft: fromIdea(i) }); }}>
                <span><b>{i.name}</b><small>{i.habit_name} · {goalText(i)} · {i.duration} días</small></span>{Icon.chev}
              </button>
            ))}
          </div>
          <div className="actions"><button className="btn wide" onClick={() => { setIdeas(false); setEditor({ id: null, draft: emptyDraft() }); }}>{Icon.plus} Empezar de cero</button></div>
        </Sheet>
      )}

      {editor && (
        <PracticeEditor key={editor.id ?? 'nueva'} initial={editor.draft} existing={editing ?? null} dimensions={board.dimensions} today={board.today} onClose={() => setEditor(null)}
          onSave={async (d) => {
            const before = new Set(all.map((c) => c.id));
            const next = editor.id ? await wellnessCoachApi.saveChallenge(editor.id, d) : await wellnessCoachApi.createChallenge(d);
            setBoard(next);
            toast(editor.id ? 'Cambios guardados' : 'Borrador guardado');
            setEditor(null);
            setSel(editor.id ?? next.challenges.find((c) => !before.has(c.id))?.id ?? null);
          }} />
      )}

      {cur && !editor && !preview && (
        <PracticeDetail c={cur} board={board} toast={toast} onBoard={setBoard} onClose={() => setSel(null)} onParticipate={onParticipate}
          onEdit={() => setEditor({ id: cur.id, draft: fromChallenge(cur) })} onPreview={() => setPreview(cur.id)} />
      )}

      {prev && (
        <Sheet title={prev.name} onClose={() => setPreview(null)}>
          <p className="wc-notice quiet" style={{ marginTop: -6 }}>Vista previa: así la ve quien entra a Wellness → Juntos.</p>
          <div className="wchips static"><span className="st proposed">{PHASE_LABEL[prev.phase === 'draft' ? 'upcoming' : prev.phase]}</span></div>
          {prev.purpose && <p className="wc-lead">{prev.purpose}</p>}
          <ChallengeInfo c={prev} dims={board.dimensions} guide={board.guide} />
          <Together enrolled={prev.enrolled} names={prev.participants.filter((p) => p.show_name).map((p) => p.name)} />
          <div className="wstack"><button className="btn primary wide" disabled>Quiero sumarme</button></div>
        </Sheet>
      )}
    </Enter>
  );
}

// ── detalle y acciones ──────────────────────────────────────────────────────

function PracticeDetail({ c, board, toast, onBoard, onClose, onEdit, onPreview, onParticipate }: {
  c: AdminChallenge; board: AdminBoard; toast: Toast; onBoard: (b: AdminBoard) => void; onClose: () => void; onEdit: () => void; onPreview: () => void; onParticipate: () => void;
}) {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [cancel, setCancel] = useState<string | null>(null);
  const act = async (key: string, fn: () => Promise<AdminBoard>, ok: string, after?: () => void) => {
    setBusy(key);
    try { onBoard(await fn()); toast(ok); after?.(); } catch (e) { toast((e as ApiError).message || 'No se pudo guardar.'); } finally { setBusy(''); }
  };
  const publish = async () => {
    if (!c.start_on || !c.days) { toast('Para publicarla faltan la fecha de inicio y la duración.'); onEdit(); return; }
    if (!(await ask({ title: `¿Publicar «${c.name}»?`, body: `La van a ver todos tus alumnos en Wellness → Juntos y van a poder sumarse hasta el ${longDate(c.start_on)}. Cuando alguien se inscriba ya no se cambian el objetivo ni las fechas.`, confirm: 'Publicar' }))) return;
    await act('publish', () => wellnessCoachApi.publishChallenge(c.id), 'Práctica publicada');
  };
  const remove = async () => {
    if (!(await ask({ title: `¿Borrar «${c.name}»?`, body: 'No se puede deshacer.', confirm: 'Borrar', danger: true }))) return;
    await act('remove', () => wellnessCoachApi.removeChallenge(c.id), 'Práctica borrada', onClose);
  };
  const me = c.participants.some((p) => p.me);
  const live = c.phase === 'upcoming' || c.phase === 'active';
  const rows: Array<[string, string | null]> = [
    ['Propósito', c.purpose], ['Acción', c.habit_name], ['Meta', `${goalText(c.habit)} · ${scheduleText(c.habit)}`], ['Versión mínima', c.habit.minimum],
    ['Empieza', c.start_on && cap(longDate(c.start_on))], ['Termina', c.end_on && cap(longDate(c.end_on))], ['Duración', c.days ? `${c.days} ${c.days === 1 ? 'día' : 'días'}` : null],
    ['Dimensión', dimLabel(board.dimensions, c.dimension)],
  ];
  return (
    <Sheet title={c.name} onClose={onClose}>
      <div className="wchips static" style={{ marginTop: -6 }}>
        <span className={`st ${c.phase === 'active' ? 'active' : c.phase === 'upcoming' ? 'proposed' : ''}`}>{PHASE_LABEL[c.phase]}</span>
        {c.locked && <span>{Icon.lock} Objetivo y fechas fijos</span>}
      </div>
      {c.phase === 'cancelled' && <div className="wc-notice"><b>Cancelada.</b>{c.cancel_note && <p>{c.cancel_note}</p>}<p>Los hábitos y registros de cada persona siguen en su Wellness.</p></div>}
      {c.phase === 'draft' && <p className="hint">Es un borrador: nadie más la ve todavía.</p>}

      {c.time && (c.phase === 'active' || c.phase === 'finished') && (
        <section className="wc-block">
          <TimeBar time={c.time} />
          <div className="wc-two">
            <div><small>Participan</small><b>{c.enrolled}</b><span>{c.left ? `${c.left} ${c.left === 1 ? 'la dejó' : 'la dejaron'}` : 'nadie la dejó'}</span></div>
            <div>
              <small>Entre todos</small>
              {c.collective
                ? <><b>{c.collective.done}</b><span>{c.collective.done === 1 ? 'práctica acumulada' : 'prácticas acumuladas'}{c.collective.partial ? ` · ${c.collective.partial} ${c.collective.partial === 1 ? 'parcial' : 'parciales'}` : ''}</span></>
                : <span className="quiet">La suma aparece con {board.min_group} o más participantes: con menos, delataría lo que registró cada uno.</span>}
            </div>
          </div>
          {c.phase === 'finished' && <p className="hint">{c.reflections} de {c.enrolled} {c.reflections === 1 ? 'cerró' : 'cerraron'} con su reflexión final. Lo que escribieron es de cada persona.</p>}
        </section>
      )}

      <dl className="wdl" style={{ marginTop: 10 }}>{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>

      {c.phase !== 'draft' && (
        <>
          <div className="card-h" style={{ marginTop: 18 }}><span className="label">Participantes</span><b className="mini">{people(c.enrolled)}</b></div>
          {c.participants.length ? (
            <ul className="wc-people">
              {c.participants.map((p, i) => <li key={`${p.name}${i}`}><b>{p.me ? `${p.name} (vos)` : p.name}</b><small>{p.show_name ? 'muestra su nombre al grupo' : 'sin nombre para el grupo'}</small></li>)}
            </ul>
          ) : <p className="hint">Todavía no se sumó nadie.</p>}
          {c.participants.length > 0 && <p className="hint">Los nombres los ves vos como organizador. El grupo sólo ve a quienes eligieron mostrarse.</p>}
          {live && !me && <p className="hint">¿Querés hacerla vos también? <button className="wlink" onClick={onParticipate}>Sumate desde Mi Wellness → Juntos</button>.</p>}
        </>
      )}

      {c.status === 'published' && (
        <>
          <div className="label" style={{ marginTop: 18 }}>Mensajes al grupo</div>
          {c.messages.length === 0 && <p className="hint">Un mensaje corto de aliento o una idea para la semana. Lo ven todos en el detalle de la práctica.</p>}
          {[...c.messages].reverse().map((m) => (
            <div className="wquote wc-msg" key={m.id}>
              <span>{m.text}<small className="wc-when">{cap(longDate(m.at.slice(0, 10)))}</small></span>
              <button className="btn ghost sm" aria-label="Borrar mensaje" disabled={Boolean(busy)} onClick={() => act('msg', () => wellnessCoachApi.removeMessage(c.id, m.id), 'Mensaje borrado')}>{Icon.trash}</button>
            </div>
          ))}
          <div className="field full" style={{ marginTop: 8 }}>
            <textarea aria-label="Mensaje para el grupo" rows={2} maxLength={600} placeholder="Ej.: Si hoy se complica, la versión mínima también cuenta." value={msg} onChange={(e) => setMsg(e.target.value)} />
          </div>
          <div className="actions" style={{ marginTop: 8 }}>
            <button className="btn" disabled={!msg.trim() || Boolean(busy)} onClick={() => act('msg', () => wellnessCoachApi.addMessage(c.id, msg.trim()), 'Mensaje enviado', () => setMsg(''))}>{Icon.send} Enviar mensaje</button>
          </div>
        </>
      )}

      {cancel != null ? (
        <div className="wc-block" style={{ marginTop: 18 }}>
          <div className="label">Cancelar la práctica</div>
          <p className="hint">Es excepcional. Quienes se inscribieron la van a ver como cancelada, con tu aviso. Sus hábitos y registros no se tocan.</p>
          <div className="field full"><textarea aria-label="Aviso para los inscriptos" rows={2} maxLength={600} placeholder="Contales por qué (opcional)" value={cancel} onChange={(e) => setCancel(e.target.value)} /></div>
          <div className="actions">
            <button className="btn danger" disabled={Boolean(busy)} onClick={() => act('cancel', () => wellnessCoachApi.cancelChallenge(c.id, cancel.trim() || null), 'Práctica cancelada', () => setCancel(null))}>Cancelar la práctica</button>
            <button className="btn ghost" onClick={() => setCancel(null)}>No cancelar</button>
          </div>
        </div>
      ) : (
        <div className="wstack">
          {c.phase === 'draft' && <button className="btn primary wide" disabled={Boolean(busy)} onClick={publish}>{busy === 'publish' ? 'Publicando…' : 'Publicar'}</button>}
          {c.status !== 'cancelled' && <button className="btn wide" onClick={onEdit}>{Icon.edit} {c.locked ? 'Editar textos' : 'Editar'}</button>}
          {c.status !== 'cancelled' && <button className="btn wide" onClick={onPreview}>Ver como participante</button>}
          {live && <button className="btn ghost danger wide" onClick={() => setCancel('')}>Cancelar la práctica</button>}
          {(c.phase === 'draft' || (!c.enrolled && !c.left && c.phase !== 'active')) && <button className="btn ghost danger wide" disabled={Boolean(busy)} onClick={remove}>{Icon.trash} Borrar</button>}
        </div>
      )}
    </Sheet>
  );
}

// ── formulario ──────────────────────────────────────────────────────────────

function PracticeEditor({ initial, existing, dimensions, today, onSave, onClose }: {
  initial: ChallengeInput; existing: AdminChallenge | null; dimensions: Dimension[]; today: string; onSave: (d: ChallengeInput) => Promise<void>; onClose: () => void;
}) {
  const [d, setD] = useState<ChallengeInput>(initial);
  const [target, setTarget] = useState(initial.target == null ? '' : num(initial.target));
  const [duration, setDuration] = useState(initial.duration == null ? '' : String(initial.duration));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<ChallengeInput>) => setD((x) => ({ ...x, ...p }));
  const locked = Boolean(existing?.locked);
  const published = existing?.status === 'published';
  const days = /^\d+$/.test(duration.trim()) ? Number(duration) : null;
  const end = d.start_on && days ? addDays(d.start_on, days - 1) : null;

  const save = async () => {
    setErr('');
    if (!d.name.trim()) { setErr('Ponele un nombre a la práctica.'); return; }
    if (d.video_url && !/^https:\/\/\S+$/.test(d.video_url)) { setErr('El video tiene que ser un link que empiece con https://'); return; }
    let body: ChallengeInput;
    if (locked && existing) {
      // Lo que la gente aceptó al inscribirse viaja tal cual estaba.
      body = { ...d, name: d.name.trim(), dimension: existing.dimension, habit_name: existing.habit_name, start_on: existing.start_on, duration: existing.days, ...existing.habit };
    } else {
      const bad = shapeError(d, target);
      if (bad) { setErr(bad); return; }
      if (duration.trim() && (!days || days < 1 || days > 366)) { setErr('La duración va en días: un número entre 1 y 366.'); return; }
      if (published && (!d.start_on || !days)) { setErr('Una práctica publicada necesita fecha de inicio y duración.'); return; }
      if (published && d.start_on && d.start_on < today) { setErr('La fecha de inicio ya pasó.'); return; }
      body = { ...d, name: d.name.trim(), habit_name: d.habit_name?.trim() || null, duration: days, ...shapeValues(d, target) };
    }
    setBusy(true);
    try { await onSave(body); } catch (e) { setErr((e as ApiError).message || 'No se pudo guardar. Probá de nuevo.'); setBusy(false); }
  };

  return (
    <Sheet title={existing ? 'Editar práctica' : 'Nueva práctica'} onClose={onClose}>
      {locked && <p className="wc-notice quiet" style={{ marginTop: -6 }}>Ya hay inscriptos o la práctica empezó: el objetivo, la frecuencia y las fechas quedan fijos. Podés mejorar los textos.</p>}
      <div className="fields" style={{ marginTop: locked ? 12 : 0 }}>
        <div className="field full">
          <label htmlFor="wp-name">Nombre de la práctica</label>
          <input id="wp-name" value={d.name} maxLength={80} placeholder="Ej.: Mindful Mornings" onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div className="field full">
          <label htmlFor="wp-purpose">Propósito</label>
          <input id="wp-purpose" value={d.purpose ?? ''} maxLength={300} placeholder="¿Para qué la proponés?" onChange={(e) => set({ purpose: txt(e.target.value) })} />
        </div>
        <div className="field full">
          <label htmlFor="wp-desc">Descripción <i>(opcional)</i></label>
          <textarea id="wp-desc" rows={3} maxLength={2000} value={d.description ?? ''} onChange={(e) => set({ description: e.target.value || null })} />
        </div>

        {locked && existing ? (
          <div className="field full">
            <span className="lab">Lo que quedó fijo</span>
            <p className="hint" style={{ margin: 0 }}>{existing.habit_name} · {goalText(existing.habit)} · {scheduleText(existing.habit)}{existing.start_on && existing.end_on ? ` · del ${shortDate(existing.start_on)} al ${shortDate(existing.end_on)}` : ''}</p>
          </div>
        ) : (
          <>
            <div className="field full">
              <label htmlFor="wp-dim">Dimensión</label>
              <select id="wp-dim" value={d.dimension} onChange={(e) => set({ dimension: e.target.value as DimensionId })}>
                {dimensions.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </div>
            <div className="field full">
              <label htmlFor="wp-habit">Acción</label>
              <input id="wp-habit" value={d.habit_name ?? ''} maxLength={80} placeholder="Ej.: Meditación" onChange={(e) => set({ habit_name: e.target.value })} />
              <small>Así se va a llamar el hábito de cada persona que se sume.</small>
            </div>
            <HabitShape d={d} set={set} target={target} setTarget={setTarget} coach />
            <div className="field">
              <label htmlFor="wp-start">Empieza</label>
              <DateInput id="wp-start" value={d.start_on ?? ''} min={today} onChange={(e) => set({ start_on: e.target.value || null })} />
            </div>
            <div className="field">
              <label htmlFor="wp-days">Duración (días)</label>
              <input id="wp-days" inputMode="numeric" value={duration} placeholder="21" onChange={(e) => setDuration(e.target.value)} />
            </div>
            <div className="field full" style={{ marginTop: -8 }}>
              <small>{end ? `Termina el ${longDate(end)}. La inscripción queda abierta hasta el día de inicio.` : 'Podés guardarla como borrador sin fecha; para publicarla hacen falta inicio y duración.'}</small>
            </div>
          </>
        )}

        <div className="field full">
          <label htmlFor="wp-how">Instrucciones <i>(opcional)</i></label>
          <textarea id="wp-how" rows={3} maxLength={2000} placeholder="Cómo hacerla, qué tener en cuenta" value={d.instructions ?? ''} onChange={(e) => set({ instructions: e.target.value || null })} />
        </div>
        <div className="field full">
          <label htmlFor="wp-video">Video <i>(opcional)</i></label>
          <input id="wp-video" inputMode="url" value={d.video_url ?? ''} maxLength={500} placeholder="https://…" onChange={(e) => set({ video_url: e.target.value.trim() || null })} />
        </div>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions"><button className="btn primary wide" disabled={busy} onClick={save}>{busy ? 'Guardando…' : existing ? 'Guardar cambios' : 'Guardar borrador'}</button></div>
    </Sheet>
  );
}
