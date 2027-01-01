/**
 * The Corecursive type class for a family of mutually recursive types, and the recursion schemes that unfold a
 * family: `ana`, `apo`, `futu`, and the Mendler-style `mana`, `mapo` and `mfutu`.
 *
 * The Mendler-style unfolds take only `embed`, and no Covariant instance.
 *
 * These work like the schemes in `typeclass/Corecursive`, with one difference: every argument and result is a record
 * with a property for each sort of the family. See `typeclass/CovariantFamily` for what a family, a sort and a
 * layer are.
 */
import type { FreeFamily } from '../data/Free.ts'
import { identity } from '../Function.ts'
import type { TypeLambda } from '../HKT.ts'
import { forEachSort } from '../internal/family.ts'
import type { Carriers, CovariantFamily, Functions, Hide, Layer } from './CovariantFamily.ts'

/**
 * The part of a {@link CorecursiveFamily} instance that builds a value of each sort. `T` is a record from the name of
 * each sort to its type. `embed` has a function for each sort that turns a layer of the family's functor `F` into a
 * value.
 *
 * The Mendler-style unfolds take an `EmbedFamily`, as the ones in `typeclass/Corecursive` take an `Embed`.
 */
export interface EmbedFamily<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly embed: { readonly [K in keyof T]: (layer: Layer<F, R, O, E, T, K>) => T[K] }
}

/**
 * A family `T` whose sorts can each be built one layer at a time. It has `embed` (see {@link EmbedFamily}) and the
 * Covariant instance of the family's functor `F`.
 */
export interface CorecursiveFamily<T, F extends TypeLambda, R = never, O = never, E = never>
  extends EmbedFamily<T, F, R, O, E> {
  readonly F: CovariantFamily<F, keyof T>
}

/** Unfolds every sort from a seed, with a coalgebra for each sort. The seed of the sort `K` is an `A[K]`. */
export const ana =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (seed: A[K]) => Layer<F, R, O, E, A, K>
    }
  ): Functions<keyof T, A, T> => {
    const go: Functions<keyof T, A, T> = forEachSort(T.embed, <K extends keyof T>(sort: K) => {
      const embed = T.embed[sort]
      const map = T.F.map[sort]
      const coalg = coalgs[sort]
      return (seed: A[K]): T[K] => embed(map(coalg(seed), go))
    })
    return go
  }

/**
 * Unfolds like {@link ana}, and can stop early. In the place of each child, a layer has either `{ seed }` to
 * continue unfolding from, or `{ done }` with a finished child of that sort. This is the dual of `para`.
 */
export const apo =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (
        a: A[K]
      ) => Layer<F, R, O, E, { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }, K>
    }
  ): Functions<keyof T, A, T> => {
    const next: Functions<keyof T, { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }, T> = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (step: { seed: A[K] } | { done: T[K] }): T[K] =>
          'seed' in step ? go[sort](step.seed) : step.done
    )
    const go: Functions<keyof T, A, T> = forEachSort(T.embed, <K extends keyof T>(sort: K) => {
      const embed = T.embed[sort]
      const map = T.F.map[sort]
      const coalg = coalgs[sort]
      return (seed: A[K]): T[K] => embed(map(coalg(seed), next))
    })
    return go
  }

/**
 * Unfolds like {@link ana}, and can make several layers in one step. In the place of each child, a layer has
 * either a seed of that sort (`Pure`) or another layer (`Free`). See {@link FreeFamily}. This is the dual of
 * `histo`.
 */
export const futu =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (seed: A[K]) => Layer<F, R, O, E, FreeFamily<F, R, O, E, keyof T, A>, K>
    }
  ): Functions<keyof T, A, T> => {
    const unfold: Functions<keyof T, FreeFamily<F, R, O, E, keyof T, A>, T> = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) => {
        const embed = T.embed[sort]
        const map = T.F.map[sort]
        const coalg = coalgs[sort]
        return (free: FreeFamily<F, R, O, E, keyof T, A>[K]): T[K] =>
          embed(map(free.type === 'Pure' ? coalg(free.value) : free.layer, unfold))
      }
    )
    return forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (seed: A[K]): T[K] =>
          unfold[sort]({ type: 'Pure', value: seed })
    )
  }

/**
 * Unfolds every sort like {@link ana}, in the style of Mendler: a coalgebra receives the record `recur` with the
 * function that unfolds a seed of each sort, and calls it for each child of the layer that it returns. See `mana` in
 * `typeclass/Corecursive`.
 *
 * A coalgebra must work for any record `Y` of child types, so every child that it returns is a result of `recur`. The
 * types of the children are written as `Hide` of `Y` for that: see `Hide` in `typeclass/CovariantFamily`.
 */
export const mana =
  <T, F extends TypeLambda, R, O, E>(T: EmbedFamily<T, F, R, O, E> | CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        recur: Functions<keyof T, A, Hide<Y>>,
        seed: A[K]
      ) => Layer<F, R, O, E, Hide<Y>, K>
    }
  ): Functions<keyof T, A, T> => {
    const go: Functions<keyof T, A, T> = forEachSort(T.embed, <K extends keyof T>(sort: K) => {
      const embed = T.embed[sort]
      // The cast is safe. `Hide<T>` is the type `T`, because `T extends unknown` holds for every type, so this is the
      // type of the coalgebra at `Y = T`. The compiler does not reduce `Hide<T>` while `T` is a type parameter.
      const coalg = coalgs[sort] as (recur: Functions<keyof T, A, T>, seed: A[K]) => Layer<F, R, O, E, T, K>
      return (seed: A[K]): T[K] => embed(coalg(go, seed))
    })
    return go
  }

/**
 * Unfolds like {@link mana}. A coalgebra also receives the record `done`, whose functions make a child from a
 * finished value. See `mapo` in `typeclass/Corecursive`.
 */
export const mapo =
  <T, F extends TypeLambda, R, O, E>(T: EmbedFamily<T, F, R, O, E> | CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        done: Functions<keyof T, T, Hide<Y>>,
        recur: Functions<keyof T, A, Hide<Y>>,
        seed: A[K]
      ) => Layer<F, R, O, E, Hide<Y>, K>
    }
  ): Functions<keyof T, A, T> => {
    const same: Functions<keyof T, T, T> = forEachSort(T.embed, () => identity)
    const go: Functions<keyof T, A, T> = forEachSort(T.embed, <K extends keyof T>(sort: K) => {
      const embed = T.embed[sort]
      // The cast is safe. `Hide<T>` is the type `T`, because `T extends unknown` holds for every type, so this is the
      // type of the coalgebra at `Y = T`. The compiler does not reduce `Hide<T>` while `T` is a type parameter.
      const coalg = coalgs[sort] as (
        done: Functions<keyof T, T, T>,
        recur: Functions<keyof T, A, T>,
        seed: A[K]
      ) => Layer<F, R, O, E, T, K>
      return (seed: A[K]): T[K] => embed(coalg(same, go, seed))
    })
    return go
  }

/**
 * Unfolds like {@link mana}. A coalgebra also receives the record `embed`, whose functions make a child from a
 * layer, so one call can make several layers. See `mfutu` in `typeclass/Corecursive`.
 */
export const mfutu =
  <T, F extends TypeLambda, R, O, E>(T: EmbedFamily<T, F, R, O, E> | CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: <Y extends Carriers<keyof T>>(
        embed: { readonly [J in keyof T]: (layer: Layer<F, R, O, E, Hide<Y>, J>) => Hide<Y>[J] },
        recur: Functions<keyof T, A, Hide<Y>>,
        seed: A[K]
      ) => Layer<F, R, O, E, Hide<Y>, K>
    }
  ): Functions<keyof T, A, T> => {
    const go: Functions<keyof T, A, T> = forEachSort(T.embed, <K extends keyof T>(sort: K) => {
      const embed = T.embed[sort]
      // The cast is safe. `Hide<T>` is the type `T`, because `T extends unknown` holds for every type, so this is the
      // type of the coalgebra at `Y = T`. The compiler does not reduce `Hide<T>` while `T` is a type parameter.
      const coalg = coalgs[sort] as (
        embed: EmbedFamily<T, F, R, O, E>['embed'],
        recur: Functions<keyof T, A, T>,
        seed: A[K]
      ) => Layer<F, R, O, E, T, K>
      return (seed: A[K]): T[K] => embed(coalg(T.embed, go, seed))
    })
    return go
  }
