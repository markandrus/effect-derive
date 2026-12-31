/**
 * The Recursive type class for a family of mutually recursive types, and the recursion schemes that fold a family:
 * `cata`, `para`, `zygo`, `histo`, `zip`, `hoist` and `hylo`.
 *
 * These work like the schemes in `typeclass/Recursive`, with one difference: every argument and result is a record
 * with a property for each sort of the family. For example, `cata` takes an algebra for each sort and returns a fold
 * for each sort. See `typeclass/CovariantFamily` for what a family, a sort and a layer are.
 */
import type { CofreeFamily } from '../data/Cofree.ts'
import type { TypeLambda } from '../HKT.ts'
import type { CorecursiveFamily } from './CorecursiveFamily.ts'
import { type Carriers, type CovariantFamily, type Functions, forEachSort, type Layer } from './CovariantFamily.ts'

/**
 * A family `T` whose sorts can each be taken apart one layer at a time. `T` is a record from the name of each sort
 * to its type. `project` has a function for each sort that turns a value into a layer of the family's functor `F`.
 * `R`, `O` and `E` are the functor's other type parameters.
 */
export interface RecursiveFamily<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: CovariantFamily<F, keyof T>
  readonly project: { readonly [K in keyof T]: (t: T[K]) => Layer<F, R, O, E, keyof T, T, K> }
}

/** A record with an algebra for each sort of the family `T`. The algebra for the sort `K` returns an `A[K]`. */
export type Algebras<T, F extends TypeLambda, R, O, E, A extends Carriers<keyof T>> = {
  readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, A, K>) => A[K]
}

/** A record with the pair `[A[K], B[K]]` for each sort `K`. These are the result types of {@link zip}. */
export type Zipped<S extends PropertyKey, A extends Carriers<S>, B extends Carriers<S>> = {
  readonly [K in S]: readonly [A[K], B[K]]
}

/**
 * Returns a record with a function for each sort that takes the first result out of a pair. {@link zip} and
 * {@link zygo} map a layer of pairs with it, to get the layer that the first algebra takes. Only the keys of `sorts`
 * are read.
 */
const firsts = <S extends PropertyKey, A extends Carriers<S>, B extends Carriers<S>>(
  sorts: Carriers<S>
): Functions<S, Zipped<S, A, B>, A> =>
  forEachSort(
    sorts,
    <K extends S>() =>
      (pair: Zipped<S, A, B>[K]): A[K] =>
        pair[0]
  )

/** Folds every sort from the bottom up, with an algebra for each sort. The sort `K` folds to an `A[K]`. */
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

/**
 * Folds like {@link cata}. Each child in a layer is a pair of the original child and its result: a child of the
 * sort `K` is `[T[K], A[K]]`.
 */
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
 * Combines two records of algebras into one whose algebras return both results as a pair.
 * `cata(T)(zip(T)<A, B>(a, b))` returns the results of `cata(T)(a)` and `cata(T)(b)`, and walks the structure once.
 *
 * The compiler does not infer `A` and `B`, so write them out. The combined record is an ordinary record of
 * algebras. You can pass it to a generated `cataFoo`, to {@link zygo} or to another `zip`.
 */
export const zip =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>, B extends Carriers<keyof T>>(
    a: Algebras<T, F, R, O, E, A>,
    b: Algebras<T, F, R, O, E, B>
  ): Algebras<T, F, R, O, E, Zipped<keyof T, A, B>> => {
    type Both = Zipped<keyof T, A, B>
    const first = firsts<keyof T, A, B>(T.project)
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
 * Runs two folds in one walk and returns the results of `main`. Each child of the sort `K` in a layer that `main`
 * receives is a pair `[H[K], A[K]]`: the result of `helper` for that child, and the result of `main`. `helper` only
 * sees its own results.
 *
 * The compiler does not infer `H` and `A`, so write them out.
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
    const first = firsts<keyof T, H, A>(T.project)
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
 * Folds like {@link cata}. Each child in a layer is a `{ head, tail }`: the child's result, and the layer that the
 * result was computed from. That layer's children are of the same form, so an algebra can look any number of layers
 * down. See {@link CofreeFamily}.
 */
export const histo =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    algs: {
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, CofreeFamily<F, R, O, E, keyof T, A>, K>) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    type Cofrees = CofreeFamily<F, R, O, E, keyof T, A>
    const go = cata(T)<Cofrees>(
      forEachSort<keyof T, Algebras<T, F, R, O, E, Cofrees>>(
        T.project,
        <K extends keyof T>(sort: K) =>
          (tail: Layer<F, R, O, E, keyof T, Cofrees, K>): Cofrees[K] => ({ head: algs[sort](tail), tail })
      )
    )
    return forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (t: T[K]): A[K] =>
          go[sort](t).head
    )
  }

/**
 * Converts every sort of the family `S` into the same sort of the family `T`, one layer at a time. For each sort,
 * `to` converts a layer of the functor `F` into a layer of the functor `G`, and must work for children of any type.
 *
 * `hoist(S, T)(to)` is the same as `cata(S)` with the algebra `layer => T.embed[sort](to[sort](layer))` for each
 * sort.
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
 * Unfolds a structure from a seed and folds it in the same pass, one layer at a time, for every sort. The structure
 * in between is never built.
 *
 * `hylo(F)(algs, coalgs)` returns the same results as `ana(coalgs)` followed by `cata(algs)`, for any family whose
 * functor is `F`. The compiler cannot infer the functor's other type parameters `R`, `O` and `E` from `F`. They are
 * `never` unless you write them out.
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
