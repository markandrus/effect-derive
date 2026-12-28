import type { CofreeFamily } from '../data/Cofree.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import { forEachSort } from '../internal/family.ts'
import type { CorecursiveFamily } from './CorecursiveFamily.ts'
import type { Carriers, CovariantFamily, Functions, Layer } from './CovariantFamily.ts'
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

/** An algebra for each sort of the family `T`, to what `A` has for the sort. */
export type Algebras<T, F extends TypeLambda, R, O, E, A extends Carriers<keyof T>> = {
  readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, A, K>) => A[K]
}

/** For each of the sorts `S`, what `A` has for it together with what `B` has: the carriers of {@link zip}. */
export type Zipped<S extends PropertyKey, A extends Carriers<S>, B extends Carriers<S>> = {
  readonly [K in S]: readonly [A[K], B[K]]
}

/** Fold every sort bottom-up, with an algebra for each: the result type of a sort is what `A` has for it. */
export const cata =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(algs: Algebras<T, F, R, O, E, A>): Functions<keyof T, T, A> => {
    const go: Functions<keyof T, T, A> = forEachSort(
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
  ): Functions<keyof T, T, A> => {
    const both: Functions<keyof T, T, { readonly [J in keyof T]: [T[J], A[J]] }> = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): [T[K], A[K]] => [t, go[sort](t)]
    )
    const go: Functions<keyof T, T, A> = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): A[K] =>
          algs[sort](T.F.map[sort](T.project[sort](t), both))
    )
    return go
  }

/**
 * Two algebras for each sort as one, whose result is the pair of theirs: `cata(T)(zip(T)<A, B>(a, b))` gives what
 * `cata(T)(a)` and `cata(T)(b)` do, in one walk. The two records of carriers are not inferred. The result is a record
 * of algebras like any other: it can be given to a generated `cata`, to {@link zygo} or to another `zip`.
 */
export const zip =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>, B extends Carriers<keyof T>>(
    a: Algebras<T, F, R, O, E, A>,
    b: Algebras<T, F, R, O, E, B>
  ): Algebras<T, F, R, O, E, Zipped<keyof T, A, B>> => {
    type Both = Zipped<keyof T, A, B>
    const first: Functions<keyof T, Both, A> = forEachSort(
      T.project,
      <K extends keyof T>() =>
        (pair: Both[K]): A[K] =>
          pair[0]
    )
    const second: Functions<keyof T, Both, B> = forEachSort(
      T.project,
      <K extends keyof T>() =>
        (pair: Both[K]): B[K] =>
          pair[1]
    )
    return forEachSort<keyof T, Algebras<T, F, R, O, E, Both>>(
      T.project,
      <K extends keyof T>(sort: K) =>
        (layer: Layer<F, R, O, E, keyof T, Both, K>): Both[K] => [
          a[sort](T.F.map[sort]<R, O, E, Both, A>(layer, first)),
          b[sort](T.F.map[sort]<R, O, E, Both, B>(layer, second))
        ]
    )
  }

/**
 * Like {@link cata}, but each step also sees the results of a second fold, that of `helper`, which does not see those
 * of `main`: a child of the sort `K` is `[H[K], A[K]]`. Both run in one walk, and only the results of `main` are
 * returned. The two records of carriers are not inferred.
 */
export const zygo =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <H extends Carriers<keyof T>, A extends Carriers<keyof T>>(
    helper: Algebras<T, F, R, O, E, H>,
    main: {
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, Zipped<keyof T, H, A>, K>) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    type Both = Zipped<keyof T, H, A>
    const first: Functions<keyof T, Both, H> = forEachSort(
      T.project,
      <K extends keyof T>() =>
        (pair: Both[K]): H[K] =>
          pair[0]
    )
    const go = cata(T)<Both>(
      forEachSort<keyof T, Algebras<T, F, R, O, E, Both>>(
        T.project,
        <K extends keyof T>(sort: K) =>
          (layer: Layer<F, R, O, E, keyof T, Both, K>): Both[K] => [
            helper[sort](T.F.map[sort]<R, O, E, Both, H>(layer, first)),
            main[sort](layer)
          ]
      )
    )
    return forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): A[K] =>
          go[sort](t)[1]
    )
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
  ): Functions<keyof T, T, A> => {
    const go: Functions<keyof T, T, CofreeFamily<F, R, O, E, keyof T, A>> = forEachSort(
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
 * Rebuild every sort of one family as the same sort of another, a layer at a time: for each sort, `to` takes a layer
 * of the functor `F` to one of `G`, whatever the children are. `hoist(S, T)(to)` is `cata(S)` with `T.embed` after
 * `to` as the algebra of each sort.
 */
export const hoist =
  <S, F extends TypeLambda, R, O, E, T extends Carriers<keyof S>, G extends TypeLambda, R2, O2, E2>(
    S: RecursiveFamily<S, F, R, O, E>,
    T: CorecursiveFamily<T, G, R2, O2, E2>
  ) =>
  (
    to: {
      readonly [K in keyof S]: <A extends Carriers<keyof S | keyof T>>(
        layer: Layer<F, R, O, E, keyof S, A, K>
      ) => Layer<G, R2, O2, E2, keyof T, A, K>
    }
  ): Functions<keyof S, S, T> =>
    cata(S)<T>(
      forEachSort(
        S.project,
        <K extends keyof S>(sort: K) =>
          (layer: Layer<F, R, O, E, keyof S, T, K>): T[K] =>
            T.embed[sort](to[sort](layer))
      )
    )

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
