import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import LegacyV2 from '../LegacyV2';
import V3App from '../v3/V3App';
import { api as v3api, DOMAIN_ES } from '../v3/shared';
import { AssessmentSummary } from '../v3/types';
import {
  ActivityItem, coachApi, Completion, daysSince, FinanceData, Mark, socialApi, firstName, initials, localDateOf, longDate, ProcessPhase, Profile, relDays, Session,
  SEX_LABEL, Sex, shortDate, Student, StudentListItem, timeAgo, todayIso, uid, whenLabel, cap,
  DAY2, DAY_LONG_MON, dayNames, perWeek, RoutinePlan,
  addDays, ACCESS_LABEL, AccessState, AccessView, Greeting, InviteResult, WELCOME_WORD,
} from './data';
import { AgendaEditor } from './Agenda';
import { AttendanceLog, AttendanceRegister, FinanzasView, HoyView, StudentPayments } from './Finance';
import { makeFin } from './billing';
import { ReportsPanel } from './Report';
import { Avatar, Community, PeopleProvider, PhotoPicker, usePeople, useUnread } from './social';
import { ExerciseLibrary, useLibrary } from './ExerciseLibrary';
import { PlanSession } from './Plan';
import { CoachProgress } from './Monitoring';
import { EvalsHome, EvalSummaryCard } from './Evals';
import { BackupSheet } from './Backup';
import { RecordSheet } from './Record';
import { HistoryList, RoutineBlocks } from './RoutineView';
import { DoneList, DoneSheet, FeedbackBox } from './Done';
import { lastRealized, NextCard, ProcessTimeline } from './StudentApp';
import { DateInput, Enter, Icon, Seg, Sheet, Skeleton, TabBar, TabDef, TopHeader, useDirection, useToast } from './ui';
import { useWellnessPending, WellnessCoach, WellnessCoachCard } from './wellness/Coach';
import { forceTheme } from './theme';
import { ask } from './dialog';

type Tab = 'hoy' | 'alumnos' | 'planificar' | 'finanzas' | 'asistencia' | 'mas' | 'ejercicios' | 'evaluaciones' | 'evaluaciones_v3' | 'comunidad' | 'wellness';
type BarTab = 'hoy' | 'alumnos' | 'planificar' | 'comunidad' | 'mas';
/** Pantallas que se abren desde "Más" (no tienen pestaña propia abajo). */
const IN_MAS: Tab[] = ['ejercicios', 'evaluaciones', 'evaluaciones_v3', 'finanzas', 'asistencia', 'wellness'];
type DetailTab = 'rutina' | 'progreso' | 'historial' | 'informes' | 'agenda' | 'pagos' | 'datos';
const DETAIL_ORDER: DetailTab[] = ['rutina', 'progreso', 'historial', 'informes', 'agenda', 'pagos', 'datos'];

const TABS: TabDef<BarTab>[] = [
  { id: 'hoy', label: 'Hoy', icon: Icon.calendar },
  { id: 'alumnos', label: 'Alumnos', icon: Icon.users },
  { id: 'planificar', label: 'Planificar', icon: Icon.add },
  { id: 'mas', label: 'Más', icon: Icon.menu },
];
const barTab = (t: Tab): BarTab => (IN_MAS.includes(t) ? 'mas' : t as BarTab);

interface EvalCtx { key: number; studentId?: string; prefill?: { key: number; name: string; age: number | null; sex: Sex | null }; openId?: { key: number; id: string } }
interface PlanCtx { key: number; ids: string[]; editing: Session | null; back?: string }

const FEEL_LABEL = ['', 'muy duro', 'duro', 'bien', 'muy bien', 'genial'];

export default function CoachApp(props: { onLogout: () => void; authEnabled: boolean }) {
  return <PeopleProvider><CoachHome {...props} /></PeopleProvider>;
}

function CoachHome({ onLogout, authEnabled }: { onLogout: () => void; authEnabled: boolean }) {
  const [unread, reloadUnread] = useUnread();
  const { byId, reload: reloadPeople } = usePeople();
  const [tab, setTab] = useState<Tab>('hoy');
  const [wellPending, reloadWell] = useWellnessPending();
  const [wellStudent, setWellStudent] = useState<{ key: number; id: string | null }>({ key: 0, id: null });
  // Las pantallas del modelo anterior de evaluación sólo están diseñadas en claro.
  useEffect(() => {
    forceTheme(tab === 'evaluaciones_v3' ? 'light' : null);
    return () => forceTheme(null);
  }, [tab]);
  const [detailTab, setDetailTab] = useState<{ key: number; tab: DetailTab }>({ key: 0, tab: 'rutina' });
  const [finData, setFinData] = useState<FinanceData | null>(null);
  const fin = useMemo(() => (finData ? makeFin(finData) : null), [finData]);
  // Avisos de fin de ciclo (le queda una clase): se marcan vistos al abrir la campana.
  const avisos = useMemo(() => {
    if (!fin) return [];
    // El alumno avisó desde la app que pagó: queda a confirmar hasta que se registra el pago.
    const pagos = fin.students.flatMap((s) => {
      const b = fin.billing(s);
      const last = fin.pagosDe(s.id).map((p) => p.created_at).sort().pop() ?? '';
      return b.pago_avisado && b.pago_avisado > last
        ? [{ s, key: `${s.id}:aviso:${b.pago_avisado}`, t: `${firstName(s.name)} avisó que pagó el ${shortDate(b.pago_avisado.slice(0, 10))}. Confirmalo y registrá el pago.` }]
        : [];
    });
    return [...pagos, ...fin.avisosCiclo()];
  }, [fin]);
  const [vistos, setVistos] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('htc-avisos-vistos') ?? '[]') as string[]); } catch { return new Set(); }
  });
  const avisosNuevos = avisos.filter((a) => !vistos.has(a.key)).length;
  const verAvisos = () => {
    const next = new Set([...vistos, ...avisos.map((a) => a.key)]);
    setVistos(next);
    try { localStorage.setItem('htc-avisos-vistos', JSON.stringify([...next].slice(-300))); } catch { /* sin almacenamiento */ }
  };
  const [students, setStudents] = useState<StudentListItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // Vista de Alumnos: «Vigentes» cada vez que se entra desde el menú; lo que el profe elija se respeta mientras recorre.
  const [listFilter, setListFilter] = useState<ListFilter>('vigentes');
  const [plan, setPlan] = useState<PlanCtx>({ key: 0, ids: [], editing: null });
  const [writing, setWriting] = useState(false);
  const [backup, setBackup] = useState(false);
  const [evalCtx, setEvalCtx] = useState<EvalCtx | null>(null);
  const [evalStudent, setEvalStudent] = useState<{ key: number; id: string | null }>({ key: 0, id: null });
  const [legacy, setLegacy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [activity, setActivity] = useState<{ items: ActivityItem[]; unseen: number } | null>(null);
  const [showActivity, setShowActivity] = useState(false);
  // «Lo que hizo»: se abre desde un aviso (campana o Inicio).
  const [doneOpen, setDoneOpen] = useState<{ sessionId: string; studentId: string } | null>(null);
  const [library, reloadLibrary] = useLibrary();
  const [toast, showToast] = useToast();

  const loadFin = useCallback(() => { coachApi.finance().then(setFinData).catch(() => undefined); }, []);
  const refresh = useCallback(() => {
    coachApi.students().then((r) => { setStudents(r.students); setListError(null); }).catch((e: Error) => setListError(e.message));
    loadFin();
    reloadPeople();
  }, [loadFin, reloadPeople]);
  useEffect(refresh, [refresh]);

  // Asistencia: se marca al instante y se guarda de fondo.
  const onAttendance = useCallback((ids: string[], day: string, mark: Mark | null) => {
    setFinData((d) => d && {
      ...d,
      attendance: [
        ...d.attendance.filter((a) => !(a.day === day && ids.includes(a.student_id))),
        ...(mark ? ids.map((student_id) => ({ student_id, day, mark })) : []),
      ],
    });
    coachApi.setAttendance(ids, day, mark).then((r) => {
      // Presente un día sin sesión cargada: la app la guardó sola. Se avisa y se actualiza todo.
      const c = r.sessions?.created ?? [];
      const n = new Set(c.map((x) => x.session_id)).size;
      if (c.length) {
        const one = n === 1 ? c[0]! : null;
        showToast(one
          ? one.kind === 'asignada' ? 'Presente · la rutina asignada quedó como hecha'
            : one.kind === 'copia' ? `Presente · se guardó la sesión (igual a la del ${shortDate(one.from_date!)}). Si cambió algo, editala en Historial`
              : 'Presente · se guardó la sesión vacía: cargale la rutina en Historial'
          : `Presentes · se guardaron ${n} sesiones. Si cambió algo, editalas en Historial`);
      }
      if (c.length || r.sessions?.removed) { loadFin(); refresh(); }
    }).catch(() => { showToast('No se pudo guardar la asistencia'); loadFin(); });
  }, [loadFin, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // Actividad de los alumnos (sesiones terminadas): se consulta cada minuto y al volver a la app.
  const loadActivity = useCallback(() => { coachApi.activity().then(setActivity).catch(() => undefined); }, []);
  useEffect(() => {
    loadActivity();
    const t = window.setInterval(loadActivity, 60_000);
    window.addEventListener('focus', loadActivity);
    return () => { window.clearInterval(t); window.removeEventListener('focus', loadActivity); };
  }, [loadActivity]);

  const go = (t: Tab) => {
    if (t === 'mas' && IN_MAS.includes(tab)) { setTab('mas'); return; }
    if (t === tab) {
      if (t === 'alumnos' && selected) { setSelected(null); setListFilter('vigentes'); }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (t === 'alumnos') { setSelected(null); setListFilter('vigentes'); }
    if (t === 'planificar' && !plan.editing && !plan.ids.length && selected) setPlan({ key: Date.now(), ids: [selected], editing: null });
    setTab(t);
    window.scrollTo(0, 0);
  };
  const openStudent = (id: string, dt: DetailTab = 'rutina') => {
    setSelected(id); setDetailTab({ key: Date.now(), tab: dt }); setTab('alumnos'); window.scrollTo(0, 0);
  };
  const startPlan = (ids: string[], editing: Session | null = null) => {
    setPlan({ key: Date.now(), ids, editing, back: selected ?? undefined });
    setTab('planificar');
    window.scrollTo(0, 0);
  };

  const tabs: TabDef<BarTab>[] = [
    ...TABS.slice(0, 3),
    { id: 'comunidad', label: 'Comunidad', icon: Icon.chat, badge: unread },
    { ...TABS[3]!, badge: wellPending },
  ];

  const right = (
    <>
      <button className={`avatar bell${(activity?.unseen ?? 0) + avisosNuevos > 0 ? ' has' : ''}`} onClick={() => setShowActivity(true)}
        aria-label={`Avisos${(activity?.unseen ?? 0) + avisosNuevos ? `: ${(activity?.unseen ?? 0) + avisosNuevos} sin ver` : ''}`}>
        {Icon.bell}
        {(activity?.unseen ?? 0) + avisosNuevos > 0 && <span className="count">{(activity?.unseen ?? 0) + avisosNuevos}</span>}
      </button>
      <button className={`avatar${menu ? ' on' : ''}`} onClick={() => setMenu(true)} aria-label="Cuenta del profe">
        <Avatar id="coach" name={byId.get('coach')?.name ?? 'Profe'} size={40} />
      </button>
    </>
  );

  const onAssessed = async (assessmentId: string) => {
    if (!evalCtx?.studentId) return;
    try {
      await coachApi.linkAssessment(evalCtx.studentId, assessmentId);
      const s = students?.find((x) => x.id === evalCtx.studentId);
      showToast(`Evaluación guardada en el perfil de ${s ? firstName(s.name) : 'el alumno'}`);
    } catch {
      showToast('La evaluación se guardó, pero no se pudo vincular al alumno');
    }
  };

  return (
    <>
      {tab !== 'evaluaciones_v3' ? (
        <div className={`bt${writing && tab === 'planificar' ? ' writing' : ''}`}>
          <div className="bt-page">
            <div className={`wrap${tab === 'planificar' ? ' wide' : ''}`}>
              {tab === 'hoy' && (
                <HoyView fin={fin} right={right} onOpen={openStudent} onAttendance={onAttendance} reload={loadFin} toast={showToast}
                  top={<NewsCard items={(activity?.items ?? []).filter((a) => !a.seen)} onAll={() => setShowActivity(true)}
                    onOpen={(a) => setDoneOpen({ sessionId: a.session_id, studentId: a.student_id })} />} />
              )}
              {tab === 'finanzas' && <FinanzasView fin={fin} right={right} onOpen={openStudent} reload={loadFin} toast={showToast} onBack={() => setTab('mas')} />}
              {tab === 'asistencia' && <AttendanceRegister fin={fin} right={right} onOpen={openStudent} onBack={() => setTab('mas')} />}
              {tab === 'wellness' && (
                <WellnessCoach key={wellStudent.key} initial={wellStudent.id} right={right} toast={showToast} onChanged={reloadWell} onBack={() => setTab('mas')} />
              )}
              {tab === 'comunidad' && (
                <>
                  <TopHeader title="Comunidad" right={right} />
                  <Community isCoach toast={showToast} onRead={reloadUnread} />
                </>
              )}
              {tab === 'mas' && (
                <>
                  <TopHeader title="Más" right={right} />
                  <Enter>
                    <button className="menuopt" onClick={() => go('finanzas')}>
                      <span className="ic">{Icon.money}</span><span><b>Finanzas</b><small>Pagos para cobrar, cobrado por mes y reportes</small></span>
                    </button>
                    <button className="menuopt" onClick={() => { setWellStudent({ key: Date.now(), id: null }); go('wellness'); }}>
                      <span className="ic">{Icon.leaf}</span>
                      <span><b>Wellness</b><small>{wellPending ? `${wellPending === 1 ? '1 reflexión espera' : `${wellPending} reflexiones esperan`} tu devolución` : 'Hábitos, reflexiones semanales y devoluciones'}</small></span>
                    </button>
                    <button className="menuopt" onClick={() => go('asistencia')}>
                      <span className="ic">{Icon.calendar}</span><span><b>Asistencia</b><small>Registro de presentes y ausencias, por mes y por alumno</small></span>
                    </button>
                    <button className="menuopt" onClick={() => setBackup(true)}>
                      <span className="ic">{Icon.copy}</span><span><b>Copia de seguridad</b><small>Descargá todo lo cargado para tenerlo guardado</small></span>
                    </button>
                    <button className="menuopt" onClick={() => setMenu(true)}>
                      <span className="ic">{Icon.user}</span><span><b>Mi perfil</b><small>Tu nombre y tu foto, como te ven los alumnos</small></span>
                    </button>
                    <button className="menuopt" onClick={() => go('ejercicios')}>
                      <span className="ic">{Icon.book}</span><span><b>Ejercicios</b><small>Biblioteca con la capacidad de cada ejercicio</small></span>
                    </button>
                    <button className="menuopt" onClick={() => { setEvalStudent({ key: Date.now(), id: null }); setTab('evaluaciones'); window.scrollTo(0, 0); }}>
                      <span className="ic">{Icon.eval}</span><span><b>Evaluaciones</b><small>Cada alumno, su evaluación: objetivo, pruebas y decisión</small></span>
                    </button>
                    {authEnabled && (
                      <button className="menuopt" onClick={onLogout}>
                        <span className="ic">{Icon.logout}</span><span><b>Cerrar sesión</b><small>Salir de la cuenta del profe</small></span>
                      </button>
                    )}
                  </Enter>
                  {backup && <BackupSheet onClose={() => setBackup(false)} toast={showToast} />}
                </>
              )}
              {tab === 'alumnos' && (selected
                ? (
                  <StudentDetail
                    key={`${selected}-${detailTab.key}`}
                    id={selected}
                    initialTab={detailTab.tab}
                    fin={fin}
                    reloadFin={loadFin}
                    all={students ?? []}
                    right={right}
                    toast={showToast}
                    onBack={() => { setSelected(null); refresh(); window.scrollTo(0, 0); }}
                    onDeleted={() => { setSelected(null); refresh(); showToast('Alumno eliminado'); }}
                    onChanged={() => { refresh(); loadActivity(); }}
                    onPlan={startPlan}
                    onWellness={(sid) => { setWellStudent({ key: Date.now(), id: sid }); setTab('wellness'); window.scrollTo(0, 0); }}
                    onEvaluate={(s) => { setEvalStudent({ key: Date.now(), id: s.id }); setTab('evaluaciones'); window.scrollTo(0, 0); }}
                    onOpenAssessment={(sid, aid) => {
                      setEvalCtx({ key: Date.now(), studentId: sid, openId: { key: Date.now(), id: aid } });
                      setLegacy(false);
                      setTab('evaluaciones_v3');
                    }}
                  />
                )
                : <StudentList students={students} fin={fin} error={listError} right={right} onOpen={openStudent} filter={listFilter} setFilter={setListFilter}
                    onCreated={(id) => { refresh(); openStudent(id); }} toast={showToast} />
              )}
              {tab === 'planificar' && (
                <PlanSession
                  key={plan.key}
                  students={students ?? []}
                  initialIds={plan.ids}
                  editing={plan.editing}
                  avatar={right}
                  library={library}
                  toast={showToast}
                  onCancel={plan.back ? () => openStudent(plan.back!) : undefined}
                  onExit={() => { setPlan({ key: Date.now(), ids: [], editing: null }); setTab('hoy'); window.scrollTo(0, 0); }}
                  onWriting={setWriting}
                  onSaved={(ids, msg) => {
                    refresh();
                    reloadLibrary();
                    showToast(msg);
                    setPlan({ key: Date.now(), ids: [], editing: null });
                    if (ids.length >= 1) openStudent(ids[0]!);
                  }}
                />
              )}
              {tab === 'ejercicios' && <ExerciseLibrary avatar={right} toast={(m) => { showToast(m); reloadLibrary(); }} />}
              {tab === 'evaluaciones' && (
                <EvalsHome key={evalStudent.key} avatar={right} toast={showToast} preselect={evalStudent.id}
                  onLegacy={() => { setEvalCtx(null); setLegacy(false); setTab('evaluaciones_v3'); window.scrollTo(0, 0); }} />
              )}
            </div>
          </div>
          <TabBar tabs={tabs} current={barTab(tab)} onChange={go} />
          {toast}
        </div>
      ) : (
        <>
          <div className="bt bt-page" style={{ position: 'sticky', top: 0, zIndex: 6, paddingBottom: 0, background: 'var(--bg)' }}>
            <div className="wrap" style={{ maxWidth: 1152 }}>
              <TopHeader
                title={legacy ? 'Modelo v2' : 'Modelo anterior'}
                onBack={() => { setTab('evaluaciones'); window.scrollTo(0, 0); }}
                sub={
                  <>
                    <span>{legacy ? 'Histórico, sólo consulta' : 'Autonom OS v3.0 · detalle técnico, ya no es el recorrido principal'}</span>
                    <button className="btn ghost" style={{ minHeight: 24, padding: 0, fontSize: 13 }} onClick={() => setLegacy(!legacy)}>
                      {legacy ? 'Volver a OS v3.0' : 'Ver modelo v2 (histórico)'}
                    </button>
                  </>
                }
                right={right}
                noTheme
              />
            </div>
          </div>
          <div className="mx-auto max-w-6xl px-4 pb-28 pt-2 sm:px-6">
            {legacy ? <LegacyV2 /> : (
              <V3App key={evalCtx?.key ?? 0} embedded prefill={evalCtx?.prefill} openId={evalCtx?.openId} onAssessed={onAssessed} />
            )}
          </div>
          <div className="bt">
            <TabBar tabs={tabs} current={barTab(tab)} onChange={go} />
            {toast}
          </div>
        </>
      )}
      {menu && (
        <Sheet title="Mi perfil" onClose={() => setMenu(false)}>
          <CoachProfile toast={showToast} />
          <p className="hint" style={{ margin: 0 }}>
            {authEnabled ? 'Estás adentro como profe: ves y editás todos los perfiles.' : 'Modo local sin contraseña (sólo desarrollo).'}
          </p>
          {authEnabled && (
            <button className="btn wide" onClick={() => { setMenu(false); onLogout(); }}>{Icon.logout} Cerrar sesión</button>
          )}
        </Sheet>
      )}
      {showActivity && (
        <ActivitySheet data={activity} avisos={avisos} vistos={vistos} onAvisos={verAvisos} onClose={() => setShowActivity(false)}
          onSeen={() => { coachApi.activitySeen().then(loadActivity).catch(() => undefined); }}
          onDone={(a) => { setShowActivity(false); setDoneOpen({ sessionId: a.session_id, studentId: a.student_id }); }}
          onOpen={(id, t) => { setShowActivity(false); openStudent(id, t); }} />
      )}
      {doneOpen && (
        <DoneSheet sessionId={doneOpen.sessionId} studentId={doneOpen.studentId} toast={showToast} onSeen={loadActivity}
          onClose={() => { setDoneOpen(null); loadActivity(); }}
          onOpenStudent={(id) => { setDoneOpen(null); openStudent(id); }} />
      )}
    </>
  );
}

// ── actividad ───────────────────────────────────────────────────────────────

function ActivitySheet({ data, avisos, vistos, onAvisos, onClose, onSeen, onOpen, onDone }: {
  data: { items: ActivityItem[]; unseen: number } | null; onClose: () => void; onSeen: () => void; onOpen: (studentId: string, tab?: DetailTab) => void;
  onDone: (a: ActivityItem) => void;
  avisos: Array<{ s: { id: string; name: string }; key: string; t: string }>; vistos: Set<string>; onAvisos: () => void;
}) {
  const [nuevos] = useState(() => new Set(avisos.filter((a) => !vistos.has(a.key)).map((a) => a.key)));
  useEffect(() => { onAvisos(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Sheet title="Avisos" onClose={onClose}>
      {avisos.length > 0 && (
        <div className="card" style={{ marginTop: 0 }}>
          <div className="label">Pagos</div>
          {avisos.map((a) => (
            <div key={a.key} className="act">
              <div className="act-h"><b>{nuevos.has(a.key) && <span className="new" aria-label="nuevo" />}{a.s.name}</b></div>
              <div className="hint" style={{ margin: 0 }}>{a.t}</div>
              <div><button className="btn ghost sm" style={{ paddingLeft: 0 }} onClick={() => onOpen(a.s.id, 'pagos')}>Ver pagos</button></div>
            </div>
          ))}
        </div>
      )}
      <p className="hint" style={{ margin: 0 }}>Rutinas que completaron tus alumnos. Quedan como nuevas hasta que mirás lo que hicieron.</p>
      {!data ? <Skeleton /> : !data.items.length ? <p className="empty">Todavía nadie completó una rutina asignada.</p> : (
        <div>
          {data.unseen > 1 && <button className="btn ghost sm" style={{ paddingLeft: 0 }} onClick={onSeen}>Marcar las {data.unseen} como vistas</button>}
          {data.items.map((a) => (
            <div key={`${a.session_id}${a.student_id}`} className={`act${a.seen ? '' : ' fresh'}`}>
              <div className="act-h">
                <b>{!a.seen && <span className="new" aria-label="nuevo" />}{a.student_name} completó su rutina</b>
                <span>{timeAgo(a.completed_at)}</span>
              </div>
              <div className="hint" style={{ margin: 0 }}>
                {a.session_title ? `${a.session_title} · ` : ''}{a.session_date ? cap(longDate(a.session_date)) : ''} · {a.checks} de {a.total} ejercicios
                {a.feeling ? ` · se sintió ${FEEL_LABEL[a.feeling]} (${a.feeling}/5)` : ''}
              </div>
              {a.comment && <div className="quote">“{a.comment}”</div>}
              {a.notes.map((n, i) => <div key={i} className="nt"><b>{n.item}:</b> {n.note}</div>)}
              {a.feedback && <div className="nt ok">{Icon.check} Ya le dejaste tu devolución</div>}
              <div className="actions" style={{ marginTop: 2 }}>
                <button className={`btn sm${a.seen ? '' : ' primary'}`} onClick={() => onDone(a)}>Ver lo que hizo</button>
                <button className="btn ghost sm" onClick={() => onOpen(a.student_id)}>Ver ficha</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

/** Inicio: rutinas completadas que el profe todavía no miró. */
function NewsCard({ items, onOpen, onAll }: { items: ActivityItem[]; onOpen: (a: ActivityItem) => void; onAll: () => void }) {
  if (!items.length) return null;
  return (
    <section className="card news" aria-label="Novedades">
      <div className="card-h">
        <h2>Novedades</h2>
        <span className="pill accent">{items.length === 1 ? '1 sin revisar' : `${items.length} sin revisar`}</span>
      </div>
      {items.slice(0, 3).map((a) => (
        <button key={`${a.session_id}${a.student_id}`} className="news-i" onClick={() => onOpen(a)}>
          <i className="new" aria-hidden="true" />
          <span>
            <b>{a.student_name} completó su rutina</b>
            <small>{a.session_title ? `${a.session_title} · ` : ''}{timeAgo(a.completed_at)} · mirá lo que hizo y dejale tu devolución</small>
          </span>
          {Icon.chev}
        </button>
      ))}
      {items.length > 3 && <button className="btn ghost sm" style={{ paddingLeft: 0 }} onClick={onAll}>Ver los {items.length} avisos</button>}
    </section>
  );
}

// ── lista de alumnos ────────────────────────────────────────────────────────

type ListFilter = 'vigentes' | 'todos' | 'rehab' | 'asinc' | 'pausa' | 'baja';

function StudentList({ students, fin, error, right, onOpen, onCreated, toast, filter, setFilter }: {
  students: StudentListItem[] | null; fin: ReturnType<typeof makeFin> | null; error: string | null; right: ReactNode;
  onOpen: (id: string) => void; onCreated: (id: string) => void; toast: (m: string) => void;
  filter: ListFilter; setFilter: (f: ListFilter) => void;
}) {
  const [q, setQ] = useState('');
  const fs = (id: string) => fin?.students.find((x) => x.id === id);
  // Vigente: el mismo criterio que ya usa la app (ni en pausa ni de baja).
  const vigente = (s: StudentListItem) => {
    const x = fs(s.id);
    if (fin && x) return fin.estado(x).estado === 'activo';
    return Boolean(s.next_session) || s.pending_count > 0 || (daysSince(s.last_date) ?? 0) <= 60;
  };
  const matches = (s: StudentListItem) => {
    if (filter === 'vigentes') return vigente(s);
    if (filter === 'todos' || !fin) return true;
    const x = fs(s.id);
    if (!x) return false;
    const est = fin.estado(x).estado;
    if (filter === 'rehab') return fin.billing(x).rehab && est !== 'baja';
    if (filter === 'asinc') return fin.isAsinc(x) && est !== 'baja';
    return est === filter;
  };
  const counts = (k: ListFilter) => (students ?? []).filter((s) => {
    if (k === 'vigentes') return vigente(s);
    if (!fin) return false;
    const x = fs(s.id);
    if (!x) return false;
    const est = fin.estado(x).estado;
    return k === 'rehab' ? fin.billing(x).rehab && est !== 'baja' : k === 'asinc' ? fin.isAsinc(x) && est !== 'baja' : est === k;
  }).length;
  const [creating, setCreating] = useState(false);
  const [creds, setCreds] = useState<{ student: Student; password: string; invite?: InviteResult | null; email?: string | null } | null>(null);
  const shown = (students ?? []).filter((s) => (!q || s.name.toLowerCase().includes(q.toLowerCase())) && matches(s));
  const today = todayIso();
  const todays = (students ?? []).filter((s) => s.next_session?.date === today);
  // Sin agenda, sin rutina asignada y sin entrenar hace más de 2 meses: van aparte (salvo al buscar).
  const isOld = (s: StudentListItem) => {
    if (q || filter !== 'todos') return false;
    // Baja o en pausa (cargado o automático: sin entrenar hace más de 2 meses) van aparte.
    return !vigente(s);
  };
  const current = shown.filter((s) => !isOld(s))
    .sort((a, b) => (a.next_session?.date ?? '9999').localeCompare(b.next_session?.date ?? '9999') || a.name.localeCompare(b.name));
  const older = shown.filter(isOld).sort((a, b) => (b.last_date ?? '').localeCompare(a.last_date ?? ''));
  const row = (s: StudentListItem) => {
    const d = daysSince(s.last_date);
    const trainedToday = Boolean(s.last_completed_at && localDateOf(s.last_completed_at) === today);
    const line = [s.age ? `${s.age} años` : null, s.partners.length ? `con ${s.partners.map(firstName).join(' y ')}` : null]
      .filter(Boolean).join(' · ');
    return (
      <button key={s.id} className="stu" onClick={() => onOpen(s.id)}>
        <Avatar id={s.id} name={s.name} size={46} />
        <span style={{ minWidth: 0, display: 'grid', gap: 4 }}>
          <span className="stu-name">{s.name}</span>
          <span className="stu-line">{line || `@${s.username}`}</span>
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className={`pill${s.next_session?.date === today ? ' accent' : ''}`}>
              {s.next_session ? `Próx. ${whenLabel(s.next_session)}` : 'Sin agenda'}
            </span>
            {trainedToday && <span className="pill done">✓ Entrenó hoy</span>}
            {!trainedToday && s.pending_count > 0 && <span className="pill">Rutina asignada</span>}
            {(s.notes_recent ?? 0) > 0 && <span className="pill accent">{s.notes_recent === 1 ? 'Dejó 1 nota' : `Dejó ${s.notes_recent} notas`}</span>}
            {fin && fs(s.id) && fin.billing(fs(s.id)!).rehab && <span className="pill low">Rehab</span>}
          </span>
        </span>
        <span className="stu-r">
          <b>{s.sessions_count}</b>
          <span className={`pill${d === null ? '' : d <= 10 ? ' ok' : d > 21 ? ' low' : ''}`}>{relDays(s.last_date)}</span>
        </span>
      </button>
    );
  };

  return (
    <>
      <TopHeader
        title="Alumnos"
        sub={students && <><span><b>{students.length}</b> {students.length === 1 ? 'alumno' : 'alumnos'}</span>{todays.length > 0 && <span><b>{todays.length}</b> entrenan hoy</span>}</>}
        right={right}
      />
      {error ? <p className="empty">No se pudo cargar la lista: {error}</p> : !students ? <Skeleton /> : (
        <Enter>
          <div className="actions" style={{ marginTop: 4 }}>
            <button className="btn primary wide" onClick={() => setCreating(true)}>{Icon.add} Nuevo alumno</button>
          </div>
          {students.length > 5 && (
            <input className="search" type="search" placeholder="Buscar alumno…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar alumno" style={{ marginTop: 12 }} />
          )}
          {students.length > 0 && (
            <div className="filters" role="group" aria-label="Vista de alumnos">
              <button className="tog" aria-pressed={filter === 'vigentes'} onClick={() => setFilter('vigentes')}>Vigentes <span style={{ opacity: .7 }}>{counts('vigentes')}</span></button>
              <button className="tog" aria-pressed={filter === 'todos'} onClick={() => setFilter('todos')}>Todos</button>
              {fin && ([['rehab', 'Rehab'], ['asinc', 'Asincrónicos'], ['pausa', 'En pausa'], ['baja', 'Baja']] as Array<[ListFilter, string]>)
                .filter(([k]) => counts(k) || filter === k).map(([k, l]) => (
                  <button key={k} className="tog" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} <span style={{ opacity: .7 }}>{counts(k)}</span></button>
                ))}
            </div>
          )}
          {!students.length ? (
            <p className="empty">Todavía no hay alumnos. Creá el primero y después planificale su rutina.</p>
          ) : (
            <div>
              {current.map(row)}
              {!shown.length && (
                <p className="empty">{q ? (filter === 'todos' ? 'Ningún alumno se llama así.' : 'Ningún alumno de esta vista se llama así.')
                  : filter === 'vigentes' ? 'No hay alumnos vigentes' : 'No hay alumnos en esta vista.'}</p>
              )}
              {older.length > 0 && (
                <details className="older">
                  <summary>
                    <span>En pausa o de baja <b>{older.length}</b></span>
                    {Icon.chev}
                  </summary>
                  {older.map(row)}
                </details>
              )}
            </div>
          )}
        </Enter>
      )}
      {creating && (
        <StudentFormSheet
          onClose={() => setCreating(false)}
          onSaved={(r) => { setCreating(false); if (r.password) setCreds({ student: r.student, password: r.password, invite: r.invite, email: r.access?.email }); else onCreated(r.student.id); }}
        />
      )}
      {creds && (
        <CredentialsSheet student={creds.student} password={creds.password} toast={toast} invite={creds.invite} email={creds.email}
          onClose={() => { const id = creds.student.id; setCreds(null); onCreated(id); }} />
      )}
    </>
  );
}

// ── alta / edición de datos ─────────────────────────────────────────────────

function StudentForm({ initial, onSubmit, busy, submitLabel, err }: {
  initial?: Student; busy: boolean; submitLabel: string; err: string;
  onSubmit: (v: { name: string; username?: string; age: number | null; sex: Sex | null; goal: string | null; notes: string | null; email?: string | null; invite?: boolean }) => void;
}) {
  // Sólo en el alta: el correo y la invitación (después se manejan desde «Acceso a la plataforma»).
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState(true);
  const mailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const blocked = !initial && ((invite && !mailOk) || (!!email.trim() && !mailOk));
  const [name, setName] = useState(initial?.name ?? '');
  const [username, setUsername] = useState(initial?.username ?? '');
  const [age, setAge] = useState(initial?.age ? String(initial.age) : '');
  const [sex, setSex] = useState<Sex | ''>(initial?.sex ?? '');
  const [goal, setGoal] = useState(initial?.goal ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      onSubmit({
        name: name.trim(),
        ...(initial || username.trim() ? { username: username.trim().toLowerCase() } : {}),
        age: age ? Number(age) : null, sex: sex || null, goal: goal.trim() || null, notes: notes.trim() || null,
        ...(initial ? {} : { email: email.trim().toLowerCase() || null, invite: invite && mailOk }),
      });
    }}>
      <div className="fields" style={{ marginTop: 0 }}>
        <div className="field full">
          <label htmlFor="f-name">Nombre</label>
          <input id="f-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Ceci" required autoFocus={!initial} />
        </div>
        {!initial && (
          <>
            <div className="field full">
              <label htmlFor="f-mail">Correo del alumno</label>
              <input id="f-mail" data-testid="alta-correo" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@correo.com" />
              {!!email.trim() && !mailOk && <small style={{ color: 'var(--danger)' }}>Revisá el correo: no parece una dirección válida.</small>}
            </div>
            <label className="chk field full">
              <input type="checkbox" data-testid="alta-invitar" checked={invite} onChange={(e) => setInvite(e.target.checked)} />
              <span>
                <b>Enviar correo de bienvenida y activación</b>
                <small>{invite ? (mailOk ? 'Le llega al guardar, con el enlace para crear su contraseña.' : 'Cargá el correo para poder mandárselo.') : 'Se lo podés mandar después, desde su perfil.'}</small>
              </span>
            </label>
          </>
        )}
        <div className="field">
          <label htmlFor="f-user">Usuario</label>
          <input id="f-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={initial ? '' : 'automático'} autoCapitalize="none" autoCorrect="off" />
          <small>Con este entra el alumno.</small>
        </div>
        <div className="field">
          <label htmlFor="f-age">Edad</label>
          <input id="f-age" type="number" inputMode="numeric" min={5} max={110} value={age} onChange={(e) => setAge(e.target.value)} />
        </div>
        <div className="field full">
          <span className="lab">Sexo (para las bandas de las evaluaciones)</span>
          <Seg small value={sex || 'NONE'} onChange={(v) => setSex(v === 'NONE' ? '' : v)}
            options={[['FEMALE', SEX_LABEL.FEMALE], ['MALE', SEX_LABEL.MALE], ['NONE', 'Sin cargar']]} />
        </div>
        <div className="field full">
          <label htmlFor="f-goal">Objetivo</label>
          <textarea id="f-goal" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Lo ve el alumno en su perfil." />
        </div>
        <div className="field full">
          <label htmlFor="f-notes">Notas privadas</label>
          <textarea id="f-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Lesiones, contexto… El alumno no las ve." />
        </div>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="actions">
        <button className="btn primary wide" type="submit" data-testid="alumno-guardar" disabled={busy || !name.trim() || blocked}>{busy ? 'Guardando…' : submitLabel}</button>
      </div>
    </form>
  );
}

function StudentFormSheet({ onClose, onSaved }: { onClose: () => void; onSaved: (r: { student: Student; password?: string; invite?: InviteResult | null; access?: AccessView }) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Sheet title="Nuevo alumno" onClose={onClose}>
      <StudentForm busy={busy} err={err} submitLabel="Crear alumno" onSubmit={async (v) => {
        setBusy(true); setErr('');
        try { onSaved(await coachApi.createStudent(v)); } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
      }} />
    </Sheet>
  );
}

function CredentialsSheet({ student, password, toast, onClose, invite, email }: {
  student: Student; password: string; toast: (m: string) => void; onClose: () => void;
  /** Sólo en el alta: cómo salió el correo de bienvenida. */
  invite?: InviteResult | null; email?: string | null;
}) {
  const text = `Hola ${firstName(student.name)}! Este es tu acceso a la app de entrenamiento:\n${window.location.origin}\nUsuario: ${student.username}\nContraseña: ${password}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast('Datos de acceso copiados'); } catch { toast('No se pudo copiar: anotalos a mano'); }
  };
  const share = async () => {
    try { await navigator.share({ text }); } catch { /* cancelado */ }
  };
  return (
    <Sheet title="Acceso del alumno" onClose={onClose}>
      {invite?.ok && (
        <p className="invite-note" data-testid="alta-invitacion-ok">
          Le mandamos a <b>{email}</b> el correo de bienvenida, con el enlace para activar su cuenta y crear su contraseña. El enlace vale 24 horas. Si no lo ve, que mire en correo no deseado.
        </p>
      )}
      {invite && !invite.ok && (
        <p className="invite-note bad" data-testid="alta-invitacion-error">
          <b>{firstName(student.name)} quedó creado, pero el correo de bienvenida no salió.</b> {invite.error} Lo reintentás desde su perfil, en Datos → Acceso a la plataforma.
        </p>
      )}
      <p className="hint" style={{ margin: 0 }}>
        {invite?.ok ? `Si preferís, también podés pasarle estos datos a ${firstName(student.name)}.` : `Pasale estos datos a ${firstName(student.name)}.`} La contraseña se muestra sólo ahora; si se pierde, generás una nueva desde su perfil.
      </p>
      <div className="creds">
        <span>Link</span><div>{window.location.origin}</div>
        <span>Usuario</span><div>{student.username}</div>
        <span>Contraseña</span><div>{password}</div>
      </div>
      <div className="actions" style={{ marginTop: 0 }}>
        <button className="btn primary" onClick={copy}>{Icon.copy} Copiar mensaje</button>
        {typeof navigator.share === 'function' && <button className="btn" onClick={share}>{Icon.share} Compartir</button>}
      </div>
      <button className="btn wide" onClick={onClose}>Listo</button>
    </Sheet>
  );
}

// ── perfil del alumno (vista del coach) ─────────────────────────────────────

/** Rutinas asignadas por días de la semana: qué días, desde cuándo, cambiar los días o darla de baja. */
function PlanCards({ plans, sessions, studentId, toast, onChanged }: {
  plans: RoutinePlan[]; sessions: Session[]; studentId: string; toast: (m: string) => void; onChanged: () => void;
}) {
  const [editing, setEditing] = useState<RoutinePlan | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const today = todayIso();
  if (!plans.length) return null;
  const end = async (p: RoutinePlan) => {
    if (!(await ask({
      title: '¿Dar de baja esta rutina?', confirm: 'Dar de baja', danger: true,
      body: 'Deja de repetirse y se quitan las fechas que faltaban. Lo que ya hizo queda en su historial.',
    }))) return;
    try { await coachApi.endPlan(p.id); toast('Rutina dada de baja'); onChanged(); } catch (e) { toast((e as Error).message); }
  };
  return (
    <>
      {plans.map((p) => {
        const mine = sessions.filter((x) => x.plan_id === p.id);
        const done = mine.filter((x) => x.completions.some((c) => c.student_id === studentId && c.completed_at) || x.status === 'done').length;
        const next = mine.find((x) => x.date >= today && x.status === 'planned' && !x.completions.some((c) => c.student_id === studentId && c.completed_at));
        return (
          <section className="card plancard" key={p.id}>
            <div className="card-h">
              <div><div className="label">Rutina programada</div><h2>{p.title || 'Rutina'}</h2></div>
              <span className="pill accent">{perWeek(p.weekdays.length)}</span>
            </div>
            <div className="daychips ro" aria-label={`Días: ${dayNames(p.weekdays)}`}>
              {DAY2.map((l, i) => <span key={i} className={p.weekdays.includes(i) ? 'on' : undefined}>{l}</span>)}
            </div>
            <p className="hint" style={{ marginTop: 8 }}>
              Desde el {shortDate(p.start_on)} · {p.end_on ? `hasta el ${shortDate(p.end_on)}` : 'sin fecha de fin'}
              {p.routine.est_min ? ` · ${p.routine.est_min} min estimados` : ''}
              {next ? ` · próxima: ${shortDate(next.date)}` : ''}{done ? ` · ${done} ${done === 1 ? 'hecha' : 'hechas'}` : ''}
            </p>
            <div className="actions" style={{ marginTop: 10 }}>
              <button className="btn sm" onClick={() => setEditing(p)}>{Icon.edit} Cambiar días</button>
              <button className="btn sm" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>{open === p.id ? 'Ocultar rutina' : 'Ver rutina'}</button>
              <button className="btn sm danger" onClick={() => end(p)}>Dar de baja</button>
            </div>
            {open === p.id && <div style={{ marginTop: 12 }}><RoutineBlocks routine={p.routine} viewer={undefined} defaultOpen={null} /></div>}
          </section>
        );
      })}
      {editing && <PlanDaysSheet plan={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast('Días actualizados'); onChanged(); }} />}
    </>
  );
}

function PlanDaysSheet({ plan, from: src, studentId, onClose, onSaved }: {
  /** Programación existente: se cambian sus días. */
  plan?: RoutinePlan;
  /** Sesión que se quiere repetir cada semana: se crea una programación con su rutina. */
  from?: Session; studentId?: string;
  onClose: () => void; onSaved: () => void;
}) {
  const [days, setDays] = useState<number[]>(plan?.weekdays ?? []);
  const [from, setFrom] = useState(plan?.start_on ?? todayIso());
  const [until, setUntil] = useState(plan?.end_on ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toggle = (i: number) => setDays((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].sort((a, b) => a - b)));
  const save = async () => {
    if (until && until < from) { setErr('La fecha de fin no puede ser anterior al inicio.'); return; }
    setBusy(true); setErr('');
    try {
      if (plan) await coachApi.updatePlan(plan.id, { weekdays: days, start_on: from, end_on: until || null });
      else if (src && studentId) await coachApi.createPlan({ student_ids: [studentId], title: src.title, routine: src.routine, weekdays: days, start_on: from, end_on: until || null });
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={plan ? plan.title || 'Rutina programada' : 'Repetir cada semana'} onClose={onClose}>
      {src && <p className="hint" style={{ margin: 0 }}>{src.title ? `${src.title} · ` : ''}la misma rutina del {shortDate(src.date)}, en los días que elijas.</p>}
      <div className="field">
        <span className="lab">Días de entrenamiento</span>
        <div className="daychips" role="group" aria-label="Días de entrenamiento">
          {DAY2.map((l, i) => <button key={i} type="button" aria-pressed={days.includes(i)} aria-label={DAY_LONG_MON[i]} onClick={() => toggle(i)}>{l}</button>)}
        </div>
        <small className={days.length ? 'daysum' : undefined}>{days.length ? <><b>{perWeek(days.length)}</b>{days.length < 7 ? ` · ${dayNames(days)}` : ''}</> : 'Elegí al menos un día.'}</small>
      </div>
      <div className="fields" style={{ marginTop: 0 }}>
        <div className="field"><label htmlFor="pd-from">Desde</label><DateInput id="pd-from" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field">
          <label htmlFor="pd-until">Hasta</label>
          <DateInput id="pd-until" value={until} min={from} onChange={(e) => setUntil(e.target.value)} />
          <small>{until ? <button type="button" className="linkbtn" onClick={() => setUntil('')}>Dejar sin fecha de fin</button> : 'Sin fecha de fin'}</small>
        </div>
      </div>
      <p className="hint" style={{ margin: 0 }}>{plan ? 'Cambia las fechas de hoy en adelante. Lo que ya hizo o empezó queda como está.' : 'Le aparece en su calendario esos días, todas las semanas, hasta que la des de baja. El historial queda como está.'}</p>
      {err && <p className="err">{err}</p>}
      <button className="btn primary wide" disabled={busy || !days.length} onClick={save}>{busy ? 'Guardando…' : plan ? 'Guardar días' : 'Asignar rutina'}</button>
    </Sheet>
  );
}

function StudentDetail({ id, initialTab, fin, reloadFin, all, right, toast, onBack, onDeleted, onChanged, onPlan, onWellness, onEvaluate, onOpenAssessment }: {
  id: string; initialTab: DetailTab; fin: ReturnType<typeof makeFin> | null; reloadFin: () => void;
  all: StudentListItem[]; right: ReactNode; toast: (m: string) => void;
  onBack: () => void; onDeleted: () => void; onChanged: () => void;
  onPlan: (ids: string[], editing?: Session | null) => void; onWellness: (id: string) => void;
  onEvaluate: (s: Student) => void; onOpenAssessment: (studentId: string, assessmentId: string) => void;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const dir = useDirection(DETAIL_ORDER.indexOf(tab));
  const [recording, setRecording] = useState<Session | null>(null);

  const load = useCallback(() => {
    coachApi.student(id).then(setProfile).catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  const names = useMemo(() => new Map(all.map((s) => [s.id, s.name])), [all]);
  const s = profile?.student;
  const last = profile ? lastRealized(profile) : undefined;
  // Las sesiones que genera una programación semanal se muestran juntas en su tarjeta, no una por una.
  const planned = (profile?.sessions ?? []).filter((x) => x.status === 'planned' && !x.plan_id && !x.completions.some((c) => c.student_id === id && c.completed_at));
  const partnerIds = last?.participant_ids.filter((p) => p !== id) ?? [];
  const [repeating, setRepeating] = useState<Session | null>(null);
  // La última rutina que terminó por su cuenta (últimos 30 días): arriba de todo, con lo que hizo en cada ejercicio.
  const did = [...(profile?.sessions ?? [])].reverse().find((x) => x.date >= addDays(todayIso(), -30)
    && x.completions.some((c) => c.student_id === id && c.completed_at));
  const didUnseen = did?.completions.some((c) => c.student_id === id && c.completed_at && !c.coach_seen_at) ? did.id : null;
  // Verla en la ficha también cuenta como aviso visto.
  useEffect(() => {
    if (didUnseen) coachApi.activitySeen({ session_id: didUnseen, student_id: id }).then(onChanged).catch(() => undefined);
  }, [didUnseen, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const putCompletion = (c: Completion) => setProfile((p) => p && {
    ...p, sessions: p.sessions.map((x) => (x.id === c.session_id ? { ...x, completions: x.completions.map((y) => (y.student_id === c.student_id ? { ...y, ...c } : y)) } : x)),
  });

  const remove = async (sess: Session) => {
    if (!(await ask({ title: `¿Borrar la sesión del ${longDate(sess.date)}?`, body: sess.participant_ids.length > 1 ? 'Se borra para todos los que la compartían.' : undefined, confirm: 'Borrar', danger: true }))) return;
    await coachApi.deleteSession(sess.id);
    toast('Sesión borrada');
    load(); onChanged();
  };

  return (
    <>
      <TopHeader
        title={s ? s.name : 'Alumno'}
        onBack={onBack}
        sub={s && profile && (
          <>
            <span>Semana <b>{profile.progress.stats.process_week || '—'}</b></span>
            <span><b>{profile.progress.stats.sessions}</b> sesiones</span>
            <span>próx. {whenLabel(profile.next_sessions[0])}</span>
          </>
        )}
        right={right}
      />
      {error ? <p className="empty">No se pudo cargar: {error}</p> : !profile || !s ? <Skeleton /> : (
        <>
          <div className="dtabs" role="tablist" aria-label="Secciones del alumno">
            {([['rutina', 'Rutina'], ['progreso', 'Progreso'], ['historial', 'Historial'], ['informes', 'Informes'], ['agenda', 'Agenda'], ['pagos', 'Pagos'], ['datos', 'Datos']] as Array<[DetailTab, string]>).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                {l}{k === 'informes' && fin && fin.students.find((x) => x.id === id) && fin.informePendiente(fin.students.find((x) => x.id === id)!) ? <i className="dot" aria-label="pendiente" /> : null}
              </button>
            ))}
          </div>
          <Enter k={tab} dir={dir}>
            {tab === 'rutina' && (
              <>
                <NextCard next={profile.next_sessions[0]} you={false} />
                <div className="actions" style={{ marginTop: 12 }}>
                  <button className="btn primary wide" onClick={() => onPlan([s.id, ...partnerIds])}>
                    {Icon.add} Planificar próxima{partnerIds.length ? ` (con ${partnerIds.map((p) => firstName(names.get(p) ?? '')).join(' y ')})` : ''}
                  </button>
                </div>
                {did && (
                  <section className="card" style={{ marginTop: 12 }}>
                    <DoneList session={did} studentId={id} done={profile.done?.[did.id]} name={s.name} context />
                    <FeedbackBox session={did} studentId={id} name={s.name} toast={toast} onSaved={putCompletion} />
                    <div className="actions">
                      <button className="btn sm" onClick={() => setRecording(did)}>{Icon.note} Corregir lo realizado</button>
                      {!did.plan_id && <button className="btn sm" onClick={() => setRepeating(did)}>{Icon.calendar} Repetir cada semana</button>}
                    </div>
                  </section>
                )}
                <PlanCards plans={profile.plans ?? []} sessions={profile.sessions} studentId={id} toast={toast} onChanged={() => { load(); onChanged(); }} />
                {planned.map((p) => (
                  <div key={p.id}>
                    <div className="card-h" style={{ marginTop: 20 }}>
                      <h2>Asignada · {shortDate(p.date)}</h2>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn sm" onClick={() => onPlan(p.participant_ids, p)}>{Icon.edit} Editar</button>
                        <button className="btn sm danger" aria-label="Borrar" onClick={() => remove(p)}>{Icon.trash}</button>
                      </div>
                    </div>
                    <div className="actions" style={{ marginTop: 6 }}>
                      <button className="btn sm" onClick={() => setRepeating(p)}>{Icon.calendar} Repetir cada semana</button>
                    </div>
                    <p className="hint" style={{ marginTop: 2 }}>
                      {p.title ? `${p.title} · ` : ''}{p.completions.some((c) => c.checks.length) ? 'La está haciendo' : 'Todavía no la empezó'}
                    </p>
                    <RoutineBlocks routine={p.routine} viewer={undefined} completions={p.completions} names={names} defaultOpen={null} done={profile.done?.[p.id]} />
                  </div>
                ))}
                {last && last.id === did?.id ? null : last ? (
                  <>
                    <div className="card-h" style={{ marginTop: 20 }}>
                      <h2>Última sesión</h2>
                      <span className="mini">{relDays(last.date)}</span>
                    </div>
                    <p className="hint" style={{ marginTop: 2 }}>
                      {cap(longDate(last.date))}{last.title ? ` · ${last.title}` : ''}
                      {last.participant_ids.length > 1 ? ` · con ${last.participant_ids.filter((p) => p !== id).map((p) => firstName(names.get(p) ?? '')).join(' y ')}` : ''}
                    </p>
                    {last.completions.filter((c) => c.completed_at).map((c) => (
                      <div key={c.student_id} className="done-banner" style={{ marginTop: 8 }}>
                        {Icon.check} {firstName(names.get(c.student_id) ?? '')} la terminó {timeAgo(c.completed_at!)}
                        {c.feeling ? ` · ${c.feeling}/5` : ''}{c.comment ? ` · “${c.comment}”` : ''}
                      </div>
                    ))}
                    {last.date_note && <div className="phase warn"><span className="ph-tag">Fecha</span><div>{last.date_note}</div></div>}
                    <div className="actions" style={{ marginTop: 8 }}>
                      <button className="btn sm" onClick={() => setRecording(last)}>{Icon.note} Corregir lo realizado</button>
                      {!last.plan_id && <button className="btn sm" onClick={() => setRepeating(last)}>{Icon.calendar} Repetir cada semana</button>}
                    </div>
                    <RoutineBlocks routine={last.routine} viewer={undefined} completions={last.completions} names={names} done={profile.done?.[last.id]} />
                  </>
                ) : !planned.length && !(profile.plans ?? []).length && <p className="empty">Todavía no tiene sesiones. Planificale la primera.</p>}
              </>
            )}
            {tab === 'progreso' && (
              <CoachProgress profile={profile} quality={profile.quality} onQualityChanged={load} toast={toast}
                onOpenAssessment={(aid) => onOpenAssessment(s.id, aid)} />
            )}
            {tab === 'historial' && (
              <>
                {profile.sessions.some((x) => x.date_note) && (
                  <div className="phase warn">
                    <span className="ph-tag">Revisar</span>
                    <div>Hay {profile.sessions.filter((x) => x.date_note).length} fechas que estaban fuera de orden y se corrigieron solas. Abrí cada una (⚠) y confirmalas o editalas.</div>
                  </div>
                )}
                <HistoryList sessions={profile.sessions} viewer={undefined} studentId={s.id} names={names} done={profile.done}
                  feedback={{ onSaved: putCompletion, toast }}
                  onEdit={(x) => onPlan(x.participant_ids, x)} onDelete={remove} onRecord={setRecording} onRepeat={setRepeating} />
              </>
            )}
            {tab === 'informes' && (
              <ReportsPanel studentId={s.id} name={s.name} phone={s.billing?.telefono ?? null} toast={toast} onPublished={reloadFin} />
            )}
            {tab === 'pagos' && (
              <StudentPayments fin={fin} studentId={s.id} toast={toast} onAgenda={() => setTab('agenda')}
                reload={() => { reloadFin(); load(); }} />
            )}
            {tab === 'agenda' && (
              <>
                <AgendaEditor student={s} sessions={profile.sessions} toast={toast}
                  onSaved={(st) => { setProfile({ ...profile, student: st }); load(); onChanged(); }} />
                <AttendanceLog fin={fin} studentId={s.id} />
              </>
            )}
            {tab === 'datos' && <WellnessCoachCard id={s.id} onOpen={() => onWellness(s.id)} />}
            {tab === 'datos' && (
              <DataTab profile={profile} toast={toast} onEvaluate={() => onEvaluate(s)}
                onOpenAssessment={(aid) => onOpenAssessment(s.id, aid)}
                onSaved={(st) => { setProfile({ ...profile, student: st }); onChanged(); }}
                onDeleted={onDeleted} reload={load} />
            )}
          </Enter>
          {repeating && (
            <PlanDaysSheet from={repeating} studentId={s.id} onClose={() => setRepeating(null)}
              onSaved={() => { setRepeating(null); setTab('rutina'); toast('Rutina asignada: se repite cada semana'); load(); onChanged(); }} />
          )}
          {recording && (
            <RecordSheet session={recording} studentId={s.id} studentName={s.name} mode="coach" toast={toast}
              onClose={() => setRecording(null)} onSaved={load} />
          )}
        </>
      )}
    </>
  );
}

// ── proceso ─────────────────────────────────────────────────────────────────

function ProcessEditor({ student, toast, onSaved }: { student: Student; toast: (m: string) => void; onSaved: (s: Student) => void }) {
  const [phases, setPhases] = useState<ProcessPhase[]>(student.process ?? []);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const edit = (fn: (p: ProcessPhase[]) => ProcessPhase[]) => { setPhases(fn); setDirty(true); };
  const set = (i: string, patch: Partial<ProcessPhase>) => edit((p) => p.map((x) => (x.id === i ? { ...x, ...patch } : x)));
  const moveBy = (i: number, d: number) => edit((p) => {
    const n = [...p];
    const [x] = n.splice(i, 1);
    n.splice(Math.max(0, Math.min(n.length, i + d)), 0, x!);
    return n;
  });
  const save = async () => {
    setBusy(true);
    try {
      const clean = phases.filter((p) => p.title.trim()).map((p) => ({ ...p, title: p.title.trim(), description: p.description?.trim() || null }));
      const r = await coachApi.updateStudent(student.id, { process: clean });
      setPhases(clean);
      setDirty(false);
      onSaved(r.student);
      toast('Proceso guardado');
    } catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <section className="card">
      <div className="card-h">
        <h2>Proceso</h2>
        <button className="btn sm" onClick={() => edit((p) => [...p, { id: uid(), title: '', description: null, status: p.length ? 'next' : 'current' }])}>{Icon.plus} Etapa</button>
      </div>
      <div className="hint">Las etapas que ve el alumno en su perfil, con la actual marcada. Ej.: “Base de movilidad”, “Fuerza”, “Reactividad”.</div>
      {phases.length > 0 && (
        <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
          {phases.map((p, i) => (
            <div key={p.id} className="bgroup" style={{ padding: 10, gap: 8 }}>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <span className="lbl">{i + 1}</span>
                <input className="search" style={{ marginTop: 0, minHeight: 40, padding: '6px 10px' }} value={p.title} placeholder="Nombre de la etapa"
                  onChange={(e) => set(p.id, { title: e.target.value })} />
                <button className="xbtn" aria-label="Subir" disabled={i === 0} onClick={() => moveBy(i, -1)} style={{ transform: 'rotate(90deg)' }}>{Icon.back}</button>
                <button className="xbtn" aria-label="Bajar" disabled={i === phases.length - 1} onClick={() => moveBy(i, 1)} style={{ transform: 'rotate(-90deg)' }}>{Icon.back}</button>
                <button className="xbtn" aria-label="Quitar etapa" onClick={() => edit((x) => x.filter((y) => y.id !== p.id))}>{Icon.x}</button>
              </div>
              <div className="field"><textarea value={p.description ?? ''} placeholder="Qué se trabaja (opcional)" onChange={(e) => set(p.id, { description: e.target.value })} style={{ minHeight: 56 }} /></div>
              <Seg small value={p.status} onChange={(v) => set(p.id, { status: v })}
                options={[['done', 'Hecha'], ['current', 'Actual'], ['next', 'Próxima']]} />
            </div>
          ))}
        </div>
      )}
      {phases.length > 0 && !dirty && <ProcessTimeline phases={phases} />}
      {dirty && <div className="actions"><button className="btn primary wide" disabled={busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar proceso'}</button></div>}
    </section>
  );
}

function DataTab({ profile, toast, onEvaluate, onOpenAssessment, onSaved, onDeleted, reload }: {
  profile: Profile; toast: (m: string) => void; onEvaluate: () => void; onOpenAssessment: (id: string) => void;
  onSaved: (s: Student) => void; onDeleted: () => void; reload: () => void;
}) {
  const s = profile.student;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [creds, setCreds] = useState<string | null>(null);
  const [assessments, setAssessments] = useState<AssessmentSummary[] | null>(null);
  const [linkPick, setLinkPick] = useState('');
  const linked = new Set(profile.assessment_ids ?? []);

  useEffect(() => {
    v3api<{ assessments: AssessmentSummary[] }>('/assessments').then((r) => setAssessments(r.assessments)).catch(() => setAssessments([]));
  }, []);

  const mine = (assessments ?? []).filter((a) => linked.has(a.assessment_id));
  const others = (assessments ?? []).filter((a) => !linked.has(a.assessment_id));

  const resetPw = async () => {
    if (!(await ask({ title: `¿Generar una contraseña nueva para ${firstName(s.name)}?`, body: 'La anterior deja de funcionar.', confirm: 'Generar' }))) return;
    const r = await coachApi.resetPassword(s.id);
    setCreds(r.password);
  };
  const del = async () => {
    if (!(await ask({ title: `¿Eliminar a ${s.name}?`, body: 'Se borran su acceso y las sesiones que no compartió con nadie. No se puede deshacer.', confirm: 'Eliminar', danger: true }))) return;
    await coachApi.deleteStudent(s.id);
    onDeleted();
  };
  const link = async (aid: string) => {
    await coachApi.linkAssessment(s.id, aid);
    setLinkPick('');
    toast('Evaluación vinculada');
    reload();
  };
  const unlink = async (aid: string) => {
    await coachApi.unlinkAssessment(s.id, aid);
    reload();
  };

  return (
    <>
      <section className="card">
        <div className="hero">
          <Avatar id={s.id} name={s.name} size={64} />
          <div style={{ minWidth: 0 }}>
            <h2>{s.name}</h2>
            <p>{[s.age ? `${s.age} años` : null, s.sex ? SEX_LABEL[s.sex] : null, profile.partners[0] ? `entrena con ${firstName(profile.partners[0].name)}` : null].filter(Boolean).join(' · ') || 'Sin datos cargados'}</p>
          </div>
        </div>
      </section>

      {s.about && (
        <section className="card">
          <div className="label">Lo que te contó {firstName(s.name)}</div>
          <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{s.about}</p>
        </section>
      )}

      <section className="card">
        <h2>Foto</h2>
        <div className="hint">El alumno también la puede cambiar desde su perfil.</div>
        <div style={{ marginTop: 10 }}><PhotoPicker owner={s.id} name={s.name} toast={toast} /></div>
      </section>

      <ProcessEditor student={s} toast={toast} onSaved={onSaved} />

      <EvalSummaryCard studentId={s.id} onOpen={onEvaluate} />

      {mine.length > 0 && (
      <section className="card">
        <h2>Evaluaciones del modelo anterior</h2>
        <div className="hint">Hechas con el sistema OS v3.0. Quedan guardadas para consulta.</div>
        {!assessments ? <div className="skel"><i style={{ height: 52 }} /></div> : (
          <>
            {mine.length ? (
              <div style={{ marginTop: 6 }}>
                {mine.map((a) => (
                  <div key={a.assessment_id} className="sess" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <button className="btn ghost" style={{ paddingLeft: 0, textAlign: 'left', display: 'grid', justifyItems: 'start' }} onClick={() => onOpenAssessment(a.assessment_id)}>
                      <span style={{ fontFamily: 'var(--f-display)', fontSize: 18, color: 'var(--ink)' }}>{shortDate(a.timestamp.slice(0, 10))}</span>
                      <span style={{ fontSize: 12.5, color: 'var(--muted)', fontWeight: 500 }}>
                        {a.health_status === 'BLOCKED' ? 'Bloqueada por health gates' : a.p1_domain ? `P1: ${DOMAIN_ES[a.p1_domain]}` : 'Sin P1'}
                        {a.coach_confirmed === true ? ' · confirmada' : a.coach_confirmed === false ? ' · con override' : ' · pendiente'}
                      </span>
                    </button>
                    <button className="btn ghost" style={{ color: 'var(--muted)' }} onClick={() => unlink(a.assessment_id)}>Quitar</button>
                  </div>
                ))}
              </div>
            ) : null}
            {others.length > 0 && (
              <div className="field" style={{ marginTop: 12 }}>
                <label htmlFor="link-pick">Vincular una evaluación existente</label>
                <select id="link-pick" value={linkPick} onChange={(e) => { setLinkPick(e.target.value); if (e.target.value) void link(e.target.value); }}>
                  <option value="">Elegir…</option>
                  {others.map((a) => (
                    <option key={a.assessment_id} value={a.assessment_id}>{a.client_name} · {shortDate(a.timestamp.slice(0, 10))}</option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}
      </section>
      )}

      <section className="card">
        <h2>Datos</h2>
        <div style={{ marginTop: 14 }}>
          <StudentForm initial={s} busy={busy} err={err} submitLabel="Guardar cambios" onSubmit={async (v) => {
            setBusy(true); setErr('');
            try { const r = await coachApi.updateStudent(s.id, v); onSaved(r.student); toast('Datos guardados'); }
            catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
          }} />
        </div>
      </section>

      <AccessCard student={s} toast={toast} onResetPassword={resetPw} />

      <div className="actions" style={{ marginTop: 20 }}>
        <button className="btn danger wide" onClick={del}>{Icon.trash} Eliminar alumno</button>
      </div>

      {creds && <CredentialsSheet student={s} password={creds} toast={toast} onClose={() => setCreds(null)} />}
    </>
  );
}

// ── acceso a la plataforma ──────────────────────────────────────────────────

/** "26 dic · 21:06" (con el año si no es el actual). */
function stamp(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const y = d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${shortDate(localDateOf(d))}${y} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const ACCESS_PILL: Record<AccessState, string> = {
  sin_invitacion: 'pill', enviada: 'pill info', vencida: 'pill low', activada: 'pill ok', error: 'pill bad', suspendido: 'pill bad',
};

/** Invitación, correo y suspensión del acceso del alumno. No tiene nada que ver con sus pagos. */
function AccessCard({ student: s, toast, onResetPassword }: { student: Student; toast: (m: string) => void; onResetPassword: () => void }) {
  const [a, setA] = useState<AccessView | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = firstName(s.name);

  useEffect(() => {
    let alive = true;
    setA(null); setFailed(false);
    coachApi.access(s.id).then((r) => { if (alive) setA(r.access); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [s.id]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { toast((e as ApiError).message || 'No se pudo. Probá de nuevo.'); } finally { setBusy(false); }
  };
  const invite = () => run(async () => {
    if (!a) return;
    if (a.state === 'activada' && !(await ask({
      title: `¿Mandarle a ${name} el correo de bienvenida?`,
      body: 'Su cuenta ya está activa y sigue entrando como siempre. El correo le deja crear una contraseña propia con un enlace que vale 24 horas.',
      confirm: 'Enviar',
    }))) return;
    try {
      const r = await coachApi.invite(s.id);
      setA(r.access);
      toast(r.invite.ok ? 'Invitación enviada' : r.invite.error ?? 'No se pudo mandar el correo.');
    } catch (e) {
      toast((e as ApiError).message);
    }
  });
  const suspend = () => run(async () => {
    if (!(await ask({
      title: `¿Suspender el acceso de ${name}?`,
      body: 'No va a poder entrar a la app hasta que lo reactives. Su historial, su planificación y sus pagos quedan como están.',
      confirm: 'Suspender', danger: true,
    }))) return;
    setA((await coachApi.suspendAccess(s.id)).access);
    toast('Acceso suspendido');
  });
  const reactivate = () => run(async () => {
    setA((await coachApi.reactivateAccess(s.id)).access);
    toast('Acceso reactivado');
  });

  return (
    <section className="card" data-testid="acceso">
      <h2>Acceso a la plataforma</h2>
      <div className="hint">Entra con el usuario <b style={{ fontFamily: 'var(--f-data)' }}>{s.username}</b>{a?.email ? ' o con su correo' : ''}.</div>
      {failed && <p className="acc-msg bad">No se pudo cargar el estado del acceso. Volvé a abrir la ficha.</p>}
      {a && (
        <>
          <div className="acc-top">
            <span className={ACCESS_PILL[a.state]} data-testid="acceso-estado">{ACCESS_LABEL[a.state]}</span>
          </div>
          <dl className="acc-rows">
            <dt>Correo</dt><dd data-testid="acceso-correo">{a.email ?? 'Sin cargar'}</dd>
            {a.invite_sent_at && <><dt>Invitación enviada</dt><dd>{stamp(a.invite_sent_at)}</dd></>}
            {a.invite_sent_at && !a.activated_at && a.invite_expires_at && (
              <><dt>{a.state === 'vencida' ? 'Venció' : 'Vence'}</dt><dd>{stamp(a.invite_expires_at)}</dd></>
            )}
            <dt>Cuenta activada</dt><dd>{a.activated_at ? (a.legacy ? 'Sí · ya usaba la app' : stamp(a.activated_at)) : 'Todavía no'}</dd>
            <dt>Último ingreso</dt><dd>{a.last_login_at ? stamp(a.last_login_at) : 'Sin registro'}</dd>
            {a.suspended_at && <><dt>Suspendido</dt><dd>{stamp(a.suspended_at)}</dd></>}
          </dl>
          {a.state === 'error' && <p className="acc-msg bad" data-testid="acceso-error">El correo no salió: {a.invite_error}</p>}
          {a.state === 'vencida' && <p className="acc-msg">La invitación venció sin que {name} activara su cuenta. Reenviásela: el enlace anterior ya no sirve.</p>}
          {a.state === 'suspendido' && <p className="acc-msg">{name} no puede entrar a la app. Su historial queda intacto.</p>}
          <div className="actions">
            {a.state !== 'suspendido' && a.email && (
              <button className={`btn${a.state === 'activada' ? '' : ' primary'}`} data-testid="acceso-invitar" disabled={busy} onClick={invite}>
                {a.state === 'sin_invitacion' ? 'Enviar invitación' : a.state === 'activada' ? 'Enviar correo de bienvenida' : 'Reenviar invitación'}
              </button>
            )}
            <button className={`btn${!a.email ? ' primary' : ''}`} data-testid="acceso-corregir" disabled={busy} onClick={() => setEditing(true)}>{a.email ? 'Corregir correo' : 'Cargar correo'}</button>
            <button className="btn" disabled={busy} onClick={onResetPassword}>{Icon.key} Generar contraseña nueva</button>
            {a.state === 'suspendido'
              ? <button className="btn" data-testid="acceso-reactivar" disabled={busy} onClick={reactivate}>Reactivar acceso</button>
              : <button className="btn danger" data-testid="acceso-suspender" disabled={busy} onClick={suspend}>Suspender acceso</button>}
          </div>
        </>
      )}
      {editing && a && <AccessEditSheet student={s} access={a} onClose={() => setEditing(false)} onSaved={(n) => { setA(n); setEditing(false); toast('Correo guardado'); }} />}
    </section>
  );
}

function AccessEditSheet({ student, access, onClose, onSaved }: { student: Student; access: AccessView; onClose: () => void; onSaved: (a: AccessView) => void }) {
  const [email, setEmail] = useState(access.email ?? '');
  const [greeting, setGreeting] = useState<Greeting | 'auto'>(access.greeting ?? 'auto');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const mailOk = !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const changed = (email.trim().toLowerCase() || null) !== access.email;
  return (
    <Sheet title="Correo del alumno" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr('');
        try {
          const r = await coachApi.updateAccess(student.id, { email: email.trim().toLowerCase() || null, greeting: greeting === 'auto' ? null : greeting });
          onSaved(r.access);
        } catch (x) { setErr((x as ApiError).message); } finally { setBusy(false); }
      }}>
        <div className="fields" style={{ marginTop: 0 }}>
          <div className="field full">
            <label htmlFor="ae-mail">Correo</label>
            <input id="ae-mail" data-testid="acceso-correo-campo" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@correo.com" autoFocus />
            <small>{changed && access.invite_sent_at && !access.activated_at
              ? 'Al cambiarlo, la invitación que salió al correo anterior deja de servir. Después reenviásela.'
              : 'A este correo le llegan la invitación y el enlace para recuperar la contraseña.'}</small>
          </div>
          <div className="field full">
            <span className="lab">Saludo en los correos y en la bienvenida</span>
            <Seg small value={greeting} onChange={setGreeting}
              options={[['auto', `Automático (${WELCOME_WORD[access.greeting_auto]})`], ['m', 'Bienvenido'], ['f', 'Bienvenida'], ['n', 'Neutro']]} />
          </div>
        </div>
        {!mailOk && <p className="err">Revisá el correo: no parece una dirección válida.</p>}
        {err && <p className="err">{err}</p>}
        <div className="actions">
          <button className="btn primary wide" type="submit" data-testid="acceso-correo-guardar" disabled={busy || !mailOk}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Sheet>
  );
}

// ── perfil del profe ────────────────────────────────────────────────────────

function CoachProfile({ toast }: { toast: (m: string) => void }) {
  const { byId, reload } = usePeople();
  const current = byId.get('coach')?.name ?? '';
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(current); }, [current]);
  const save = async () => {
    setBusy(true);
    try { await socialApi.setCoachName(name.trim()); reload(); toast('Perfil guardado'); } catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <>
      <PhotoPicker owner="coach" name={current || 'Profe'} toast={toast} />
      <div className="field" style={{ marginTop: 0 }}>
        <label htmlFor="coach-name">Tu nombre (lo ven los alumnos en la comunidad)</label>
        <input id="coach-name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      {name.trim() && name.trim() !== current && <button className="btn primary wide" disabled={busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar nombre'}</button>}
    </>
  );
}
