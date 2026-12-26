import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import {
  Advances, CAP_LABEL, CapacityId, Completion, evalApi, EvalAdvance, firstName, longDate, Occurrence, ProcessPhase, Profile, RoutinePlan, Session,
  StudentCycle, studentApi, syncClock, TimerAction, timerState, todayIso, whenLabel, cap,
} from './data';
import { CapSheet, InstallButton, InstallSteps, MethodSheet, Welcome, welcomeDoneHere, welcomeSeen } from './Method';
import { useInstallMode } from './install';
import { ProgSection, StudentProgressV2 } from './Progreso';
import { HistoryList, RoutineBlocks } from './RoutineView';
import { RoutinePlayer } from './Sesion';
import { Clock, hourLabel, isDone, routineTitle, TodayHome } from './Today';
import { setPanel } from './theme';
import { BrandHeader, CapTag, Enter, Icon, Sheet, Skeleton, TabBar, TabDef, TopHeader, useDirection, useToast } from './ui';
import { Avatar, Community, PeopleProvider, PhotoPicker, usePeople, useUnread } from './social';
import { MyPlan } from './MyPlan';
import { RecordSheet } from './Record';
import { useWellness, WellnessProfileCard, WellnessTab } from './wellness/Student';

type Tab = 'hoy' | 'wellness' | 'progreso' | 'historial' | 'comunidad' | 'perfil';

/** Última sesión realizada (por el profe o terminada por el alumno). */
export function lastRealized(p: Profile): Session | undefined {
  return [...p.sessions].reverse().find((s) => s.status === 'done' || s.completions.some((c) => c.student_id === p.student.id && c.completed_at));
}

/** «miércoles 30 de diciembre» (sin año). */
const dayLabel = (iso: string): string => longDate(iso).replace(/ de \d{4}$/, '');

export function partnersOf(session: Session, selfId: string, names: Map<string, string>): string {
  return session.participant_ids.filter((id) => id !== selfId).map((id) => firstName(names.get(id) ?? '')).filter(Boolean).join(' y ');
}

export function NextCard({ next, you }: { next: Occurrence | undefined; you: boolean }) {
  if (!next) return null;
  return (
    <div className="next">
      <span className="ic" aria-hidden="true">{Icon.calendar}</span>
      <div>
        <span>{you ? 'Tu próxima sesión' : 'Próxima sesión'}</span>
        <b>{cap(whenLabel(next))}</b>
        {next.note && <span>{next.note}</span>}
      </div>
    </div>
  );
}

/** El reloj de la rutina en curso, dentro del encabezado: grande arriba y compacto al desplazarse. */
function TimerBar({ completion, prog, busy, onAct }: {
  completion: Completion | undefined; prog: { done: number; total: number } | null; busy: boolean; onAct: (a: TimerAction) => void;
}) {
  const paused = timerState(completion) === 'paused';
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    // Con margen entre un umbral y el otro, para que no parpadee al cambiar de tamaño.
    const on = () => setCompact((c) => (c ? window.scrollY > 12 : window.scrollY > 96));
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <div className={`tm${compact ? ' compact' : ''}${paused ? ' paused' : ''}`}>
      <div className="tm-row">
        <div>
          <span className="tm-k">{paused ? 'En pausa' : 'En entrenamiento'}</span>
          <b className="tm-clock" role="timer" aria-label="Tiempo de entrenamiento"><Clock completion={completion} /></b>
        </div>
        <button className="tm-btn" disabled={busy} onClick={() => onAct(paused ? 'resume' : 'pause')}>{paused ? 'Reanudar' : 'Pausar'}</button>
      </div>
      {prog && (
        <>
          <div className="tm-n">{prog.done} de {prog.total} series</div>
          <div className={`pbar${prog.done === prog.total && prog.total ? ' full' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.done} aria-label="Series hechas"><i style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%` }} /></div>
        </>
      )}
    </div>
  );
}

export default function StudentApp({ onLogout }: { onLogout: () => void }) {
  return <PeopleProvider><StudentHome onLogout={onLogout} /></PeopleProvider>;
}

function StudentHome({ onLogout }: { onLogout: () => void }) {
  const [unread, reloadUnread] = useUnread();
  const [well, setWell, wellError, reloadWell] = useWellness(true);
  const { reload: reloadPeople } = usePeople();
  const TABS: TabDef<Tab>[] = [
    { id: 'hoy', label: 'Hoy', icon: Icon.routine },
    { id: 'wellness', label: 'Wellness', icon: Icon.leaf, badge: well?.pending },
    { id: 'progreso', label: 'Progreso', icon: Icon.progress },
    { id: 'historial', label: 'Historial', icon: Icon.history },
    { id: 'comunidad', label: 'Comunidad', icon: Icon.chat, badge: unread },
    { id: 'perfil', label: 'Perfil', icon: Icon.user },
  ];
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('hoy');
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const [toast, showToast] = useToast();
  const [recording, setRecording] = useState<Session | null>(null);
  const [method, setMethod] = useState(false);
  const [capOpen, setCapOpen] = useState<CapacityId | null>(null);
  // La bienvenida: se decide cuando llega el perfil (lo guarda su cuenta, no el dispositivo).
  const [welcome, setWelcome] = useState<boolean | null>(null);
  // Hoy: la rutina se abre desde la tarjeta principal. Progreso: qué apartado está desplegado.
  const [routineId, setRoutineId] = useState<string | null>(null);
  const [section, setSection] = useState<ProgSection | null>(null);
  const [histOpen, setHistOpen] = useState<string | null>(null);
  // Cronómetro: qué sesión se está iniciando y si hay una acción del reloj en camino.
  const [starting, setStarting] = useState<string | null>(null);
  const [timerBusy, setTimerBusy] = useState(false);
  const [planView, setPlanView] = useState<{ plan: RoutinePlan; date: string } | null>(null);
  const [classView, setClassView] = useState<Occurrence | null>(null);
  // Lo que comparten Hoy y Progreso: avances (de lo mismo que Carga) y evaluaciones publicadas.
  const [advances, setAdvances] = useState<Advances | null>(null);
  const [cycles, setCycles] = useState<StudentCycle[] | null>(null);
  const [evalAdv, setEvalAdv] = useState<EvalAdvance[]>([]);
  const [version, setVersion] = useState(0);
  const dir = useDirection(TABS.findIndex((t) => t.id === tab));
  // Identidad nueva en todo el panel del alumno. La bienvenida conserva su aspecto: mientras está en pantalla, no se aplica.
  useEffect(() => { setPanel(welcome === true ? null : 'alumno'); }, [welcome]);
  useEffect(() => () => setPanel(null), []);
  const { byId } = usePeople();
  const coachName = useMemo(() => [...byId.values()].find((p) => p.coach)?.name ?? null, [byId]);

  const load = useCallback(() => {
    studentApi.me().then((p) => {
      syncClock(p.now);
      setProfile(p);
      setWelcome((w) => {
        if (w !== null) return w;
        const wl = p.welcome;
        if (!wl?.pending) return false;
        // Ya la terminó en este dispositivo y el aviso no llegó: se reintenta, sin volver a mostrarla.
        if (welcomeDoneHere(p.student.id)) { studentApi.welcomeDone().catch(() => undefined); return false; }
        // Quien ya usaba la app antes de las invitaciones la vio con la marca vieja del dispositivo.
        if (wl.legacy && welcomeSeen()) { studentApi.welcomeDone().catch(() => undefined); return false; }
        return true;
      });
    }).catch((e: Error) => setError(e.message));
    studentApi.advances().then(setAdvances).catch(() => undefined);
    evalApi.mine().then((r) => { setCycles(r.cycles); setEvalAdv(r.advances ?? []); }).catch(() => setCycles([]));
    setVersion((v) => v + 1);
  }, []);
  useEffect(load, [load]);
  const markSeen = useCallback((rid: string) => setProfile((p) => p && {
    ...p, reports: (p.reports ?? []).map((r) => (r.id === rid ? { ...r, seen_at: new Date().toISOString() } : r)),
  }), []);
  const onProgress = useCallback((done: number, total: number) => setProg({ done, total }), []);

  const go = (t: Tab) => {
    if (t === tab) {
      // Tocar «Hoy» con la rutina abierta vuelve al inicio.
      if (t === 'hoy' && routineId) { setRoutineId(null); setProg(null); }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else { setTab(t); window.scrollTo(0, 0); }
  };
  const closeRoutine = () => { setRoutineId(null); setProg(null); load(); window.scrollTo(0, 0); };
  /** Una acción del reloj: el servidor guarda inicio, pausas y fin, y acá queda el estado que devuelve. */
  const timerAct = useCallback(async (sessionId: string, action: TimerAction) => {
    const r = await studentApi.timer(sessionId, action);
    syncClock(r.now);
    setProfile((p) => p && {
      ...p, sessions: p.sessions.map((x) => (x.id === sessionId
        ? { ...x, completions: [...x.completions.filter((c) => c.student_id !== r.completion.student_id), r.completion] } : x)),
    });
    return r.completion;
  }, []);
  /** «Comenzar entrenamiento»: un solo inicio aunque se toque dos veces, y se abre la rutina. */
  const start = async (x: Session) => {
    if (starting) return;
    setStarting(x.id);
    try { await timerAct(x.id, 'start'); setRoutineId(x.id); window.scrollTo(0, 0); }
    catch (e) { showToast((e as Error).message || 'No se pudo empezar. Probá de nuevo.'); }
    finally { setStarting(null); }
  };
  const pauseResume = async (sessionId: string, action: TimerAction) => {
    if (timerBusy) return;
    setTimerBusy(true);
    try { await timerAct(sessionId, action); }
    catch { showToast('No se pudo. Revisá la conexión y probá de nuevo.'); }
    finally { setTimerBusy(false); }
  };

  const s = profile?.student;
  const routine = profile && routineId ? profile.sessions.find((x) => x.id === routineId) : undefined;
  const pending = tab === 'hoy' ? routine : undefined;
  const week = profile?.progress.stats.sessions ? profile.progress.stats.process_week : 0;
  const mine = pending && profile ? pending.completions.find((c) => c.student_id === profile.student.id) : undefined;
  const tstate = timerState(mine);
  // Otro entrenamiento abierto (reloj andando, en pausa o sin guardar): no se empieza uno nuevo a la vez.
  const otherActive = Boolean(pending && profile && profile.sessions.some((x) => x.id !== pending.id && x.status === 'planned'
    && x.completions.some((c) => c.student_id === profile.student.id && !c.completed_at && timerState(c) !== 'idle')));
  const training = Boolean(pending && !mine?.completed_at && (tstate === 'running' || tstate === 'paused'));
  const summary = Boolean(pending && !mine?.completed_at && tstate === 'stopped');
  // Historial: las fechas que vienen de una rutina programada están en el calendario de Hoy, no acá.
  const history = (profile?.sessions ?? []).filter((x) => !(x.plan_id && x.status === 'planned' && x.date > todayIso()
    && !x.completions.some((c) => c.student_id === profile!.student.id && (c.started_at || c.completed_at || c.checks.length))));
  const titles: Record<Tab, string> = {
    hoy: summary ? '¿Cómo te fue?' : pending ? routineTitle(pending) : 'Hoy',
    wellness: 'Wellness', progreso: 'Progreso', historial: 'Historial', comunidad: 'Comunidad', perfil: 'Perfil',
  };
  const sub = !profile ? null
    : tab === 'hoy'
      ? pending
        ? summary ? <span>{routineTitle(pending)}</span>
          : training ? null
          : <><span>{pending.date === todayIso() ? 'Hoy' : mine?.completed_at ? cap(dayLabel(pending.date)) : <>Indicada para el <b>{dayLabel(pending.date)}</b></>}</span>{mine?.completed_at ? (prog && <span><b>{prog.done}</b> de {prog.total} series</span>) : <span>Vista previa</span>}</>
        : null
      : tab === 'wellness' ? <span>Hábitos que puedas sostener</span>
      : tab === 'progreso' ? <span>{week ? `Semana ${week} de tu proceso` : 'Tu proceso, paso a paso'}</span>
      : tab === 'historial' ? <span>{history.length} {history.length === 1 ? 'sesión' : 'sesiones'}</span>
      : tab === 'comunidad' ? <span>Tu profe y el grupo</span>
      : <span>Tu proceso de entrenamiento</span>;
  const below = tab === 'hoy' && pending && training
    ? <TimerBar completion={mine} prog={prog} busy={timerBusy} onAct={(a) => pauseResume(pending.id, a)} />
    : tab === 'hoy' && pending && prog && mine?.completed_at
    ? <div className={`pbar${prog.done === prog.total && prog.total ? ' full' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.done} aria-label="Ejercicios hechos"><i style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%` }} /></div>
    : null;

  // Hoy (sin una rutina abierta) usa todo el ancho; el resto de las pestañas, una columna de lectura.
  const home = tab === 'hoy' && !pending;
  const avatar = s && <button className={`avatar${tab === 'perfil' ? ' on' : ''}`} onClick={() => go('perfil')} aria-label="Perfil"><Avatar id={s.id} name={s.name} size={40} single /></button>;

  return (
    <div className="bt au">
      <div className="bt-page">
        <div className={`wrap${home ? ' wide' : ''}`}>
          {pending
            ? <TopHeader title={titles[tab]} sub={sub} below={below} onBack={closeRoutine} right={avatar} />
            : <BrandHeader right={avatar} onHome={tab === 'hoy' ? undefined : () => go('hoy')} />}
          <main aria-live="polite">
            {!home && !pending && (
              <header className="au-head">
                {sub && <p className="au-kicker">{sub}</p>}
                <h1 className="au-title">{titles[tab]}</h1>
              </header>
            )}
            {error ? <p className="empty">No se pudo cargar tu información: {error}</p>
              : !profile ? <Skeleton />
              : (
                <Enter k={tab} dir={dir}>
                  {tab === 'hoy' && (pending
                    ? (
                      <RoutinePlayer key={pending.id} session={pending} studentId={profile.student.id} studentName={profile.student.name}
                        canStart={!otherActive} onTimer={(a) => timerAct(pending.id, a)}
                        onProgress={onProgress} onDone={closeRoutine} toast={showToast} />
                    )
                    : (
                      <TodayHome profile={profile} well={well} onWell={setWell} coachName={coachName} featured={advances?.featured ?? null} evalAdvances={evalAdv}
                        starting={starting} onStart={start} onPreviewPlan={(plan, date) => setPlanView({ plan, date })}
                        onOpenRoutine={(x) => { setRoutineId(x.id); window.scrollTo(0, 0); }} onRecord={setRecording}
                        onProgress={(sec) => { setSection(sec); go('progreso'); }} onWellness={() => go('wellness')} onClass={setClassView} toast={showToast} />
                    ))}
                  {tab === 'wellness' && <WellnessTab state={well} onState={setWell} error={wellError} reload={reloadWell} toast={showToast} />}
                  {tab === 'progreso' && (
                    <StudentProgressV2 profile={profile} cycles={cycles} evalAdvances={evalAdv} advances={advances} coachName={coachName}
                      open={section} onOpen={setSection} onToday={() => go('hoy')} onRecord={setRecording}
                      onHistory={(x) => { setHistOpen(x.id); go('historial'); }} onSeen={markSeen} version={version} />
                  )}
                  {tab === 'historial' && <HistoryList key={histOpen ?? 'h'} initialOpen={histOpen} sessions={history} viewer={firstName(profile.student.name)} studentId={profile.student.id}
                    onRecord={(x) => (isDone(profile, x) || x.status === 'done' ? setRecording(x) : showToast('Primero hacé la rutina y terminala.'))} />}
                  {tab === 'comunidad' && <Community isCoach={false} toast={showToast} onRead={reloadUnread} />}
                  {tab === 'perfil' && (
                    <ProfileTab profile={profile} onLogout={onLogout} onSaved={() => showToast('Contraseña actualizada')} toast={showToast}
                      onMethod={() => setMethod(true)} onCapacity={setCapOpen} wellness={<WellnessProfileCard state={well} onOpen={() => go('wellness')} />}
                      onData={() => { load(); reloadPeople(); showToast('Datos guardados'); }} />
                  )}
                </Enter>
              )}
          </main>
        </div>
      </div>
      {recording && profile && (
        <RecordSheet session={recording} studentId={profile.student.id} studentName={profile.student.name} mode="client" toast={showToast}
          onSaved={load} onClose={() => setRecording(null)} />
      )}
      {planView && profile && (
        <Sheet title={planView.plan.title?.trim() || 'Rutina'} onClose={() => setPlanView(null)}>
          <p className="hint" style={{ margin: 0 }}>Programada para el {longDate(planView.date)}{planView.plan.routine.est_min ? ` · ${planView.plan.routine.est_min} min estimados` : ''}. Cuando falten menos de dos semanas la vas a poder empezar, ese día o antes.</p>
          <RoutineBlocks routine={planView.plan.routine} viewer={firstName(profile.student.name)} defaultOpen={0} />
        </Sheet>
      )}
      {classView && profile && (
        <Sheet title="Tu clase" onClose={() => setClassView(null)}>
          <dl className="au-dl">
            <div><dt>Día</dt><dd>{cap(longDate(classView.date))}</dd></div>
            {hourLabel(classView.time) && <div><dt>Hora</dt><dd>{hourLabel(classView.time)}</dd></div>}
            {profile.modality && <div><dt>Modalidad</dt><dd>{{ presencial: 'Presencial', virtual_sinc: 'Virtual, en vivo', virtual_asinc: 'A tu ritmo' }[profile.modality]}</dd></div>}
            {classView.note && <div><dt>Nota de tu profe</dt><dd>{classView.note}</dd></div>}
          </dl>
          {profile.next_sessions.some((o) => o.date > classView.date) && (
            <>
              <p className="au-kicker">Las que siguen</p>
              <dl className="au-dl">
                {profile.next_sessions.filter((o) => o.date > classView.date).slice(0, 4).map((o) => (
                  <div key={`${o.date}${o.time ?? ''}`}><dt>{cap(longDate(o.date))}</dt><dd>{hourLabel(o.time) ?? ''}</dd></div>
                ))}
              </dl>
            </>
          )}
        </Sheet>
      )}
      {method && <MethodSheet onClose={() => setMethod(false)} onCapacity={setCapOpen} />}
      {capOpen && <CapSheet id={capOpen} onClose={() => setCapOpen(null)} />}
      {welcome && profile && (
        <Welcome name={profile.student.name} studentId={profile.student.id} greeting={profile.welcome?.greeting ?? 'n'} onDone={() => setWelcome(false)} />
      )}
      <TabBar tabs={TABS} current={tab} onChange={go} />
      {toast}
    </div>
  );
}

/** Hitos reales por cantidad de sesiones, cuando el profe no cargó etapas. */
function autoPhases(sessions: number, first: string | null): ProcessPhase[] {
  const marks = [10, 25, 50, 75, 100, 150, 200];
  const phases: ProcessPhase[] = [{ id: 'start', title: 'Arrancaste', description: first ? `El ${longDate(first)}.` : null, status: 'done' }];
  let next = false;
  for (const m of marks) {
    if (sessions >= m) phases.push({ id: `m${m}`, title: `${m} sesiones`, description: null, status: 'done' });
    else if (!next) {
      next = true;
      phases.push({ id: `m${m}`, title: `${m} sesiones`, description: `Te ${m - sessions === 1 ? 'falta 1' : `faltan ${m - sessions}`}.`, status: 'current' });
    }
  }
  return phases.slice(-5);
}

export function ProcessTimeline({ phases }: { phases: ProcessPhase[] }) {
  return (
    <ol className="tl">
      {phases.map((p, i) => (
        <li key={p.id} className={p.status}>
          <span className="dot" aria-hidden="true">{p.status === 'done' ? Icon.check : i + 1}</span>
          <div>
            <b>{p.title}</b>{p.status === 'current' && <span className="here">Estás acá</span>}
            {p.description && <p>{p.description}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Perfil: dejar Autonom en la pantalla de inicio (si todavía no está instalada). */
function InstallCard({ toast }: { toast: (m: string) => void }) {
  const mode = useInstallMode();
  if (mode === 'installed') return null;
  return (
    <section className="card" data-testid="instalar-tarjeta">
      <h2>Autonom en tu pantalla de inicio</h2>
      <div className="hint">Queda con su ícono, como cualquier app: la abrís con un toque.</div>
      <div className="wl-incard">
        <InstallButton mode={mode} onResult={(ok) => { if (ok) toast('Listo: Autonom quedó instalada'); }} />
        <InstallSteps mode={mode} />
      </div>
    </section>
  );
}

function ProfileTab({ profile, onLogout, onSaved, onData, toast, onMethod, onCapacity, wellness }: {
  profile: Profile; onLogout: () => void; onSaved: () => void; onData: () => void; toast: (m: string) => void;
  onMethod: () => void; onCapacity: (c: CapacityId) => void; wellness: ReactNode;
}) {
  const s = profile.student;
  const { stats, capacities } = profile.progress;
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [rep, setRep] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const phases = useMemo(
    () => (s.process?.length ? s.process : autoPhases(stats.sessions, stats.first_date)),
    [s.process, stats.sessions, stats.first_date],
  );
  const partner = profile.partners[0] ? firstName(profile.partners[0].name) : null;

  const save = async () => {
    setErr('');
    if (next.length < 6) { setErr('La contraseña nueva lleva al menos 6 caracteres.'); return; }
    if (next !== rep) { setErr('Las dos contraseñas nuevas no coinciden.'); return; }
    setBusy(true);
    try {
      await studentApi.changePassword(cur, next);
      setCur(''); setNext(''); setRep('');
      onSaved();
    } catch (e) {
      setErr((e as ApiError).message);
    } finally { setBusy(false); }
  };

  return (
    <>
      <section className="card">
        <div className="hero">
          <Avatar id={s.id} name={s.name} size={64} />
          <div style={{ minWidth: 0 }}>
            <h2>{s.name}</h2>
            <p>{[s.age ? `${s.age} años` : null, partner ? `entrena con ${partner}` : null].filter(Boolean).join(' · ') || 'Tu espacio de entrenamiento'}</p>
          </div>
        </div>
        {stats.sessions > 0 && (
          <div className="mhero" style={{ marginTop: 18 }}>
            <div className="wk">Semana {stats.process_week}<small>de tu proceso · {stats.sessions} sesiones</small></div>
            <div className="side">
              <b>{Icon.flame}{stats.streak_weeks}</b>
              <small>{stats.streak_weeks === 1 ? 'semana seguida' : 'semanas seguidas'}</small>
            </div>
          </div>
        )}
      </section>

      <MyPlan toast={toast} />

      {wellness}

      <InstallCard toast={toast} />

      {s.goal && (
        <section className="card">
          <div className="label">Tu objetivo</div>
          <p style={{ margin: '6px 0 0', fontSize: 16, fontWeight: 500 }}>{s.goal}</p>
        </section>
      )}

      <section className="card">
        <h2>Tu proceso</h2>
        <div className="hint">{s.process?.length ? 'Las etapas que armó tu profe para vos.' : 'Tus hitos de constancia.'}</div>
        <ProcessTimeline phases={phases} />
      </section>

      {capacities.length > 0 && (
        <section className="card">
          <h2>Tus capacidades</h2>
          <div className="hint">Tocá una para ver qué es y para qué la entrenamos.</div>
          <div style={{ marginTop: 8 }}>
            {capacities.map((c) => (
              <button key={c.id} className="rowlink" onClick={() => onCapacity(c.id)}>
                <CapTag id={c.id} label={CAP_LABEL[c.id]} lg />
                <span className="v">{c.sessions} {c.sessions === 1 ? 'sesión' : 'sesiones'}</span>
                {Icon.chev}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="card" style={{ paddingBlock: 6 }}>
        <button className="rowlink" onClick={onMethod}>
          <b>Cómo trabajamos</b><span className="v">Los principios del método</span>{Icon.chev}
        </button>
      </section>

      <MyData profile={profile} onSaved={onData} toast={toast} />

      <section className="card">
        <h2>Cuenta</h2>
        <div className="hint">Entrás con el usuario <b style={{ fontFamily: 'var(--f-data)' }}>{s.username}</b>.</div>
        <div className="fields">
          <div className="field full">
            <label htmlFor="pw-cur">Contraseña actual</label>
            <input id="pw-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pw-new">Nueva</label>
            <input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pw-rep">Repetila</label>
            <input id="pw-rep" type="password" autoComplete="new-password" value={rep} onChange={(e) => setRep(e.target.value)} />
          </div>
        </div>
        {err && <p className="err">{err}</p>}
        <div className="actions">
          <button className="btn primary" disabled={busy || !cur || !next} onClick={save}>{busy ? 'Guardando…' : 'Cambiar contraseña'}</button>
        </div>
      </section>
      <div className="actions" style={{ marginTop: 16 }}>
        <button className="btn wide" onClick={onLogout}>{Icon.logout} Cerrar sesión</button>
      </div>
    </>
  );
}

/** El alumno edita su foto y sus datos. */
function MyData({ profile, onSaved, toast }: { profile: Profile; onSaved: () => void; toast: (m: string) => void }) {
  const s = profile.student;
  const [name, setName] = useState(s.name);
  const [age, setAge] = useState(s.age ? String(s.age) : '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [about, setAbout] = useState(s.about ?? '');
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== s.name || age !== (s.age ? String(s.age) : '') || phone !== (profile.phone ?? '') || about !== (s.about ?? '');
  const save = async () => {
    setBusy(true);
    try {
      await studentApi.updateMe({ name: name.trim(), age: age ? Number(age) : null, phone: phone.trim() || null, about: about.trim() || null });
      onSaved();
    } catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <section className="card">
      <h2>Tus datos</h2>
      <div style={{ marginTop: 12 }}><PhotoPicker owner={s.id} name={s.name} toast={toast} /></div>
      <div className="fields">
        <div className="field full"><label htmlFor="me-name">Nombre</label><input id="me-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field"><label htmlFor="me-age">Edad</label><input id="me-age" type="number" inputMode="numeric" min={5} max={110} value={age} onChange={(e) => setAge(e.target.value)} /></div>
        <div className="field"><label htmlFor="me-tel">WhatsApp</label><input id="me-tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="5491112345678" /></div>
        <div className="field full">
          <label htmlFor="me-about">Algo que tu profe tenga que saber</label>
          <textarea id="me-about" rows={3} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Molestias, horarios, objetivos, lo que quieras contarle" />
          <small>Lo ve sólo tu profe.</small>
        </div>
      </div>
      {dirty && <div className="actions"><button className="btn primary wide" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Guardando…' : 'Guardar datos'}</button></div>}
    </section>
  );
}
