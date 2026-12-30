/**
 * `Free` is either a plain value (`Pure`) or a layer of a functor whose children are `Free`s again (`Free`). The
 * `futu` scheme lets a coalgebra return a `Free` in the place of each child: a seed to continue from, or more
 * layers.
 *
 * `FreeFamily` is the same for a family of mutually recursive types.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Carriers, Layer } from '../typeclass/CovariantFamily.ts'

/** A value of type `A`, or a layer of the functor `F` whose children are `Free`s. */
export type Free<F extends TypeLambda, R, O, E, A> =
  { type: 'Pure'; a: A } | { type: 'Free'; fa: Kind<F, R, O, E, Free<F, R, O, E, A>> }

/**
 * `Free` for the functor of a family. `futu` for a family lets its coalgebras return one of these in the place of
 * each child.
 *
 * It is a record with, for each sort `K`, either a seed of type `A[K]` (`Pure`) or a layer of that sort (`Free`).
 * The children of the layer are again one or the other, each for its own sort.
 */
export type FreeFamily<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = {
  readonly [K in S]:
    | { type: 'Pure'; a: A[K] }
    | { type: 'Free'; fa: Layer<F, R, O, E, S, FreeFamily<F, R, O, E, S, A>, K> }
}
