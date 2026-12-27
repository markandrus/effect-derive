import type { Kind, TypeLambda } from 'effect/HKT'

import type { CofreeFamily } from '../data/Cofree.ts'
import { type Carriers, type CovariantFamily, forEachSort, type Layer } from './CovariantFamily.ts'
import type { Monad } from './Monad.ts'
import type { TraversableFamily } from './TraversableFamily.ts'

/**
 * A family of types `T`, a record from the name of each sort to its type, whose every sort can be unrolled one layer
 * into the family's functor `F`. `R`, `O` and `E` fill the functor's remaining type parameters.
 */
export interface RecursiveFamily<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: CovariantFamily<F, keyof T>
  readonly project: { readonly [K in keyof T]: (t: T[K]) => Layer<F, R, O, E, keyof T, T, K> }
}

/** A fold for each sort of the family `T`, to what `A` has for the sort. */
export type Folds<T, A extends Carriers<keyof T>> = { readonly [K in keyof T]: (t: T[K]) => A[K] }

/** Fold every sort bottom-up, with an algebra for each: the result type of a sort is what `A` has for it. */
export const cata =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    algs: {
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, A, K>) => A[K]
    }
  ): Folds<T, A> => {
    const go: Folds<T, A> = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): A[K] =>
          algs[sort](T.F.map[sort](T.project[sort](t), go))
    )
    return go
  }

/** Like {@link cata}, but each step also sees the original substructures: a child of the sort `K` is `[T[K], A[K]]`. */
export const para =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    algs: {
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, { readonly [J in keyof T]: [T[J], A[J]] }, K>) => A[K]
    }
  ): Folds<T, A> => {
    const both: Folds<T, { readonly [J in keyof T]: [T[J], A[J]] }> = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): [T[K], A[K]] => [t, go[sort](t)]
    )
    const go: Folds<T, A> = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): A[K] =>
          algs[sort](T.F.map[sort](T.project[sort](t), both))
    )
    return go
  }

/**
 * Like {@link cata}, but each step also sees every earlier result: a child of the sort `K` is its result together
 * with the layer of children that the result was made from, and so on down (see {@link CofreeFamily}).
 */
export const histo =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    algs: {
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, CofreeFamily<F, R, O, E, keyof T, A>, K>) => A[K]
    }
  ): Folds<T, A> => {
    const go: Folds<T, CofreeFamily<F, R, O, E, keyof T, A>> = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): CofreeFamily<F, R, O, E, keyof T, A>[K] => {
          const layer = T.F.map[sort](T.project[sort](t), go)
          return [algs[sort](layer), layer]
        }
    )
    return forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): A[K] =>
          go[sort](t)[0]
    )
  }

/**
 * Fold every sort bottom-up, with effects in the monad `M`. Each layer's children are folded left to right with the
 * family's Traversable `F`, and the monadic algebra of its sort then runs on the results.
 */
export const cataM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: RecursiveFamily<T, F, R, O, E>,
    F: TraversableFamily<F, keyof T>,
    M: Monad<M>
  ) =>
  <A extends Carriers<keyof T>, MR, MO, ME>(
    algs: {
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, A, K>) => Kind<M, MR, MO, ME, A[K]>
    }
  ): { readonly [K in keyof T]: (t: T[K]) => Kind<M, MR, MO, ME, A[K]> } => {
    const go: { readonly [K in keyof T]: (t: T[K]) => Kind<M, MR, MO, ME, A[K]> } = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) => {
        const traverse = F.traverse[sort](M)
        return (t: T[K]): Kind<M, MR, MO, ME, A[K]> => M.flatMap(traverse(T.project[sort](t), go), algs[sort])
      }
    )
    return go
  }

/**
 * {@link para} with effects in the monad `M`. The children of a layer are folded left to right, each paired with
 * the child itself, and the step of the layer's sort runs after them.
 */
export const paraM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: RecursiveFamily<T, F, R, O, E>,
    F: TraversableFamily<F, keyof T>,
    M: Monad<M>
  ) =>
  <A extends Carriers<keyof T>, MR, MO, ME>(
    algs: {
      readonly [K in keyof T]: (
        layer: Layer<F, R, O, E, keyof T, { readonly [J in keyof T]: [T[J], A[J]] }, K>
      ) => Kind<M, MR, MO, ME, A[K]>
    }
  ): { readonly [K in keyof T]: (t: T[K]) => Kind<M, MR, MO, ME, A[K]> } => {
    type Both = { readonly [J in keyof T]: [T[J], A[J]] }
    const both: { readonly [K in keyof T]: (t: T[K]) => Kind<M, MR, MO, ME, Both[K]> } = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): Kind<M, MR, MO, ME, Both[K]> =>
          M.map(go[sort](t), (a): Both[K] => [t, a])
    )
    const go: { readonly [K in keyof T]: (t: T[K]) => Kind<M, MR, MO, ME, A[K]> } = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) => {
        const traverse = F.traverse[sort](M)
        return (t: T[K]): Kind<M, MR, MO, ME, A[K]> =>
          M.flatMap(traverse<R, O, E, T, Both, MR, MO, ME>(T.project[sort](t), both), algs[sort])
      }
    )
    return go
  }

/**
 * {@link histo} with effects in the monad `M`. The children of a layer are folded left to right, each to its result
 * and all the results below it, and the step of the layer's sort runs after them: once for every node.
 */
export const histoM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: RecursiveFamily<T, F, R, O, E>,
    F: TraversableFamily<F, keyof T>,
    M: Monad<M>
  ) =>
  <A extends Carriers<keyof T>, MR, MO, ME>(
    algs: {
      readonly [K in keyof T]: (
        layer: Layer<F, R, O, E, keyof T, CofreeFamily<F, R, O, E, keyof T, A>, K>
      ) => Kind<M, MR, MO, ME, A[K]>
    }
  ): { readonly [K in keyof T]: (t: T[K]) => Kind<M, MR, MO, ME, A[K]> } => {
    type History = CofreeFamily<F, R, O, E, keyof T, A>
    const go: { readonly [K in keyof T]: (t: T[K]) => Kind<M, MR, MO, ME, History[K]> } = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) => {
        const traverse = F.traverse[sort](M)
        return (t: T[K]): Kind<M, MR, MO, ME, History[K]> =>
          M.flatMap(traverse<R, O, E, T, History, MR, MO, ME>(T.project[sort](t), go), layer =>
            M.map(algs[sort](layer), (a): History[K] => [a, layer])
          )
      }
    )
    return forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): Kind<M, MR, MO, ME, A[K]> =>
          M.map(go[sort](t), history => history[0])
    )
  }

/**
 * Unfold from a seed and fold the result, one layer at a time and without building the structure in between, for
 * every sort: `hylo(F)(algs, coalgs)` is `cata(algs)` after `ana(coalgs)` for any family whose functor is `F`. The
 * functor's remaining type parameters cannot be inferred from `F`; they are `never` unless given.
 */
export const hylo =
  <F extends TypeLambda, S extends PropertyKey, R = never, O = never, E = never>(F: CovariantFamily<F, S>) =>
  <A extends Carriers<S>, B extends Carriers<S>>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, S, B, K>) => B[K] },
    coalgs: { readonly [K in S]: (a: A[K]) => Layer<F, R, O, E, S, A, K> }
  ): { readonly [K in S]: (a: A[K]) => B[K] } => {
    const go: { readonly [K in S]: (a: A[K]) => B[K] } = forEachSort(
      F.map,
      <K extends S>(sort: K) =>
        (a: A[K]): B[K] =>
          algs[sort](F.map[sort](coalgs[sort](a), go))
    )
    return go
  }

/**
 * {@link hylo} with effects in the monad `M`, in the functions of both kinds. At each seed the coalgebra of its sort
 * runs first, then the whole of each child from left to right (its unfolding and its folding), and then the algebra
 * of the sort: the effects of the two are interleaved, and no structure is built in between.
 */
export const hyloM =
  <F extends TypeLambda, S extends PropertyKey, M extends TypeLambda, R = never, O = never, E = never>(
    F: TraversableFamily<F, S>,
    M: Monad<M>
  ) =>
  <A extends Carriers<S>, B extends Carriers<S>, MR, MO, ME>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, S, B, K>) => Kind<M, MR, MO, ME, B[K]> },
    coalgs: { readonly [K in S]: (a: A[K]) => Kind<M, MR, MO, ME, Layer<F, R, O, E, S, A, K>> }
  ): { readonly [K in S]: (a: A[K]) => Kind<M, MR, MO, ME, B[K]> } => {
    const go: { readonly [K in S]: (a: A[K]) => Kind<M, MR, MO, ME, B[K]> } = forEachSort(
      F.traverse,
      <K extends S>(sort: K) => {
        const traverse = F.traverse[sort](M)
        return (a: A[K]): Kind<M, MR, MO, ME, B[K]> =>
          M.flatMap(coalgs[sort](a), layer => M.flatMap(traverse<R, O, E, A, B, MR, MO, ME>(layer, go), algs[sort]))
      }
    )
    return go
  }
