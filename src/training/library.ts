/**
 * Biblioteca de ejercicios: la clasificación que rige para cada uno y su estado de validación.
 *
 * Un ejercicio validado por el profe rige tal cual lo guardó. Uno pendiente toma lo guardado y,
 * donde falta, una sugerencia: primero lo que el profe ya validó en otra variante del mismo
 * movimiento («Push up inclinado» ← «Push up»), después lo que deja ver el nombre. Así cada
 * ejercicio validado mejora las sugerencias de los que todavía faltan.
 */
import { ClassHint, isIncomplete, Resolved, resolveClass } from './classify';
import { exerciseName } from './parser';
import { exerciseKey, variantOf } from './progress';
import { ExerciseMeta } from './repository';

export interface Library {
  meta: Map<string, ExerciseMeta>;
  /** Clasificación vigente del ejercicio (por clave; el nombre sólo se usa si no está guardado). */
  resolve(key: string, name: string): Resolved;
}

export function buildLibrary(list: ExerciseMeta[]): Library {
  const meta = new Map(list.map((m) => [m.key, m]));
  // Ejercicios validados, por familia de movimiento.
  const families = new Map<string, Array<{ m: ExerciseMeta; level: number }>>();
  for (const m of list) {
    if (!m.validated_at || m.applies === false) continue;
    const { family, level } = variantOf(m.name);
    if (!family) continue;
    families.set(family, [...(families.get(family) ?? []), { m, level }]);
  }
  const hintFor = (key: string, name: string): ClassHint | null => {
    if (!families.size) return null;
    const { family, level } = variantOf(name);
    const options = family ? (families.get(family) ?? []).filter((x) => x.m.key !== key) : [];
    if (!options.length) return null;
    // La variante más parecida en dificultad; si empatan, la última que validó el profe.
    const best = [...options].sort((a, b) => Math.abs(a.level - level) - Math.abs(b.level - level)
      || (b.m.validated_at ?? '').localeCompare(a.m.validated_at ?? ''))[0]!.m;
    return { from: best.name, capacity: best.capacity ?? null, pattern: best.pattern ?? null, muscles: best.muscles ?? null };
  };
  const cache = new Map<string, Resolved>();
  return {
    meta,
    resolve(key, name) {
      const m = meta.get(key);
      const ck = `${key}|${m ? '' : name}`;
      let cur = cache.get(ck);
      if (!cur) {
        const n = m?.name ?? name;
        // El mismo ejercicio escrito con algo más («Horse Stance 1:45s», «Wall sit 5s push»): queda
        // agrupado aparte, pero si el profe ya validó el ejercicio con ese nombre, rige esa validación.
        const same = m ? undefined : meta.get(exerciseKey(exerciseName(n) || n));
        cur = same?.validated_at && same.key !== key
          ? resolveClass(same.name, same)
          : resolveClass(n, m, m?.validated_at ? null : hintFor(key, n));
        cache.set(ck, cur);
      }
      return cur;
    },
  };
}

export type SourceOf = 'coach' | 'auto' | null;

/** Lo que la biblioteca y la ventana de revisión muestran de la clasificación de un ejercicio. */
export function classView(cls: Resolved) {
  const src = (value: unknown, auto: boolean): SourceOf => (value == null ? null : auto ? 'auto' : 'coach');
  return {
    capacity: cls.capacity, capacity_source: src(cls.capacity, cls.auto.capacity),
    pattern: cls.pattern, pattern_source: src(cls.pattern, cls.auto.pattern),
    laterality: cls.laterality, laterality_source: src(cls.laterality, cls.auto.laterality),
    muscles: cls.muscles, muscles_source: src(cls.muscles, cls.auto.muscles),
    contacts_per_rep: cls.contacts_per_rep, applies: cls.applies,
    validated: cls.validated, validated_at: cls.validated_at, incomplete: isIncomplete(cls, cls.validated), hint_from: cls.hint_from,
  };
}
