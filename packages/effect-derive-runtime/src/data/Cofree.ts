/**
 * A `Cofree` is a value (`head`) together with a layer of a functor (`tail`) whose children are `Cofree`s again. The
 * `histo` scheme gives each child to its algebra as a `Cofree`: the child's result, and the layer that the result
 * was computed from.
 *
 * A `CofreeFamily` is the same for a family of mutually recursive types.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Carriers, Layer } from '../typeclass/CovariantFamily.ts'

/**
 * A value of type `A`, and a layer of the functor `F` whose children are `Cofree`s.
 *
 *     // In a `histo` over `Expr`, the layer of a `Neg` has the child `arg`. `layer.arg.head` is the result of
 *     // the fold for `arg`, and `layer.arg.tail` is the layer of `arg`, whose children are `Cofree`s again.
 *     case 'Neg':
 *       return layer.arg.tail.type === 'Neg' ? layer.arg.tail.arg.head : -layer.arg.head
 */
export type Cofree<F extends TypeLambda, R, O, E, A> = {
  /** The value. In `histo`, it is the result of the fold for this child. */
  readonly head: A
  /** The layer below the value. In `histo`, it is the layer that `head` was computed from. */
  readonly tail: Kind<F, R, O, E, Cofree<F, R, O, E, A>>
}

/**
 * The `Cofree` of the functor of a family. `histo` for a family gives each child to its algebras as one of these.
 *
 * It is a record with a `{ head, tail }` for each sort `K`: a value of type `A[K]`, and a layer of that sort. The
 * children of the layer are such records again, each for its own sort.
 */
export type CofreeFamily<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = {
  readonly [K in S]: CofreeOf<F, R, O, E, S, A, K>
}

/**
 * The `{ head, tail }` that {@link CofreeFamily} has for the sort `K`.
 *
 * It is a separate type alias on purpose. A layer can contain the `{ head, tail }` for its own sort, and the
 * compiler only expands an alias when something uses it, so the recursion stops here.
 */
type CofreeOf<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>, K extends S> = {
  /** The value of the sort `K`. */
  readonly head: A[K]
  /** The layer of the sort `K` below the value. */
  readonly tail: Layer<F, R, O, E, CofreeFamily<F, R, O, E, S, A>, K>
}
