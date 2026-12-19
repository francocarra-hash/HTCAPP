import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CAP_LABEL, CapacityId, capacityMix, checkableItems, Completion, firstName, fold, groupLabels, itemText, KIND_LABEL, longDate,
  Routine, RoutineBlock, RoutineItem, routineSummary, Session, shortDate, studentApi, timeAgo, cap, emptyResponse,
  ExecutionDraft, RecordData,
} from './data';
import { Celebration } from './Celebration';
import { QuickLog, setsSummary, skipped } from './Record';
import { CapTag, Icon } from './ui';
import { ask, tell } from './dialog';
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
function ReadItem({ item, viewer, replaced, notes }: {
  item: RoutineItem; viewer: Viewer; replaced: boolean; notes?: Array<{ who: string; note: string; checked: boolean }>;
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
export function RoutineBlocks({ routine, viewer, completions, names, defaultOpen = 0 }: {
  routine: Routine; viewer: Viewer; completions?: Completion[]; names?: Map<string, string>; defaultOpen?: number | null;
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

export function RoutinePlayer({ session, studentId, studentName, onProgress, onDone, toast }: {
  session: Session; studentId: string; studentName: string;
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
  const [completedAt, setCompletedAt] = useState<string | null>(own?.completed_at ?? null);
  const [celebrate, setCelebrate] = useState(false);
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

  const finish = async () => {
    const left = total - done;
    if (left > 0 && !(await ask({
      title: left === 1 ? 'Te falta 1 ejercicio' : `Te faltan ${left} ejercicios`,
      body: 'Podés terminar igual: queda guardado lo que tildaste.',
      confirm: 'Terminar igual', cancel: 'Sigo entrenando',
    }))) return;
    setBusy(true);
    try {
      const r = await studentApi.complete(session.id, { checks: [...checks], notes });
      setCompletedAt(r.completion.completed_at);
      setCelebrate(true);
    } catch (e) {
      await tell('No se pudo guardar', (e as Error).message);
    } finally { setBusy(false); }
  };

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
            <button className="chipbtn main" aria-label={`Anotar lo que hice en ${it.name}`} onClick={() => setRecItem(it.id)}>{Icon.edit} {mine ? 'Cambiar lo anotado' : 'Hice algo distinto'}</button>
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

  return (
    <>
      {completedAt && (
        <div className="done-banner">{Icon.check} Sesión terminada {timeAgo(completedAt)}. ¡Bien ahí!</div>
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
      {!completedAt && (
        <div className="finish">
          <button className="btn primary wide" disabled={busy || done === 0} onClick={finish}>
            {busy ? 'Guardando…' : done === total ? <>{Icon.check} Terminar sesión</> : `Terminar sesión · ${done} de ${total}`}
          </button>
          <p>
            {saveState === 'saving' ? 'Guardando…' : saveState === 'saved' ? 'Guardado' : saveState === 'error' ? 'Sin conexión: se guarda al terminar' : 'Tildá lo que hiciste tal cual. Si cambiaste series, repeticiones o peso, tocá el ejercicio y «Hice algo distinto».'}
          </p>
        </div>
      )}
      {celebrate && (
        <Celebration
          routine={routine} seed={session.id} done={done} total={total} studentName={studentName}
          onClose={async (feeling, comment, srpe, minutes) => {
            setCelebrate(false);
            if (feeling || comment) await studentApi.complete(session.id, { feeling, comment }).catch(() => undefined);
            if (srpe != null || minutes != null) {
              await studentApi.saveRecord(session.id, { executions: [], response: { ...emptyResponse(), srpe, duration_min: minutes } }).catch(() => undefined);
            }
            onDone();
          }}
        />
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

export function HistoryList({ sessions, viewer, studentId, names, onEdit, onDelete, onRecord, initialOpen }: {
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
                <RoutineCompact routine={s.routine} viewer={viewer} />
                {names && s.completions.filter((c) => c.completed_at || Object.keys(c.notes).length).map((c) => (
                  <div className="line" key={c.student_id}>
                    <b>{firstName(names.get(c.student_id) ?? '—')} {c.completed_at ? `terminó ${timeAgo(c.completed_at)}` : 'está haciéndola'}</b>
                    <span>{c.checks.length} ejercicios tildados{c.feeling ? ` · se sintió ${c.feeling}/5` : ''}{c.comment ? ` · “${c.comment}”` : ''}</span>
                  </div>
                ))}
                {(onEdit || onDelete || onRecord) && (
                  <div className="actions" style={{ marginTop: 0 }}>
                    {onRecord && <button className="btn" onClick={() => onRecord(s)}>{Icon.note} {viewer ? 'Anotar lo que hice' : 'Corregir lo realizado'}</button>}
                    {onEdit && <button className="btn" onClick={() => onEdit(s)}>{Icon.edit} Editar</button>}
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
