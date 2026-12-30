/**
 * `Cofree` pairs a value with a layer of a functor whose children are `Cofree`s again. The `histo` scheme gives
 * each child to its algebra as a `Cofree`: the child's result, and the layer that the result was computed from.
 *
 * `CofreeFamily` is the same for a family of mutually recursive types.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Carriers, Layer } from '../typeclass/CovariantFamily.ts'

/** A value of type `A`, and a layer of the functor `F` whose children are `Cofree`s. */
export type Cofree<F extends TypeLambda, R, O, E, A> = [A, Kind<F, R, O, E, Cofree<F, R, O, E, A>>]

/** Returns the value of a `Cofree`, without the layer. */
export const extract = <F extends TypeLambda, R, O, E, A>(wa: Cofree<F, R, O, E, A>): A => {
  return wa[0]
}

/**
 * `Cofree` for the functor of a family. `histo` for a family gives each child to its algebras as one of these.
 *
 * It is a record with a pair for each sort `K`: a value of type `A[K]`, and a layer of that sort. The children of
 * the layer are such pairs again, each for its own sort.
 */
export type CofreeFamily<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = {
  readonly [K in S]: CofreeOf<F, R, O, E, S, A, K>
}

/**
 * The pair that {@link CofreeFamily} has for the sort `K`.
 *
 * It is a separate type alias on purpose. A layer can contain the pair for its own sort, and the compiler only
 * expands an alias when something uses it, so the recursion stops here.
 */
type CofreeOf<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>, K extends S> = [
  A[K],
  Layer<F, R, O, E, S, CofreeFamily<F, R, O, E, S, A>, K>
]
