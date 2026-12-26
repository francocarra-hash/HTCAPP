/*
 * La sesión del alumno, con el formato de una bitácora de entrenamiento: tarjetas numeradas que
 * se abren de a una, cada ejercicio con sus series (objetivo, lo que hizo y un tilde), el avance
 * arriba y el descanso acoplado abajo.
 *
 * Usa lo que ya existía: las series salen de lo indicado por el profe, lo anotado se guarda como
 * «lo realizado» del ejercicio y el tilde del ejercicio completo sigue siendo el de siempre.
 * Los ejercicios sueltos de una lista (entrada en calor, movilidad) se tildan de un toque.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CapacityId, capacityMix, checkableItems, emptySet, ExecSet, ExecutionDraft, firstName, fold, KIND_LABEL, longDate,
  RecordData, RoutineBlock, RoutineItem, Session, shortDate, studentApi, timeAgo, timerState, TimerAction, todayIso,
} from './data';
import { inferTracking, markSkipped, planSetsOf, QField, qGet, QLABEL, qSet, QuickLog, quickFields, setsSummary, skipped } from './Record';
import { SessionIntro, TrainingSummary } from './RoutineView';
import { Icon } from './ui';
import { tell } from './dialog';
import { CapSheet } from './Method';
import { VideoBtn } from './social';

/** Una serie en pantalla: lo que anotó (o va a anotar) y si ya la tildó. */
interface Row { v: ExecSet; ok: boolean }
type Rows = Record<string, Row[]>;

interface SetsCard { kind: 'sets'; key: string; n: number; items: RoutineItem[]; replaced: RoutineItem[]; block: RoutineBlock }
interface ChecksCard { kind: 'checks'; key: string; n: number; items: RoutineItem[]; block: RoutineBlock }
type Card = SetsCard | ChecksCard;

const num = (v: number | null | undefined): string => (v == null ? '' : String(Math.round(v * 100) / 100).replace('.', ','));
const secsText = (s: number): string => (s >= 120 && s % 60 === 0 ? `${s / 60} min` : `${s} s`);
const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const isMine = (who: string | undefined, viewer: string) => Boolean(who && fold(who) === fold(viewer));

/** El campo que define la serie (repeticiones, segundos o minutos). */
const mainField = (fields: QField[]): QField => fields.find((f) => f !== 'load' && f !== 'zone') ?? fields[0]!;

/** «5×10», «30 s», «5 kg × 30 s»: el objetivo de una serie, corto. */
function targetText(t: ExecSet | undefined): string {
  if (!t) return '';
  const what = t.reps != null ? String(t.reps) : t.secs != null ? secsText(t.secs) : '';
  if (t.load != null) return what ? `${num(t.load)}×${what}` : `${num(t.load)} kg`;
  return what;
}

/** Cómo salió la serie frente a lo indicado: más, igual o menos. */
function compare(v: ExecSet, t: ExecSet | undefined, main: QField): 'up' | 'eq' | 'down' | null {
  if (!t) return null;
  const a = qGet(v, main), b = qGet(t, main);
  if (a == null || b == null) return null;
  const la = v.load ?? 0, lb = t.load ?? 0;
  if (la !== lb && t.load != null) return la > lb ? (a >= b ? 'up' : null) : (a <= b ? 'down' : null);
  return a > b ? 'up' : a < b ? 'down' : 'eq';
}
const CMP = { up: '▲', eq: '', down: '▼' } as const;

/** Un número de la serie. Mientras se escribe, se respeta el texto tal cual. */
function Cell({ value, placeholder, label, disabled, onChange }: {
  value: number | null; placeholder: string; label: string; disabled: boolean; onChange: (v: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input inputMode="decimal" autoComplete="off" aria-label={label} placeholder={placeholder} disabled={disabled}
      value={text ?? num(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const t = e.target.value.replace(/[^0-9.,]/g, '');
        setText(t);
        const n = t.trim() === '' ? null : Number(t.replace(',', '.'));
        if (n == null || !Number.isNaN(n)) onChange(n);
      }}
      onBlur={() => setText(null)} />
  );
}

/** Descanso entre series: cuenta el tiempo desde el último tilde y dice qué sigue. No indica cuánto descansar. */
function RestDock({ rest, onClose }: { rest: { since: number; next: string; quick: boolean } | null; onClose: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!rest) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [rest]);
  useEffect(() => {
    if (!rest) return;
    // «Sin descanso» se va solo; el descanso, a los 10 minutos.
    const t = window.setTimeout(onClose, rest.quick ? 6000 : 600_000);
    return () => window.clearTimeout(t);
  }, [rest, onClose]);
  if (!rest) return null;
  return (
    <div className="ses-dock" role="status">
      <div className={`ses-rest${rest.quick ? ' quick' : ''}`}>
        <span className="ses-rest-ic" aria-hidden="true">{rest.quick ? '→' : Icon.pause}</span>
        <div>
          <b>{rest.quick ? 'Sin descanso' : <>{mmss((Date.now() - rest.since) / 1000)}<small>de descanso</small></>}</b>
          <span>{rest.quick ? rest.next : `Sigue: ${rest.next}`}</span>
        </div>
        <button onClick={onClose}>Listo</button>
      </div>
    </div>
  );
}

export function RoutinePlayer({ session, studentId, studentName, canStart, onTimer, onProgress, onDone, toast }: {
  session: Session; studentId: string; studentName: string;
  /** Se puede comenzar: no hay otro entrenamiento abierto. La fecha indicada no lo impide. */
  canStart: boolean;
  /** Comenzar, pausar, reanudar, finalizar (provisional) o volver a la rutina. */
  onTimer: (action: TimerAction) => Promise<unknown>;
  onProgress: (done: number, total: number) => void;
  onDone: () => void;
  toast?: (m: string) => void;
}) {
  const viewer = firstName(studentName);
  const routine = session.routine;
  const own = session.completions.find((c) => c.student_id === studentId);
  const completedAt = own?.completed_at ?? null;
  const tstate = timerState(own);
  // Sin reloj andando es una vista previa: se mira todo, pero no se tilda ni se suma tiempo.
  const preview = tstate === 'idle' && !completedAt;
  const locked = preview || Boolean(completedAt);

  // Lo indicado en cada ejercicio (las series de partida) y lo que ya anotó.
  const [rec, setRec] = useState<RecordData | null>(null);
  const [recErr, setRecErr] = useState(false);
  useEffect(() => {
    let live = true;
    studentApi.record(session.id).then((r) => { if (live) setRec(r); }).catch(() => { if (live) setRecErr(true); });
    return () => { live = false; };
  }, [session.id]);

  const items = useMemo(() => checkableItems(routine, viewer), [routine, viewer]);
  const itemIds = useMemo(() => new Set(items.map((i) => i.id)), [items]);

  /** Lo que va con tabla de series: todo, salvo los ejercicios sueltos de una lista (una sola serie, sin carga). */
  const withSets = useCallback((b: RoutineBlock, it: RoutineItem): boolean => {
    if (b.kind !== 'list') return true;
    const sets = rec?.plan?.[it.id]?.sets ?? [];
    return sets.length > 1 || sets.some((x) => x.load != null);
  }, [rec]);

  // Tarjetas: en circuitos y superseries, una por estación o línea; en las listas, los sueltos van juntos.
  const sections = useMemo(() => {
    let n = 0;
    return routine.blocks.map((b) => {
      const cards: Card[] = [];
      if (b.kind === 'notes') return { b, cards };
      let run: RoutineItem[] = [];
      const flush = () => { if (run.length) { cards.push({ kind: 'checks', key: `c-${run[0]!.id}`, n: ++n, items: run, block: b }); run = []; } };
      for (const g of b.groups) {
        const mine = g.items.filter((it) => itemIds.has(it.id));
        if (!mine.length) continue;
        const replaced = g.items.filter((it, k) => !it.who && isMine(g.items[k + 1]?.who, viewer));
        if (b.kind === 'list' && mine.every((it) => !withSets(b, it))) { run.push(...mine); continue; }
        flush();
        cards.push({ kind: 'sets', key: g.id, n: ++n, items: mine, replaced, block: b });
      }
      flush();
      return { b, cards };
    });
  }, [routine, itemIds, viewer, withSets]);
  const cards = useMemo(() => sections.flatMap((x) => x.cards), [sections]);
  const setItems = useMemo(() => cards.flatMap((c) => (c.kind === 'sets' ? c.items : [])), [cards]);

  // ── estado: series por ejercicio, tildes de los sueltos, notas ──
  const [rows, setRows] = useState<Rows | null>(null);
  const [skips, setSkips] = useState<Set<string>>(new Set());
  const [loose, setLoose] = useState<Set<string>>(new Set(own?.checks ?? []));
  const [notes, setNotes] = useState<Record<string, string>>(own?.notes ?? {});
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const rowsRef = useRef<Rows | null>(null);
  const skipsRef = useRef(skips);
  rowsRef.current = rows;
  skipsRef.current = skips;

  /** Ejercicios que anotó el profe (o por lado): no se editan acá. */
  const fixed = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of rec?.executions ?? []) if (e.source === 'coach' || e.sets.some((x) => x.side)) m.set(e.item_id, skipped(e.sets) ? 'No lo hizo' : setsSummary(e.sets));
    return m;
  }, [rec]);

  useEffect(() => {
    if (!rec || rows) return;
    const init: Rows = {};
    const sk = new Set<string>();
    const ticked = new Set(own?.checks ?? []);
    for (const it of setItems) {
      const plan = planSetsOf(rec, it.id);
      const ex = rec.executions.find((e) => e.item_id === it.id);
      if (ex && skipped(ex.sets)) sk.add(it.id);
      const live = ex && !skipped(ex.sets) ? ex.sets.filter((x) => x.done !== 'no') : [];
      const len = Math.max(plan.length, ...live.map((x) => x.n));
      init[it.id] = Array.from({ length: len }, (_, i) => {
        const done = live.find((x) => x.n === i + 1);
        if (done) return { v: { ...emptySet(i + 1), ...done }, ok: true };
        // Tildado sin anotar (lo hizo tal cual estaba indicado): se muestra con lo indicado.
        if (!ex && ticked.has(it.id)) return { v: { ...emptySet(i + 1), ...(plan[Math.min(i, plan.length - 1)] ?? {}), n: i + 1 }, ok: true };
        return { v: emptySet(i + 1), ok: false };
      });
    }
    setRows(init);
    setSkips(sk);
  }, [rec]); // eslint-disable-line react-hooks/exhaustive-deps

  const planOf = (id: string): ExecSet[] => planSetsOf(rec, id);
  const trackingOf = (it: RoutineItem) => rec?.executions.find((e) => e.item_id === it.id)?.tracking ?? rec?.plan?.[it.id]?.tracking ?? inferTracking(it);
  const fieldsOf = (it: RoutineItem): QField[] => quickFields(trackingOf(it), planOf(it.id));
  const targetOf = (id: string, i: number): ExecSet | undefined => { const p = planOf(id); return p[Math.min(i, p.length - 1)]; };
  /** Lo que la fila muestra en gris: lo indicado y, en la carga, la de la última vez. Es lo que se anota al tildar. */
  const hintOf = (id: string, i: number, f: QField): number | null => {
    const t = targetOf(id, i);
    const v = t ? qGet(t, f) : null;
    return v ?? (f === 'load' ? rec?.last?.[id]?.load_kg ?? null : null);
  };
  const filled = (id: string, i: number, v: ExecSet, fields: QField[]): ExecSet => {
    let out = v;
    for (const f of fields) if (qGet(out, f) == null && hintOf(id, i, f) != null) out = { ...out, ...qSet(f, hintOf(id, i, f)) };
    return out;
  };

  // ── avance ──
  const itemState = (id: string) => {
    if (fixed.has(id)) { const on = loose.has(id) || Boolean(completedAt); return { done: on ? 1 : 0, total: 1 }; }
    const r = rows?.[id] ?? [];
    return { done: r.filter((x) => x.ok).length, total: r.length };
  };
  const cardState = (c: Card) => {
    if (c.kind === 'checks') { const d = c.items.filter((it) => loose.has(it.id)).length; return { done: d, total: c.items.length, complete: d === c.items.length }; }
    let d = 0, t = 0;
    for (const it of c.items) { const s = itemState(it.id); d += s.done; t += s.total; }
    return { done: d, total: t, complete: t > 0 && d === t };
  };
  /** Los ejercicios tildados: los sueltos que marcó y los que tienen todas sus series hechas. */
  const checks = useMemo(() => {
    const out = new Set<string>();
    for (const c of cards) {
      for (const it of c.items) {
        if (c.kind === 'checks' || fixed.has(it.id)) { if (loose.has(it.id)) out.add(it.id); continue; }
        const r = rows?.[it.id] ?? [];
        if (r.length && r.every((x) => x.ok)) out.add(it.id);
      }
    }
    return out;
  }, [cards, rows, loose, fixed]);
  const totals = useMemo(() => {
    let d = 0, t = 0;
    for (const c of cards) { const s = cardState(c); d += s.done; t += s.total; }
    return { done: d, total: t };
  }, [cards, rows, loose, fixed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (rows) onProgress(totals.done, totals.total); }, [totals.done, totals.total, rows, onProgress]);

  // ── qué tarjeta está abierta ──
  const [open, setOpen] = useState<string | null | undefined>(undefined);
  const firstPending = cards.find((c) => !cardState(c).complete)?.key ?? null;
  const openKey = open === undefined ? (completedAt ? null : firstPending) : open;
  const refs = useRef<Record<string, HTMLLIElement | null>>({});
  const reveal = (key: string | null) => {
    setOpen(key);
    if (!key) return;
    window.setTimeout(() => {
      const el = refs.current[key];
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const hdr = (document.querySelector('.bt header.top') as HTMLElement | null)?.offsetHeight ?? 120;
      if (top < hdr + 8 || top > window.innerHeight * 0.6) window.scrollTo({ top: Math.max(0, top + window.scrollY - hdr - 12), behavior: 'smooth' });
    }, 420);
  };

  // ── guardado ──
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const dirtyProg = useRef(false);
  const dirtyItems = useRef(new Set<string>());
  const flushT = useRef<number | null>(null);
  // Tildes y notas: guardado automático mientras hace la rutina.
  useEffect(() => {
    if (!dirtyProg.current || completedAt) return;
    setSaveState('saving');
    const t = window.setTimeout(() => {
      studentApi.progress(session.id, { checks: [...checks], notes })
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'));
    }, 700);
    return () => window.clearTimeout(t);
  }, [checks, notes, session.id, completedAt]);

  const draftOf = (it: RoutineItem): ExecutionDraft => {
    const ex = rec?.executions.find((e) => e.item_id === it.id);
    const done = (rowsRef.current?.[it.id] ?? []).filter((r) => r.ok).map((r, i) => ({ ...r.v, n: r.v.n || i + 1, done: 'completa' as const }));
    return {
      item_id: it.id, tracking: trackingOf(it), variant: ex?.variant ?? null, load_config: ex?.load_config ?? null,
      assistance: ex?.assistance ?? null, body_mass_kg: ex?.body_mass_kg ?? null, notes: ex?.notes ?? null,
      sets: skipsRef.current.has(it.id) && !done.length ? markSkipped(planOf(it.id), true) : done,
    };
  };
  /** Manda lo anotado de los ejercicios que cambiaron. Si falla, quedan pendientes y se reintenta. */
  const flush = useCallback(async (): Promise<void> => {
    if (flushT.current) { window.clearTimeout(flushT.current); flushT.current = null; }
    const ids = [...dirtyItems.current];
    if (!ids.length) return;
    dirtyItems.current = new Set();
    const list = setItems.filter((it) => ids.includes(it.id));
    try {
      const r = await studentApi.saveRecord(session.id, { executions: list.map(draftOf) });
      setRec((p) => (p ? { ...p, executions: r.executions, response: r.response } : p));
      setSaveState('saved');
    } catch {
      for (const id of ids) dirtyItems.current.add(id);
      setSaveState('error');
    }
  }, [setItems, session.id, rec]); // eslint-disable-line react-hooks/exhaustive-deps
  const flushRef = useRef(flush);
  flushRef.current = flush;
  const schedule = (id: string, ms: number) => {
    dirtyItems.current.add(id);
    dirtyProg.current = true;
    if (flushT.current) window.clearTimeout(flushT.current);
    flushT.current = window.setTimeout(() => { flushT.current = null; void flushRef.current(); }, ms);
  };
  // Al salir de la pantalla o bloquear el teléfono, lo pendiente se guarda.
  useEffect(() => {
    const out = () => { if (document.visibilityState === 'hidden') void flushRef.current(); };
    document.addEventListener('visibilitychange', out);
    window.addEventListener('pagehide', out);
    return () => { document.removeEventListener('visibilitychange', out); window.removeEventListener('pagehide', out); void flushRef.current(); };
  }, []);

  // Con el entrenamiento andando, la pantalla no se apaga.
  const training = !locked && tstate === 'running';
  useEffect(() => {
    if (!training) return;
    type Lock = { release: () => Promise<void> };
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }).wakeLock;
    if (!wl) return;
    let lock: Lock | null = null;
    let live = true;
    const get = () => { wl.request('screen').then((l) => { if (live) lock = l; else void l.release(); }).catch(() => undefined); };
    get();
    const vis = () => { if (document.visibilityState === 'visible') get(); };
    document.addEventListener('visibilitychange', vis);
    return () => { live = false; document.removeEventListener('visibilitychange', vis); void lock?.release().catch(() => undefined); };
  }, [training]);

  // ── descanso ──
  const [rest, setRest] = useState<{ since: number; next: string; quick: boolean } | null>(null);
  const closeRest = useCallback(() => setRest(null), []);
  useEffect(() => { if (locked || tstate !== 'running') setRest(null); }, [locked, tstate]);

  /** Deja a la vista el tilde que sigue (en un par, el del compañero). */
  const show = (k: string) => {
    window.setTimeout(() => {
      const el = document.querySelector(`.ses [data-k="${k}"]`);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const hdr = (document.querySelector('.bt header.top') as HTMLElement | null)?.offsetHeight ?? 120;
      if (r.top < hdr + 60 || r.bottom > window.innerHeight - 190) window.scrollTo({ top: Math.max(0, r.top + window.scrollY - window.innerHeight * 0.45), behavior: 'smooth' });
    }, 260);
  };
  const refuse = () => toast?.(completedAt ? 'Esta sesión ya está guardada.' : canStart ? 'Tocá «Comenzar entrenamiento» para empezar.' : 'Terminá primero el entrenamiento que tenés abierto.');

  /** Después de un tilde: qué sigue (el compañero del par, la otra estación del circuito o la próxima tarjeta). */
  const advance = (card: SetsCard, it: RoutineItem, i: number, next: Rows) => {
    const pendingAt = (id: string, k: number) => { const r = next[id]?.[k]; return Boolean(r && !r.ok); };
    const firstPendingOf = (c: Card): { name: string; n: number } | null => {
      if (c.kind === 'checks') { const x = c.items.find((y) => !loose.has(y.id)); return x ? { name: x.name, n: 0 } : null; }
      let best: { name: string; n: number } | null = null;
      for (const x of c.items) {
        if (fixed.has(x.id)) continue;
        const k = (next[x.id] ?? []).findIndex((r) => !r.ok);
        if (k >= 0 && (!best || k < best.n - 1)) best = { name: x.name, n: k + 1 };
      }
      return best;
    };
    const pos = card.items.findIndex((x) => x.id === it.id);
    // Par o trío: la misma serie del que sigue, sin descanso.
    const partner = card.items.slice(pos + 1).find((x) => !fixed.has(x.id) && pendingAt(x.id, i));
    if (partner) { setRest({ since: Date.now(), next: `Seguí con ${partner.name}`, quick: true }); show(`${partner.id}:${i}`); return; }
    const order = cards.filter((c) => c.block.id === card.block.id);
    const at = order.findIndex((c) => c.key === card.key);
    const done = !firstPendingOf(card);
    let target: Card | undefined;
    // Circuito: una serie en cada estación y se pasa a la siguiente.
    if (card.block.kind === 'circuit' && order.length > 1) {
      target = [...order.slice(at + 1), ...order.slice(0, at)].find((c) => firstPendingOf(c));
    }
    if (!target && done) {
      const all = cards;
      const k = all.findIndex((c) => c.key === card.key);
      target = [...all.slice(k + 1), ...all.slice(0, k)].find((c) => firstPendingOf(c));
    }
    const where = target ?? (done ? undefined : card);
    const what = where ? firstPendingOf(where) : null;
    if (!what) { setRest(null); if (done) reveal(null); return; }
    setRest({ since: Date.now(), next: what.n ? `${what.name} · serie ${what.n}` : what.name, quick: false });
    if (target && target.key !== card.key) window.setTimeout(() => reveal(target!.key), 380);
    else if (card.items.length > 1) { const x = card.items.find((y) => y.name === what.name); if (x) show(`${x.id}:${what.n - 1}`); }
  };

  const tick = (card: SetsCard, it: RoutineItem, i: number) => {
    if (locked) { refuse(); return; }
    const cur = rowsRef.current?.[it.id]?.[i];
    if (!cur) return;
    const fields = fieldsOf(it);
    let v = cur.v;
    if (!cur.ok) {
      // Lo que no escribió se completa con lo que la fila muestra.
      v = filled(it.id, i, v, fields);
      if ('vibrate' in navigator) navigator.vibrate?.(12);
    }
    const next: Rows = { ...(rowsRef.current ?? {}), [it.id]: rowsRef.current![it.id]!.map((r, k) => (k === i ? { v, ok: !cur.ok } : r)) };
    rowsRef.current = next;
    setRows(next);
    if (skips.has(it.id)) setSkips((p) => { const n = new Set(p); n.delete(it.id); return n; });
    const complete = next[it.id]!.every((r) => r.ok);
    schedule(it.id, complete || card.block.kind === 'circuit' ? 900 : 20_000);
    if (!cur.ok) advance(card, it, i, next); else setRest(null);
  };
  const edit = (it: RoutineItem, i: number, f: QField, val: number | null) => {
    const p = rowsRef.current;
    if (locked || !p) return;
    const list = p[it.id]!;
    const old = qGet(list[i]!.v, f);
    // Lo más común es usar la misma carga en todas: el cambio baja a las series que todavía no hizo.
    const next = list.map((r, k) => {
      if (k === i) return { ...r, v: { ...r.v, ...qSet(f, val) } };
      return k > i && !r.ok && f === 'load' && qGet(r.v, f) === old ? { ...r, v: { ...r.v, ...qSet(f, val) } } : r;
    });
    const out = { ...p, [it.id]: next };
    rowsRef.current = out;
    setRows(out);
    if (list[i]!.ok) schedule(it.id, 4000);
  };
  const addRow = (it: RoutineItem) => {
    setRows((p) => p && ({ ...p, [it.id]: [...p[it.id]!, { v: emptySet(p[it.id]!.length + 1), ok: false }] }));
  };
  const popRow = (it: RoutineItem) => {
    setRows((p) => p && ({ ...p, [it.id]: p[it.id]!.slice(0, -1) }));
    schedule(it.id, 900);
  };
  const allDone = (card: SetsCard, it: RoutineItem) => {
    const fields = fieldsOf(it);
    const list = (rowsRef.current?.[it.id] ?? []).map((r, i) => {
      if (r.ok) return r;
      return { v: filled(it.id, i, r.v, fields), ok: true };
    });
    const next = { ...(rowsRef.current ?? {}), [it.id]: list };
    rowsRef.current = next;
    setRows(next);
    setSkips((p) => { const n = new Set(p); n.delete(it.id); return n; });
    schedule(it.id, 900);
    advance(card, it, list.length - 1, next);
  };
  const skip = (it: RoutineItem) => {
    const next = { ...(rowsRef.current ?? {}), [it.id]: (rowsRef.current?.[it.id] ?? []).map((r) => ({ ...r, ok: false })) };
    rowsRef.current = next;
    setRows(next);
    const sk = new Set(skips).add(it.id);
    skipsRef.current = sk;
    setSkips(sk);
    schedule(it.id, 900);
    toast?.('Anotado: no lo hiciste');
  };

  // ── ejercicios sueltos (listas) ──
  const [picked, setPicked] = useState<string | null>(null);
  const [recItem, setRecItem] = useState<string | null>(null);
  const toggleLoose = (id: string) => {
    if (locked) { refuse(); return; }
    dirtyProg.current = true;
    setPicked(null);
    const n = new Set(loose);
    if (n.has(id)) n.delete(id); else { n.add(id); if ('vibrate' in navigator) navigator.vibrate?.(12); }
    setLoose(n);
    // Con el último de la tarjeta, se abre lo que sigue.
    const card = cards.find((c) => c.kind === 'checks' && c.items.some((it) => it.id === id));
    if (card && n.has(id) && card.items.every((it) => n.has(it.id))) {
      const k = cards.indexOf(card);
      const next = [...cards.slice(k + 1), ...cards.slice(0, k)].find((c) => !cardState(c).complete);
      window.setTimeout(() => reveal(next?.key ?? null), 380);
    }
  };
  const saveLoose = async (draft: ExecutionDraft) => {
    const r = await studentApi.saveRecord(session.id, { executions: [draft] });
    setRec((p) => ({ ...(p ?? r), executions: r.executions, response: r.response }));
    const did = !skipped(draft.sets);
    if (!completedAt && loose.has(draft.item_id) !== did) {
      dirtyProg.current = true;
      setLoose((p) => { const n = new Set(p); if (did) n.add(draft.item_id); else n.delete(draft.item_id); return n; });
    }
    setRecItem(null);
    setPicked(null);
    toast?.(did ? 'Anotado' : 'Anotado: no lo hiciste');
  };
  const setNote = (id: string, v: string) => { dirtyProg.current = true; setNotes((p) => ({ ...p, [id]: v })); };

  // ── cronómetro ──
  const [busy, setBusy] = useState(false);
  const begin = async () => {
    if (busy) return;
    setBusy(true);
    try { await onTimer('start'); window.scrollTo(0, 0); }
    catch (e) { await tell('No se pudo empezar', (e as Error).message); }
    finally { setBusy(false); }
  };
  /** Finalizar: guarda lo anotado y los tildes, y frena el reloj de forma provisional; el resumen decide si se guarda. */
  const finish = async () => {
    setBusy(true);
    try {
      await flush();
      await studentApi.progress(session.id, { checks: [...checks], notes });
      await onTimer('stop');
      setRest(null);
      window.scrollTo(0, 0);
    } catch (e) {
      await tell('No se pudo finalizar', (e as Error).message);
    } finally { setBusy(false); }
  };

  // «¿Para qué lo hacemos?»: cerrada al entrar; abrirla no toca tildes ni notas.
  const [whyOpen, setWhyOpen] = useState<Set<string>>(new Set());
  const why = (id: string, text: string | null | undefined) => {
    const t = text?.trim();
    if (!t) return null;
    const on = whyOpen.has(id);
    return (
      <div className={`why${on ? ' open' : ''}`}>
        <button className="why-b" aria-expanded={on} aria-controls={`why-${id}`}
          onClick={() => setWhyOpen((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; })}>¿Para qué lo hacemos? {Icon.chev}</button>
        {on && <p id={`why-${id}`}>{t}</p>}
      </div>
    );
  };
  const [capOpen, setCapOpen] = useState<CapacityId | null>(null);

  // Series del resumen: las que tildó (y las de los sueltos que marcó).
  const series = rows ? totals : null;
  const exDone = items.filter((i) => checks.has(i.id)).length;

  if (tstate === 'stopped' && !completedAt && own) {
    return (
      <TrainingSummary session={session} completion={own} checks={checks} notes={notes} done={exDone} total={items.length} series={series}
        onBack={async () => { await onTimer('reopen'); }} onSaved={onDone} />
    );
  }

  const noteBox = (it: RoutineItem) => {
    const note = notes[it.id] ?? '';
    if (noteOpen === it.id) {
      return (
        <textarea className="note-in" autoFocus rows={2} value={note} placeholder="Nota: molestia, cambio de elemento, cómo salió…"
          aria-label={`Nota de ${it.name}`} onChange={(e) => setNote(it.id, e.target.value)} onBlur={() => setNoteOpen(null)} />
      );
    }
    return note ? <button className="note-show" disabled={Boolean(completedAt)} onClick={() => setNoteOpen(it.id)}>{note}</button> : null;
  };

  /** Un ejercicio con sus series. */
  const exercise = (card: SetsCard, it: RoutineItem, idx: number) => {
    const multi = card.items.length > 1;
    const tag = multi ? `${card.n}${String.fromCharCode(65 + idx)}` : null;
    const plan = planOf(it.id);
    const list = rows?.[it.id] ?? [];
    const fields = fieldsOf(it);
    const main = mainField(fields);
    const last = rec?.last?.[it.id];
    const fix = fixed.get(it.id);
    const t0 = plan[0];
    const sameTarget = plan.every((x) => targetText(x) === targetText(t0));
    const perSet = t0 ? (t0.reps != null ? `${t0.reps} reps` : t0.secs != null ? secsText(t0.secs) : null) : null;
    const showObj = fields.length <= 2;
    const panel = Boolean((perSet || t0?.load != null) && sameTarget);
    // Lo que escribió el profe se muestra si dice algo más que el número del objetivo.
    const bare = (it.dose ?? '').toLowerCase().replace(/\s+/g, '');
    const doseLine = Boolean(it.dose) && !(panel && t0?.load == null && [String(t0?.reps ?? ''), `${t0?.secs ?? ''}s`, `${t0?.secs ?? ''}seg`, `${t0?.secs ?? ''}"`].includes(bare));
    const pendingRows = list.filter((r) => !r.ok).length;
    return (
      <div className="exb" key={it.id} data-testid="ses-ejercicio">
        {(multi || it.video || it.who) && (
          <div className="exb-head">
            <h3>{tag && <i>{tag}</i>}{multi ? it.name : null}{it.who && <span className="tag adj">Para vos</span>}</h3>
            <span className="tools"><VideoBtn url={it.video} name={it.name} /></span>
          </div>
        )}
        {fix != null ? (
          <>
            {it.dose && <div className="rx"><span className="label">Indicado</span><b>{it.dose}</b></div>}
            <p className="hint" style={{ margin: 0 }}>Lo anotó tu profe: {fix}.</p>
          </>
        ) : (
          <>
            <div className="today">
              {panel && <div className="tn"><span className="label">{session.date === todayIso() ? 'Hoy' : 'Objetivo'}</span><b>{plan.length} × {perSet ?? '—'}</b></div>}
              {panel && t0?.load != null && <div className="tn"><span className="label">Carga</span><b>{num(t0.load)} kg</b></div>}
              {doseLine && <p><span className="kb">Indicado</span>{it.dose}</p>}
              {last && <p><span className="kb">Última vez</span>{shortDate(last.day)} · {last.text}</p>}
            </div>
            <div className="sets" style={{ ['--nf' as string]: fields.length }} data-obj={showObj ? '1' : '0'}>
              <span className="colh l">Serie</span>
              {showObj && <span className="colh">Objetivo</span>}
              {fields.map((f) => <span className="colh" key={f}>{trackingOf(it) === 'pliometria' && f === 'reps' ? 'Contactos' : QLABEL[f]}</span>)}
              <span className="colh" />
              {list.map((r, i) => {
                const t = targetOf(it.id, i);
                const cm = r.ok ? compare(r.v, t, main) : null;
                const rd = r.ok ? ' row-done' : '';
                return [
                  <span className={`n${rd}`} key={`n${i}`}><b>{i + 1}</b>{cm && cm !== 'eq' && <i className={cm}>{CMP[cm]}</i>}</span>,
                  showObj ? <span className="obj" key={`o${i}`}>{targetText(t) || '—'}</span> : null,
                  ...fields.map((f) => (
                    <span className={rd.trim()} key={`${f}${i}`}>
                      <Cell value={qGet(r.v, f)} disabled={locked} label={`${QLABEL[f]} de la serie ${i + 1} de ${it.name}`}
                        placeholder={num(hintOf(it.id, i, f))}
                        onChange={(v) => edit(it, i, f, v)} />
                    </span>
                  )),
                  <span className={rd.trim()} key={`c${i}`}>
                    <button className="ck" data-k={`${it.id}:${i}`} aria-pressed={r.ok} aria-label={r.ok ? `Desmarcar la serie ${i + 1} de ${it.name}` : `Marcar la serie ${i + 1} de ${it.name} como hecha`}
                      disabled={Boolean(completedAt)} onClick={() => tick(card, it, i)}>{Icon.check}</button>
                  </span>,
                ];
              })}
            </div>
            {skips.has(it.id) && !list.some((r) => r.ok) && <p className="live">Anotado: no lo hiciste.</p>}
            {!locked && (
              <div className="ex-actions">
                <button className="btn" onClick={() => addRow(it)}>+ Serie</button>
                {list.length > 1 && !list[list.length - 1]!.ok && <button className="btn" onClick={() => popRow(it)}>− Serie</button>}
                {pendingRows > 1 && <button className="btn" onClick={() => allDone(card, it)}>Todo hecho</button>}
                {!(notes[it.id] || noteOpen === it.id) && <button className="btn ghost" onClick={() => setNoteOpen(it.id)}>+ Nota</button>}
                {!skips.has(it.id) && !list.some((r) => r.ok) && <button className="btn ghost" onClick={() => skip(it)}>No lo hice</button>}
              </div>
            )}
          </>
        )}
        {noteBox(it)}
        {why(it.id, it.why || it.purpose)}
      </div>
    );
  };

  /** Un ejercicio suelto: un toque y listo; tocando el nombre aparecen las acciones. */
  const looseRow = (it: RoutineItem) => {
    const on = loose.has(it.id);
    const isOpen = picked === it.id || recItem === it.id;
    const note = notes[it.id] ?? '';
    const mine = rec?.executions.find((e) => e.item_id === it.id);
    return (
      <div className={`rw${on ? ' on' : ''}${isOpen ? ' open' : ''}`} key={it.id}>
        <button className="rw-main" aria-expanded={isOpen} onClick={() => setPicked(isOpen ? null : it.id)}>
          {it.who && <span className="for">Para vos</span>}
          <b>{it.name}</b>
          {it.dose && <span className="rx">{it.dose}</span>}
          {mine && <span className={`did${skipped(mine.sets) ? ' no' : ''}`}>{skipped(mine.sets) ? 'No lo hice' : `Hice ${setsSummary(mine.sets)}`}</span>}
        </button>
        <button className="ck" aria-pressed={on} aria-label={on ? `Desmarcar ${it.name}` : `Marcar ${it.name} como hecho`}
          disabled={Boolean(completedAt)} onClick={() => toggleLoose(it.id)}>{Icon.check}</button>
        {why(it.id, it.why || it.purpose)}
        {isOpen && recItem === it.id && <QuickLog item={it} data={rec} onSave={saveLoose} onCancel={() => setRecItem(null)} />}
        {isOpen && recItem !== it.id && (
          <div className="rw-x">
            {!locked && <button className="chipbtn main" aria-label={`Anotar lo que hice en ${it.name}`} onClick={() => setRecItem(it.id)}>{Icon.edit} {mine ? 'Cambiar lo anotado' : 'Hice algo distinto'}</button>}
            {!completedAt && <button className={`chipbtn${note ? ' has' : ''}`} onClick={() => setNoteOpen(noteOpen === it.id ? null : it.id)}>{Icon.note} {note ? 'Editar nota' : 'Dejar una nota'}</button>}
            <VideoBtn url={it.video} name={it.name} />
          </div>
        )}
        {noteBox(it)}
      </div>
    );
  };

  const summaryOf = (c: Card): string => {
    if (c.kind === 'checks') return c.items.map((it) => it.name).join(' · ');
    return c.items.map((it) => {
      if (fixed.has(it.id)) return fixed.get(it.id)!;
      const done = (rows?.[it.id] ?? []).filter((r) => r.ok).map((r) => r.v);
      if (done.length) return setsSummary(done.map((x) => ({ ...x, done: 'completa' as const })));
      return skips.has(it.id) ? 'No lo hice' : it.dose || `${planOf(it.id).length} ${planOf(it.id).length === 1 ? 'serie' : 'series'}`;
    }).join('  +  ');
  };

  const cardView = (c: Card) => {
    const st = cardState(c);
    const isOpen = openKey === c.key;
    const multi = c.kind === 'sets' && c.items.length > 1;
    return (
      <li key={c.key} ref={(el) => { refs.current[c.key] = el; }} className={`ex${isOpen ? ' open' : ''}${st.complete ? ' done' : ''}`} data-testid="ses-tarjeta">
        <button className="ex-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.key)}>
          <span className="num">{st.complete ? Icon.check : c.n}</span>
          <span className="ex-title">
            {c.kind === 'checks'
              ? <span className="ex-name">{c.items.length === 1 ? c.items[0]!.name : `${c.items.length} ejercicios`}</span>
              : c.items.map((it, i) => <span className="ex-name" key={it.id}>{multi && <small>{c.n}{String.fromCharCode(65 + i)}</small>}{it.name}</span>)}
            <span className="ex-sum">{c.kind === 'checks' && c.items.length === 1 ? c.items[0]!.dose || 'Un toque y listo' : summaryOf(c)}</span>
          </span>
          <span className="ex-st">{st.done}/{st.total}{Icon.chev}</span>
        </button>
        <div className="ex-wrap" {...(isOpen ? {} : { inert: '' })}>
          <div className="ex-body">
            <div className="ex-inner">
              {c.kind === 'checks' ? <div className="ses-loose">{c.items.map(looseRow)}</div> : (
                <>
                  {multi && <div className="ss-note">{c.block.kind === 'circuit' ? 'Estación: una serie de cada uno y pasás a la siguiente.' : 'Superserie: una serie de cada uno y descansás después del par.'}</div>}
                  {c.items.map((it, i) => exercise(c, it, i))}
                  {c.replaced.map((it) => <div className="hint" style={{ margin: 0 }} key={it.id}>Reemplaza a {it.name}{it.dose ? ` (${it.dose})` : ''}.</div>)}
                </>
              )}
            </div>
          </div>
        </div>
      </li>
    );
  };

  const startBtn = (
    <button className="btn primary wide" disabled={busy} onClick={begin}>{busy ? 'Empezando…' : exDone > 0 ? 'Continuar entrenamiento' : 'Comenzar entrenamiento'}</button>
  );
  const other = session.date !== todayIso();
  return (
    <div className="ses" data-testid="sesion">
      {completedAt && <div className="done-banner">{Icon.check} Sesión terminada {timeAgo(completedAt)}. ¡Bien ahí!</div>}
      {preview && (
        <section className="tm-pre">
          {canStart ? (
            <>
              {startBtn}
              <p>
                Estás mirando la rutina: el reloj arranca cuando tocás el botón{routine.est_min ? ` · ${routine.est_min} min estimados` : ''}.
                {other ? ` Estaba indicada para el ${longDate(session.date).replace(/ de \d{4}$/, '')}, pero la podés hacer hoy.` : ''}
              </p>
            </>
          ) : <p>Tenés otro entrenamiento abierto. Terminalo y después empezás este.</p>}
        </section>
      )}
      {(preview || completedAt) && <SessionIntro routine={routine} total={items.length} onCap={setCapOpen} />}
      {!rows ? (recErr ? <p className="empty">No se pudo cargar la rutina. Revisá la conexión y volvé a entrar.</p> : <div className="skel"><i /><i /><i /></div>) : sections.map(({ b, cards: list }) => (
        <section className="ses-b" key={b.id} aria-label={b.title || KIND_LABEL[b.kind]}>
          <header className="ses-b-h">
            <b>{b.title || KIND_LABEL[b.kind]}</b>
            <span>
              {[b.kind === 'circuit' ? 'Circuito' : b.kind === 'superset' ? 'Superseries' : null,
                b.rounds ? `${b.rounds} ${b.rounds === 1 ? 'vuelta' : 'vueltas'}` : null].filter((x) => x && fold(x) !== fold(b.title ?? '')).join(' · ')}
            </span>
          </header>
          {b.kind !== 'notes' && why(b.id, b.why)}
          {b.kind === 'notes'
            ? <div className="chips-row">{b.groups.flatMap((g) => g.items).map((it) => <span className="mini" key={it.id}>{`${it.name} ${it.dose}`.trim()}</span>)}</div>
            : <ol className="exlist">{list.map(cardView)}</ol>}
        </section>
      ))}
      {routine.note && <div className="card"><p className="note-txt" style={{ margin: 0 }}>{routine.note}</p></div>}
      {!locked && rows && (
        <div className="ses-finish">
          <button className="btn primary wide" disabled={busy} onClick={finish} data-testid="ses-finalizar">
            {busy ? 'Un momento…' : totals.done === totals.total ? <>{Icon.check} Finalizar entrenamiento</> : `Finalizar entrenamiento · ${totals.done} de ${totals.total} series`}
          </button>
          <p>{saveState === 'saving' ? 'Guardando…' : saveState === 'saved' ? 'Guardado' : saveState === 'error' ? 'Sin conexión: se guarda al finalizar' : 'Cada serie muestra lo indicado. Tocá el tilde al terminarla: se completa sola. Si hiciste otra cosa, escribila.'}</p>
        </div>
      )}
      {preview && canStart && rows && <div className="ses-finish">{startBtn}</div>}
      <RestDock rest={rest} onClose={closeRest} />
      {capOpen && <CapSheet id={capOpen} count={capacityMix(routine).find((c) => c.id === capOpen)?.count} onClose={() => setCapOpen(null)} />}
    </div>
  );
}
