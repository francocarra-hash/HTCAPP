import { useState } from 'react';
import { ApiError } from '../api';
import { CAP_LABEL, CAPACITIES, CapacityId, coachApi, Option, PendingExercise, ReviewData, ValidateItem } from './data';
import { CapTag, Icon, Sheet } from './ui';

/** Patrón y músculos se muestran para el trabajo de fuerza y potencia (en la carga cuentan los de fuerza). */
const strength = (c: CapacityId | null): boolean => c === 'fuerza' || c === 'potencia';

interface Row {
  key: string; name: string; capacity: CapacityId | null; pattern: string; main: string[]; secondary: string[];
  /** De dónde salió lo que se ve antes de que el profe toque nada. */
  origin: string; open: boolean; done: boolean; busy: boolean;
}

const originOf = (p: PendingExercise): string => {
  if (p.hint_from) return `Tomado de «${p.hint_from}», que ya validaste`;
  const sources = [p.capacity_source, p.pattern_source, p.muscles_source];
  if (!p.capacity) return 'Sin sugerencia';
  if (sources.includes('auto')) return sources.includes('coach') ? 'Parte guardada por vos, parte sugerida por el nombre' : 'Sugerido por el nombre';
  return 'Guardado por vos, sin validar';
};
/** Qué le falta para poder confirmarla junto con las demás. */
const missingOf = (r: Row): string | null =>
  !r.capacity ? 'Falta elegir la capacidad' : r.capacity === 'fuerza' && !r.main.length ? 'Falta al menos un músculo principal' : null;
const toItem = (r: Row): ValidateItem => ({
  key: r.key, name: r.name, capacity: r.capacity, pattern: r.pattern || null,
  muscles: r.main.length || r.secondary.length ? { main: r.main, secondary: r.secondary } : null,
});
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * Revisión de la clasificación de los ejercicios que el profe todavía no validó.
 * Todo viene precargado con la sugerencia; se confirma de una, se corrige uno por uno o se deja
 * para después. Lo confirmado queda validado para siempre y actualiza a todos los alumnos.
 */
export function ClassReview({ data, intro, onClose }: {
  data: ReviewData; intro?: string;
  /** Cierra la ventana: cuántos ejercicios quedaron validados (0 si se pospuso todo). */
  onClose: (validated: number) => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => data.pending.map((p) => {
    const row: Row = {
      key: p.key, name: p.name, capacity: p.capacity, pattern: p.pattern ?? '',
      main: p.muscles?.main ?? [], secondary: (p.muscles?.secondary ?? []).filter((x) => !(p.muscles?.main ?? []).includes(x)),
      origin: originOf(p), open: false, done: false, busy: false,
    };
    // Lo que no se puede confirmar tal cual se muestra abierto, listo para completar.
    return { ...row, open: Boolean(missingOf(row)) };
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const patch = (key: string, p: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const label = (list: Option[], id: string): string => list.find((x) => x.id === id)?.label ?? id;

  const done = rows.filter((r) => r.done).length;
  const ready = rows.filter((r) => !r.done && !missingOf(r));
  const left = rows.length - done;

  const confirm = async (which: Row[]) => {
    if (!which.length) return;
    const keys = new Set(which.map((r) => r.key));
    setErr(''); setBusy(true);
    setRows((all) => all.map((r) => (keys.has(r.key) ? { ...r, busy: true } : r)));
    try {
      await coachApi.validateExercises(which.map(toItem));
      const after = rows.map((r) => (keys.has(r.key) ? { ...r, done: true, open: false, busy: false } : r));
      setRows(after);
      // Con todo validado no queda nada por hacer: se cierra sola.
      if (after.every((r) => r.done)) onClose(after.length);
    } catch (e) {
      setErr((e as ApiError).message || 'No se pudo guardar. Probá de nuevo.');
      setRows((all) => all.map((r) => (keys.has(r.key) ? { ...r, busy: false } : r)));
    } finally { setBusy(false); }
  };

  // Un músculo va en una sola lista: al marcarlo en una, sale de la otra.
  const toggle = (r: Row, list: 'main' | 'secondary', id: string) => {
    const other = list === 'main' ? 'secondary' : 'main';
    const has = r[list].includes(id);
    patch(r.key, { [list]: has ? r[list].filter((x) => x !== id) : [...r[list], id], [other]: has ? r[other] : r[other].filter((x) => x !== id) } as Partial<Row>);
  };

  return (
    <Sheet title="Revisar clasificación" onClose={() => onClose(done)}>
      <div className="clv" data-testid="revision">
        <p className="hint" style={{ margin: 0 }}>
          {intro ?? 'La rutina ya quedó guardada.'} {rows.length === 1 ? 'Este ejercicio todavía no tiene' : `Estos ${rows.length} ejercicios todavía no tienen`} la clasificación validada por vos.
          Confirmala una vez y no se vuelve a pedir: vale para todos tus alumnos y recalcula la carga.
        </p>
        {rows.map((r) => {
          const missing = missingOf(r);
          const str = strength(r.capacity);
          return (
            <section key={r.key} className={`clv-card${r.done ? ' is-done' : ''}`} data-testid="revision-ejercicio">
              <div className="clv-head">
                <b>{r.name}</b>
                {r.done
                  ? <span className="clv-ok">{Icon.check} Validado</span>
                  : <button type="button" className="btn ghost sm" onClick={() => patch(r.key, { open: !r.open })} aria-expanded={r.open}>{r.open ? 'Listo' : 'Editar'}</button>}
              </div>
              {!r.open && (
                <div className="clv-sum">
                  <div className="clv-line">
                    {r.capacity ? <CapTag id={r.capacity} label={CAP_LABEL[r.capacity]} /> : <span className="tag">sin capacidad</span>}
                    {str && <span>{r.pattern ? label(data.patterns, r.pattern) : 'Sin patrón'}</span>}
                  </div>
                  {str && (
                    <div className="clv-mus">
                      <span><i>Principales</i> {r.main.length ? r.main.map((x) => label(data.muscles, x)).join(', ') : '—'}</span>
                      <span><i>Secundarios</i> {r.secondary.length ? r.secondary.map((x) => label(data.muscles, x)).join(', ') : '—'}</span>
                    </div>
                  )}
                </div>
              )}
              {r.open && !r.done && (
                <div className="clv-edit">
                  <div className="field full">
                    <label htmlFor={`clv-cap-${r.key}`}>Capacidad</label>
                    <select id={`clv-cap-${r.key}`} value={r.capacity ?? ''} onChange={(e) => patch(r.key, { capacity: (e.target.value || null) as CapacityId | null })}>
                      <option value="">Sin definir</option>
                      {CAPACITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                    </select>
                  </div>
                  {str ? (
                    <>
                      <div className="field full">
                        <label htmlFor={`clv-pat-${r.key}`}>Patrón de movimiento</label>
                        <select id={`clv-pat-${r.key}`} value={r.pattern} onChange={(e) => patch(r.key, { pattern: e.target.value })}>
                          <option value="">Sin patrón</option>
                          {data.patterns.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                        </select>
                      </div>
                      <div className="field full">
                        <span className="lab">Músculos principales · 1 serie cada uno</span>
                        <div className="chipset" role="group" aria-label={`Músculos principales de ${r.name}`}>
                          {data.muscles.map((x) => <button key={x.id} type="button" className="tog sm" aria-pressed={r.main.includes(x.id)} onClick={() => toggle(r, 'main', x.id)}>{x.label}</button>)}
                        </div>
                      </div>
                      <div className="field full">
                        <span className="lab">Músculos secundarios · media serie cada uno</span>
                        <div className="chipset" role="group" aria-label={`Músculos secundarios de ${r.name}`}>
                          {data.muscles.filter((x) => !r.main.includes(x.id)).map((x) => <button key={x.id} type="button" className="tog sm" aria-pressed={r.secondary.includes(x.id)} onClick={() => toggle(r, 'secondary', x.id)}>{x.label}</button>)}
                        </div>
                      </div>
                    </>
                  ) : r.capacity && <p className="hint" style={{ margin: 0 }}>En {CAP_LABEL[r.capacity].toLowerCase()} la carga no se cuenta por patrón ni por músculo: con la capacidad alcanza.</p>}
                </div>
              )}
              {!r.done && (
                <div className="clv-foot">
                  <small className={missing ? 'warn-t' : ''}>{missing ?? r.origin}</small>
                  <button type="button" className="btn sm" disabled={busy || Boolean(missing)} onClick={() => confirm([r])}>{r.busy ? 'Guardando…' : 'Confirmar'}</button>
                </div>
              )}
            </section>
          );
        })}
        {err && <p className="err">{err}</p>}
        <small className="hint clv-note">Lo que dejes para después queda en Ejercicios, en «Pendientes».</small>
        <div className="clv-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => onClose(done)} data-testid="revision-posponer">Más tarde</button>
          {ready.length > 0 && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => confirm(ready)} data-testid="revision-confirmar-todas">
              {busy ? 'Guardando…' : ready.length === left ? (left === 1 ? 'Confirmar' : `Confirmar las ${left}`) : `Confirmar ${plural(ready.length, 'completa', 'completas')}`}
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
