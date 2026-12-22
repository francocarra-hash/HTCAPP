import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CAP_LABEL, CapacityId, capacityMix, checkableItems, Completion, firstName, fold, groupLabels, itemText, KIND_LABEL, longDate,
  Routine, RoutineBlock, RoutineItem, routineSummary, Session, shortDate, studentApi, timeAgo, cap, emptyResponse,
  ExecutionDraft, RecordData, minText, SRPE_LABEL, timerMinutes, timerState, TimerAction, sessionNotes, DoneView,
} from './data';
import { DoneList, doneText, FeedbackBox, hasDone } from './Done';
import { QuickLog, setsSummary, skipped } from './Record';
import { CapTag, Icon } from './ui';
import { tell } from './dialog';
import { CapSheet } from './Method';
import { VideoBtn } from './social';

/** viewer = nombre de pila del alumno que mira (undefined = vista del coach). */
type Viewer = string | undefined;

const isMine = (who: string | undefined, viewer: Viewer) => Boolean(who && viewer && fold(who) === fold(viewer));

function blockCaps(b: RoutineBlock): string {
  const ids = capacityMix({ blocks: [b] }).map((c) => CAP_LABEL[c.id]);
  return ids.join(' · ');
}

function CapDots({ routine }: { routine: Routine }) {
  return (
    <span className="cap-dots" aria-hidden="true">
      {capacityMix(routine).map((c) => <i key={c.id} style={{ ['--c' as string]: `var(--cap-${c.id})` }} />)}
    </span>
  );
}

/** Ítem de sólo lectura (+ notas de los alumnos en la vista del coach). */
function ReadItem({ item, viewer, replaced, notes, did }: {
  item: RoutineItem; viewer: Viewer; replaced: boolean; notes?: Array<{ who: string; note: string; checked: boolean }>;
  /** Vista del profe: lo que el alumno registró en ese ejercicio. */
  did?: string;
}) {
  if (item.who) {
    const mine = isMine(item.who, viewer);
    if (viewer && !mine) return null; // la variante de un compañero no le sirve al alumno
    return (
      <div className={`itm${mine ? ' mine' : ''}`}>
        <span className={`who${mine || !viewer ? '' : ' other'}`}>{mine ? 'Para vos' : item.who}</span>
        <b>{item.name}</b>
        {item.dose && <span className="rx">{item.dose}</span>}
        <VideoBtn url={item.video} name={item.name} />
      </div>
    );
  }
  return (
    <>
      <div className={`itm${replaced ? ' dim' : ''}`}>
        <b>{item.name}</b>
        {item.dose && <span className="rx">{item.dose}</span>}
        <VideoBtn url={item.video} name={item.name} />
      </div>
      {did && <div className="did-show"><b>Hizo:</b> {did}</div>}
      {notes?.filter((n) => n.note).map((n, i) => (
        <div key={i} className="note-show"><b>{n.who}:</b> {n.note}</div>
      ))}
    </>
  );
}

function blockBody(b: RoutineBlock, labels: Map<string, string>, render: (items: RoutineItem[]) => ReactNode): ReactNode {
  if (b.kind === 'list') {
    return <ol className="mob">{b.groups.flatMap((g) => g.items).map((it) => <li key={it.id}>{itemText(it)} <VideoBtn url={it.video} name={it.name} /></li>)}</ol>;
  }
  if (b.kind === 'notes') {
    return <div className="chips-row">{b.groups.flatMap((g) => g.items).map((it) => <span className="mini" key={it.id}>{itemText(it)}</span>)}</div>;
  }
  const multi = b.groups.some((g) => g.items.filter((x) => !x.who).length > 1);
  return (
    <>
      {multi && (
        <div className="ss-note">
          {b.kind === 'circuit' ? 'En cada estación alternás los ejercicios del par.' : 'Superseries: hacés los ejercicios de cada línea seguidos.'}
        </div>
      )}
      {b.groups.map((g) => (
        <div className="station" key={g.id}>
          <i className="sn">{labels.get(g.id)}</i>
          <div className="sitems">{render(g.items)}</div>
        </div>
      ))}
    </>
  );
}

const blockSum = (b: RoutineBlock): string => {
  const n = b.groups.length;
  const caps = blockCaps(b);
  if (b.kind === 'list') return `${b.groups.flatMap((g) => g.items).length} ejercicios${caps ? ` · ${caps}` : ''}`;
  if (b.kind === 'notes') return b.groups.flatMap((g) => g.items).map(itemText).join(' · ');
  const unit = b.kind === 'circuit' ? (n === 1 ? 'estación' : 'estaciones') : n === 1 ? 'línea' : 'líneas';
  return `${n} ${unit}${b.rounds ? ` · ${b.rounds} vueltas` : ''}${caps ? ` · ${caps}` : ''}`;
};

/** Rutina como tarjetas numeradas que se expanden de a una (vista del coach y sesiones pasadas). */
export function RoutineBlocks({ routine, viewer, completions, names, defaultOpen = 0, done }: {
  routine: Routine; viewer: Viewer; completions?: Completion[]; names?: Map<string, string>; defaultOpen?: number | null;
  /** Vista del profe: lo registrado por el alumno, para verlo debajo de cada ejercicio. */
  done?: DoneView;
}) {
  const [open, setOpen] = useState<number | null>(defaultOpen);
  const labels = useMemo(() => groupLabels(routine), [routine]);
  if (!routine.blocks.length) {
    return <div className="card"><p className="note-txt" style={{ margin: 0 }}>{routine.note || 'Sesión sin ejercicios cargados.'}</p></div>;
  }
  const notesFor = (id: string) =>
    (completions ?? []).map((c) => ({
      who: firstName(names?.get(c.student_id) ?? ''), note: c.notes[id] ?? '', checked: c.checks.includes(id),
    }));
  return (
    <ol className="exlist">
      {routine.blocks.map((b, i) => {
        const isOpen = open === i;
        return (
          <li key={b.id} className={`ex${isOpen ? ' open' : ''}`}>
            <button className="ex-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : i)}>
              <span className="num">{i + 1}</span>
              <span className="ex-title">
                <span className="ex-name">{b.title || KIND_LABEL[b.kind]}</span>
                <span className="ex-sum">{blockSum(b)}</span>
              </span>
              <span className="ex-st">{b.rounds && <span className="tag">×{b.rounds}</span>}{Icon.chev}</span>
            </button>
            <div className="ex-wrap" {...(isOpen ? {} : { inert: '' })}>
              <div className="ex-body">
                <div className="ex-inner">
                  {blockBody(b, labels, (items) => items.map((it, k) => (
                    <ReadItem key={it.id} item={it} viewer={viewer} notes={completions ? notesFor(it.id) : undefined}
                      did={done?.items[it.id] ? doneText(done.items[it.id]!.sets) : undefined}
                      replaced={Boolean(viewer && isMine(items[k + 1]?.who, viewer))} />
                  )))}
                </div>
              </div>
            </div>
          </li>
        );
      })}
      {routine.note && <li className="card" style={{ marginTop: 0 }}><p className="note-txt" style={{ margin: 0 }}>{routine.note}</p></li>}
    </ol>
  );
}

// ── rutina interactiva del alumno ───────────────────────────────────────────

const ROUNDS_KEY = 'autonom-vueltas';

/** Vueltas hechas de cada bloque: una ayuda para no perder la cuenta; se guarda sólo en el teléfono. */
function useRounds(sessionId: string): [Record<string, number>, (blockId: string, n: number) => void] {
  const [rounds, setRounds] = useState<Record<string, number>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(ROUNDS_KEY) ?? '{}') as { id?: string; rounds?: Record<string, number> };
      return saved.id === sessionId ? saved.rounds ?? {} : {};
    } catch { return {}; }
  });
  const set = (blockId: string, n: number) => setRounds((p) => {
    const next = { ...p, [blockId]: n };
    try { localStorage.setItem(ROUNDS_KEY, JSON.stringify({ id: sessionId, rounds: next })); } catch { /* sin almacenamiento */ }
    return next;
  });
  return [rounds, set];
}

function Rounds({ total, done, onChange, disabled }: { total: number; done: number; onChange: (n: number) => void; disabled: boolean }) {
  return (
    <div className="rounds" role="group" aria-label={`Vueltas: ${done} de ${total}`}>
      <span>{done >= total ? 'Vueltas completas' : `Vuelta ${done + 1} de ${total}`}</span>
      <div>
        {Array.from({ length: total }, (_, i) => (
          <button key={i} aria-pressed={i < done} aria-label={`Vuelta ${i + 1}${i < done ? ', hecha' : ''}`} disabled={disabled}
            onClick={() => { if ('vibrate' in navigator) navigator.vibrate?.(8); onChange(i + 1 === done ? i : i + 1); }}>{i + 1}</button>
        ))}
      </div>
    </div>
  );
}

/** Anillo de avance del bloque: el número del bloque, o el tilde cuando está completo. */
function Ring({ n, done, total }: { n: number; done: number; total: number }) {
  const C = 2 * Math.PI * 16;
  const k = total ? done / total : 0;
  return (
    <span className={`pring${total > 0 && done === total ? ' full' : ''}`}>
      <svg viewBox="0 0 38 38" aria-hidden="true">
        <circle className="tr" cx="19" cy="19" r="16" />
        <circle className="fl" cx="19" cy="19" r="16" style={{ strokeDasharray: C, strokeDashoffset: C * (1 - k) }} />
      </svg>
      <b>{total > 0 && done === total ? Icon.check : n}</b>
    </span>
  );
}

/** Qué capacidades trabaja la sesión, en proporción. Cada una se puede tocar para ver qué es. */
function SessionIntro({ routine, total, onCap }: { routine: Routine; total: number; onCap: (c: CapacityId) => void }) {
  const mix = capacityMix(routine);
  if (!mix.length) return null;
  const blocks = routine.blocks.filter((b) => b.kind !== 'notes').length;
  return (
    <section className="intro">
      <div className="intro-h">
        <span className="kicker">Hoy trabajás</span>
        <span className="mini">{blocks === 1 ? '1 bloque' : `${blocks} bloques`} · {total} ejercicios</span>
      </div>
      <div className="mixbar" aria-hidden="true">
        {mix.map((c) => <i key={c.id} style={{ flexGrow: c.count, ['--c' as string]: `var(--cap-${c.id})` }} />)}
      </div>
      <div className="mix-l">
        {mix.map((c) => (
          <button key={c.id} className="cap-chip" style={{ ['--c' as string]: `var(--cap-${c.id})` }} onClick={() => onCap(c.id)}
            aria-label={`${CAP_LABEL[c.id]}: ${c.count} ejercicios. Ver qué es`}>
            <i aria-hidden="true" />{CAP_LABEL[c.id]}<small>{c.count}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

const FEEL = ['Muy duro', 'Duro', 'Bien', 'Muy bien', 'Genial'];
const hhmm = (ms: number): string => new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Lo que anotó cada alumno en una sesión, con el nombre del ejercicio al lado de cada nota. */
export function SessionNotes({ session, studentId, names, context }: {
  session: Session; studentId?: string; names?: Map<string, string>;
  /** Suma de qué sesión son (cuando la lista se muestra fuera de la sesión). */
  context?: boolean;
}) {
  const groups = sessionNotes(session, studentId);
  if (!groups.length) return null;
  return (
    <div className="snotes">
      {groups.map((g) => {
        const who = firstName(names?.get(g.student_id) ?? '');
        return (
          <div key={g.student_id} className="snotes-g">
            <div className="label">
              Lo que anotó{who ? ` ${who}` : ''}
              {context ? ` · ${session.title ? `${session.title} · ` : ''}${shortDate(session.date)}` : ''}
              {g.done && g.at ? ` · la terminó ${timeAgo(g.at)}` : ' · todavía no la terminó'}
            </div>
            {g.comment && <p className="snote"><b>Al terminar</b><span>“{g.comment}”</span></p>}
            {g.notes.map((n, i) => <p key={i} className="snote"><b>{n.item}</b><span>{n.note}</span></p>)}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Resumen al finalizar: el reloj queda frenado de forma provisional. Desde acá se guarda
 * (un solo registro por sesión: reintentar no duplica) o se vuelve a la rutina tal como estaba.
 */
function TrainingSummary({ session, completion, checks, notes, done, total, series, onBack, onSaved }: {
  session: Session; completion: Completion; checks: Set<string>; notes: Record<string, string>;
  done: number; total: number; series: { done: number; total: number } | null;
  onBack: () => Promise<void>; onSaved: () => void;
}) {
  const start = Date.parse(completion.started_at!);
  const stop = Date.parse(completion.ended_at!);
  // Hora de fin: la del reloj o la que corrija si se olvidó de frenarlo.
  const [end, setEnd] = useState(stop);
  const [fixing, setFixing] = useState(false);
  const [fixErr, setFixErr] = useState('');
  const [srpe, setSrpe] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [feeling, setFeeling] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'save' | 'back' | null>(null);
  const [err, setErr] = useState('');
  const m = timerMinutes(completion, stop, end);
  const left = total - done;
  const fix = (v: string) => {
    const [h, mi] = v.split(':').map(Number);
    if (h == null || mi == null || Number.isNaN(h) || Number.isNaN(mi)) return;
    // La misma hora y minuto en que frenó el reloj: no es una corrección.
    if (v === hhmm(stop)) { setFixErr(''); setEnd(stop); return; }
    const d = new Date(stop);
    d.setHours(h, mi, 0, 0);
    let t = d.getTime();
    if (t > stop) t -= 86_400_000; // pasó la medianoche
    if (t <= start || t > stop) { setFixErr(`Tiene que ser después de las ${hhmm(start)} (cuando empezaste) y no más tarde que ahora.`); return; }
    setFixErr('');
    setEnd(t);
  };
  const save = async () => {
    setBusy('save'); setErr('');
    try {
      await studentApi.complete(session.id, {
        checks: [...checks], notes, srpe, feeling, comment: comment.trim() || null,
        ...(end !== stop ? { ended_at: new Date(end).toISOString() } : {}),
      });
      onSaved();
    } catch {
      // El resumen queda como está: reintentar guarda la misma sesión, no otra.
      setErr('No se pudo guardar. Tu resumen sigue acá: revisá la conexión y probá de nuevo.');
      setBusy(null);
    }
  };
  const back = async () => {
    setBusy('back'); setErr('');
    try { await onBack(); } catch { setErr('No se pudo volver a la rutina. Probá de nuevo.'); setBusy(null); }
  };
  return (
    <section className="card sum" aria-label="Resumen del entrenamiento">
      <dl className="sum-rows">
        <div><dt>Tiempo total</dt><dd>{minText(m.total)}</dd></div>
        <div><dt>Pausas</dt><dd>{minText(m.pauses)}</dd></div>
        <div className="strong"><dt>Tiempo sin pausas</dt><dd>{minText(Math.max(1, m.active))}</dd></div>
        <div><dt>Ejercicios</dt><dd>{done} de {total}</dd></div>
        {series && series.total > 0 && <div><dt>Series</dt><dd>{series.done} de {series.total}</dd></div>}
        <div><dt>Esfuerzo percibido</dt><dd className={srpe != null ? undefined : 'opt'}>{srpe != null ? `${srpe} / 10` : 'Opcional'}</dd></div>
      </dl>
      <div className="scale" role="radiogroup" aria-label="Esfuerzo percibido, de 0 a 10">
        {SRPE_LABEL.map((_, n) => (
          <button key={n} type="button" role="radio" aria-checked={srpe === n} onClick={() => setSrpe(srpe === n ? null : n)}>{n}</button>
        ))}
      </div>
      <div className="scale-ends"><span>0 · reposo</span><span>{srpe != null && SRPE_LABEL[srpe] ? SRPE_LABEL[srpe] : ''}</span><span>10 · máximo</span></div>

      {left > 0 && <p className="sum-note">{left === 1 ? 'Quedó 1 ejercicio sin hacer' : `Quedaron ${left} ejercicios sin hacer`}: se guarda como incompleta, con lo que hiciste.</p>}

      <div className="sum-end">
        <span>Terminaste a las <b>{hhmm(end)}</b>{end !== stop ? ' (corregido)' : ''}</span>
        {fixing
          ? <input type="time" aria-label="Hora de fin" defaultValue={hhmm(end)} onChange={(e) => fix(e.target.value)} />
          : <button className="linkbtn" onClick={() => setFixing(true)}>Corregir</button>}
      </div>
      {fixing && <p className="hint" style={{ margin: 0 }}>{fixErr || 'Si te olvidaste de frenar el reloj, poné la hora en que terminaste.'}</p>}

      {more ? (
        <div className="sum-more">
          <div className="label">¿Cómo te sentiste?</div>
          <div className="feel" role="group" aria-label="Cómo te sentiste">
            {FEEL.map((l, i) => (
              <button key={l} aria-pressed={feeling === i + 1} onClick={() => setFeeling(feeling === i + 1 ? null : i + 1)}><b>{i + 1}</b>{l}</button>
            ))}
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Algo para contarle a tu profe (opcional)" rows={2} aria-label="Comentario para tu profe" />
          </div>
        </div>
      ) : <button className="linkbtn sum-morebtn" onClick={() => setMore(true)}>Contarle algo a tu profe</button>}

      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn primary wide" disabled={busy != null} onClick={save}>{busy === 'save' ? 'Guardando…' : err ? 'Reintentar' : 'Guardar entrenamiento'}</button>
      <button className="btn ghost wide" disabled={busy != null} onClick={back}>{busy === 'back' ? 'Volviendo…' : 'Volver a la rutina'}</button>
    </section>
  );
}

export function RoutinePlayer({ session, studentId, studentName, canStart, onTimer, onProgress, onDone, toast }: {
  session: Session; studentId: string; studentName: string;
  /** La rutina es de hoy o de antes: se puede comenzar. Las que vienen sólo se miran. */
  canStart: boolean;
  /** Comenzar, pausar, reanudar, finalizar (provisional) o volver a la rutina. */
  onTimer: (action: TimerAction) => Promise<unknown>;
  onProgress: (done: number, total: number) => void;
  onDone: () => void;
  toast?: (m: string) => void;
}) {
  const [recItem, setRecItem] = useState<string | null>(null);
  // Lo anotado en esta sesión (y las series que salen de lo indicado, para no escribirlas de cero).
  const [rec, setRec] = useState<RecordData | null>(null);
  useEffect(() => {
    let live = true;
    studentApi.record(session.id).then((r) => { if (live) setRec(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [session.id]);
  const viewer = firstName(studentName);
  const routine = session.routine;
  const own = session.completions.find((c) => c.student_id === studentId);
  const [checks, setChecks] = useState<Set<string>>(new Set(own?.checks ?? []));
  const [notes, setNotes] = useState<Record<string, string>>(own?.notes ?? {});
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const completedAt = own?.completed_at ?? null;
  // Sin reloj andando es una vista previa: se mira todo, pero no se tilda ni se suma tiempo.
  const tstate = timerState(own);
  const preview = tstate === 'idle' && !completedAt;
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [capOpen, setCapOpen] = useState<CapacityId | null>(null);
  const [rounds, setRound] = useRounds(session.id);
  // «¿Para qué lo hacemos?»: cerrada al entrar; abrirla no toca tildes, vueltas ni notas.
  const [whyOpen, setWhyOpen] = useState<Set<string>>(new Set());
  const toggleWhy = (id: string) => setWhyOpen((p) => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const why = (id: string, text: string | null | undefined) => {
    const t = text?.trim();
    if (!t) return null;
    const open = whyOpen.has(id);
    return (
      <div className={`why${open ? ' open' : ''}`}>
        <button className="why-b" aria-expanded={open} aria-controls={`why-${id}`} onClick={() => toggleWhy(id)}>¿Para qué lo hacemos? {Icon.chev}</button>
        {open && <p id={`why-${id}`}>{t}</p>}
      </div>
    );
  };
  const items = useMemo(() => checkableItems(routine, viewer), [routine, viewer]);
  const itemIds = useMemo(() => new Set(items.map((i) => i.id)), [items]);
  const labels = useMemo(() => groupLabels(routine), [routine]);
  const total = items.length;
  const done = items.filter((i) => checks.has(i.id)).length;
  const dirty = useRef(false);

  // Bloques: cuántos ejercicios tildables tiene cada uno y cuántos van.
  const blocks = useMemo(() => routine.blocks.map((b) => {
    const ids = b.groups.flatMap((g) => g.items).map((it) => it.id).filter((id) => itemIds.has(id));
    const n = ids.filter((id) => checks.has(id)).length;
    return { b, ids, n, complete: ids.length > 0 && n === ids.length };
  }), [routine, itemIds, checks]);

  // La fila "abierta" muestra sus acciones: la que tocó el alumno o, si no eligió, la próxima sin hacer.
  const [picked, setPicked] = useState<string | null>(null);
  const nextId = items.find((i) => !checks.has(i.id))?.id ?? null;
  const openId = completedAt ? picked : picked ?? nextId;

  // Un bloque completo se cierra solo un instante después; tocando su encabezado se vuelve a abrir.
  const [shut, setShut] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(routine.blocks.filter((b) => {
      const ids = b.groups.flatMap((g) => g.items).map((it) => it.id).filter((id) => itemIds.has(id));
      return ids.length > 0 && ids.every((id) => (own?.checks ?? []).includes(id));
    }).map((b) => [b.id, true])));
  const completeKey = blocks.filter((x) => x.complete).map((x) => x.b.id).join(',');
  useEffect(() => {
    const fresh = completeKey.split(',').filter((id) => id && shut[id] === undefined);
    if (!fresh.length) return;
    const t = window.setTimeout(() => setShut((p) => ({ ...Object.fromEntries(fresh.map((id) => [id, true])), ...p })), 700);
    return () => window.clearTimeout(t);
  }, [completeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => onProgress(done, total), [done, total, onProgress]);

  // Guardado automático de checks y notas mientras hace la rutina.
  useEffect(() => {
    if (!dirty.current || completedAt) return;
    setSaveState('saving');
    const t = window.setTimeout(() => {
      studentApi.progress(session.id, { checks: [...checks], notes })
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'));
    }, 700);
    return () => window.clearTimeout(t);
  }, [checks, notes, session.id, completedAt]);

  const toggle = (id: string) => {
    if (completedAt) return;
    if (preview) { toast?.(canStart ? 'Tocá «Comenzar entrenamiento» para empezar.' : 'Todavía no es el día de esta rutina.'); return; }
    dirty.current = true;
    setPicked(null);
    setChecks((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id); else n.add(id);
      if (!p.has(id) && 'vibrate' in navigator) navigator.vibrate?.(12);
      return n;
    });
  };
  const setNote = (id: string, v: string) => { dirty.current = true; setNotes((p) => ({ ...p, [id]: v })); };
  /** Guarda lo anotado de un ejercicio y lo deja tildado (o sin tildar, si marcó que no lo hizo). */
  const saveItem = async (draft: ExecutionDraft) => {
    const r = await studentApi.saveRecord(session.id, { executions: [draft] });
    setRec((p) => ({ ...(p ?? r), executions: r.executions, response: r.response }));
    const did = !skipped(draft.sets);
    if (!completedAt && checks.has(draft.item_id) !== did) {
      dirty.current = true;
      setChecks((p) => { const n = new Set(p); if (did) n.add(draft.item_id); else n.delete(draft.item_id); return n; });
    }
    setRecItem(null);
    setPicked(null);
    toast?.(did ? 'Anotado' : 'Anotado: no lo hiciste');
  };

  const begin = async () => {
    if (busy) return;
    setBusy(true);
    try { await onTimer('start'); window.scrollTo(0, 0); }
    catch (e) { await tell('No se pudo empezar', (e as Error).message); }
    finally { setBusy(false); }
  };
  /** Finalizar: guarda los tildes y frena el reloj de forma provisional; el resumen decide si se guarda. */
  const finish = async () => {
    setBusy(true);
    try {
      await studentApi.progress(session.id, { checks: [...checks], notes });
      await onTimer('stop');
      window.scrollTo(0, 0);
    } catch (e) {
      await tell('No se pudo finalizar', (e as Error).message);
    } finally { setBusy(false); }
  };
  // Series del resumen: lo anotado si anotó, lo indicado si sólo tildó.
  const series = useMemo(() => {
    if (!rec?.plan) return null;
    let all = 0, did = 0;
    for (const i of items) {
      const planned = rec.plan[i.id]?.sets.length ?? 0;
      all += planned;
      const mine = rec.executions.find((e) => e.item_id === i.id);
      if (mine) did += skipped(mine.sets) ? 0 : new Set(mine.sets.filter((x) => x.done !== 'no').map((x) => x.n)).size;
      else if (checks.has(i.id)) did += planned;
    }
    return { done: Math.min(did, Math.max(all, did)), total: Math.max(all, did) };
  }, [rec, items, checks]);

  const row = (it: RoutineItem, replaced: boolean) => {
    if (it.who && !isMine(it.who, viewer)) return null;
    if (replaced) {
      return (
        <div className="itm dim" key={it.id}><b>{it.name}</b>{it.dose && <span className="rx">{it.dose}</span>}<VideoBtn url={it.video} name={it.name} /></div>
      );
    }
    const on = checks.has(it.id);
    const open = openId === it.id || recItem === it.id;
    const note = notes[it.id] ?? '';
    const mine = rec?.executions.find((e) => e.item_id === it.id);
    return (
      <div className={`rw${on ? ' on' : ''}${open ? ' open' : ''}`} key={it.id}>
        <button className="rw-main" aria-expanded={open} onClick={() => setPicked(open && picked === it.id ? null : it.id)}>
          {it.who && <span className="for">Para vos</span>}
          <b>{it.name}</b>
          {it.dose && <span className="rx">{it.dose}</span>}
          {mine && <span className={`did${skipped(mine.sets) ? ' no' : ''}`}>{skipped(mine.sets) ? 'No lo hice' : `Hice ${setsSummary(mine.sets)}`}</span>}
        </button>
        <button className="ck" aria-pressed={on} aria-label={on ? `Desmarcar ${it.name}` : `Marcar ${it.name} como hecho`}
          disabled={Boolean(completedAt)} onClick={() => toggle(it.id)}>
          {on && Icon.check}
        </button>
        {why(it.id, it.why || it.purpose)}
        {open && recItem === it.id && (
          <QuickLog item={it} data={rec} onSave={saveItem} onCancel={() => setRecItem(null)} />
        )}
        {open && recItem !== it.id && (
          <div className="rw-x">
            {!preview && <button className="chipbtn main" aria-label={`Anotar lo que hice en ${it.name}`} onClick={() => setRecItem(it.id)}>{Icon.edit} {mine ? 'Cambiar lo anotado' : 'Hice algo distinto'}</button>}
            <button className={`chipbtn${note ? ' has' : ''}`} onClick={() => setNoteOpen(noteOpen === it.id ? null : it.id)}>{Icon.note} {note ? 'Editar nota' : 'Dejar una nota'}</button>
            <VideoBtn url={it.video} name={it.name} />
          </div>
        )}
        {noteOpen === it.id ? (
          <textarea className="note-in" autoFocus rows={2} value={note} placeholder="¿Cambiaste algo? Ej.: hice 10 en vez de 12, me molestó la rodilla…"
            onChange={(e) => setNote(it.id, e.target.value)} onBlur={() => setNoteOpen(null)} />
        ) : note ? <div className="note-show">{note}</div> : null}
      </div>
    );
  };

  if (tstate === 'stopped' && !completedAt && own) {
    return (
      <TrainingSummary session={session} completion={own} checks={checks} notes={notes} done={done} total={total} series={series}
        onBack={async () => { await onTimer('reopen'); }} onSaved={onDone} />
    );
  }

  return (
    <>
      {completedAt && (
        <div className="done-banner">{Icon.check} Sesión terminada {timeAgo(completedAt)}. ¡Bien ahí!</div>
      )}
      {preview && (
        <section className="tm-pre">
          {canStart ? (
            <>
              <button className="btn primary wide" disabled={busy} onClick={begin}>{busy ? 'Empezando…' : done > 0 ? 'Continuar entrenamiento' : 'Comenzar entrenamiento'}</button>
              <p>Estás mirando la rutina. El reloj arranca cuando tocás el botón{routine.est_min ? ` · ${routine.est_min} min estimados` : ''}.</p>
            </>
          ) : <p>Es la rutina del {longDate(session.date).replace(/ de \d{4}$/, '')}. Ese día la vas a poder empezar desde Hoy.</p>}
        </section>
      )}
      <SessionIntro routine={routine} total={total} onCap={setCapOpen} />
      {blocks.map(({ b, ids, n, complete }, bi) => {
        const isNotes = b.kind === 'notes';
        const isShut = !isNotes && (shut[b.id] ?? false);
        const caps = capacityMix({ blocks: [b] });
        const nRounds = Math.min(12, Number(b.rounds) || 0);
        return (
          <section className={`rb${complete ? ' complete' : ''}${isShut ? ' shut' : ''}${isNotes ? ' plain' : ''}`} key={b.id}>
            <button className="rb-h" aria-expanded={!isShut} disabled={isNotes} onClick={() => setShut((p) => ({ ...p, [b.id]: !isShut }))}>
              {isNotes ? <span className="pring"><b>{bi + 1}</b></span> : <Ring n={bi + 1} done={n} total={ids.length} />}
              <span className="rb-t">
                <b>{b.title || KIND_LABEL[b.kind]}</b>
                <span className="rb-caps">
                  {caps.length ? caps.map((c) => <CapTag key={c.id} id={c.id} label={CAP_LABEL[c.id]} />) : <span className="cap muted">{KIND_LABEL[b.kind]}</span>}
                </span>
              </span>
              {!isNotes && <span className="rb-n">{n}<small>/{ids.length}</small>{Icon.chev}</span>}
            </button>
            <div className="rb-wrap" {...(isShut ? { inert: '' } : {})}>
              <div className="rb-body">
                <div className="rb-in">
                  {!isNotes && why(b.id, b.why)}
                  {nRounds > 1 && <Rounds total={nRounds} done={Math.min(nRounds, rounds[b.id] ?? 0)} disabled={Boolean(completedAt)} onChange={(v) => setRound(b.id, v)} />}
                  {isNotes
                    ? <div className="chips-row">{b.groups.flatMap((g) => g.items).map((it) => <span className="mini" key={it.id}>{itemText(it)}</span>)}</div>
                    : b.groups.map((g) => (
                      <div className={`station${b.kind === 'list' ? ' flat' : ''}`} key={g.id}>
                        {b.kind !== 'list' && <i className="sn">{labels.get(g.id)}</i>}
                        <div className="sitems" style={{ gap: 0 }}>
                          {g.items.map((it, k) => row(it, !it.who && isMine(g.items[k + 1]?.who, viewer)))}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </section>
        );
      })}
      {routine.note && <div className="card"><p className="note-txt" style={{ margin: 0 }}>{routine.note}</p></div>}
      {!completedAt && !preview && (
        <div className="finish">
          <button className="btn primary wide" disabled={busy} onClick={finish}>
            {busy ? 'Un momento…' : done === total ? <>{Icon.check} Finalizar entrenamiento</> : `Finalizar entrenamiento · ${done} de ${total}`}
          </button>
          <p>
            {saveState === 'saving' ? 'Guardando…' : saveState === 'saved' ? 'Guardado' : saveState === 'error' ? 'Sin conexión: se guarda al finalizar' : 'Tildá lo que hiciste tal cual. Si cambiaste series, repeticiones o peso, tocá el ejercicio y «Hice algo distinto».'}
          </p>
        </div>
      )}
      {preview && canStart && (
        <div className="finish">
          <button className="btn primary wide" disabled={busy} onClick={begin}>{busy ? 'Empezando…' : done > 0 ? 'Continuar entrenamiento' : 'Comenzar entrenamiento'}</button>
        </div>
      )}
      {capOpen && <CapSheet id={capOpen} count={capacityMix(routine).find((c) => c.id === capOpen)?.count} onClose={() => setCapOpen(null)} />}
    </>
  );
}

// ── historial ───────────────────────────────────────────────────────────────

const visible = (items: RoutineItem[], viewer: Viewer) => items.filter((it) => !it.who || !viewer || isMine(it.who, viewer));
const label = (it: RoutineItem, viewer: Viewer) => (it.who ? (viewer ? `(vos: ${itemText(it)})` : `(${it.who}: ${itemText(it)})`) : itemText(it));

export function RoutineCompact({ routine, viewer }: { routine: Routine; viewer: Viewer }) {
  if (!routine.blocks.length) return <p className="note-txt" style={{ margin: 0 }}>{routine.note || 'Sin ejercicios.'}</p>;
  const labels = groupLabels(routine);
  return (
    <>
      {routine.blocks.map((b) => (
        <div className="line" key={b.id}>
          <b>{b.title || KIND_LABEL[b.kind]}{b.rounds ? ` ×${b.rounds}` : ''}</b>
          <span>
            {b.kind === 'list' || b.kind === 'notes'
              ? b.groups.flatMap((g) => g.items).map(itemText).join(' · ')
              : b.groups.map((g) => `${b.kind === 'superset' ? `${labels.get(g.id)} ` : ''}${visible(g.items, viewer).map((it) => label(it, viewer)).join(b.kind === 'circuit' ? ' / ' : ' + ')}`).join('  ·  ')}
          </span>
        </div>
      ))}
      {routine.note && <div className="line"><b>Nota</b><span>{routine.note}</span></div>}
    </>
  );
}

export function HistoryList({ sessions, viewer, studentId, names, onEdit, onDelete, onRecord, onRepeat, initialOpen, done, feedback }: {
  /** Profe: lo registrado en cada sesión (por id), para leerlo al lado de lo indicado. */
  done?: Record<string, DoneView>;
  /** Profe: puede dejar su devolución en las sesiones que el alumno terminó. */
  feedback?: { onSaved: (c: Completion) => void; toast: (m: string) => void };
  /** Sesión que arranca desplegada (cuando se llega desde Hoy o Progreso). */
  initialOpen?: string | null;
  sessions: Session[];
  viewer: Viewer;
  /** Alumno dueño del perfil (para mostrar si terminó cada sesión). */
  studentId?: string;
  /** id → nombre, para mostrar con quién entrenó (vista del coach). */
  names?: Map<string, string>;
  onEdit?: (s: Session) => void;
  onDelete?: (s: Session) => void;
  /** Registrar lo realizado (series, esfuerzo, respuesta). */
  onRecord?: (s: Session) => void;
  /** Profe: programar esta misma rutina por días de la semana. */
  onRepeat?: (s: Session) => void;
}) {
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set(initialOpen ? [initialOpen] : []));
  // Al llegar con una sesión elegida, queda a la vista aunque sea vieja.
  const toOpen = useCallback((el: HTMLDetailsElement | null) => { el?.scrollIntoView({ block: 'start' }); }, []);
  if (!sessions.length) return <p className="empty">Todavía no hay sesiones.</p>;
  const list = [...sessions].reverse();
  return (
    <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
      {list.map((s) => {
        const who = names ? s.participant_ids.map((id) => firstName(names.get(id) ?? '—')).join(' y ') : null;
        const mine = studentId ? s.completions.find((c) => c.student_id === studentId) : undefined;
        const status = s.status === 'planned'
          ? mine?.completed_at ? <span className="pill done">Hecha ✓</span> : <span className="pill accent">Asignada</span>
          : null;
        return (
          <details className="sess" key={s.id} open={openIds.has(s.id)} ref={s.id === initialOpen ? toOpen : undefined}
            onToggle={(e) => {
              const isOpen = (e.currentTarget as HTMLDetailsElement).open;
              setOpenIds((prev) => {
                const n = new Set(prev);
                if (isOpen) n.add(s.id); else n.delete(s.id);
                return n;
              });
            }}>
            <summary>
              <span className="st">{s.title ?? cap(longDate(s.date))}</span>
              <span className="sd" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><CapDots routine={s.routine} />{status}</span>
              <span className="sm">
                {s.title ? `${cap(longDate(s.date))} · ` : ''}{routineSummary(s.routine)}
                {who ? ` · ${who}` : ''}
                {names && s.completions.some((c) => Object.values(c.notes).some((v) => v.trim())) ? ' · con notas' : ''}
                {names && done?.[s.id] && Object.values(done[s.id]!.items).some((x) => x.source === 'client') ? ' · anotó series' : ''}
                {names && s.date_note ? <><br /><span className="flag">⚠ {s.date_note}</span></> : null}
                {names && s.auto_from && s.auto_from !== s.id ? (
                  <><br /><span className="flag">⚠ Se guardó sola al marcar presente{(() => {
                    const src = sessions.find((x) => x.id === s.auto_from);
                    return src ? `: igual a la del ${shortDate(src.date)}` : s.auto_from === 'none' ? ', sin rutina' : '';
                  })()}. Editala si cambió algo.</span></>
                ) : null}
              </span>
            </summary>
            {openIds.has(s.id) && (
              <div className="sbody">
                {names && studentId && hasDone(s, studentId, done?.[s.id]) ? (
                  <>
                    <DoneList session={s} studentId={studentId} done={done?.[s.id]} name={names.get(studentId)} />
                    {feedback && <FeedbackBox session={s} studentId={studentId} name={names.get(studentId)} {...feedback} />}
                  </>
                ) : (
                  <>
                    <RoutineCompact routine={s.routine} viewer={viewer} />
                    {names && s.completions.filter((c) => c.completed_at || Object.keys(c.notes).length).map((c) => (
                      <div className="line" key={c.student_id}>
                        <b>{firstName(names.get(c.student_id) ?? '—')} {c.completed_at ? `terminó ${timeAgo(c.completed_at)}` : 'está haciéndola'}</b>
                        <span>{c.checks.length} ejercicios tildados{c.feeling ? ` · se sintió ${c.feeling}/5` : ''}</span>
                      </div>
                    ))}
                    {names && <SessionNotes session={s} names={names} />}
                  </>
                )}
                {viewer && mine?.coach_feedback && (
                  <p className="snote fbk"><b>Devolución de tu profe</b><span>{mine.coach_feedback}</span></p>
                )}
                {(onEdit || onDelete || onRecord || onRepeat) && (
                  <div className="actions" style={{ marginTop: 0 }}>
                    {onRecord && <button className="btn" onClick={() => onRecord(s)}>{Icon.note} {viewer ? 'Anotar lo que hice' : 'Corregir lo realizado'}</button>}
                    {onEdit && <button className="btn" onClick={() => onEdit(s)}>{Icon.edit} Editar</button>}
                    {onRepeat && !s.plan_id && <button className="btn" onClick={() => onRepeat(s)}>{Icon.calendar} Repetir cada semana</button>}
                    {onDelete && <button className="btn danger" onClick={() => onDelete(s)}>{Icon.trash} Borrar</button>}
                  </div>
                )}
              </div>
            )}
          </details>
        );
      })}
    </div>
  );
}
