/**
 * A type that the family type classes share.
 *
 * The package does not export this module.
 *
 * @internal
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Placeholders } from '../typeclass/CovariantFamily.ts'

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
