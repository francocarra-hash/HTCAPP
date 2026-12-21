/*
 * Progreso del alumno (v2): una sola pantalla con cuatro apartados que se
 * despliegan de a uno — Proceso, Avances, Entrenamiento y Constancia.
 *
 * No hay datos propios: Proceso sale de la evaluación publicada, los informes y
 * el Perfil; Avances y Entrenamiento, de los mismos cálculos que Carga (ya
 * filtrados en el servidor); Constancia, de las sesiones hechas.
 * El panel del profe no usa este archivo.
 */
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays, Advances, CAP_INFO, cap, CapacityId, EvalAdvance, FeaturedAdvance, firstName, fmtValue, longDate, MarkSeries, MONTH_NAMES, monthShort,
  Profile, Session, shortDate, StoredReport, StudentCapacityLoad, StudentCycle, studentApi, StudentLoad, StudentLoadLine, todayIso, Unit,
} from './data';
import { ReportScreen } from './Report';
import { RoutineCompact } from './RoutineView';
import { advanceText, isDone } from './Today';
import { TimeStatsBlock } from './Tiempo';
import { Icon, Seg, Sheet, Skeleton } from './ui';

export type ProgSection = 'proceso' | 'avances' | 'entrenamiento' | 'constancia';
type Period = 'semana' | '28d';

const MILESTONES = [10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000];
const SIDE: Record<string, string> = { both: '', L: 'Izquierda', R: 'Derecha' };
const UNIT_NAME: Record<Unit, string> = { s: 'Sostén', reps: 'Repeticiones', kg: 'Carga' };
const num = (v: number): string => String(Math.round(v * 10) / 10).replace('.', ',');
const val = (v: number | null, u: Unit): string => (v == null ? '—' : u === 'reps' ? `${num(v)} ${v === 1 ? 'rep' : 'reps'}` : fmtValue(v, u));
const deltaShort = (d: number, u: string): string => (u === 's' ? `${d >= 60 ? fmtValue(d, 's') : `${num(d)} s`} más` : u === 'kg' ? `${num(d)} kg más` : `${num(d)} ${d === 1 ? 'rep' : 'reps'} más`);
const firstSentence = (t: string): string => (t.split(/(?<=[.!?])\s+/)[0] ?? t).replace(/\.$/, '').trim();
const dayShort = (d: string): string => cap(longDate(d).replace(/ de \w+( de \d+)?$/, ''));

/** La mejora que se destaca: primero la publicada en la evaluación vigente; si no, la de la rutina. */
type Feat = { source: 'evaluacion'; a: EvalAdvance } | { source: 'rutina'; f: FeaturedAdvance } | null;
export function pickFeat(adv: Advances | null, evalAdv: EvalAdvance[]): Feat {
  const ev = evalAdv.find((a) => a.current);
  if (ev) return { source: 'evaluacion', a: ev };
  if (adv?.featured?.kind === 'mejora') return { source: 'rutina', f: adv.featured };
  const old = evalAdv[0];
  if (old) return { source: 'evaluacion', a: old };
  return adv?.featured ? { source: 'rutina', f: adv.featured } : null;
}

function Row({ id, title, summary, open, onToggle, children }: {
  id: ProgSection; title: string; summary: ReactNode; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const was = useRef(open);
  // Al abrir, el título elegido queda a la vista aunque se haya cerrado otro apartado arriba.
  useEffect(() => {
    if (open && !was.current) {
      const el = ref.current;
      if (el) window.requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
    }
    was.current = open;
  }, [open]);
  return (
    <section ref={ref} className={`pg-sec ${id}${open ? ' open' : ''}`}>
      <button className="pg-row" aria-expanded={open} aria-controls={`pg-${id}`} onClick={onToggle}>
        <span className="pg-t">{title}</span>
        <b className="pg-s">{summary}</b>
        <i className="pg-pm" aria-hidden="true">{open ? '−' : '+'}</i>
      </button>
      {open && <div className="pg-body" id={`pg-${id}`}>{children}</div>}
    </section>
  );
}

const Tag = ({ children }: { children: ReactNode }) => <span className="pg-tag">{children}</span>;

export function StudentProgressV2({ profile, cycles, evalAdvances, advances, coachName, open, onOpen, onToday, onRecord, onHistory, onSeen, version }: {
  profile: Profile;
  cycles: StudentCycle[] | null; evalAdvances: EvalAdvance[];
  advances: Advances | null;
  coachName: string | null;
  open: ProgSection | null; onOpen: (s: ProgSection | null) => void;
  onToday: () => void;
  /** «Anotar lo que hice»: abre el registro de Historial. */
  onRecord: (s: Session) => void;
  onHistory: (s: Session) => void;
  onSeen: (reportId: string) => void;
  /** Cambia cuando se corrigió algo: lo calculado se vuelve a pedir. */
  version: number;
}) {
  const toggle = (s: ProgSection) => onOpen(open === s ? null : s);
  const coach = coachName ? firstName(coachName) : 'tu profe';
  const s = profile.student;
  const { stats } = profile.progress;
  const today = todayIso();

  // ── Proceso ──
  const cycle = cycles?.[0] ?? null;
  const reports = profile.reports ?? [];
  const focus = cycle ? firstSentence(cycle.practice) || cycle.title : s.goal?.trim() || '';
  const [report, setReport] = useState<StoredReport | null>(null);
  const [olderReports, setOlderReports] = useState(false);
  const openReport = (r: StoredReport) => {
    setReport(r);
    if (!r.seen_at) studentApi.reportSeen(r.id).catch(() => undefined);
  };
  const stage = s.process?.find((p) => p.status === 'current') ?? null;
  // El detalle no repite la frase del resumen: de las prioridades se muestra lo que sigue al foco.
  const priorities = cycle ? (cycle.practice.startsWith(focus) ? cycle.practice.slice(focus.length).replace(/^[.\s]+/, '') : cycle.practice).trim() : '';

  // ── Avances ──
  const feat = pickFeat(advances, evalAdvances);
  const [marks, setMarks] = useState(false);
  const [evalsOpen, setEvalsOpen] = useState(false);
  const advSummary = !advances && !evalAdvances.length ? '…'
    : !feat ? 'Acá vas a ver tus primeros avances'
    : feat.source === 'evaluacion' ? `${feat.a.name} · ${deltaShort(feat.a.delta, feat.a.unit)}${feat.a.current ? '' : ` · ${shortDate(feat.a.to.date)}`}`
    : feat.f.kind === 'mejora' ? `${feat.f.name} · ${deltaShort(feat.f.delta ?? 0, feat.f.unit)}${feat.f.recent ? '' : ` · ${shortDate(feat.f.to.date)}`}`
    : feat.f.kind === 'partida' ? `${feat.f.name} · punto de partida`
    : `${feat.f.name} · ${feat.f.to.value != null ? val(feat.f.to.value, feat.f.unit) : feat.f.to.text}`;

  // ── Entrenamiento ──
  const monday = addDays(today, -((new Date(`${today}T12:00:00`).getDay() + 6) % 7));
  const doneSessions = useMemo(() => profile.sessions.filter((x) => isDone(profile, x)), [profile]);
  const weekN = doneSessions.filter((x) => x.date >= monday && x.date <= addDays(monday, 6)).length;
  const [period, setPeriod] = useState<Period>('semana');

  // ── Constancia ──
  const first = stats.first_date;
  const sinceLabel = first ? `${MONTH_NAMES[Number(first.slice(5, 7)) - 1]}${first.slice(0, 4) !== today.slice(0, 4) ? ` de ${first.slice(0, 4)}` : ''}` : '';
  const constSummary = !stats.sessions ? 'Tu primera sesión va a aparecer acá'
    : stats.streak_weeks >= 2 ? `${stats.streak_weeks} semanas seguidas`
    : stats.sessions === 1 ? `Primera sesión: ${shortDate(first!)}`
    : `${stats.sessions} sesiones desde ${sinceLabel}`;

  return (
    <div className="pg">
      <Row id="proceso" title="Proceso" open={open === 'proceso'} onToggle={() => toggle('proceso')}
        summary={cycles === null ? '…' : focus || 'Todavía no hay un foco compartido'}>
        {!focus ? (
          <p className="pg-p">Tu foco va a aparecer acá cuando {coach} lo publique. Mientras tanto, tu rutina sigue en Hoy.</p>
        ) : cycle ? (
          <dl className="pg-dl">
            {cycle.title && cycle.title !== focus && <div><dt>Objetivo del ciclo</dt><dd>{cycle.title}</dd></div>}
            {priorities && <div><dt>Prioridades</dt><dd>{priorities}</dd></div>}
            {cycle.why && <div><dt>Por qué</dt><dd>{cycle.why}</dd></div>}
            {cycle.how && <div><dt>Próximo desafío</dt><dd>{cycle.how}</dd></div>}
            {stage && <div><dt>Etapa actual</dt><dd>{stage.title}{stage.description ? `. ${stage.description}` : ''}</dd></div>}
            {cycle.review_on && <div><dt>Revisión</dt><dd>{cap(longDate(cycle.review_on))}</dd></div>}
          </dl>
        ) : (
          <>
            {stage && <dl className="pg-dl"><div><dt>Etapa actual</dt><dd>{stage.title}{stage.description ? `. ${stage.description}` : ''}</dd></div></dl>}
            <p className="pg-p">Es tu objetivo general. Cuando {coach} publique una evaluación, acá vas a ver el foco del ciclo y el próximo desafío.</p>
          </>
        )}
        {reports.length > 0 && (
          <div className="pg-fb">
            <button className="pg-link strong" onClick={() => openReport(reports[0]!)}>
              <span><b>Leer devolución</b><small>{cap(longDate(reports[0]!.published_at.slice(0, 10)))}{reports[0]!.seen_at ? '' : ' · nueva'}</small></span>{Icon.chev}
            </button>
            {reports.length > 1 && (
              <>
                <button className="pg-more" onClick={() => setOlderReports(!olderReports)} aria-expanded={olderReports}>
                  {olderReports ? 'Ocultar anteriores' : `Devoluciones anteriores (${reports.length - 1})`}
                </button>
                {olderReports && reports.slice(1).map((r) => (
                  <button key={r.id} className="pg-link" onClick={() => openReport(r)}>
                    <span><b>Semanas {r.data.week_from} a {r.data.week_to}</b><small>{cap(longDate(r.published_at.slice(0, 10)))}</small></span>{Icon.chev}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </Row>

      <Row id="avances" title="Avances" open={open === 'avances'} onToggle={() => toggle('avances')} summary={advSummary}>
        {!advances && !feat ? <Skeleton /> : !feat ? (
          <p className="pg-p">Cuando tengas dos registros del mismo ejercicio, en las mismas condiciones, acá vas a ver cuánto cambió.</p>
        ) : feat.source === 'evaluacion' ? (
          <Compare name={feat.a.name} unit={feat.a.unit as Unit} side={feat.a.side} conditions={null}
            from={{ date: feat.a.from.date, value: feat.a.from.value }} to={{ date: feat.a.to.date, value: feat.a.to.value }}
            note={advanceText({ unit: feat.a.unit, from: feat.a.from, to: feat.a.to, delta: feat.a.delta }, 'evaluacion').line} tag="En tu evaluación" />
        ) : feat.f.kind === 'mejora' ? (
          <Compare name={feat.f.name} unit={feat.f.unit} side={feat.f.side} conditions={feat.f.conditions} from={feat.f.from} to={feat.f.to}
            note={advanceText(feat.f, 'rutina').line} tag={feat.f.estimated ? 'Según el plan' : null} />
        ) : (
          <Compare name={feat.f.name} unit={feat.f.unit} side={feat.f.side} conditions={feat.f.conditions} from={null} to={feat.f.to}
            head={feat.f.kind === 'partida' ? 'Punto de partida' : 'Último registro'} tag={feat.f.estimated ? 'Según el plan' : null}
            note={feat.f.kind === 'partida' ? 'Con el próximo registro en las mismas condiciones vas a poder comparar.' : 'Todavía no hay dos registros comparables que muestren una mejora.'} />
        )}
        <div className="pg-links">
          {advances && advances.series.length > 0 && (
            <button className="pg-link" onClick={() => setMarks(true)}><span><b>Ver otras marcas</b></span>{Icon.chev}</button>
          )}
          {cycles && cycles.length > 0 && (
            <button className="pg-link" onClick={() => setEvalsOpen(true)}><span><b>Evaluaciones publicadas</b></span>{Icon.chev}</button>
          )}
        </div>
      </Row>

      <Row id="entrenamiento" title="Entrenamiento" open={open === 'entrenamiento'} onToggle={() => toggle('entrenamiento')}
        summary={weekN ? `${weekN} ${weekN === 1 ? 'sesión' : 'sesiones'} esta semana` : doneSessions.length ? 'Todavía sin sesiones esta semana' : 'Tu primera sesión va a aparecer acá'}>
        <Training profile={profile} period={period} onPeriod={setPeriod} version={version} hasHistory={doneSessions.length > 0}
          onToday={onToday} onRecord={onRecord} onHistory={onHistory} />
      </Row>

      <Row id="constancia" title="Constancia" open={open === 'constancia'} onToggle={() => toggle('constancia')} summary={constSummary}>
        {!stats.sessions ? (
          <>
            <p className="pg-p">Cada sesión que hagas se suma acá, una sola vez.</p>
            <button className="btn primary wide" onClick={onToday}>Ir a Hoy</button>
          </>
        ) : (
          <>
            <Constancy profile={profile} />
            <h3 className="pg-sub">Tiempo de entrenamiento</h3>
            <TimeStatsBlock version={version} />
          </>
        )}
      </Row>

      {report && <ReportScreen report={report} onClose={() => { if (!report.seen_at) onSeen(report.id); setReport(null); }} />}
      {marks && advances && <MarksSheet advances={advances} variants={profile.progress.variants ?? []} onClose={() => setMarks(false)} />}
      {evalsOpen && cycles && <EvalsSheet cycles={cycles} onClose={() => setEvalsOpen(false)} />}
    </div>
  );
}

/** Una comparación: ejercicio, unidad, las dos fechas y los dos valores. */
function Compare({ name, unit, side, conditions, from, to, note, tag, head }: {
  name: string; unit: Unit; side: string; conditions: string | null;
  from: { date: string; value: number } | null; to: { date: string; value: number | null; text?: string };
  note?: string; tag?: string | null; head?: string;
}) {
  const sub = [UNIT_NAME[unit], SIDE[side], conditions].filter(Boolean).join(' · ');
  return (
    <div className="pg-cmp">
      {head && <span className="pg-k">{head}</span>}
      <b className="pg-name">{name}</b>
      <span className="pg-sub">{sub}{tag && <> <Tag>{tag}</Tag></>}</span>
      <div className={`pg-vs${from ? '' : ' one'}`}>
        {from && <div><span>{shortDate(from.date)}</span><b>{val(from.value, unit)}</b></div>}
        <div className="to"><span>{shortDate(to.date)}</span><b>{to.value != null ? val(to.value, unit) : to.text ?? '—'}</b></div>
      </div>
      {note && <p className="pg-p">{note}</p>}
    </div>
  );
}

// ── otras marcas ────────────────────────────────────────────────────────────

function MarksSheet({ advances, variants, onClose }: {
  advances: Advances; variants: NonNullable<Profile['progress']['variants']>; onClose: () => void;
}) {
  const [order, setOrder] = useState<'recientes' | 'az'>('recientes');
  const [openKey, setOpenKey] = useState<string | null>(null);
  // Un ejercicio puede tener varias series (por lado o por condiciones): se agrupan sin mezclarse.
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; last: string; series: MarkSeries[] }>();
    for (const x of advances.series) {
      const g = m.get(x.key) ?? { key: x.key, name: x.name, last: x.last.date, series: [] };
      g.series.push(x);
      if (x.last.date > g.last) { g.last = x.last.date; g.name = x.name; }
      m.set(x.key, g);
    }
    const list = [...m.values()];
    return order === 'az' ? list.sort((a, b) => a.name.localeCompare(b.name)) : list.sort((a, b) => b.last.localeCompare(a.last) || a.name.localeCompare(b.name));
  }, [advances, order]);
  const current = groups.find((g) => g.key === openKey);
  if (current) {
    return (
      <Sheet title={current.name} onClose={onClose}>
        <button className="linkbtn back" onClick={() => setOpenKey(null)}>{Icon.back} Todas las marcas</button>
        {current.series.map((x) => <SeriesBlock key={x.id} s={x} many={current.series.length > 1} />)}
      </Sheet>
    );
  }
  return (
    <Sheet title="Tus marcas" onClose={onClose}>
      <Seg small value={order} onChange={setOrder} options={[['recientes', 'Recientes'], ['az', 'A–Z']]} />
      <div className="pg-list">
        {groups.map((g) => {
          const main = g.series.find((x) => x.sense) ?? g.series[0]!;
          return (
            <button key={g.key} className="pg-link" onClick={() => setOpenKey(g.key)}>
              <span>
                <b>{g.name}</b>
                <small>
                  {main.sense && main.best ? `Mejor: ${val(main.best.value, main.unit)} · ` : ''}Último: {main.last.value != null ? val(main.last.value, main.unit) : main.last.text} · {shortDate(g.last)}
                </small>
              </span>{Icon.chev}
            </button>
          );
        })}
      </div>
      {variants.length > 0 && (
        <>
          <h3 className="pg-h3">Cambios de variante</h3>
          <p className="hint" style={{ marginTop: 2 }}>Pasar a una variante más difícil es un hito. Entre variantes no se comparan números.</p>
          <div className="pg-list">
            {variants.map((v) => (
              <div key={`${v.from}-${v.to}`} className="pg-hito"><b>{v.to}</b><small>Venías de {v.from} · desde el {shortDate(v.date)}</small></div>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}

function SeriesBlock({ s, many }: { s: MarkSeries; many: boolean }) {
  const head = [UNIT_NAME[s.unit], SIDE[s.side], s.conditions].filter(Boolean).join(' · ');
  const sameBestLast = s.best && s.best.date === s.last.date && s.best.session_id === s.last.session_id;
  return (
    <section className="pg-series">
      {(many || s.conditions || s.side !== 'both') && <span className="pg-k">{head}</span>}
      {s.sense && s.best ? (
        <div className="pg-vs">
          <div className="to"><span>Mejor marca · {shortDate(s.best.date)}</span><b>{val(s.best.value, s.unit)}</b></div>
          <div><span>Último intento · {shortDate(s.last.date)}</span><b>{sameBestLast ? 'Es tu mejor marca' : val(s.last.value, s.unit)}</b></div>
        </div>
      ) : null}
      {s.caveat && <p className="pg-p">{s.caveat}</p>}
      {s.timed && <p className="pg-p">{s.timed.have} de {s.timed.of} registros incluyen duración.</p>}
      <ul className="pg-recs">
        {[...s.records].reverse().map((r) => (
          <li key={r.session_id}>
            <span>{shortDate(r.date)}{r.date.slice(0, 4) !== todayIso().slice(0, 4) ? ` ${r.date.slice(0, 4)}` : ''}</span>
            <b>{r.text}</b>
            {r.origin === 'plan' && <Tag>Según el plan</Tag>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EvalsSheet({ cycles, onClose }: { cycles: StudentCycle[]; onClose: () => void }) {
  return (
    <Sheet title="Evaluaciones publicadas" onClose={onClose}>
      {cycles.map((c) => (
        <section className="pg-series" key={c.id}>
          <span className="pg-k">Ciclo {c.cycle} · {cap(longDate(c.date))}</span>
          <b className="pg-name">{c.title}</b>
          {c.results.length > 0 ? (
            <ul className="pg-recs">
              {c.results.map((r) => <li key={r.name + r.date}><span>{shortDate(r.date)}</span><b>{r.name}: {r.text}</b></li>)}
            </ul>
          ) : <p className="pg-p">En esta evaluación no se compartieron resultados numéricos.</p>}
          {(c.why || c.practice || c.how) && (
            <dl className="pg-dl">
              {c.why && <div><dt>Devolución</dt><dd>{c.why}</dd></div>}
              {c.practice && <div><dt>Qué vamos a practicar</dt><dd>{c.practice}</dd></div>}
              {c.how && <div><dt>Cómo sabremos que avanzaste</dt><dd>{c.how}</dd></div>}
            </dl>
          )}
        </section>
      ))}
    </Sheet>
  );
}

// ── entrenamiento ───────────────────────────────────────────────────────────

/** El número principal: el primero que está completo (si faltan tiempos, los minutos pasan a la aclaración). */
const mainMetric = (c: StudentCapacityLoad) => c.metrics.find((m) => !m.coverage) ?? c.metrics[0];
const metricText = (c: StudentCapacityLoad): string => {
  const m = mainMetric(c);
  if (!m) return `${c.lines.done} ${c.lines.done === 1 ? 'ejercicio' : 'ejercicios'}`;
  if (m.id === 'hold_s') return `${m.done >= 120 ? fmtValue(Math.round(m.done), 's') : `${num(m.done)} s`} de sostén`;
  if (m.id === 'min') return `${num(m.done)} min`;
  const one: Record<string, string> = { series: 'serie', días: 'día', sesiones: 'sesión', contactos: 'contacto', reps: 'repetición' };
  const many: Record<string, string> = { reps: 'repeticiones' };
  return `${num(m.done)} ${m.done === 1 ? one[m.unit] ?? m.unit : many[m.unit] ?? m.unit}`;
};
/** De dónde sale el número: todo anotado, todo estimado o una parte. */
const originOf = (c: StudentCapacityLoad): string | null =>
  (c.lines.from_plan === 0 ? null : c.lines.from_plan === c.lines.done ? 'Según el plan' : 'En parte según el plan');

function Training({ profile, period, onPeriod, version, hasHistory, onToday, onRecord, onHistory }: {
  profile: Profile; period: Period; onPeriod: (p: Period) => void; version: number; hasHistory: boolean;
  onToday: () => void; onRecord: (s: Session) => void; onHistory: (s: Session) => void;
}) {
  const [data, setData] = useState<Partial<Record<Period, StudentLoad>>>({});
  const [err, setErr] = useState('');
  const [capOpen, setCapOpen] = useState<CapacityId | null>(null);
  const [sessOpen, setSessOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  // Si se corrigió algo, lo calculado se descarta y se vuelve a pedir.
  useEffect(() => { setData({}); }, [version]);
  const load = data[period];
  useEffect(() => {
    if (load) return;
    let live = true;
    setErr('');
    studentApi.load(period).then((l) => { if (live) setData((d) => ({ ...d, [period]: l })); }).catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [period, load]);

  const session = sessionId ? profile.sessions.find((x) => x.id === sessionId) ?? null : null;
  const cap0 = load?.capacities.find((c) => c.id === capOpen) ?? null;
  const n = load?.sessions.length ?? 0;
  return (
    <>
      <Seg small value={period} onChange={onPeriod} options={[['semana', 'Esta semana'], ['28d', 'Últimos 28 días']]} />
      {err ? <p className="err">No se pudo cargar: {err}</p> : !load ? <Skeleton /> : !load.capacities.length && !n ? (
        period === 'semana' ? (
          <>
            <p className="pg-p">Todavía no hay sesiones hechas esta semana.</p>
            {hasHistory
              ? <button className="btn wide" onClick={() => onPeriod('28d')}>Ver últimos 28 días</button>
              : <button className="btn primary wide" onClick={onToday}>Ir a Hoy</button>}
          </>
        ) : (
          <>
            <p className="pg-p">{hasHistory ? 'No hay sesiones hechas en los últimos 28 días.' : 'Tu primera sesión va a aparecer acá.'}</p>
            <button className="btn primary wide" onClick={onToday}>Ir a Hoy</button>
          </>
        )
      ) : (
        <>
          <p className="pg-range">{shortDate(load.period.from)} al {shortDate(load.period.to)}</p>
          <div className="pg-list">
            {load.capacities.map((c) => {
              const partial = c.metrics.find((m) => m.coverage);
              const cov = partial?.coverage;
              const origin = originOf(c);
              const covText = cov && partial ? `${cov.have} de ${cov.of} ${cov.what}${partial !== mainMetric(c) ? ` (${num(partial.done)} ${partial.unit})` : ''}` : null;
              return (
                <button key={c.id} className="pg-cap" style={{ ['--c' as string]: `var(--cap-${c.id})` }} onClick={() => setCapOpen(c.id)}>
                  <i aria-hidden="true" />
                  <span className="n">{c.label}</span>
                  <b>{metricText(c)}</b>
                  {Icon.chev}
                  {(origin || cov) && (
                    <small>{[origin, covText].filter(Boolean).join(' · ')}</small>
                  )}
                </button>
              );
            })}
          </div>
          {!load.capacities.length && <p className="pg-p">Las sesiones de este período no tienen ejercicios clasificados por capacidad.</p>}
          {n > 0 && (
            <button className="pg-link" onClick={() => setSessOpen(true)}>
              <span><b>{n === 1 ? 'Ver la sesión' : n === 2 ? 'Ver las dos sesiones' : `Ver las ${n} sesiones`}</b></span>{Icon.chev}
            </button>
          )}
        </>
      )}
      {cap0 && load && <CapacitySheet c={cap0} period={period} range={`${shortDate(load.period.from)} al ${shortDate(load.period.to)}`} version={version}
        onSession={(id) => { setCapOpen(null); setSessionId(id); }} onClose={() => setCapOpen(null)} />}
      {sessOpen && load && !session && (
        <Sheet title={period === 'semana' ? 'Sesiones de esta semana' : 'Sesiones de los últimos 28 días'} onClose={() => setSessOpen(false)}>
          <div className="pg-list">
            {[...load.sessions].reverse().map((x) => (
              <button key={x.id} className="pg-link" onClick={() => setSessionId(x.id)}>
                <span><b>{x.title ?? dayShort(x.date)}</b><small>{cap(longDate(x.date))}</small></span>{Icon.chev}
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {session && (
        <Sheet title={session.title ?? dayShort(session.date)} onClose={() => setSessionId(null)}>
          {sessOpen && <button className="linkbtn back" onClick={() => setSessionId(null)}>{Icon.back} Sesiones</button>}
          <p className="hint" style={{ marginTop: 0 }}>{cap(longDate(session.date))}</p>
          <div className="pg-routine"><RoutineCompact routine={session.routine} viewer={firstName(profile.student.name)} /></div>
          <div className="actions">
            <button className="btn primary" onClick={() => onRecord(session)}>{Icon.note} Anotar lo que hice</button>
            <button className="btn" onClick={() => onHistory(session)}>Abrir en Historial</button>
          </div>
        </Sheet>
      )}
    </>
  );
}

function CapacitySheet({ c, period, range, version, onSession, onClose }: {
  c: StudentCapacityLoad; period: Period; range: string; version: number; onSession: (id: string) => void; onClose: () => void;
}) {
  const hasPatterns = Boolean(c.patterns?.length);
  const hasMuscles = Boolean(c.muscles?.length);
  const [view, setView] = useState<'patron' | 'musculo'>('patron');
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [lines, setLines] = useState<Record<string, StudentLoadLine[]>>({});
  const [err, setErr] = useState('');
  useEffect(() => { setLines({}); }, [version, period]);
  const fetchLines = (rowKey: string, f: { pattern?: string; muscle?: string }) => {
    if (lines[rowKey]) return;
    studentApi.loadLines(period, { capacity: c.id, ...f }).then((r) => setLines((p) => ({ ...p, [rowKey]: r.lines }))).catch((e: Error) => setErr(e.message));
  };
  const toggleRow = (rowKey: string, f: { pattern?: string; muscle?: string }) => {
    if (openRow === rowKey) { setOpenRow(null); return; }
    setOpenRow(rowKey);
    fetchLines(rowKey, f);
  };
  // Sin patrones (todo menos Fuerza): se abren directamente los ejercicios y sus sesiones.
  useEffect(() => { if (!hasPatterns) fetchLines('todo', {}); }, [hasPatterns, version, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const origin = (l: { from_plan: number; done: number }) => (l.from_plan === 0 ? null : l.from_plan >= l.done ? 'Según el plan' : `${num(l.from_plan)} según el plan`);
  const lineList = (rowKey: string) => {
    const ls = lines[rowKey];
    if (!ls) return err ? <p className="err">{err}</p> : <Skeleton />;
    if (!ls.length) return <p className="pg-p">Sin ejercicios en este período.</p>;
    return (
      <ul className="pg-recs lines">
        {ls.map((l, i) => (
          <li key={`${l.session_id}-${l.exercise_key}-${i}`}>
            <button onClick={() => onSession(l.session_id)} aria-label={`${l.name}, ${shortDate(l.day)}. Ver la sesión`}>
              <span>{shortDate(l.day)}</span>
              <b>{l.name}<small>{l.text}{l.estimated ? ' · según el plan' : ''}</small></b>
              {Icon.chev}
            </button>
          </li>
        ))}
      </ul>
    );
  };
  return (
    <Sheet title={c.label} onClose={onClose}>
      <p className="hint" style={{ marginTop: -6 }}>{period === 'semana' ? 'Esta semana' : 'Últimos 28 días'} · {range}</p>
      <p className="pg-p">{CAP_INFO[c.id].def}</p>
      {hasPatterns ? (
        <>
          {hasMuscles && <Seg small value={view} onChange={(v) => { setView(v); setOpenRow(null); }} options={[['patron', 'Por patrón'], ['musculo', 'Por músculo']]} />}
          {view === 'patron' || !hasMuscles ? (
            <div className="pg-list">
              {c.patterns!.map((p) => (
                <div key={p.id || 'sin'} className="pg-drill">
                  <button className="pg-link" aria-expanded={openRow === `p:${p.id}`} onClick={() => toggleRow(`p:${p.id}`, { pattern: p.id })}>
                    <span><b>{p.label}</b>{origin(p) && <small>{origin(p)}</small>}</span>
                    <em>{num(p.done)} {p.done === 1 ? 'serie' : 'series'}</em>{Icon.chev}
                  </button>
                  {openRow === `p:${p.id}` && lineList(`p:${p.id}`)}
                </div>
              ))}
            </div>
          ) : (
            <>
              <p className="pg-p">Series que trabajan cada músculo de forma directa. Un ejercicio aporta a varios músculos a la vez, así que estos números no se suman entre sí.</p>
              <div className="pg-list">
                {c.muscles!.map((m) => (
                  <div key={m.id} className="pg-drill">
                    <button className="pg-link" aria-expanded={openRow === `m:${m.id}`} onClick={() => toggleRow(`m:${m.id}`, { muscle: m.id })}>
                      <span><b>{m.label}</b>{m.estimated > m.direct && <small>≈ {num(m.estimated)} contando el aporte secundario (estimado)</small>}</span>
                      <em>{num(m.direct)} {m.direct === 1 ? 'directa' : 'directas'}</em>{Icon.chev}
                    </button>
                    {openRow === `m:${m.id}` && lineList(`m:${m.id}`)}
                  </div>
                ))}
              </div>
              {c.muscles_suggested > 0 && <p className="hint">En {c.muscles_suggested} {c.muscles_suggested === 1 ? 'ejercicio' : 'ejercicios'} los músculos se dedujeron del nombre.</p>}
            </>
          )}
        </>
      ) : lineList('todo')}
    </Sheet>
  );
}

// ── constancia ──────────────────────────────────────────────────────────────

function Constancy({ profile }: { profile: Profile }) {
  const { stats, months } = profile.progress;
  const today = todayIso();
  const nowKey = today.slice(0, 7);
  // Del primer mes con sesiones hasta el mes en curso: los meses sin sesiones se ven en cero.
  const all = useMemo(() => {
    const out = [...months];
    let [y, m] = (out[out.length - 1]?.month ?? nowKey).split('-').map(Number) as [number, number];
    for (let g = 0; g < 60 && `${y}-${String(m).padStart(2, '0')}` < nowKey; g++) {
      m++; if (m > 12) { m = 1; y++; }
      out.push({ month: `${y}-${String(m).padStart(2, '0')}`, count: 0 });
    }
    return out.slice(-12);
  }, [months, nowKey]);
  const max = Math.max(1, ...all.map((m) => m.count));
  const first = stats.first_date!;
  const since = `${MONTH_NAMES[Number(first.slice(5, 7)) - 1]}${first.slice(0, 4) !== today.slice(0, 4) ? ` de ${first.slice(0, 4)}` : ''}`;
  const next = MILESTONES.find((m) => m > stats.sessions);
  const reached = [...MILESTONES].reverse().find((m) => m <= stats.sessions);
  const nowName = cap(MONTH_NAMES[Number(nowKey.slice(5, 7)) - 1]!);
  return (
    <>
      <div className="pg-total"><b>{stats.sessions}</b><span>{stats.sessions === 1 ? 'sesión' : 'sesiones'} desde {since}</span></div>
      {stats.streak_weeks >= 2 && <p className="pg-p">{stats.streak_weeks} semanas seguidas con al menos una sesión.</p>}
      <div className="pg-bars" role="img" aria-label={`Sesiones por mes: ${all.map((m) => `${monthShort(m.month)} ${m.count}`).join(', ')}`}>
        {all.map((m) => (
          <div key={m.month} className={`${m.month === nowKey ? 'now' : ''}${m.count ? '' : ' zero'}`}>
            <b>{m.count}</b>
            <i style={{ height: `${m.count ? Math.max(8, (m.count / max) * 100) : 3}%` }} />
            <span>{monthShort(m.month)}</span>
          </div>
        ))}
      </div>
      <p className="pg-p">{nowName} sigue en curso.{months.length < all.length || all.some((m) => !m.count && m.month !== nowKey) ? ' Los meses en cero son meses sin sesiones registradas.' : ''}</p>
      {next && <p className="pg-p strong">{next - stats.sessions === 1 ? 'Falta 1 sesión' : `Faltan ${next - stats.sessions} sesiones`} para llegar a {next}.{reached ? ` Ya pasaste las ${reached}.` : ''}</p>}
    </>
  );
}
