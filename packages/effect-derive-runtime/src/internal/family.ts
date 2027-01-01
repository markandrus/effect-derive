/**
 * A type and a function that the family type classes share.
 *
 * The package does not export this module.
 *
 * @internal
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Carriers, Placeholders } from '../typeclass/CovariantFamily.ts'

/**
 * One layer of the sort `K` in which every child is a placeholder type. It is `Layer` at the carriers
 * `Placeholders<M, S>`, with the placeholder types `'In'`, `'Out2'` and `'Out1'` for the functor's other parameters.
 *
 * `makeAt` in `typeclass/CovariantFamily` uses it for the parameter and the result of each sort's `map`.
 *
 * @internal
 */
export type LayerAt<F extends TypeLambda, S extends PropertyKey, M, K> = Kind<
  F,
  'In',
  'Out2',
  'Out1',
  Placeholders<M, S>
>[K & keyof Kind<F, 'In', 'Out2', 'Out1', Placeholders<M, S>>]

/**
 * Builds a record with one property for each sort, by calling `at` with the name of each sort. The schemes of a
 * family build their records of functions with it.
 *
 * `sorts` can be any record that has the family's sorts as its keys, such as the `map` of the family's Covariant
 * instance. Only its keys are read.
 *
 * `Out` is the type of the record that is built. The compiler does not infer it from `at`, so a caller writes it out,
 * or gives the result a type. The compiler accepts the result of `at` as an `Out[K]` only when the sorts `S` are a
 * type parameter.
 *
 * @internal
 */
export const forEachSort = <S extends PropertyKey, Out extends Carriers<S>>(
  sorts: Carriers<S>,
  at: <K extends S>(sort: K) => Out[K]
): Out => {
  const out: Partial<Out> = {}
  // `Reflect.ownKeys` returns string and symbol keys. A number key is returned as the string that it is stored as,
  // which reads the same property, so the cast to `Array<S>` is safe.
  for (const sort of Reflect.ownKeys(sorts) as Array<S>) out[sort] = at(sort)
  // The cast is safe because the loop has set every property.
  return out as Out
}
