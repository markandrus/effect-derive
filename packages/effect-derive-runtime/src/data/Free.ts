/**
 * A `Free` is either a plain value (`Pure`) or a layer of a functor whose children are `Free`s again (`Free`). The
 * `futu` scheme lets a coalgebra return a `Free` in the place of each child: a seed to continue from, or more
 * layers.
 *
 * A `FreeFamily` is the same for a family of mutually recursive types.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Carriers, Layer } from '../typeclass/CovariantFamily.ts'

/**
 * A value of type `A`, or a layer of the functor `F` whose children are `Free`s.
 *
 *     // In a `futu` that builds a list, this child is one more element (5) and then a seed to continue from.
 *     { type: 'Free', layer: { type: 'Cons', head: 5, tail: { type: 'Pure', value: seed } } }
 */
export type Free<F extends TypeLambda, R, O, E, A> =
  | {
      readonly type: 'Pure'
      /** The value. In `futu`, it is a seed that the coalgebra is called with next. */
      readonly value: A
    }
  | {
      readonly type: 'Free'
      /** A layer. In `futu`, it is used as it is, and its children are unfolded in turn. */
      readonly layer: Kind<F, R, O, E, Free<F, R, O, E, A>>
    }

/**
 * The `Free` of the functor of a family. `futu` for a family lets its coalgebras return one of these in the place of
 * each child.
 *
 * It is a record with, for each sort `K`, either a seed of type `A[K]` (`Pure`) or a layer of that sort (`Free`).
 * The children of the layer are again one or the other, each for its own sort.
 */
export type FreeFamily<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = {
  readonly [K in S]:
    | { readonly type: 'Pure'; readonly value: A[K] }
    | { readonly type: 'Free'; readonly layer: Layer<F, R, O, E, FreeFamily<F, R, O, E, S, A>, K> }
}
