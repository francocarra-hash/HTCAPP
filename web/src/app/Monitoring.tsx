import { TimeStatsBlock } from './Tiempo';
import { useEffect, useState } from 'react';
import {
  cap, CAP_LABEL, CapacityId, CHANGE_CATEGORIES, coachApi, CompareGroup, firstName, Monitoring, PeriodKind, Profile, QualityEntry, shortDate, TRACKINGS,
  WindowSummary,
} from './data';
import { StudentEvals } from './Evals';
import { LoadPeriodSel, LoadView } from './Load';
import { ProgressView, StudentProgress } from './ProgressView';
import { LineChart, Seg, Skeleton } from './ui';
import { api as v3api, DOMAIN_ES } from '../v3/shared';
import { AssessmentSummary } from '../v3/types';

type View = 'resumen' | 'ejercicios' | 'carga' | 'evaluaciones' | 'revisar';
type Win = WindowSummary['key'];
const WIN_LABEL: Record<Win, string> = { '7d': '7 días', '28d': '28 días', todo: 'Todo' };
const TRACK_LABEL = Object.fromEntries(TRACKINGS) as Record<string, string>;
const CAT_LABEL = Object.fromEntries(CHANGE_CATEGORIES) as Record<string, string>;
const n1 = (v: number) => Math.round(v * 10) / 10;
const sgn = (v: number) => (v > 0 ? `+${n1(v)}` : `${n1(v)}`);

/**
 * Progreso del alumno para el profe. Abre en "Resumen": la misma pantalla simple
 * que ve el alumno, más su asistencia del último mes. Todo lo fino (carga,
 * comparaciones, evaluaciones, puntos para revisar) queda en "Detalle".
 */
export function CoachProgress({ profile, quality, onQualityChanged, toast, onOpenAssessment }: {
  profile: Profile; quality: QualityEntry[] | undefined; onQualityChanged: () => void; toast: (m: string) => void;
  onOpenAssessment: (assessmentId: string) => void;
}) {
  const id = profile.student.id;
  const [mode, setMode] = useState<'simple' | 'detalle'>('simple');
  const [view, setView] = useState<View>('resumen');
  const [mon, setMon] = useState<Monitoring | null>(null);
  const [err, setErr] = useState('');
  const [win, setWin] = useState<Win>('28d');
  // Carga abre en la semana en curso; «Ver carga» desde Adherencia lleva el período que se estaba mirando.
  const [loadPeriod, setLoadPeriod] = useState<LoadPeriodSel>({ kind: 'semana', anchor: null });
  useEffect(() => {
    coachApi.monitoring(id).then((r) => setMon(r.monitoring)).catch((e: Error) => setErr(e.message));
  }, [id, profile]);
  const w = mon?.windows.find((x) => x.key === win);
  const month = mon?.windows.find((x) => x.key === '28d');
  const pending = mon?.review.length ?? 0;
  const detail = (v: View) => { setView(v); setMode('detalle'); window.scrollTo({ top: 0 }); };

  if (mode === 'simple') {
    const att = month ? month.present + month.absent + month.sent : 0;
    return (
      <>
        <div style={{ marginTop: 10 }}><Seg small value={mode} onChange={setMode} options={[['simple', 'Resumen'], ['detalle', 'Detalle']]} /></div>
        <p className="hint" style={{ margin: '10px 0 0' }}>Resumen del proceso de {firstName(profile.student.name)}. En su app lo ve ordenado en Proceso, Avances, Entrenamiento y Constancia.</p>
        <StudentProgress progress={profile.progress} quality={quality ?? []} coach />
        <section className="card">
          <div className="card-h"><h2>Tiempo de entrenamiento</h2><span className="mini">sin pausas</span></div>
          <TimeStatsBlock studentId={id} version={profile} />
        </section>
        <section className="card">
          <div className="card-h"><h2>Para vos</h2><span className="mini">últimos 28 días</span></div>
          {err ? <p className="err">No se pudo cargar: {err}</p> : !month ? <Skeleton /> : (
            <div className="mstats three">
              <div><b>{month.realized}</b><span>{month.realized === 1 ? 'Sesión hecha' : 'Sesiones hechas'}</span></div>
              <div><b>{att ? `${month.present} de ${att}` : '—'}</b><span>Clases presentes</span></div>
              <div><b>{month.absent}</b><span>{month.absent === 1 ? 'Ausencia' : 'Ausencias'}</span></div>
            </div>
          )}
          <div className="actions">
            {pending > 0 && <button className="btn" onClick={() => detail('revisar')}>{pending} {pending === 1 ? 'punto' : 'puntos'} para revisar</button>}
            <button className="btn" onClick={() => { setLoadPeriod({ kind: 'semana', anchor: null }); detail('carga'); }}>Ver la carga</button>
            <button className="btn" onClick={() => detail('resumen')}>Más detalle</button>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <div style={{ marginTop: 10 }}><Seg small value={mode} onChange={setMode} options={[['simple', 'Resumen'], ['detalle', 'Detalle']]} /></div>
      <div className="subnav" role="tablist" aria-label="Vistas de detalle">
        {([['resumen', 'Adherencia'], ['ejercicios', 'Ejercicios'], ['carga', 'Carga'], ['evaluaciones', 'Evaluaciones'], ['revisar', 'Revisar']] as Array<[View, string]>).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)}>
            {l}{k === 'revisar' && mon?.review.length ? <span className="cnt">{mon.review.length}</span> : null}
          </button>
        ))}
      </div>
      {err && <p className="err">No se pudo cargar el monitoreo: {err}</p>}

      {view === 'resumen' && (
        <>
          {!mon ? <Skeleton /> : w && (
            <section className="card">
              <h2>Adherencia y frecuencia</h2>
              <div className="winsel"><Seg small value={win} onChange={setWin} options={(['7d', '28d', 'todo'] as Win[]).map((k) => [k, WIN_LABEL[k]])} /></div>
              <Overview w={w} onReview={() => setView('revisar')} pending={mon.review.length}
                onLoad={() => { setLoadPeriod({ kind: win as PeriodKind, anchor: null }); setView('carga'); window.scrollTo({ top: 0 }); }} />
            </section>
          )}
          <div className="sect-lab">Lo anotado en las rutinas</div>
          <ProgressView progress={profile.progress} you={false} quality={quality} studentId={id} onQualityChanged={onQualityChanged} toast={toast} />
        </>
      )}

      {view === 'ejercicios' && (!mon ? <Skeleton /> : <ExerciseView mon={mon} />)}
      {view === 'carga' && (
        <LoadView studentId={id} studentName={profile.student.name} sessions={profile.sessions} period={loadPeriod} onPeriod={setLoadPeriod}
          toast={toast} onChanged={onQualityChanged} />
      )}
      {view === 'evaluaciones' && (
        <>
          <StudentEvals studentId={id} toast={toast} />
          {(profile.assessment_ids ?? []).length > 0 && <AssessmentsView ids={profile.assessment_ids ?? []} onOpen={onOpenAssessment} />}
        </>
      )}
      {view === 'revisar' && (!mon ? <Skeleton /> : <ReviewView mon={mon} />)}
    </>
  );
}

function Overview({ w, onReview, pending, onLoad }: { w: WindowSummary; onReview: () => void; pending: number; onLoad: () => void }) {
  const att = w.present + w.absent + w.sent;
  return (
    <>
      <div className="mstats">
        <div><b>{w.realized}</b><span>Sesiones hechas</span></div>
        <div><b>{w.per_week ?? '—'}</b><span>Por semana</span></div>
        <div><b>{att ? `${w.present}/${att}` : '—'}</b><span>Presentes</span></div>
        <div><b>{w.prescription.total ? `${w.prescription.done}/${w.prescription.total}` : '—'}</b><span>Ejercicios hechos</span></div>
      </div>
      <dl className="dl">
        <dt>Asistencia</dt>
        <dd>{att ? `${w.present} ${w.present === 1 ? 'presente' : 'presentes'}, ${w.absent} ${w.absent === 1 ? 'ausente' : 'ausentes'}${w.sent ? `, ${w.sent} con ejercicios enviados` : ''}.` : 'Sin clases registradas en el período.'}</dd>
        <dt>Cumplimiento</dt>
        <dd>{w.prescription.sessions
          ? `Hizo ${w.prescription.done} de ${w.prescription.total} ejercicios en ${w.prescription.sessions} ${w.prescription.sessions === 1 ? 'sesión' : 'sesiones'}.`
          : 'Sin sesiones hechas en el período.'}
          {w.partial ? ` ${w.partial} ${w.partial === 1 ? 'parcial' : 'parciales'}.` : ''}{w.modified ? ` ${w.modified} ${w.modified === 1 ? 'modificada' : 'modificadas'}.` : ''}
          {w.assigned_not_done ? ` ${w.assigned_not_done} ${w.assigned_not_done === 1 ? 'rutina asignada quedó' : 'rutinas asignadas quedaron'} sin hacer.` : ''}
        </dd>
      </dl>
      <div className="actions">
        <button className="btn" onClick={onLoad}>Ver carga</button>
        {pending > 0 && <button className="btn" onClick={onReview}>{pending} {pending === 1 ? 'punto' : 'puntos'} para revisar</button>}
      </div>
      <p className="hint">El trabajo por capacidad y el detalle de series están en Carga, con este mismo período.</p>
    </>
  );
}

// ── ejercicios: lo realizado, comparado sólo en condiciones comparables ──

const chartUnit = (u: string): 's' | 'kg' | 'reps' | null => (u === 's' ? 's' : u === 'kg' ? 'kg' : u === 'reps' || u === 'contactos' ? 'reps' : null);

function GroupCard({ g }: { g: CompareGroup }) {
  // Se grafica la medida que cambió (o la principal).
  const main = g.changes.find((c) => c.abs) ?? g.changes[0];
  const pts = main ? g.records.filter((r) => r.values[main.id] != null).map((r) => ({ date: r.day, value: r.values[main.id]! })) : [];
  const u = main ? chartUnit(main.unit) : null;
  return (
    <section className="card">
      <div className="card-h">
        <div>
          <div className="label">{TRACK_LABEL[g.tracking]}</div>
          <h3 style={{ margin: 0 }}>{cap(g.label)}</h3>
        </div>
        <span className={`pill${g.limited ? ' low' : ' ok'}`}>{g.limited ? 'Comparación limitada' : 'Comparable'}</span>
      </div>
      <p className="hint" style={{ marginTop: 4 }}>{g.conditions.join(' · ')}.</p>
      {g.reasons.length > 0 && <ul className="reasons">{g.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {u && pts.length > 1 && <LineChart points={pts} unit={u} />}
      {g.changes.length > 0 && (
        <div className="tbl-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead><tr><th>Medida</th><th>Base</th><th>Actual</th><th>Cambio</th></tr></thead>
            <tbody>
              {g.changes.map((c) => (
                <tr key={c.id}>
                  <td>{c.label} <small className="m">({c.unit})</small></td>
                  <td className="nw">{c.baseline ? `${n1(c.baseline.value)} · ${shortDate(c.baseline.day)}` : '—'}</td>
                  <td className="nw">{c.current ? `${n1(c.current.value)} · ${shortDate(c.current.day)}` : '—'}</td>
                  <td className="nw">{c.abs != null ? `${sgn(c.abs)} ${c.unit}${c.pct != null ? ` (${c.pct > 0 ? '+' : ''}${c.pct}%)` : ''}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="interp">{g.interpretation.map((t) => <p key={t}>{t}</p>)}</div>
      <details className="chlog">
        <summary>Registros ({g.records.length})</summary>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Fecha</th><th>Series</th><th>Esfuerzo</th><th>Dolor</th><th>Origen</th></tr></thead>
            <tbody>
              {[...g.records].reverse().map((r) => (
                <tr key={r.execution_id}>
                  <td className="nw">{shortDate(r.day)}</td>
                  <td className="m">{r.summary}{r.rom ? ` · ROM ${r.rom}` : ''}</td>
                  <td className="nw">{[r.rpe != null ? `RPE ${r.rpe}` : null, r.rir != null ? `RIR ${r.rir}` : null].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="nw">{r.pain != null ? `${r.pain}/10` : '—'}</td>
                  <td className="nw">{r.from_plan ? 'Planificación' : `${r.data_quality === 'incompleto' ? 'Incompletos' : 'Completos'} · corregido por ${r.source === 'coach' ? 'el profe' : 'el alumno'}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function ExerciseView({ mon }: { mon: Monitoring }) {
  const [cat, setCat] = useState<CapacityId | 'todas'>('todas');
  const list = mon.exercises.filter((e) => cat === 'todas' || e.capacity === cat);
  const [sel, setSel] = useState<string | null>(null);
  const cur = list.find((e) => e.key === sel) ?? list[0];
  const caps = [...new Set(mon.exercises.map((e) => e.capacity).filter((c): c is CapacityId => Boolean(c)))];
  if (!mon.exercises.length) {
    return (
      <section className="card">
        <h2>Todavía no hay sesiones hechas</h2>
        <p className="hint">Cuando guardes una sesión como hecha, acá se ve la evolución de cada ejercicio con lo que cargaste en la planificación, comparando sólo en las mismas condiciones.</p>
      </section>
    );
  }
  return (
    <>
      {caps.length > 1 && (
        <div className="filters" role="group" aria-label="Filtrar por capacidad">
          <button className="tog" aria-pressed={cat === 'todas'} onClick={() => setCat('todas')}>Todas</button>
          {caps.map((c) => (
            <button key={c} className="tog" aria-pressed={cat === c} style={{ ['--c' as string]: `var(--cap-${c})` }} onClick={() => setCat(c)}><i aria-hidden="true" />{CAP_LABEL[c]}</button>
          ))}
        </div>
      )}
      {cur && (
        <>
          <select className="full" value={cur.key} onChange={(e) => setSel(e.target.value)} aria-label="Ejercicio">
            {list.map((e) => <option key={e.key} value={e.key}>{e.name} · {e.records} {e.records === 1 ? 'registro' : 'registros'}</option>)}
          </select>
          {cur.transitions.length > 0 && (
            <div className="phase" style={{ marginTop: 10 }}>
              <span className="ph-tag">Cambios</span>
              <div>{cur.transitions.map((t) => <div key={t.day + t.to}>El {shortDate(t.day)} pasó de {t.from} a {t.to}. No se compara directamente con lo anterior.</div>)}</div>
            </div>
          )}
          {cur.groups.map((g) => <GroupCard key={g.key} g={g} />)}
        </>
      )}
    </>
  );
}

// ── carga ──

// ── evaluaciones formales (aparte) ──

function AssessmentsView({ ids, onOpen }: { ids: string[]; onOpen: (id: string) => void }) {
  const [list, setList] = useState<AssessmentSummary[] | null>(null);
  useEffect(() => {
    v3api<{ assessments: AssessmentSummary[] }>('/assessments').then((r) => setList(r.assessments.filter((a) => ids.includes(a.assessment_id))))
      .catch(() => setList([]));
  }, [ids]);
  return (
    <section className="card">
      <h2>Evaluaciones del modelo anterior</h2>
      <p className="hint">Hechas con el sistema OS v3.0. Quedan guardadas para consulta.</p>
      {!list ? <Skeleton /> : list.length ? (
        <div className="rows">
          {[...list].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).map((a) => (
            <button key={a.assessment_id} className="frow" onClick={() => onOpen(a.assessment_id)}>
              <span className="fw">
                <b>{shortDate(a.timestamp.slice(0, 10))} {a.timestamp.slice(0, 4)}</b>
                <small>{a.health_status === 'BLOCKED' ? 'Bloqueada por health gates' : a.p1_domain ? `P1: ${DOMAIN_ES[a.p1_domain]}` : 'Sin P1'}
                  {a.coach_confirmed === true ? ' · confirmada' : a.coach_confirmed === false ? ' · con override' : ' · pendiente'}</small>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

// ── para revisar y cambios de la programación ──

function ReviewView({ mon }: { mon: Monitoring }) {
  const c = mon.coverage;
  return (
    <>
      <section className="card">
        <h2>Para revisar</h2>
        <p className="hint">Patrones descriptivos con los registros que los respaldan. No son alertas automáticas ni diagnósticos: la decisión es tuya.</p>
        {mon.review.length ? (
          <div className="review">
            {mon.review.map((r) => (
              <details key={r.kind + r.title} className="rv">
                <summary><b>{r.title}</b><small>{r.detail}</small></summary>
                <ul>{r.evidence.map((e, i) => <li key={i}><span className="nw">{shortDate(e.day)}</span> {e.text}</li>)}</ul>
              </details>
            ))}
          </div>
        ) : <p className="hint">Nada para revisar en las últimas 4 semanas con los datos que hay.</p>}
        <p className="hint" style={{ fontSize: 12 }}>
          Datos: {c.realized} sesiones hechas, tomadas de la planificación{c.with_records ? ` (${c.with_records} con correcciones a mano)` : ''}{c.with_srpe ? `; ${c.with_srpe} con el esfuerzo que respondió el alumno` : ''}.
        </p>
      </section>
      <section className="card">
        <h2>Cambios en la programación</h2>
        <p className="hint">Qué cambió al editar una sesión, cuándo y el motivo que dejaste.</p>
        {mon.changes.length ? (
          <div className="review">
            {mon.changes.map((x, i) => (
              <div key={i} className="chg">
                <div className="chg-h">
                  <b>{x.session_day ? `Sesión del ${shortDate(x.session_day)}` : 'Sesión'}</b>
                  <small>editada el {shortDate(x.at.slice(0, 10))}{x.category ? ` · ${CAT_LABEL[x.category]}` : ''}</small>
                </div>
                {x.reason && <p className="qnote">“{x.reason}”</p>}
                <ul>{x.lines.map((l) => <li key={l}>{l}</li>)}</ul>
                {x.context && <small className="m">{x.context}</small>}
              </div>
            ))}
          </div>
        ) : <p className="hint">Sin cambios registrados todavía.</p>}
      </section>
    </>
  );
}
