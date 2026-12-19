import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api';
import { CAP_INFO, CAP_LABEL, CAPACITIES, CapacityId, coachApi, ExerciseBody, ExerciseEntry, fold, Option, shortDate } from './data';
import { embedOf, VideoBtn } from './social';
import { CapTag, Enter, Icon, Seg, Sheet, Skeleton, TopHeader } from './ui';

export function useLibrary(): [ExerciseEntry[], () => void] {
  const [list, setList] = useState<ExerciseEntry[]>([]);
  const load = useCallback(() => { coachApi.exercises().then((r) => setList(r.exercises)).catch(() => setList([])); }, []);
  useEffect(load, [load]);
  return [list, load];
}

const PAGE = 80;
const whoUses = (names: string[]): string =>
  names.length > 3 ? `${names.slice(0, 3).join(', ')} y ${names.length - 3} más` : names.join(', ');

export function ExerciseLibrary({ avatar, toast }: { avatar: ReactNode; toast: (m: string) => void }) {
  const [list, setList] = useState<ExerciseEntry[] | null>(null);
  const [q, setQ] = useState('');
  const [capSel, setCapSel] = useState<CapacityId | 'none' | null>(null);
  const [vid, setVid] = useState<'all' | 'with' | 'without'>('all');
  const [defs, setDefs] = useState(false);
  const [editing, setEditing] = useState<ExerciseEntry | 'new' | null>(null);
  // Son miles: se muestran de a tandas para que la lista no trabe el celular.
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [q, capSel, vid]);

  const [opts, setOpts] = useState<{ patterns: Option[]; muscles: Option[] }>({ patterns: [], muscles: [] });
  const load = useCallback(() => {
    coachApi.exercises().then((r) => { setList(r.exercises); setOpts({ patterns: r.patterns ?? [], muscles: r.muscles ?? [] }); }).catch(() => setList([]));
  }, []);
  useEffect(load, [load]);

  const shown = useMemo(() => (list ?? []).filter((e) =>
    (!q || fold(e.name).includes(fold(q))) &&
    (!capSel || (capSel === 'none' ? !e.capacity : e.capacity === capSel)) &&
    (vid === 'all' || (vid === 'with' ? Boolean(e.video_url) : !e.video_url))), [list, q, capSel, vid]);
  const withVideo = (list ?? []).filter((e) => e.video_url).length;
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of list ?? []) m.set(e.capacity ?? 'none', (m.get(e.capacity ?? 'none') ?? 0) + 1);
    return m;
  }, [list]);

  return (
    <>
      <TopHeader title="Ejercicios" right={avatar}
        sub={list && <><span><b>{list.length}</b> en la biblioteca</span><span><b>{withVideo}</b> con video</span></>} />
      {!list ? <Skeleton /> : (
        <Enter>
          <div className="actions" style={{ marginTop: 4 }}>
            <button className="btn primary wide" onClick={() => setEditing('new')}>{Icon.plus} Nuevo ejercicio</button>
          </div>
          <input className="search" type="search" placeholder="Buscar ejercicio…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar ejercicio" style={{ marginTop: 12 }} />
          <div className="filters" role="group" aria-label="Filtrar por capacidad">
            <button className="tog" aria-pressed={!capSel} onClick={() => setCapSel(null)}>Todas</button>
            {CAPACITIES.filter((c) => counts.has(c.id)).map((c) => (
              <button key={c.id} className="tog" aria-pressed={capSel === c.id} style={{ ['--c' as string]: `var(--cap-${c.id})` }} onClick={() => setCapSel(capSel === c.id ? null : c.id)}>
                <i aria-hidden="true" />{c.label} <span style={{ opacity: .7 }}>{counts.get(c.id)}</span>
              </button>
            ))}
            {counts.has('none') && (
              <button className="tog" aria-pressed={capSel === 'none'} onClick={() => setCapSel(capSel === 'none' ? null : 'none')}>
                Sin clasificar <span style={{ opacity: .7 }}>{counts.get('none')}</span>
              </button>
            )}
          </div>
          <div className="filters" role="group" aria-label="Filtrar por video" style={{ marginTop: 0 }}>
            <button className="tog" aria-pressed={vid === 'with'} onClick={() => setVid(vid === 'with' ? 'all' : 'with')}>{Icon.play} Con video <span style={{ opacity: .7 }}>{withVideo}</span></button>
            <button className="tog" aria-pressed={vid === 'without'} onClick={() => setVid(vid === 'without' ? 'all' : 'without')}>Sin video</button>
            <button className="tog" aria-pressed={defs} onClick={() => setDefs(!defs)}>{Icon.info} Qué es cada capacidad</button>
          </div>
          {defs && <CapacityDefs only={capSel && capSel !== 'none' ? capSel : null} />}
          <section className="card" style={{ paddingTop: 4, paddingBottom: 4, marginTop: 6 }}>
            {!shown.length && <p className="empty">No hay ejercicios con ese filtro.</p>}
            {shown.slice(0, limit).map((e) => (
              <button key={e.key} className="lib-row" onClick={() => setEditing(e)}>
                <b>{e.name}{e.video_url && <span className="vdot" aria-label="con video">{Icon.play}</span>}</b>
                {e.capacity
                  ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <CapTag id={e.capacity} label={CAP_LABEL[e.capacity]} />
                      {e.capacity_source === 'auto' && <span className="tag">auto</span>}
                      {!e.applies && <span className="tag">no suma a la carga</span>}
                    </span>
                  : <span className="tag">{e.applies ? 'sin clasificar' : 'no suma a la carga'}</span>}
                <span className="m">
                  {e.uses ? `${e.uses} usos · ${whoUses(e.students)}${e.last_text ? ` · último: ${e.last_text}` : ''}` : 'Creado a mano · todavía sin usar'}
                </span>
              </button>
            ))}
          </section>
          {shown.length > limit && (
            <button className="btn wide" style={{ marginTop: 10 }} onClick={() => setLimit(limit + PAGE * 2)}>
              Mostrar más · quedan {shown.length - limit}
            </button>
          )}
        </Enter>
      )}
      {editing && (
        <ExerciseSheet entry={editing === 'new' ? null : editing} all={list ?? []} patterns={opts.patterns} muscles={opts.muscles} onClose={() => setEditing(null)}
          onSaved={(msg) => { setEditing(null); toast(msg); load(); }} />
      )}
    </>
  );
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

function ExerciseSheet({ entry, all, patterns, muscles, onClose, onSaved }: {
  entry: ExerciseEntry | null; all: ExerciseEntry[]; patterns: Option[]; muscles: Option[]; onClose: () => void; onSaved: (msg: string) => void;
}) {
  // Carga: lo que viene sugerido por el nombre se muestra ya elegido; al guardar queda fijado.
  const [pattern, setPattern] = useState<string>(entry?.pattern ?? '');
  const [otherPattern, setOtherPattern] = useState(false);
  const [laterality, setLaterality] = useState<'bilateral' | 'unilateral' | null>(entry?.laterality ?? null);
  const [main, setMain] = useState<string[]>(entry?.muscles?.main ?? []);
  const [secondary, setSecondary] = useState<string[]>(entry?.muscles?.secondary ?? []);
  const [contacts, setContacts] = useState(entry?.contacts_per_rep != null ? String(entry.contacts_per_rep).replace('.', ',') : '');
  const [applies, setApplies] = useState(entry?.applies ?? true);
  const [scope, setScope] = useState<'siempre' | 'desde_hoy' | null>(null);
  const [musOpen, setMusOpen] = useState(false);
  const contactsNum = contacts.trim() ? Number(contacts.replace(',', '.')) : null;
  const contactsOk = contactsNum == null || (Number.isFinite(contactsNum) && contactsNum >= 0.5 && contactsNum <= 20);
  const toggle = (list: string[], set: (v: string[]) => void, other: string[], setOther: (v: string[]) => void, id: string) => {
    if (list.includes(id)) set(list.filter((x) => x !== id));
    else { set([...list, id]); if (other.includes(id)) setOther(other.filter((x) => x !== id)); }
  };
  const [easier, setEasier] = useState(() => all.find((x) => x.key === entry?.easier_key)?.name ?? '');
  const easierEntry = all.find((x) => x.name.toLowerCase() === easier.trim().toLowerCase() && x.key !== entry?.key);
  const easierOk = !easier.trim() || Boolean(easierEntry);
  const [name, setName] = useState(entry?.name ?? '');
  const [capacity, setCapacity] = useState<CapacityId | null>(entry?.capacity ?? null);
  const [description, setDescription] = useState(entry?.description ?? '');
  const [purpose, setPurpose] = useState(entry?.purpose ?? '');
  const [video, setVideo] = useState(entry?.video_url ?? '');
  const videoOk = !video.trim() || /^https?:\/\/\S+$/.test(video.trim());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // ¿Cambió algo de lo que define cómo suma a la carga? Si el ejercicio ya se usó, se pregunta desde cuándo vale.
  const used = Boolean(entry && entry.uses > 0);
  const classChanged = Boolean(entry) && (
    capacity !== entry!.capacity || (pattern.trim() || null) !== entry!.pattern || laterality !== entry!.laterality || applies !== entry!.applies
    || !sameSet(main, entry!.muscles?.main ?? []) || !sameSet(secondary, entry!.muscles?.secondary ?? [])
    || (capacity === 'reactividad' ? contactsNum : null) !== (entry!.contacts_per_rep ?? null));
  // Si era una sugerencia automática, es una corrección y vale para todo; si ya lo habías fijado vos, rige hacia adelante.
  const wasMine = Boolean(entry) && [entry!.capacity_source, entry!.pattern_source, entry!.laterality_source, entry!.muscles_source].includes('coach');
  const scopeNow = scope ?? (wasMine ? 'desde_hoy' : 'siempre');
  const patternKnown = !pattern || patterns.some((x) => x.id === pattern);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const body: ExerciseBody = {
        name: name.trim(), capacity, description: description.trim() || null, purpose: purpose.trim(), video_url: video.trim() || null, easier_key: easierEntry?.key ?? null,
        pattern: pattern.trim() || null, laterality, muscles: main.length || secondary.length ? { main, secondary } : null,
        contacts_per_rep: capacity === 'reactividad' ? contactsNum : null, applies,
        ...(classChanged && used ? { scope: scopeNow } : {}),
      };
      if (entry) await coachApi.saveExercise(entry.key, body);
      else await coachApi.createExercise(body);
      onSaved(entry ? 'Ejercicio actualizado' : 'Ejercicio agregado a la biblioteca');
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={entry ? 'Ejercicio' : 'Nuevo ejercicio'} onClose={onClose}>
      <div className="fields" style={{ marginTop: 0 }}>
        <div className="field full">
          <label htmlFor="ex-name">Nombre</label>
          <input id="ex-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Copenhagen" />
          {entry && <small>Cambiar el nombre no cambia las sesiones ya cargadas: sigue agrupando el mismo ejercicio.</small>}
        </div>
        <div className="field full">
          <span className="lab">Capacidad</span>
          <div className="chipset" role="group" aria-label="Capacidad">
            {CAPACITIES.map((c) => (
              <button key={c.id} type="button" className="tog" aria-pressed={capacity === c.id} onClick={() => setCapacity(capacity === c.id ? null : c.id)}
                style={{ ['--c' as string]: `var(--cap-${c.id})` }}>
                <span className="cap" style={{ color: 'inherit' }}><i />{c.label}</span>
              </button>
            ))}
          </div>
          <small>{capacity ? CAP_INFO[capacity].def : entry?.capacity_source === 'auto' ? 'Hoy está clasificado automáticamente por el nombre; al guardar queda fijado por vos.' : 'Define en qué capacidad suma su progreso.'}</small>
        </div>
        {applies && (
          <>
            <div className="field full">
              <label htmlFor="ex-pattern">Patrón de movimiento principal</label>
              {otherPattern || !patternKnown ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input id="ex-pattern" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Ej. Flexión plantar" maxLength={60} style={{ flex: 1, minWidth: 0 }} />
                  <button type="button" className="btn sm" onClick={() => { setOtherPattern(false); setPattern(''); }}>Elegir de la lista</button>
                </div>
              ) : (
                <select id="ex-pattern" value={pattern} onChange={(e) => { if (e.target.value === '__otro') { setOtherPattern(true); setPattern(''); } else setPattern(e.target.value); }}>
                  <option value="">Sin patrón</option>
                  {patterns.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  <option value="__otro">Otro… (crear uno)</option>
                </select>
              )}
              <small>{entry?.pattern_source === 'auto' && pattern === entry.pattern ? 'Sugerido por el nombre: revisalo. ' : ''}Cada serie cuenta en un solo patrón.</small>
            </div>
            <div className="field full">
              <span className="lab">¿Se hace de un lado por vez?</span>
              <Seg small value={laterality ?? 'bilateral'} onChange={(v) => setLaterality(v)} options={[['bilateral', 'No, los dos juntos'], ['unilateral', 'Sí, por lado']]} />
              <small>{entry?.laterality_source === 'auto' && laterality === entry.laterality ? 'Sugerido por el nombre. ' : ''}Por lado: derecha + izquierda cuentan como una sola serie.</small>
            </div>
            <details className="field full ex-mus" open={musOpen} onToggle={(e) => setMusOpen((e.currentTarget as HTMLDetailsElement).open)}>
              <summary><span className="lab" style={{ margin: 0 }}>Músculos</span><span className="mini">{main.length ? `${main.length} ${main.length === 1 ? 'principal' : 'principales'}${secondary.length ? ` · ${secondary.length} sec.` : ''}${entry?.muscles_source === 'auto' && sameSet(main, entry.muscles?.main ?? []) ? ' · sugeridos' : ''}` : 'sin cargar'}</span></summary>
              <span className="lab" style={{ marginTop: 10 }}>Principales (1 serie directa cada uno)</span>
              <div className="chipset" role="group" aria-label="Músculos principales">
                {muscles.map((x) => <button key={x.id} type="button" className="tog sm" aria-pressed={main.includes(x.id)} onClick={() => toggle(main, setMain, secondary, setSecondary, x.id)}>{x.label}</button>)}
              </div>
              <span className="lab" style={{ marginTop: 12 }}>Secundarios (suman medio en la vista estimada)</span>
              <div className="chipset" role="group" aria-label="Músculos secundarios">
                {muscles.filter((x) => !main.includes(x.id)).map((x) => <button key={x.id} type="button" className="tog sm" aria-pressed={secondary.includes(x.id)} onClick={() => toggle(secondary, setSecondary, main, setMain, x.id)}>{x.label}</button>)}
              </div>
            </details>
            {capacity === 'reactividad' && (
              <div className="field full">
                <label htmlFor="ex-contacts">Contactos por repetición</label>
                <input id="ex-contacts" inputMode="decimal" value={contacts} onChange={(e) => setContacts(e.target.value)} placeholder="Ej. 1 (un aterrizaje por salto)" />
                <small>{!contactsOk ? 'Poné un número entre 0,5 y 20.' : 'Con este dato, las repeticiones se convierten en contactos. Vacío: se muestran series y los contactos quedan «sin datos».'}</small>
              </div>
            )}
          </>
        )}
        <div className="field full">
          <label className="chk-inline"><input type="checkbox" checked={!applies} onChange={() => setApplies(!applies)} /> No es un ejercicio (indicación, descanso, nota): no suma a la carga</label>
        </div>
        {classChanged && used && (
          <div className="field full">
            <span className="lab">Este cambio, ¿desde cuándo vale?</span>
            <Seg small value={scopeNow} onChange={(v) => setScope(v)} options={[['desde_hoy', 'Desde hoy'], ['siempre', 'También lo anterior']]} />
            <small>{scopeNow === 'desde_hoy' ? 'Las sesiones ya hechas conservan la clasificación que tenían.' : 'Corrige también las sesiones ya hechas: los totales anteriores se recalculan.'}</small>
          </div>
        )}
        <div className="field full">
          <label htmlFor="ex-video">Video demostrativo (link)</label>
          <input id="ex-video" type="url" inputMode="url" value={video} onChange={(e) => setVideo(e.target.value)} placeholder="https://youtu.be/… · Instagram · Drive" />
          <small>{!videoOk ? 'Pegá el link completo, que empiece con https://' : video.trim() ? (embedOf(video.trim()) ? 'Se ve adentro de la app.' : 'Se abre en otra pestaña.') : 'Tus alumnos lo ven con el botón ▶ al lado del ejercicio en su rutina.'}</small>
          {videoOk && video.trim() && <div style={{ marginTop: 6 }}><VideoBtn url={video.trim()} name={name || 'Ejercicio'} /> <span className="hint">Probar</span></div>}
        </div>
        <div className="field full">
          <label htmlFor="ex-easier">Viene de (versión más fácil)</label>
          <input id="ex-easier" list="ex-easier-list" value={easier} onChange={(e) => setEasier(e.target.value)} placeholder="Ej. Pistol squat con anillas" />
          <datalist id="ex-easier-list">{all.filter((x) => x.key !== entry?.key).slice(0, 600).map((x) => <option key={x.key} value={x.name} />)}</datalist>
          <small>{!easierOk ? 'Elegí un ejercicio de la biblioteca.' : 'Cuando un alumno pasa de ese ejercicio a este, cuenta como progresión. Las obvias (con anillas → sin anillas, a dos piernas → SL) se detectan solas por el nombre.'}</small>
        </div>
        <div className="field full">
          <label htmlFor="ex-desc">Descripción / cues (opcional)</label>
          <textarea id="ex-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Cómo se hace, en qué fijarse…" />
          <small>Sólo la ves vos.</small>
        </div>
        <div className="field full">
          <label htmlFor="ex-purpose">¿Para qué lo hacemos? (opcional)</label>
          <textarea id="ex-purpose" maxLength={400} value={purpose} onChange={(e) => setPurpose(e.target.value)}
            placeholder="Ej.: Practicás cómo sostener tu peso sobre una pierna y controlar la bajada, como cuando bajás un escalón." />
          <small>Lo ve el alumno dentro de su rutina, debajo del ejercicio, sólo si lo toca. Si lo dejás vacío, no aparece nada.</small>
        </div>
      </div>
      {entry && entry.uses > 0 && (
        <p className="hint" style={{ margin: 0 }}>
          Usado {entry.uses} veces por {entry.students.join(', ')}{entry.last_date ? ` · último ${shortDate(entry.last_date)}: ${entry.last_text}` : ''}.
        </p>
      )}
      {err && <p className="err">{err}</p>}
      <button className="btn primary wide" disabled={busy || !name.trim() || !videoOk || !easierOk || !contactsOk} onClick={save}>{busy ? 'Guardando…' : 'Guardar'}</button>
    </Sheet>
  );
}

/** Definición de cada capacidad física, con su fuente. */
export function CapacityDefs({ only }: { only?: CapacityId | null }) {
  return (
    <section className="card capdefs">
      {CAPACITIES.filter((c) => !only || c.id === only).map((c) => (
        <div key={c.id} className="capdef" style={{ ['--c' as string]: `var(--cap-${c.id})` }}>
          <CapTag id={c.id} label={c.label} />
          <p>{CAP_INFO[c.id].def}</p>
          <small>{CAP_INFO[c.id].ref}</small>
        </div>
      ))}
    </section>
  );
}
