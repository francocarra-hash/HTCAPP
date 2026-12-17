/**
 * Práctica colectiva (ampliación v1.1): propuestas abiertas a las que cada persona decide sumarse.
 *
 * Lo que no se negocia: sumarse es voluntario, no hay ranking ni comparación entre personas,
 * el nombre no se muestra salvo que uno lo elija, y se registra una sola vez —en el hábito
 * personal—; la práctica sólo lee esos registros. Terminarla no es haber automatizado el hábito.
 */
import { ReactNode, useEffect, useState } from 'react';
import { ApiError } from '../../api';
import { cap, longDate, shortDate } from '../data';
import { Icon, Seg, Sheet } from '../ui';
import { ChallengeBase, ChallengeTime, ChallengeView, Decision, Dimension, Habit, Practice, useWellnessApi, WellnessState } from './api';
import { dimLabel, goalText, scheduleText, WeekDots } from './parts';

type Run = (fn: () => Promise<WellnessState>, ok?: string) => Promise<void>;
type Tab = 'proximas' | 'curso' | 'finalizadas';
type Step = 'detail' | 'join' | 'leave' | 'reflect';

const SEEN_KEY = 'autonom-wellness-juntos-vistas';
const seen = (): string[] => { try { return (localStorage.getItem(SEEN_KEY) ?? '').split(',').filter(Boolean); } catch { return []; } };
const markSeen = (keys: string[]): void => { try { localStorage.setItem(SEEN_KEY, [...new Set([...seen(), ...keys])].slice(-80).join(',')); } catch { /* sin almacenamiento */ } };

const people = (n: number): string => (n === 1 ? '1 persona' : `${n} personas`);
const daysText = (n: number | null): string => (n == null ? 'Sin duración' : n === 1 ? '1 día' : `${n} días`);
export const PHASE_LABEL: Record<ChallengeView['phase'] | 'draft', string> = {
  draft: 'Borrador', upcoming: 'Próxima', active: 'En curso', finished: 'Finalizada', cancelled: 'Cancelada',
};
export const DECISION: Record<Decision, [string, string]> = {
  keep: ['Mantenerlo', 'Sigue activo como está y lo seguís registrando.'],
  adapt: ['Adaptarlo', 'Sigue activo y lo ajustás ahora a tu medida.'],
  integrate: ['Integrarlo sin registro', 'Ya es parte de tu rutina: dejás de registrarlo y queda su historial.'],
  finish: ['Finalizarlo', 'Se archiva con su historial. Lo podés reactivar cuando quieras.'],
};

/** Avisos para «Hoy»: lo que cambió en las prácticas desde la última vez que la persona entró a Juntos. */
export function collectiveNotes(state: WellnessState): Array<{ key: string; small: string; title: string }> {
  const was = seen();
  const out: Array<{ key: string; small: string; title: string }> = [];
  for (const c of state.challenges ?? []) {
    if (c.phase === 'finished' && c.mine?.status === 'active' && !c.mine.reflection) out.push({ key: c.id, small: `Terminó «${c.name}»`, title: 'Cerrala con una reflexión corta' });
    else if (c.phase === 'cancelled' && !was.includes(`${c.id}:cancelled`)) out.push({ key: c.id, small: `Se canceló «${c.name}»`, title: 'Tu hábito y tus registros siguen acá' });
    else if (c.phase === 'upcoming' && c.open && !c.mine && !state.self && !was.includes(`${c.id}:upcoming`)) out.push({ key: c.id, small: 'Nueva práctica colectiva', title: `${c.name}${c.start_on ? ` · empieza el ${shortDate(c.start_on)}` : ''}` });
  }
  return out;
}

// ── piezas ──────────────────────────────────────────────────────────────────

/** Tiempo transcurrido. Es sólo calendario: no dice cuánto practicó nadie. */
export function TimeBar({ time }: { time: ChallengeTime }) {
  return (
    <div className="wc-time">
      <div className="wc-time-h"><b>Día {time.day} de {time.days}</b><span>{time.pct}% del tiempo</span></div>
      <div className="wc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={time.days} aria-valuenow={time.day} aria-label={`Día ${time.day} de ${time.days}`}><i style={{ width: `${time.pct}%` }} /></div>
    </div>
  );
}

function practiceText(p: Practice): { big: string; sub: string } {
  const partial = p.partial ? ` · ${p.partial} ${p.partial === 1 ? 'parcial' : 'parciales'}` : '';
  if (p.opportunities == null) return { big: String(p.done), sub: `${p.done === 1 ? 'práctica completa' : 'prácticas completas'}${partial}` };
  return { big: `${p.done} / ${p.opportunities}`, sub: `completas de las que tocaban hasta hoy${partial}` };
}

/** Mi práctica y la del grupo, lado a lado pero sin compararlas: una es mía, la otra es la suma de todos. */
function Numbers({ c }: { c: ChallengeView }) {
  const mine = c.mine ? practiceText(c.mine.practice) : null;
  return (
    <div className="wc-two">
      {mine && <div><small>Mi práctica</small><b>{mine.big}</b><span>{mine.sub}</span></div>}
      <div>
        <small>Entre todos</small>
        {c.collective
          ? <><b>{c.collective.done}</b><span>{c.collective.done === 1 ? 'práctica acumulada' : 'prácticas acumuladas'}{c.collective.partial ? ` · ${c.collective.partial} ${c.collective.partial === 1 ? 'parcial' : 'parciales'}` : ''}</span></>
          : <span className="quiet">La suma del grupo aparece cuando son {c.min_group} o más, para cuidar lo que registra cada persona.</span>}
      </div>
    </div>
  );
}

/** Lo que la práctica propone: sirve igual para quien la mira y para la vista previa del profe. */
export function ChallengeInfo({ c, dims, guide }: { c: ChallengeBase; dims: Dimension[]; guide: string }) {
  const rows: Array<[string, ReactNode]> = [
    ['Acción', c.habit_name],
    ['Meta', `${goalText(c.habit)} · ${scheduleText(c.habit)}`],
    ['Cuándo', c.habit.cue],
    ['Versión mínima', c.habit.minimum],
    ['Empieza', c.start_on && cap(longDate(c.start_on))],
    ['Termina', c.end_on && `${cap(longDate(c.end_on))} · ${daysText(c.days)}`],
    ['Dimensión', dimLabel(dims, c.dimension)],
    ['Guía', guide],
  ];
  return (
    <>
      {c.description && <p className="wc-text">{c.description}</p>}
      <div className="label" style={{ marginTop: 16 }}>El compromiso</div>
      <dl className="wdl">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {c.habit.minimum && <p className="hint">La versión mínima es para los días difíciles: cuenta como práctica parcial.</p>}
      {(c.instructions || c.video_url) && (
        <>
          <div className="label" style={{ marginTop: 16 }}>Cómo hacerlo</div>
          {c.instructions && <p className="wc-text">{c.instructions}</p>}
          {c.video_url && <p style={{ margin: '8px 0 0' }}><a className="wlink" href={c.video_url} target="_blank" rel="noreferrer">{Icon.play} Ver el video</a></p>}
        </>
      )}
    </>
  );
}

export function Together({ enrolled, names }: { enrolled: number; names: string[] }) {
  const hidden = Math.max(0, enrolled - names.length);
  return (
    <>
      <div className="card-h" style={{ marginTop: 18 }}><span className="label">Practicamos juntos</span><b className="mini">{people(enrolled)}</b></div>
      {enrolled === 0 ? <p className="hint">Todavía no se sumó nadie.</p> : (
        <>
          {names.length > 0 && <div className="wchips static">{names.map((n, i) => <span key={`${n}${i}`}>{n}</span>)}</div>}
          {hidden > 0 && <p className="hint">{names.length ? `y ${hidden} más que ${hidden === 1 ? 'prefirió' : 'prefirieron'} no mostrar su nombre.` : 'Nadie eligió mostrar su nombre, y está bien.'}</p>}
        </>
      )}
    </>
  );
}

function PracticeCard({ c, dims, habit, onOpen, onLog }: {
  c: ChallengeView; dims: Dimension[]; habit?: Habit; onOpen: () => void; onLog?: (h: Habit) => void;
}) {
  const inside = c.mine?.status === 'active';
  const live = inside && c.phase === 'active';
  const toClose = inside && c.phase === 'finished' && !c.mine!.reflection;
  const when = c.phase === 'upcoming' && c.start_on ? `Empieza el ${longDate(c.start_on)}`
    : c.phase === 'active' ? (live && c.end_on ? `Hasta el ${shortDate(c.end_on)}` : c.time ? `Día ${c.time.day} de ${c.time.days}` : '')
    : c.phase === 'cancelled' ? 'Cancelada' : c.end_on ? `Terminó el ${shortDate(c.end_on)}` : '';
  return (
    <article className={`wc-card${inside ? ' mine' : ''}`}>
      <button className="wc-main" onClick={onOpen} aria-label={`${c.name}. Ver detalle`}>
        <span className="wc-top">
          <small>{dimLabel(dims, c.dimension)}</small>
          {c.phase === 'cancelled' ? <span className="pill">Cancelada</span> : inside ? <span className="pill ok">{Icon.check} Estás dentro</span> : c.mine?.status === 'left' ? <span className="pill">La dejaste</span> : null}
        </span>
        <b>{c.name}</b>
        {c.purpose && <span className="wc-purpose">{c.purpose}</span>}
        <span className="wc-meta"><i>{goalText(c.habit)}</i><i>{scheduleText(c.habit)}</i><i>{daysText(c.days)}</i></span>
        {live && c.time ? <TimeBar time={c.time} /> : null}
        <span className="wc-foot"><span>{when}</span><span>{people(c.enrolled)}</span></span>
      </button>
      {live && habit && onLog && (
        <div className="wc-act">
          <span>Mi práctica: <b>{practiceText(c.mine!.practice).big}</b></span>
          {habit.today.scheduled
            ? <button className={`btn sm${habit.today.status === 'done' ? '' : ' primary'}`} onClick={() => onLog(habit)}>{habit.today.status === 'done' ? <>{Icon.check} Hoy: hecho</> : 'Registrar hoy'}</button>
            : <span className="mini">Hoy no toca</span>}
        </div>
      )}
      {toClose && <div className="wc-act"><span>Terminó. Falta tu cierre.</span><button className="btn sm primary" onClick={onOpen}>Cerrar</button></div>}
    </article>
  );
}

// ── vista ───────────────────────────────────────────────────────────────────

export function CollectiveView({ state, run, toast, onLog, onAdapt }: {
  state: WellnessState; run: Run; toast: (m: string) => void; onLog: (h: Habit) => void; onAdapt: (h: Habit) => void;
}) {
  const all = state.challenges ?? [];
  const of = (t: Tab) => all.filter((c) => (t === 'proximas' ? c.phase === 'upcoming' : t === 'curso' ? c.phase === 'active' : c.phase === 'finished' || c.phase === 'cancelled'));
  const [tab, setTab] = useState<Tab>(() => (all.some((c) => c.phase === 'active' && c.mine?.status === 'active') ? 'curso'
    : of('proximas').length ? 'proximas' : of('curso').length ? 'curso' : 'proximas'));
  const [sel, setSel] = useState<{ id: string; step: Step } | null>(null);
  const keys = all.map((c) => `${c.id}:${c.phase}`).join(',');
  useEffect(() => { if (keys) markSeen(keys.split(',')); }, [keys]);

  const habitOf = (c: ChallengeView) => state.habits.find((h) => h.id === c.mine?.habit_id);
  const list = of(tab);
  const cur = sel && all.find((c) => c.id === sel.id);
  const toClose = all.filter((c) => c.phase === 'finished' && c.mine?.status === 'active' && !c.mine.reflection);
  const cancelled = all.filter((c) => c.phase === 'cancelled');
  const label = (t: Tab, text: string) => <>{text}{of(t).length ? <i> · {of(t).length}</i> : null}</>;
  const empty: Record<Tab, string> = {
    proximas: 'No hay prácticas por empezar. Cuando haya una nueva, la vas a ver acá.',
    curso: 'No hay ninguna práctica en curso en este momento.',
    finalizadas: 'Todavía no terminó ninguna práctica.',
  };

  return (
    <>
      <div className="card-h" style={{ marginTop: 16 }}><h2>Práctica colectiva</h2></div>
      <p className="hint" style={{ marginTop: 2 }}>Una misma práctica, cada persona a su ritmo. Sumarte es una elección: no hay ranking ni comparaciones.</p>

      {(toClose.length > 0 || cancelled.length > 0) && (
        <div className="wnotes">
          {toClose.map((c) => (
            <button key={c.id} className="wnote" onClick={() => setSel({ id: c.id, step: 'detail' })}>
              <span><small>Terminó «{c.name}»</small><b>Cerrala con una reflexión corta</b></span>{Icon.chev}
            </button>
          ))}
          {cancelled.map((c) => (
            <button key={c.id} className="wnote quiet" onClick={() => setSel({ id: c.id, step: 'detail' })}>
              <span><small>Se canceló «{c.name}»</small><b>Tu hábito y tus registros siguen acá</b></span>{Icon.chev}
            </button>
          ))}
        </div>
      )}

      <div className="wc-tabs">
        <Seg small options={[['proximas', label('proximas', 'Próximas')], ['curso', label('curso', 'En curso')], ['finalizadas', label('finalizadas', 'Finalizadas')]]} value={tab} onChange={setTab} />
      </div>
      {list.length ? (
        <div className="wc-list">
          {list.map((c) => <PracticeCard key={c.id} c={c} dims={state.dimensions} habit={habitOf(c)} onOpen={() => setSel({ id: c.id, step: 'detail' })} onLog={onLog} />)}
        </div>
      ) : <p className="wempty">{empty[tab]}</p>}

      {cur && sel!.step === 'detail' && (
        <DetailSheet c={cur} state={state} habit={habitOf(cur)} run={run} toast={toast} onClose={() => setSel(null)}
          onStep={(step) => setSel({ id: cur.id, step })} onLog={(h) => { setSel(null); onLog(h); }} />
      )}
      {cur && sel!.step === 'join' && <JoinSheet c={cur} state={state} run={run} onBack={() => setSel({ id: cur.id, step: 'detail' })} onDone={() => { setSel({ id: cur.id, step: 'detail' }); }} />}
      {cur && sel!.step === 'leave' && <LeaveSheet c={cur} run={run} onBack={() => setSel({ id: cur.id, step: 'detail' })} onDone={() => setSel(null)} />}
      {cur && sel!.step === 'reflect' && (
        <ReflectSheet c={cur} habit={habitOf(cur)} self={Boolean(state.self)} run={run} onBack={() => setSel({ id: cur.id, step: 'detail' })}
          onDone={(decision) => { const h = habitOf(cur); setSel(null); setTab('finalizadas'); if (decision === 'adapt' && h) onAdapt(h); }} />
      )}
    </>
  );
}

// ── detalle ─────────────────────────────────────────────────────────────────

function DetailSheet({ c, state, habit, run, toast, onClose, onStep, onLog }: {
  c: ChallengeView; state: WellnessState; habit?: Habit; run: Run; toast: (m: string) => void; onClose: () => void; onStep: (s: Step) => void; onLog: (h: Habit) => void;
}) {
  const api = useWellnessApi();
  const [busy, setBusy] = useState(false);
  const m = c.mine;
  const inside = m?.status === 'active';
  const r = m?.reflection;
  const running = c.phase === 'active' || c.phase === 'finished';
  const setVisible = async (show: boolean) => {
    setBusy(true);
    try { await run(() => api.setVisibility(c.id, show), show ? 'Tu nombre se muestra al grupo' : 'Tu nombre ya no se muestra'); }
    catch (e) { toast((e as ApiError).message || 'No se pudo guardar.'); }
    finally { setBusy(false); }
  };
  const messages = [...c.messages].reverse().slice(0, 3);
  return (
    <Sheet title={c.name} onClose={onClose}>
      <div className="wchips static" style={{ marginTop: -6 }}>
        <span className={`st ${c.phase === 'active' ? 'active' : c.phase === 'upcoming' ? 'proposed' : ''}`}>{PHASE_LABEL[c.phase]}</span>
        {inside && c.phase !== 'cancelled' && <span className="st active">Estás dentro</span>}
        {m?.status === 'left' && <span>La dejaste</span>}
      </div>

      {c.phase === 'cancelled' && (
        <div className="wc-notice">
          <b>{c.guide} canceló esta práctica.</b>
          {c.cancel_note && <p>{c.cancel_note}</p>}
          <p>Tu hábito y todo lo que registraste siguen en tu Wellness, como siempre.</p>
        </div>
      )}
      {c.purpose && <p className="wc-lead">{c.purpose}</p>}

      {running && c.time && (
        <section className="wc-block">
          <TimeBar time={c.time} />
          {(m || c.collective) && <Numbers c={c} />}
          <p className="hint">El tiempo que pasó no mide cuánto practicaste. Un día sin registro no cuenta como no hecho.</p>
        </section>
      )}

      {inside && c.phase === 'active' && habit && (
        <section className="wweek" style={{ marginTop: 12 }}>
          <div className="card-h"><span className="label">Mi semana</span><b>{habit.name}</b></div>
          <WeekDots week={habit.week} today={state.today} />
          {habit.today.scheduled
            ? (habit.today.status === 'pending' || habit.today.status === 'open'
              ? <button className="btn primary" style={{ marginBottom: 8 }} onClick={() => onLog(habit)}>Registrar hoy</button>
              : <button className="btn" style={{ marginBottom: 8 }} onClick={() => onLog(habit)}>Cambiar el registro de hoy</button>)
            : <p className="hint" style={{ marginBottom: 8 }}>Hoy no toca.</p>}
        </section>
      )}
      {inside && c.phase === 'active' && !habit && <p className="hint">El hábito de esta práctica ya no está activo en tu Wellness, así que no suma registros.</p>}

      {messages.length > 0 && c.phase !== 'cancelled' && (
        <>
          <div className="label" style={{ marginTop: 16 }}>{messages.length === 1 ? `Mensaje de ${c.guide}` : `Mensajes de ${c.guide}`}</div>
          {messages.map((x) => <p className="wquote" key={x.id}>{x.text}<small className="wc-when">{cap(longDate(x.at.slice(0, 10)))}</small></p>)}
        </>
      )}

      <ChallengeInfo c={c} dims={state.dimensions} guide={c.guide} />
      {c.phase !== 'cancelled' && <Together enrolled={c.enrolled} names={c.names} />}

      {r && (
        <section className="wc-block" style={{ marginTop: 18 }}>
          <div className="label">Tu cierre · {longDate(r.at.slice(0, 10))}</div>
          <p style={{ margin: '4px 0 0' }}><b>{DECISION[r.decision][0]}.</b></p>
          {([['Lo que aprendiste', r.learned], ['El beneficio', r.benefit], ['Las dificultades', r.difficulties]] as Array<[string, string | null]>).filter(([, v]) => v).map(([k, v]) => (
            <div key={k} style={{ marginTop: 10 }}><div className="label">{k}</div><p className="wc-text" style={{ marginTop: 2 }}>{v}</p></div>
          ))}
        </section>
      )}
      {m?.status === 'left' && <p className="hint" style={{ marginTop: 14 }}>Dejaste esta práctica{m.left_on ? ` el ${longDate(m.left_on)}` : ''}. Lo que registraste sigue en tu historial.</p>}

      {inside && c.phase !== 'cancelled' && !r && (
        <label className="wcheck field full" style={{ marginTop: 16 }}>
          <input type="checkbox" checked={m!.show_name} disabled={busy} onChange={(e) => setVisible(e.target.checked)} />
          <span><b>Mostrar mi nombre al grupo</b><small>Si no, contás como una persona más, sin nombre. Lo que registrás no lo ve nadie.</small></span>
        </label>
      )}

      <div className="wstack">
        {!m && c.open && <button className="btn primary wide" onClick={() => onStep('join')}>Quiero sumarme</button>}
        {inside && c.phase === 'finished' && !r && <button className="btn primary wide" onClick={() => onStep('reflect')}>Cerrar con una reflexión</button>}
        {inside && c.phase === 'upcoming' && <button className="btn ghost wide" onClick={() => onStep('leave')}>Bajarme de esta práctica</button>}
        {inside && c.phase === 'active' && <button className="btn ghost wide" onClick={() => onStep('leave')}>Dejar la práctica</button>}
      </div>
      {!m && !c.open && c.phase === 'active' && <p className="hint">La inscripción cerró cuando empezó. La próxima la vas a ver en «Próximas».</p>}
      {inside && c.phase === 'upcoming' && c.start_on && (
        <p className="hint">Empieza el {longDate(c.start_on)}. {habit ? `Tu hábito «${habit.name}» ya está en tu Wellness: se registra desde ahí.` : ''} Podés bajarte hasta el día anterior.</p>
      )}
    </Sheet>
  );
}

// ── sumarse ─────────────────────────────────────────────────────────────────

function JoinSheet({ c, state, run, onBack, onDone }: { c: ChallengeView; state: WellnessState; run: Run; onBack: () => void; onDone: () => void }) {
  const api = useWellnessApi();
  const mine = state.habits.filter((h) => h.status === 'active' && !h.challenge)
    .sort((a, b) => Number(b.dimension === c.dimension) - Number(a.dimension === c.dimension) || a.name.localeCompare(b.name));
  const active = state.habits.filter((h) => h.status === 'active').length;
  const [mode, setMode] = useState<'new' | 'link'>('new');
  const [habitId, setHabitId] = useState(mine[0]?.id ?? '');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setErr(''); setBusy(true);
    try { await run(() => api.enroll(c.id, { show_name: show, habit_id: mode === 'link' ? habitId : null }), 'Te sumaste'); onDone(); }
    catch (e) { setErr((e as ApiError).message || 'No se pudo guardar. Probá de nuevo.'); setBusy(false); }
  };
  return (
    <Sheet title={`Sumarte a ${c.name}`} onClose={onBack}>
      <div className="wc-block" style={{ marginTop: 0 }}>
        <div className="label">Tu compromiso</div>
        <p style={{ margin: '2px 0 0', fontWeight: 600 }}>{c.habit_name}</p>
        <p className="hint" style={{ marginTop: 2 }}>{goalText(c.habit)} · {scheduleText(c.habit)}{c.start_on && c.end_on ? ` · del ${shortDate(c.start_on)} al ${shortDate(c.end_on)}` : ''}</p>
        {c.habit.minimum && <p className="hint">En un día difícil: {c.habit.minimum}.</p>}
      </div>

      <div className="fields">
        {mine.length > 0 && (
          <div className="field full">
            <span className="lab">¿Con qué hábito la vas a registrar?</span>
            <div className="wc-opts" role="radiogroup" aria-label="Con qué hábito registrar">
              <button role="radio" aria-checked={mode === 'new'} onClick={() => setMode('new')}><b>Crear «{c.habit_name}»</b><small>Aparece en tu Wellness. Después lo podés ajustar a tu medida.</small></button>
              <button role="radio" aria-checked={mode === 'link'} onClick={() => setMode('link')}><b>Usar un hábito que ya tengo</b><small>Queda como está. La práctica cuenta lo que registres en él.</small></button>
            </div>
            {mode === 'link' && (
              <select aria-label="Hábito que ya tengo" value={habitId} onChange={(e) => setHabitId(e.target.value)} style={{ marginTop: 8 }}>
                {mine.map((h) => <option key={h.id} value={h.id}>{h.name} · {goalText(h.current)}</option>)}
              </select>
            )}
          </div>
        )}
        <label className="wcheck field full">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          <span><b>Mostrar mi nombre al grupo</b><small>Si no, contás como una persona más, sin nombre. Lo podés cambiar cuando quieras.</small></span>
        </label>
      </div>
      <ul className="wc-points">
        <li>Registrás una sola vez, en tu hábito. La práctica lee esos mismos registros.</li>
        <li>Nadie ve lo que registrás: el grupo sólo ve la suma de todos.{state.self ? '' : ` ${c.guide} ve quiénes se sumaron, no lo que hace cada uno.`}</li>
        <li>Podés bajarte cuando quieras, sin penalización.</li>
      </ul>
      {mode === 'new' && active >= state.recommended_max && <p className="hint">Ya tenés {active} hábitos activos. Sumarte agrega uno más: fijate si hoy te da el espacio.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions"><button className="btn primary wide" disabled={busy || (mode === 'link' && !habitId)} onClick={save}>{busy ? 'Guardando…' : 'Confirmar participación'}</button></div>
    </Sheet>
  );
}

// ── bajarse o dejarla ───────────────────────────────────────────────────────

function LeaveSheet({ c, run, onBack, onDone }: { c: ChallengeView; run: Run; onBack: () => void; onDone: () => void }) {
  const api = useWellnessApi();
  const before = c.phase === 'upcoming';
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const created = Boolean(c.mine?.habit_created && c.mine.habit_id);
  const save = async () => {
    setErr(''); setBusy(true);
    try { await run(() => api.leave(c.id, created ? keep : true), before ? 'Te bajaste de la práctica' : 'Dejaste la práctica'); onDone(); }
    catch (e) { setErr((e as ApiError).message || 'No se pudo guardar. Probá de nuevo.'); setBusy(false); }
  };
  return (
    <Sheet title={before ? `Bajarte de ${c.name}` : `Dejar ${c.name}`} onClose={onBack}>
      <p style={{ margin: 0 }}>{before ? 'Todavía no empezó: te bajás y listo.' : 'Podés dejarla cuando quieras, sin penalización. Lo que registraste queda en tu historial.'}</p>
      {created ? (
        <div className="field full" style={{ marginTop: 16 }}>
          <span className="lab">¿Qué hacemos con el hábito «{c.habit_name}»?</span>
          <div className="wc-opts" role="radiogroup" aria-label="Qué hacer con el hábito">
            <button role="radio" aria-checked={keep} onClick={() => setKeep(true)}><b>Conservarlo</b><small>Sigue activo en tu Wellness, ya sin la práctica.</small></button>
            <button role="radio" aria-checked={!keep} onClick={() => setKeep(false)}><b>No conservarlo</b><small>{before ? 'Se quita de tu Wellness.' : 'Se archiva con su historial. Lo podés reactivar después.'}</small></button>
          </div>
        </div>
      ) : <p className="hint">Tu hábito ya existía antes de la práctica: queda como está.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="wstack">
        <button className="btn primary wide" disabled={busy} onClick={save}>{busy ? 'Guardando…' : before ? 'Bajarme' : 'Dejar la práctica'}</button>
        <button className="btn ghost wide" disabled={busy} onClick={onBack}>Seguir en la práctica</button>
      </div>
    </Sheet>
  );
}

// ── cierre ──────────────────────────────────────────────────────────────────

function ReflectSheet({ c, habit, self, run, onBack, onDone }: {
  c: ChallengeView; habit?: Habit; self: boolean; run: Run; onBack: () => void; onDone: (d: Decision) => void;
}) {
  const api = useWellnessApi();
  const [f, setF] = useState({ learned: '', benefit: '', difficulties: '' });
  const [decision, setDecision] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const linked = Boolean(habit && (habit.status === 'active' || habit.status === 'paused'));
  const save = async () => {
    const d = linked ? decision : 'finish';
    if (!d) { setErr('Elegí qué querés hacer con el hábito.'); return; }
    setErr(''); setBusy(true);
    try {
      await run(() => api.finalReflection(c.id, { learned: f.learned.trim() || null, benefit: f.benefit.trim() || null, difficulties: f.difficulties.trim() || null, decision: d }), 'Práctica cerrada');
      onDone(d);
    } catch (e) { setErr(`${(e as ApiError).message || 'No se pudo guardar.'} Lo que escribiste sigue acá.`); setBusy(false); }
  };
  const p = c.mine ? practiceText(c.mine.practice) : null;
  const q: Array<['learned' | 'benefit' | 'difficulties', string]> = [['learned', '¿Qué aprendiste?'], ['benefit', '¿Qué beneficio notaste?'], ['difficulties', '¿Qué dificultades aparecieron?']];
  return (
    <Sheet title={`Cerrar ${c.name}`} onClose={onBack}>
      <p style={{ margin: 0 }}>Terminaron los {daysText(c.days)}.{p ? ` Registraste ${p.big} ${p.sub}.` : ''} No hay respuestas correctas: dejá en blanco lo que quieras.</p>
      <div className="fields">
        {q.map(([k, label]) => (
          <div className="field full" key={k}>
            <label htmlFor={`wc-${k}`}>{label}</label>
            <textarea id={`wc-${k}`} rows={3} maxLength={1500} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </div>
        ))}
        {linked && (
          <div className="field full">
            <span className="lab">¿Querés incorporarlo a tu vida? «{habit!.name}»</span>
            <div className="wc-opts" role="radiogroup" aria-label="Qué hacer con el hábito">
              {(Object.keys(DECISION) as Decision[]).map((d) => (
                <button key={d} role="radio" aria-checked={decision === d} onClick={() => setDecision(d)}><b>{DECISION[d][0]}</b><small>{DECISION[d][1]}</small></button>
              ))}
            </div>
            <small>Terminar la práctica no significa que el hábito ya salga solo. Elegí lo que hoy te sirva.</small>
          </div>
        )}
      </div>
      {!self && <p className="hint wpriv">{Icon.lock} Lo que escribas es para vos: {c.guide} sólo ve que cerraste la práctica.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions"><button className="btn primary wide" disabled={busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar y cerrar'}</button></div>
    </Sheet>
  );
}
