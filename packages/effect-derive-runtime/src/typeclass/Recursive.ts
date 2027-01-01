/**
 * The Recursive type class and the recursion schemes that fold: `cata`, `para`, `zygo`, `histo`, `zip`, `hoist` and
 * `hylo`.
 *
 * A recursive type has a base functor: the same type with a type parameter in every place where it refers to
 * itself. One value of the base functor is called a layer. A fold handles one layer at a time with a function
 * called an algebra, which receives a layer whose children have already been folded.
 *
 * The names follow Edward Kmett's recursion-schemes library for Haskell.
 *
 * Every scheme is written with `hylo`. A scheme uses the `hylo` of the base functor's Covariant instance when the
 * instance has one, as a generated instance does, and a generic `hylo` otherwise. See `hylo` in
 * `typeclass/Covariant`.
 *
 * The schemes recurse on the call stack, with one call for each level of nesting. They are not stack-safe: a
 * structure that is nested deeply enough overflows the stack.
 */
import type { Cofree } from '../data/Cofree.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import { hyloOf } from '../internal/hylo.ts'
import type { Corecursive } from './Corecursive.ts'
import type { Covariant } from './Covariant.ts'

/**
 * A type `T` that can be taken apart one layer at a time. `project` turns a `T` into a layer of its base functor
 * `F` whose children are `T`s. `R`, `O` and `E` are the base functor's other type parameters.
 */
export interface Recursive<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: Covariant<F>
  readonly project: (self: T) => Kind<F, R, O, E, T>
}

/**
 * Folds a structure from the bottom up. `alg` receives each layer after its children have been folded, so every
 * child in the layer is already a result.
 *
 *     // The length of a list. A layer is { type: 'Nil' } or { type: 'Cons'; head: A; tail: number }.
 *     const length = cata(ListRecursive)<number>(layer => (layer.type === 'Nil' ? 0 : 1 + layer.tail))
 */
export const cata =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (layer: Kind<F, R, O, E, A>) => A): ((self: T) => A) =>
    hyloOf(T.F)(alg, T.project)

/**
 * Folds like {@link cata}. Each child in the layer is a pair `[T, A]`: the original child, and the result of folding
 * it.
 */
export const para =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (layer: Kind<F, R, O, E, [T, A]>) => A): ((self: T) => A) =>
    hyloOf(T.F)(alg, T.project, go => (child: T): [T, A] => [child, go(child)])

/**
 * Combines two algebras into one that returns both results as a pair. `cata(T)(zip(T)(algA, algB))` returns the
 * results of `cata(T)(algA)` and `cata(T)(algB)`, and walks the structure once.
 *
 * The combined algebra is an ordinary algebra. You can pass it to a generated `cataFoo`, to {@link zygo} or to
 * another `zip`.
 */
export const zip =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A, B>(
    algA: (layer: Kind<F, R, O, E, A>) => A,
    algB: (layer: Kind<F, R, O, E, B>) => B
  ): ((layer: Kind<F, R, O, E, readonly [A, B]>) => readonly [A, B]) =>
  layer => [algA(T.F.map(layer, pair => pair[0])), algB(T.F.map(layer, pair => pair[1]))]

/**
 * Runs two folds in one walk and returns the result of `main`. Each child in the layer that `main` receives is a
 * pair `[H, A]`: the result of `helper` for that child, and the result of `main`. `helper` only sees its own
 * results.
 */
export const zygo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <H, A>(
    helper: (layer: Kind<F, R, O, E, H>) => H,
    main: (layer: Kind<F, R, O, E, readonly [H, A]>) => A
  ): ((self: T) => A) => {
    const go = cata(T)<readonly [H, A]>(layer => [helper(T.F.map(layer, pair => pair[0])), main(layer)])
    return self => go(self)[1]
  }

/**
 * Folds like {@link cata}. Each child in the layer is a `Cofree`: the child's result (`head`), together with the
 * layer that the result was computed from (`tail`). That layer's children are `Cofree`s too, so `alg` can look any
 * number of layers down.
 */
export const histo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (layer: Kind<F, R, O, E, Cofree<F, R, O, E, A>>) => A): ((self: T) => A) => {
    const go = cata(T)<Cofree<F, R, O, E, A>>(tail => ({ head: alg(tail), tail }))
    return self => go(self).head
  }

/**
 * Converts a structure of the type `S` into a structure of the type `T`, one layer at a time. `to` converts a layer
 * of the base functor `F` into a layer of the base functor `G`, and must work for children of any type.
 *
 * `hoist(S, T)(to)` is the same as `cata(S)(layer => T.embed(to(layer)))`.
 */
export const hoist =
  <S, F extends TypeLambda, R, O, E, T, G extends TypeLambda, R2, O2, E2>(
    S: Recursive<S, F, R, O, E>,
    T: Corecursive<T, G, R2, O2, E2>
  ) =>
  (to: <A>(layer: Kind<F, R, O, E, A>) => Kind<G, R2, O2, E2, A>): ((self: S) => T) =>
    cata(S)<T>(layer => T.embed(to(layer)))

/**
 * Unfolds a structure from a seed and folds it in the same pass, one layer at a time. The structure in between is
 * never built.
 *
 * `hylo(F)(alg, coalg)` returns the same result as `ana(coalg)` followed by `cata(alg)`, for any type whose base
 * functor is `F`. It only needs the base functor's Covariant instance.
 */
export const hylo =
  <F extends TypeLambda>(F: Covariant<F>) =>
  <A, B, R, O, E>(alg: (layer: Kind<F, R, O, E, B>) => B, coalg: (seed: A) => Kind<F, R, O, E, A>): ((seed: A) => B) =>
    hyloOf(F)(alg, coalg)
