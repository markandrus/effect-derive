import type { Kind, TypeLambda } from '../HKT.ts'
import type { Carriers, Markers } from '../typeclass/CovariantFamily.ts'

// What the family classes and schemes share and no one else needs. The package does not export this file.

/**
 * The base functor of the sort `K` at the carriers `Markers<M, S>`, and at the markers of `makeAt` in `Covariant`:
 * what a `makeAt` of a family takes and returns.
 */
export type LayerAt<F extends TypeLambda, S extends PropertyKey, M, K> = Kind<
  F,
  'In',
  'Out2',
  'Out1',
  Markers<M, S>
>[K & keyof Kind<F, 'In', 'Out2', 'Out1', Markers<M, S>>]

/**
 * A record that has, for each sort, what `at` makes for it. `sorts` is any record of the family, for its keys. The
 * schemes build their functions with it, one for each sort, which call one another through the record.
 */
export const forEachSort = <S extends PropertyKey, Out extends Carriers<S>>(
  sorts: Carriers<S>,
  at: <K extends S>(sort: K) => Out[K]
): Out => {
  const out: Partial<Out> = {}
  // The own keys of `sorts` are the sorts: its strings and its symbols, and a number as the string it is stored as.
  for (const sort of Reflect.ownKeys(sorts) as Array<S>) out[sort] = at(sort)
  // Every property has been set.
  return out as Out
}
