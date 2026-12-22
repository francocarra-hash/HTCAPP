/**
 * Lo que hizo el alumno en una sesión, para el profe: lo que indicó y, al lado, lo que el alumno
 * registró (series, repeticiones, kilos), con sus notas y su comentario. Abajo, la devolución.
 */
import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import {
  cap, coachApi, Completion, DoneView, ExecSet, firstName, fold, KIND_LABEL, longDate, minText, Session, shortDate, timeAgo,
} from './data';
import { Icon, Sheet, Skeleton } from './ui';

const FEEL = ['', 'muy duro', 'duro', 'bien', 'muy bien', 'genial'];
const num = (v: number): string => `${Math.round(v * 100) / 100}`.replace('.', ',');
const secsText = (s: number): string => (s >= 120 && s % 60 === 0 ? `${s / 60} min` : `${s} s`);

/** Una tanda de series en una línea: "4×12 · 25 kg", "3×8 · 65 / 70 / 75 kg", "10 / 8 / 8 / 8 · 18 kg". */
function line(live: ExecSet[]): string {
  const amount = (x: ExecSet): string =>
    [x.reps != null ? `${x.reps}` : null, x.secs != null ? secsText(x.secs) : null, x.reps == null && x.secs == null && x.dist_m != null ? `${num(x.dist_m)} m` : null]
      .filter(Boolean).join(' + ');
  const load = (x: ExecSet): string => (x.load != null ? `${num(x.load)} ${x.unit}` : '');
  const amounts = live.map(amount);
  const loads = live.map(load);
  const sameA = amounts.every((a) => a === amounts[0]);
  const sameL = loads.every((l) => l === loads[0]);
  const n = live.length;
  if (sameA && sameL) return [amounts[0] ? `${n}×${amounts[0]}` : `${n} ${n === 1 ? 'serie' : 'series'}`, loads[0]].filter(Boolean).join(' · ');
  if (sameA) {
    const unit = live.find((x) => x.load != null)?.unit ?? 'kg';
    return `${amounts[0] ? `${n}×${amounts[0]}` : `${n} series`} · ${live.map((x) => (x.load != null ? num(x.load) : '—')).join(' / ')} ${unit}`;
  }
  if (sameL) return `${amounts.map((a) => a || '—').join(' / ')}${loads[0] ? ` · ${loads[0]}` : ''}`;
  return live.map((_, i) => [amounts[i] || '—', loads[i]].filter(Boolean).join(' con ')).join(' / ');
}

/** Lo realizado en un ejercicio, en una línea. Vacío si no hay series anotadas. */
export function doneText(sets: ExecSet[]): string {
  if (!sets.length) return '';
  const live = sets.filter((x) => x.done !== 'no');
  if (!live.length) return 'No lo hizo';
  const sides = live.some((x) => x.side);
  let out: string;
  if (!sides) out = line(live);
  else {
    const l = line(live.filter((x) => x.side !== 'R'));
    const r = line(live.filter((x) => x.side !== 'L'));
    out = l === r ? `${l} por lado` : `Izq. ${l} · Der. ${r}`;
  }
  const rir = [...new Set(live.map((x) => x.rir).filter((v): v is number => v != null))];
  const rpe = [...new Set(live.map((x) => x.rpe).filter((v): v is number => v != null))];
  const pain = Math.max(0, ...live.map((x) => x.pain ?? 0));
  const range = (v: number[]) => (v.length === 1 ? `${v[0]}` : `${Math.min(...v)} a ${Math.max(...v)}`);
  return [out, rir.length ? `RIR ${range(rir)}` : null, rpe.length ? `esfuerzo ${range(rpe)}/10` : null, pain > 0 ? `dolor ${pain}/10` : null]
    .filter(Boolean).join(' · ');
}

/** ¿Hay algo para mostrar ejercicio por ejercicio? (el alumno la terminó, tildó o anotó, o hay series registradas) */
export function hasDone(session: Session, studentId: string, done?: DoneView | null): boolean {
  const c = session.completions.find((x) => x.student_id === studentId);
  return Boolean(c && (c.completed_at || c.checks.length || c.comment || Object.values(c.notes).some((v) => v.trim())))
    || Boolean(done && Object.keys(done.items).length);
}

/** La lista, ejercicio por ejercicio: lo indicado a la izquierda y lo que hizo a la derecha. */
export function DoneList({ session, studentId, done, name, context }: {
  session: Session; studentId: string; done?: DoneView | null; name?: string;
  /** Suma de qué sesión es (cuando se muestra fuera de la sesión). */
  context?: boolean;
}) {
  const c: Completion | undefined = session.completions.find((x) => x.student_id === studentId);
  const who = firstName(name ?? '');
  const mine = (w: string | undefined) => !w || (who && fold(w) === fold(who));
  const blocks = session.routine.blocks.filter((b) => b.kind !== 'notes')
    .map((b) => ({ b, items: b.groups.flatMap((g) => g.items).filter((it) => mine(it.who)) }))
    .filter((x) => x.items.length);
  const total = blocks.reduce((a, x) => a + x.items.length, 0);
  const checks = new Set(c?.checks ?? []);
  const made = blocks.reduce((a, x) => a + x.items.filter((it) => {
    const sets = done?.items[it.id]?.sets ?? [];
    return checks.has(it.id) || sets.some((s) => s.done !== 'no');
  }).length, 0);
  const chips = [
    total ? `${made} de ${total} ejercicios` : null,
    done?.minutes != null ? minText(done.minutes) : null,
    done?.srpe != null ? `Esfuerzo ${done.srpe}/10` : null,
    c?.feeling ? `Se sintió ${FEEL[c.feeling]} (${c.feeling}/5)` : null,
  ].filter(Boolean);
  return (
    <div className="dn">
      <div className="label">
        Lo que hizo{who ? ` ${who}` : ''}{context ? ` · ${session.title ? `${session.title} · ` : ''}${shortDate(session.date)}` : ''}
      </div>
      <p className="dn-when">
        {c?.completed_at ? `La terminó ${timeAgo(c.completed_at)}` : c && (c.checks.length || c.started_at) ? 'La está haciendo: todavía no la terminó' : 'Registrada por vos'}
      </p>
      {chips.length > 0 && <div className="dn-chips">{chips.map((t) => <span key={t}>{t}</span>)}</div>}
      {c?.comment?.trim() && <p className="snote"><b>Al terminar</b><span>“{c.comment.trim()}”</span></p>}
      {done?.note?.trim() && <p className="snote"><b>Cómo le fue</b><span>“{done.note.trim()}”</span></p>}
      {blocks.length > 0 && (
        <div className="dn-table">
          <div className="dn-cols" aria-hidden="true"><span>Indicado</span><span>Hizo</span></div>
          {blocks.map(({ b, items }) => (
            <div className="dn-b" key={b.id}>
              <div className="dn-bt">{b.title || KIND_LABEL[b.kind]}{b.rounds ? ` · ${b.rounds} ${b.rounds === 1 ? 'vuelta' : 'vueltas'}` : ''}</div>
              {items.map((it) => {
                const d = done?.items[it.id];
                const text = d ? doneText(d.sets) : '';
                const ticked = checks.has(it.id);
                const skipped = text === 'No lo hizo';
                const notes = [c?.notes[it.id], d?.notes, ...(d?.sets ?? []).map((s) => s.note)]
                  .map((n) => n?.trim()).filter((n): n is string => Boolean(n));
                return (
                  <div className={`dn-i${skipped || (!text && !ticked) ? ' off' : ''}`} key={it.id}>
                    <b className="dn-n">{it.name}</b>
                    <span className="dn-rx"><small>Indicado</small>{it.dose || '—'}</span>
                    <span className="dn-did">
                      <small>Hizo</small>
                      {text || (ticked ? 'Hecho, sin detalle' : c?.completed_at ? 'Sin tildar' : '—')}
                    </span>
                    {[...new Set(notes)].map((n, i) => <span className="dn-q" key={i}>“{n}”</span>)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Devolución del profe sobre una sesión terminada: la escribe, la corrige y ve si el alumno la leyó. */
export function FeedbackBox({ session, studentId, name, onSaved, toast }: {
  session: Session; studentId: string; name?: string; onSaved: (c: Completion) => void; toast: (m: string) => void;
}) {
  const c = session.completions.find((x) => x.student_id === studentId);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(c?.coach_feedback ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(c?.coach_feedback ?? ''); setEditing(false); }, [session.id, studentId, c?.coach_feedback]);
  if (!c?.completed_at) return null;
  const who = firstName(name ?? '') || 'el alumno';
  const send = async (value: string) => {
    setBusy(true);
    try {
      const r = await coachApi.feedback(session.id, studentId, value);
      onSaved(r.completion);
      toast(value.trim() ? `Devolución enviada a ${who}` : 'Devolución borrada');
    } catch (e) { toast((e as ApiError).message); }
    setBusy(false);
  };
  if (c.coach_feedback && !editing) {
    return (
      <div className="fb">
        <div className="label">Tu devolución</div>
        <p className="fb-text">{c.coach_feedback}</p>
        <p className="fb-meta">
          {c.coach_feedback_at ? `Enviada ${timeAgo(c.coach_feedback_at)} · ` : ''}{c.feedback_seen_at ? `${cap(who)} ya la leyó` : `${cap(who)} todavía no la leyó`}
        </p>
        <div className="actions" style={{ marginTop: 0 }}>
          <button className="btn sm" onClick={() => setEditing(true)}>{Icon.edit} Cambiar la devolución</button>
        </div>
      </div>
    );
  }
  return (
    <div className="fb">
      <label className="label" htmlFor={`fb-${session.id}`}>Tu devolución para {who}</label>
      <textarea id={`fb-${session.id}`} rows={3} maxLength={1000} value={text} placeholder="Por ejemplo: muy bien las cargas. La próxima subí 2 kg en remo."
        onChange={(e) => setText(e.target.value)} />
      <p className="fb-meta">La ve en su pantalla de Hoy la próxima vez que abra la app.</p>
      <div className="actions" style={{ marginTop: 0 }}>
        <button className="btn primary" disabled={busy || (!text.trim() && !c.coach_feedback)} onClick={() => send(text)}>
          {busy ? 'Enviando…' : text.trim() || !c.coach_feedback ? 'Enviar devolución' : 'Borrar devolución'}
        </button>
        {editing && <button className="btn" disabled={busy} onClick={() => { setEditing(false); setText(c.coach_feedback ?? ''); }}>Cancelar</button>}
      </div>
    </div>
  );
}

/** Hoja que se abre desde un aviso: lo que hizo, la devolución y el acceso a la ficha. */
export function DoneSheet({ sessionId, studentId, onClose, onOpenStudent, onSeen, toast }: {
  sessionId: string; studentId: string; onClose: () => void; onOpenStudent: (id: string) => void;
  /** El aviso deja de contar como nuevo. */
  onSeen: () => void; toast: (m: string) => void;
}) {
  const [data, setData] = useState<{ session: Session; student: { id: string; name: string }; done: DoneView | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    coachApi.done(sessionId, studentId).then((d) => {
      if (!live) return;
      setData(d);
      coachApi.activitySeen({ session_id: sessionId, student_id: studentId }).then(onSeen).catch(() => undefined);
    }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [sessionId, studentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = data ? `${data.session.title ?? 'Sesión'} · ${cap(longDate(data.session.date)).replace(/ de \d{4}$/, '')}` : 'Lo que hizo';
  return (
    <Sheet title={title} onClose={onClose}>
      {error ? <p className="empty">No se pudo cargar: {error}</p> : !data ? <Skeleton /> : (
        <>
          <DoneList session={data.session} studentId={studentId} done={data.done} name={data.student.name} />
          <FeedbackBox session={data.session} studentId={studentId} name={data.student.name} toast={toast}
            onSaved={(c) => setData({ ...data, session: { ...data.session, completions: data.session.completions.map((x) => (x.student_id === c.student_id ? c : x)) } })} />
          <button className="btn wide" onClick={() => onOpenStudent(studentId)}>Abrir la ficha de {firstName(data.student.name)}</button>
        </>
      )}
    </Sheet>
  );
}
