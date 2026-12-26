import { ReactNode, useCallback, useMemo, useState } from 'react';
import {
  CAP_LABEL, CapacityId, capacityMix, Completion, firstName, fold, groupLabels, itemText, KIND_LABEL, longDate,
  Routine, RoutineBlock, RoutineItem, routineSummary, Session, shortDate, studentApi, timeAgo, cap,
  minText, SRPE_LABEL, timerMinutes, sessionNotes, DoneView,
} from './data';
import { DoneList, doneText, FeedbackBox, hasDone } from './Done';
import { Icon } from './ui';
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

// ── rutina del alumno: lo que comparte con la pantalla de la sesión (Sesion.tsx) ──

/** Qué capacidades trabaja la sesión, en proporción. Cada una se puede tocar para ver qué es. */
export function SessionIntro({ routine, total, onCap }: { routine: Routine; total: number; onCap: (c: CapacityId) => void }) {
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
export function TrainingSummary({ session, completion, checks, notes, done, total, series, onBack, onSaved }: {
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
                {s.moved_from ? <><br />Estaba indicada para el {longDate(s.moved_from).replace(/ de \d{4}$/, '')}</> : null}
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
