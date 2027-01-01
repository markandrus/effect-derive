/**
 * The Recursive type class for a family of mutually recursive types, and the recursion schemes that fold a family:
 * `cata`, `para`, `zygo`, `histo`, `zip`, `hoist`, the Mendler-style `mcata`, `mpara`, `mhisto` and `mzygo`, and the
 * schemes that unfold and fold in one pass: `hylo`, `elgot`, `coelgot` and `chrono`.
 *
 * These work like the schemes in `typeclass/Recursive`, with one difference: every argument and result is a record
 * with a property for each sort of the family. For example, `cata` takes an algebra for each sort and returns a fold
 * for each sort. See `typeclass/CovariantFamily` for what a family, a sort and a layer are.
 *
 * The Mendler-style folds take only `project`, and no Covariant instance.
 */
import type { CofreeFamily } from '../data/Cofree.ts'
import type { FreeFamily } from '../data/Free.ts'
import { identity } from '../Function.ts'
import type { TypeLambda } from '../HKT.ts'
import { forEachSort } from '../internal/family.ts'
import type { CorecursiveFamily } from './CorecursiveFamily.ts'
import type { Carriers, CovariantFamily, Functions, Hide, Layer } from './CovariantFamily.ts'

/**
 * The part of a {@link RecursiveFamily} instance that takes a value of each sort apart. `T` is a record from the name
 * of each sort to its type. `project` has a function for each sort that turns a value into a layer of the family's
 * functor `F`. `R`, `O` and `E` are the functor's other type parameters.
 *
 * The Mendler-style folds take a `ProjectFamily`, as the ones in `typeclass/Recursive` take a `Project`.
 */
export interface ProjectFamily<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly project: { readonly [K in keyof T]: (self: T[K]) => Layer<F, R, O, E, T, K> }
}

/**
 * A family `T` whose sorts can each be taken apart one layer at a time. It has `project` (see {@link ProjectFamily})
 * and the Covariant instance of the family's functor `F`.
 */
export interface RecursiveFamily<T, F extends TypeLambda, R = never, O = never, E = never>
  extends ProjectFamily<T, F, R, O, E> {
  readonly F: CovariantFamily<F, keyof T>
}

/** A record with an algebra for each sort of the family `T`. The algebra for the sort `K` returns an `A[K]`. */
export type Algebras<T, F extends TypeLambda, R, O, E, A extends Carriers<keyof T>> = {
  readonly [K in keyof T]: (layer: Layer<F, R, O, E, A, K>) => A[K]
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
    const go: Functions<keyof T, T, A> = forEachSort(T.project, <K extends keyof T>(sort: K) => {
      // The functions of the sort are read from their records here, once for each fold, and not at every node.
      const alg = algs[sort]
      const map = T.F.map[sort]
      const project = T.project[sort]
      return (self: T[K]): A[K] => alg(map(project(self), go))
    })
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
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, { readonly [J in keyof T]: [T[J], A[J]] }, K>) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    const both: Functions<keyof T, T, { readonly [J in keyof T]: [T[J], A[J]] }> = forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (self: T[K]): [T[K], A[K]] => [self, go[sort](self)]
    )
    const go: Functions<keyof T, T, A> = forEachSort(T.project, <K extends keyof T>(sort: K) => {
      const alg = algs[sort]
      const map = T.F.map[sort]
      const project = T.project[sort]
      return (self: T[K]): A[K] => alg(map(project(self), both))
    })
    return go
  }

/**
 * Combines two records of algebras into one whose algebras return both results as a pair.
 * `cata(T)(zip(T)<A, B>(algsA, algsB))` returns the results of `cata(T)(algsA)` and `cata(T)(algsB)`, and walks the structure once.
 *
 * The compiler does not infer `A` and `B`, so write them out. The combined record is an ordinary record of
 * algebras. You can pass it to a generated `cataFoo`, to {@link zygo} or to another `zip`.
 */
export const zip =
  <T, F extends TypeLambda, R, O, E>(T: RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>, B extends Carriers<keyof T>>(
    algsA: Algebras<T, F, R, O, E, A>,
    algsB: Algebras<T, F, R, O, E, B>
  ): Algebras<T, F, R, O, E, Zipped<keyof T, A, B>> => {
    type Both = Zipped<keyof T, A, B>
    const first = firsts<keyof T, A, B>(T.project)
    const second: Functions<keyof T, Both, B> = forEachSort(
      T.project,
      <K extends keyof T>() =>
        (pair: Both[K]): B[K] =>
          pair[1]
    )
    return forEachSort<keyof T, Algebras<T, F, R, O, E, Both>>(T.project, <K extends keyof T>(sort: K) => {
      const algA = algsA[sort]
      const algB = algsB[sort]
      const map = T.F.map[sort]
      return (layer: Layer<F, R, O, E, Both, K>): Both[K] => [
        algA(map<R, O, E, Both, A>(layer, first)),
        algB(map<R, O, E, Both, B>(layer, second))
      ]
    })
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
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, Zipped<keyof T, H, A>, K>) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    type Both = Zipped<keyof T, H, A>
    const first = firsts<keyof T, H, A>(T.project)
    const go = cata(T)<Both>(
      forEachSort<keyof T, Algebras<T, F, R, O, E, Both>>(T.project, <K extends keyof T>(sort: K) => {
        const algH = helper[sort]
        const algA = main[sort]
        const map = T.F.map[sort]
        return (layer: Layer<F, R, O, E, Both, K>): Both[K] => [algH(map<R, O, E, Both, H>(layer, first)), algA(layer)]
      })
    )
    return forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (self: T[K]): A[K] =>
          go[sort](self)[1]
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
      readonly [K in keyof T]: (layer: Layer<F, R, O, E, CofreeFamily<F, R, O, E, keyof T, A>, K>) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    type Cofrees = CofreeFamily<F, R, O, E, keyof T, A>
    const go = cata(T)<Cofrees>(
      forEachSort<keyof T, Algebras<T, F, R, O, E, Cofrees>>(T.project, <K extends keyof T>(sort: K) => {
        const alg = algs[sort]
        return (tail: Layer<F, R, O, E, Cofrees, K>): Cofrees[K] => ({ head: alg(tail), tail })
      })
    )
    return forEachSort(
      T.project,
      <K extends keyof T>(sort: K) =>
        (self: T[K]): A[K] =>
          go[sort](self).head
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
        layer: Layer<F, R, O, E, A, K>
      ) => Layer<G, R2, O2, E2, A, K>
    }
  ): Functions<keyof S, S, T> =>
    cata(S)<T>(
      forEachSort(
        S.project,
        <K extends keyof S>(sort: K) =>
          (layer: Layer<F, R, O, E, T, K>): T[K] =>
            T.embed[sort](to[sort](layer))
      )
    )

/**
 * Unfolds a structure from a seed and folds it in the same pass, one layer at a time, for every sort. The structure
 * in between is never built.
 *
 * `hylo(F)(algs, coalgs)` returns the same results as `ana(coalgs)` followed by `cata(algs)`, for any family whose
 * functor is `F`. It only needs the functor's Covariant instance.
 *
 * The compiler does not infer the carriers `A` and `B`, so write them out. The functor's other type parameters `R`,
 * `O` and `E` follow them, as in `hylo(F)<A, B, never, never, P>(algs, coalgs)`. They are `never` when you leave
 * them out.
 */
export const hylo =
  <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>) =>
  <A extends Carriers<S>, B extends Carriers<S>, R = never, O = never, E = never>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, B, K>) => B[K] },
    coalgs: { readonly [K in S]: (seed: A[K]) => Layer<F, R, O, E, A, K> }
  ): Functions<S, A, B> => {
    const go: Functions<S, A, B> = forEachSort(F.map, <K extends S>(sort: K) => {
      const alg = algs[sort]
      const map = F.map[sort]
      const coalg = coalgs[sort]
      return (seed: A[K]): B[K] => alg(map(coalg(seed), go))
    })
    return go
  }

/**
 * Unfolds and folds every sort like {@link hylo}, and can stop early. For a seed, a coalgebra returns `{ layer }`, a
 * layer of seeds to go on from, or `{ done }`, the result for that seed. See `elgot` in `typeclass/Recursive`.
 */
export const elgot =
  <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>) =>
  <A extends Carriers<S>, B extends Carriers<S>, R = never, O = never, E = never>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, B, K>) => B[K] },
    coalgs: {
      readonly [K in S]: (seed: A[K]) => { readonly done: B[K] } | { readonly layer: Layer<F, R, O, E, A, K> }
    }
  ): Functions<S, A, B> => {
    const go: Functions<S, A, B> = forEachSort(F.map, <K extends S>(sort: K) => {
      const alg = algs[sort]
      const map = F.map[sort]
      const coalg = coalgs[sort]
      return (seed: A[K]): B[K] => {
        const step = coalg(seed)
        return 'done' in step ? step.done : alg(map(step.layer, go))
      }
    })
    return go
  }

/**
 * Unfolds and folds every sort like {@link hylo}. An algebra receives the pair of a seed and the folded layer that
 * was made from that seed. See `coelgot` in `typeclass/Recursive`.
 */
export const coelgot =
  <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>) =>
  <A extends Carriers<S>, B extends Carriers<S>, R = never, O = never, E = never>(
    algs: { readonly [K in S]: (pair: [A[K], Layer<F, R, O, E, B, K>]) => B[K] },
    coalgs: { readonly [K in S]: (seed: A[K]) => Layer<F, R, O, E, A, K> }
  ): Functions<S, A, B> => {
    const go: Functions<S, A, B> = forEachSort(F.map, <K extends S>(sort: K) => {
      const alg = algs[sort]
      const map = F.map[sort]
      const coalg = coalgs[sort]
      return (seed: A[K]): B[K] => alg([seed, map(coalg(seed), go)])
    })
    return go
  }

/**
 * Unfolds every sort like `futu` and folds it like {@link histo}, in the same pass. An algebra is called once for
 * each node and a coalgebra once for each seed. See `chrono` in `typeclass/Recursive`.
 */
export const chrono =
  <F extends TypeLambda, S extends PropertyKey>(F: CovariantFamily<F, S>) =>
  <A extends Carriers<S>, B extends Carriers<S>, R = never, O = never, E = never>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, CofreeFamily<F, R, O, E, S, B>, K>) => B[K] },
    coalgs: { readonly [K in S]: (seed: A[K]) => Layer<F, R, O, E, FreeFamily<F, R, O, E, S, A>, K> }
  ): Functions<S, A, B> => {
    type Frees = FreeFamily<F, R, O, E, S, A>
    type Cofrees = CofreeFamily<F, R, O, E, S, B>
    const go: Functions<S, Frees, Cofrees> = forEachSort(F.map, <K extends S>(sort: K) => {
      const alg = algs[sort]
      const map = F.map[sort]
      const coalg = coalgs[sort]
      return (free: Frees[K]): Cofrees[K] => {
        const tail = map(free.type === 'Pure' ? coalg(free.value) : free.layer, go)
        return { head: alg(tail), tail }
      }
    })
    return forEachSort(
      F.map,
      <K extends S>(sort: K) =>
        (seed: A[K]): B[K] =>
          go[sort]({ type: 'Pure', value: seed }).head
    )
  }

/**
 * Folds every sort like {@link cata}, in the style of Mendler: an algebra receives the layer as it is, and the record
 * `recur` with the function that folds a child of each sort. No layer is mapped or copied. See `mcata` in
 * `typeclass/Recursive`.
 *
 * An algebra must work for any record `Y` of child types. It can pass a child of the layer to `recur`. It cannot look
 * into a child, and it cannot pass a value that it builds to `recur`. The types of the children are written as
 * {@link Hide} of `Y` for that: see there. The same holds for the other Mendler-style schemes of this module and of
 * `typeclass/CorecursiveFamily`.
 */
export const mcata =
  <T, F extends TypeLambda, R, O, E>(T: ProjectFamily<T, F, R, O, E> | RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    algs: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        recur: Functions<keyof T, Hide<Y>, A>,
        layer: Layer<F, R, O, E, Hide<Y>, K>
      ) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    const go: Functions<keyof T, T, A> = forEachSort(T.project, <K extends keyof T>(sort: K) => {
      // The cast is safe. `Hide<T>` is the type `T`, because `T extends unknown` holds for every type, so this is the
      // type of the algebra at `Y = T`. The compiler does not reduce `Hide<T>` while `T` is a type parameter.
      const alg = algs[sort] as (recur: Functions<keyof T, T, A>, layer: Layer<F, R, O, E, T, K>) => A[K]
      const project = T.project[sort]
      return (self: T[K]): A[K] => alg(go, project(self))
    })
    return go
  }

/**
 * Folds like {@link mcata}. An algebra also receives the record `original`, whose functions turn a child into the
 * value that it is. See `mpara` in `typeclass/Recursive`.
 */
export const mpara =
  <T, F extends TypeLambda, R, O, E>(T: ProjectFamily<T, F, R, O, E> | RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    algs: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        recur: Functions<keyof T, Hide<Y>, A>,
        original: Functions<keyof T, Hide<Y>, T>,
        layer: Layer<F, R, O, E, Hide<Y>, K>
      ) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    const same: Functions<keyof T, T, T> = forEachSort(T.project, () => identity)
    const go: Functions<keyof T, T, A> = forEachSort(T.project, <K extends keyof T>(sort: K) => {
      // The cast is safe. `Hide<T>` is the type `T`, because `T extends unknown` holds for every type, so this is the
      // type of the algebra at `Y = T`. The compiler does not reduce `Hide<T>` while `T` is a type parameter.
      const alg = algs[sort] as (
        recur: Functions<keyof T, T, A>,
        original: Functions<keyof T, T, T>,
        layer: Layer<F, R, O, E, T, K>
      ) => A[K]
      const project = T.project[sort]
      return (self: T[K]): A[K] => alg(go, same, project(self))
    })
    return go
  }

/**
 * Folds like {@link mcata}. An algebra also receives the record `project`, whose functions turn a child into its
 * layer. The fold does not keep results. See `mhisto` in `typeclass/Recursive`.
 */
export const mhisto =
  <T, F extends TypeLambda, R, O, E>(T: ProjectFamily<T, F, R, O, E> | RecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    algs: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        recur: Functions<keyof T, Hide<Y>, A>,
        project: { readonly [J in keyof T]: (child: Hide<Y>[J]) => Layer<F, R, O, E, Hide<Y>, J> },
        layer: Layer<F, R, O, E, Hide<Y>, K>
      ) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    const go: Functions<keyof T, T, A> = forEachSort(T.project, <K extends keyof T>(sort: K) => {
      // The cast is safe. `Hide<T>` is the type `T`, because `T extends unknown` holds for every type, so this is the
      // type of the algebra at `Y = T`. The compiler does not reduce `Hide<T>` while `T` is a type parameter.
      const alg = algs[sort] as (
        recur: Functions<keyof T, T, A>,
        project: ProjectFamily<T, F, R, O, E>['project'],
        layer: Layer<F, R, O, E, T, K>
      ) => A[K]
      const project = T.project[sort]
      return (self: T[K]): A[K] => alg(go, T.project, project(self))
    })
    return go
  }

/**
 * Runs two folds like {@link mcata} and returns the results of `main`. An algebra of `main` also receives the record
 * `helper`, whose functions fold a child with the helper algebras. No result is kept. See `mzygo` in
 * `typeclass/Recursive`.
 */
export const mzygo =
  <T, F extends TypeLambda, R, O, E>(T: ProjectFamily<T, F, R, O, E> | RecursiveFamily<T, F, R, O, E>) =>
  <H extends Carriers<keyof T>, A extends Carriers<keyof T>>(
    helper: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        recur: Functions<keyof T, Hide<Y>, H>,
        layer: Layer<F, R, O, E, Hide<Y>, K>
      ) => H[K]
    },
    main: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        recur: Functions<keyof T, Hide<Y>, A>,
        helper: Functions<keyof T, Hide<Y>, H>,
        layer: Layer<F, R, O, E, Hide<Y>, K>
      ) => A[K]
    }
  ): Functions<keyof T, T, A> => {
    const help = mcata(T)<H>(helper)
    const go: Functions<keyof T, T, A> = forEachSort(T.project, <K extends keyof T>(sort: K) => {
      // The cast is safe. `Hide<T>` is the type `T`, because `T extends unknown` holds for every type, so this is the
      // type of the algebra at `Y = T`. The compiler does not reduce `Hide<T>` while `T` is a type parameter.
      const alg = main[sort] as (
        recur: Functions<keyof T, T, A>,
        helper: Functions<keyof T, T, H>,
        layer: Layer<F, R, O, E, T, K>
      ) => A[K]
      const project = T.project[sort]
      return (self: T[K]): A[K] => alg(go, help, project(self))
    })
    return go
  }
