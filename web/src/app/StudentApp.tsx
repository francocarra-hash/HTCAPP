import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import {
  addDays, CAP_LABEL, CapacityId, firstName, longDate, Occurrence, ProcessPhase, Profile, relDays, Session, studentApi, todayIso,
  whenLabel, cap,
} from './data';
import { CapSheet, MethodSheet, PrincipleCard, Welcome, welcomeSeen } from './Method';
import { MyProcess } from './Evals';
import { ProgressView, WinCard } from './ProgressView';
import { StudentReports } from './Report';
import { HistoryList, RoutineBlocks, RoutinePlayer } from './RoutineView';
import { CapTag, Enter, Icon, Skeleton, TabBar, TabDef, TopHeader, useDirection, useToast } from './ui';
import { Avatar, Community, PeopleProvider, PhotoPicker, usePeople, useUnread } from './social';
import { MyPlan } from './MyPlan';
import { RecordSheet } from './Record';
import { useWellness, WellnessProfileCard, WellnessTab } from './wellness/Student';

type Tab = 'hoy' | 'wellness' | 'progreso' | 'historial' | 'comunidad' | 'perfil';

/** Rutina asignada que el alumno todavía no terminó (la más próxima o atrasada). */
export function pendingSession(p: Profile): Session | undefined {
  const mine = (s: Session) => s.completions.find((c) => c.student_id === p.student.id);
  const pending = p.sessions.filter((s) => s.status === 'planned' && !mine(s)?.completed_at);
  const today = todayIso();
  return pending.filter((s) => s.date <= today).pop() ?? pending.find((s) => s.date > today);
}

/** Última sesión realizada (por el profe o terminada por el alumno). */
export function lastRealized(p: Profile): Session | undefined {
  return [...p.sessions].reverse().find((s) => s.status === 'done' || s.completions.some((c) => c.student_id === p.student.id && c.completed_at));
}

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
  const [welcome, setWelcome] = useState(() => !welcomeSeen());
  const dir = useDirection(TABS.findIndex((t) => t.id === tab));

  const load = useCallback(() => {
    studentApi.me().then(setProfile).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  const markSeen = useCallback((rid: string) => setProfile((p) => p && {
    ...p, reports: (p.reports ?? []).map((r) => (r.id === rid ? { ...r, seen_at: new Date().toISOString() } : r)),
  }), []);
  const onProgress = useCallback((done: number, total: number) => setProg({ done, total }), []);

  const go = (t: Tab) => {
    if (t === tab) window.scrollTo({ top: 0, behavior: 'smooth' });
    else { setTab(t); window.scrollTo(0, 0); }
  };

  const s = profile?.student;
  const pending = profile ? pendingSession(profile) : undefined;
  const last = profile ? lastRealized(profile) : undefined;
  const titles: Record<Tab, string> = { hoy: pending ? 'Tu rutina' : 'Hoy', wellness: 'Wellness', progreso: 'Progreso', historial: 'Historial', comunidad: 'Comunidad', perfil: 'Perfil' };
  const sub = !profile ? null
    : tab === 'hoy'
      ? pending
        ? <><span>Para el <b>{longDate(pending.date)}</b></span>{prog && <span><b>{prog.done}</b> de {prog.total}</span>}</>
        : <span>Hola, {firstName(profile.student.name)}</span>
      : tab === 'wellness' ? <span>Hábitos que puedas sostener</span>
      : tab === 'progreso' ? <span>Tus marcas y tu constancia</span>
      : tab === 'historial' ? <span>{profile.sessions.length} sesiones</span>
      : tab === 'comunidad' ? <span>Tu profe y el grupo</span>
      : <span>Tu proceso de entrenamiento</span>;
  const below = tab === 'hoy' && pending && prog
    ? <div className={`pbar${prog.done === prog.total && prog.total ? ' full' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.done} aria-label="Ejercicios hechos"><i style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%` }} /></div>
    : null;

  return (
    <div className="bt">
      <div className="bt-page">
        <div className="wrap">
          <TopHeader title={titles[tab]} sub={sub} below={below}
            right={s && <button className={`avatar${tab === 'perfil' ? ' on' : ''}`} onClick={() => go('perfil')} aria-label="Perfil"><Avatar id={s.id} name={s.name} size={40} /></button>} />
          <main aria-live="polite">
            {error ? <p className="empty">No se pudo cargar tu información: {error}</p>
              : !profile ? <Skeleton />
              : (
                <Enter k={tab} dir={dir}>
                  {tab === 'hoy' && (profile.reports ?? []).some((r) => !r.seen_at) && (
                    <StudentReports reports={(profile.reports ?? []).filter((r) => !r.seen_at).slice(0, 1)} onSeen={markSeen} />
                  )}
                  {tab === 'hoy' && (pending
                    ? (
                      <RoutinePlayer key={pending.id} session={pending} studentId={profile.student.id} studentName={profile.student.name}
                        onProgress={onProgress} onDone={() => { setProg(null); load(); }} toast={showToast} />
                    )
                    : <TodayIdle profile={profile} last={last} onMethod={() => setMethod(true)} />)}
                  {tab === 'wellness' && <WellnessTab state={well} onState={setWell} error={wellError} reload={reloadWell} toast={showToast} />}
                  {tab === 'progreso' && (
                    <>
                      <MyProcess />
                      <StudentReports reports={profile.reports ?? []} onSeen={markSeen} />
                      <ProgressView progress={profile.progress} you quality={profile.quality} />
                    </>
                  )}
                  {tab === 'historial' && <HistoryList sessions={profile.sessions} viewer={firstName(profile.student.name)} studentId={profile.student.id}
                    onRecord={(x) => (x.status === 'done' || x.completions.some((c) => c.student_id === profile.student.id && c.completed_at) ? setRecording(x) : showToast('Primero hacé la rutina y terminala.'))} />}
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
          onClose={() => setRecording(null)} />
      )}
      {method && <MethodSheet onClose={() => setMethod(false)} onCapacity={setCapOpen} />}
      {capOpen && <CapSheet id={capOpen} onClose={() => setCapOpen(null)} />}
      {welcome && profile && <Welcome name={profile.student.name} onDone={() => setWelcome(false)} />}
      <TabBar tabs={TABS} current={tab} onChange={go} />
      {toast}
    </div>
  );
}

const DAY_LETTER = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

/** La semana en curso: los días que entrenó y los que tiene agendados. */
function WeekStrip({ profile }: { profile: Profile }) {
  const today = todayIso();
  const dow = (new Date(`${today}T12:00:00`).getDay() + 6) % 7;
  const monday = addDays(today, -dow);
  const me = profile.student.id;
  const trained = new Set(profile.sessions
    .filter((x) => x.status === 'done' || x.completions.some((c) => c.student_id === me && c.completed_at))
    .map((x) => x.date));
  const planned = new Set([
    ...profile.next_sessions.map((o) => o.date),
    ...profile.sessions.filter((x) => x.status === 'planned').map((x) => x.date),
  ]);
  const days = DAY_LETTER.map((letter, i) => {
    const date = addDays(monday, i);
    const state = trained.has(date) ? 'done' : planned.has(date) && date >= today ? 'plan' : '';
    return { letter, date, state, today: date === today };
  });
  const nDone = days.filter((d) => d.state === 'done').length;
  const nPlan = days.filter((d) => d.state === 'plan').length;
  const summary = [
    nDone ? `${nDone} ${nDone === 1 ? 'sesión hecha' : 'sesiones hechas'}` : null,
    nPlan ? `${nPlan} ${nPlan === 1 ? 'agendada' : 'agendadas'}` : null,
  ].filter(Boolean).join(' · ') || 'Todavía sin sesiones esta semana';
  return (
    <>
      <div className="week" role="img" aria-label={`Tu semana: ${summary}`}>
        {days.map((d) => (
          <div key={d.date} className={`${d.state}${d.today ? ' today' : ''}`}>
            <span>{d.letter}</span>
            <i>{d.state === 'done' ? Icon.check : Number(d.date.slice(8))}</i>
          </div>
        ))}
      </div>
      <div className="week-l"><span>{summary}</span></div>
    </>
  );
}

function TodayIdle({ profile, last, onMethod }: { profile: Profile; last: Session | undefined; onMethod: () => void }) {
  const names = new Map(profile.partners.map((p) => [p.id, p.name]));
  const partner = last ? partnersOf(last, profile.student.id, names) : '';
  const own = last?.completions.find((c) => c.student_id === profile.student.id);
  const { stats } = profile.progress;
  return (
    <>
      {stats.sessions > 0 && (
        <div className="wkhead">
          <div className="wk">Semana {stats.process_week}<small>de tu proceso · {stats.sessions} {stats.sessions === 1 ? 'sesión' : 'sesiones'}</small></div>
          {stats.streak_weeks > 0 && (
            <div className="side">
              <b>{Icon.flame}{stats.streak_weeks}</b>
              <small>{stats.streak_weeks === 1 ? 'semana seguida' : 'semanas seguidas'}</small>
            </div>
          )}
        </div>
      )}
      <WeekStrip profile={profile} />
      <NextCard next={profile.next_sessions[0]} you />
      <p className="hint" style={{ margin: '12px 2px 0' }}>Estás al día. Cuando tu profe te asigne la próxima rutina, aparece acá.</p>
      <PrincipleCard onOpen={onMethod} />
      {last && (
        <>
          <div className="card-h" style={{ marginTop: 22 }}>
            <h2>Tu última sesión</h2>
            <span className="mini">{relDays(last.date)}</span>
          </div>
          <p className="hint" style={{ marginTop: 2 }}>
            {cap(longDate(last.date))}{partner ? ` · con ${partner}` : ''}{own?.completed_at ? ' · terminada' : ''}
          </p>
          <RoutineBlocks routine={last.routine} viewer={firstName(profile.student.name)} defaultOpen={null} />
        </>
      )}
    </>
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

function ProfileTab({ profile, onLogout, onSaved, onData, toast, onMethod, onCapacity, wellness }: {
  profile: Profile; onLogout: () => void; onSaved: () => void; onData: () => void; toast: (m: string) => void;
  onMethod: () => void; onCapacity: (c: CapacityId) => void; wellness: ReactNode;
}) {
  const s = profile.student;
  const { stats, highlights, capacities } = profile.progress;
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
  const improvedTotal = capacities.reduce((a, c) => a + c.improved, 0);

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
        <NextCard next={profile.next_sessions[0]} you />
      </section>

      <MyPlan toast={toast} />

      {wellness}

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

      {highlights.length > 0 && (
        <section className="card">
          <h2>Tus mejores avances</h2>
          <div className="hint">{improvedTotal} ejercicios mejoraron desde que empezaste.</div>
          <div className="wins">{highlights.slice(0, 3).map((h, i) => <WinCard key={h.key} h={h} i={i} />)}</div>
        </section>
      )}

      {capacities.length > 0 && (
        <section className="card">
          <h2>Tus capacidades</h2>
          <div className="hint">Tocá una para ver qué es y para qué la entrenamos.</div>
          <div style={{ marginTop: 8 }}>
            {capacities.map((c) => (
              <button key={c.id} className="rowlink" onClick={() => onCapacity(c.id)}>
                <CapTag id={c.id} label={CAP_LABEL[c.id]} lg />
                <span className="v">{c.improved ? `${c.improved} ${c.improved === 1 ? 'mejoró' : 'mejoraron'}` : `${c.sessions} sesiones`}</span>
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
