/**
 * The Corecursive type class for a family of mutually recursive types, and the recursion schemes that unfold a
 * family: `ana`, `apo` and `futu`.
 *
 * These work like the schemes in `typeclass/Corecursive`, with one difference: every argument and result is a record
 * with a property for each sort of the family. See `typeclass/CovariantFamily` for what a family, a sort and a
 * layer are.
 */
import type { FreeFamily } from '../data/Free.ts'
import type { TypeLambda } from '../HKT.ts'
import type { Carriers, CovariantFamily, Functions, Layer } from './CovariantFamily.ts'

/**
 * A family `T` whose sorts can each be built one layer at a time. `T` is a record from the name of each sort to its
 * type. `embed` has a function for each sort that turns a layer of the family's functor `F` into a value.
 */
export interface CorecursiveFamily<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: CovariantFamily<F, keyof T>
  readonly embed: { readonly [K in keyof T]: (layer: Layer<F, R, O, E, T, K>) => T[K] }
}

/** Unfolds every sort from a seed, with a coalgebra for each sort. The seed of the sort `K` is an `A[K]`. */
export const ana =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (a: A[K]) => Layer<F, R, O, E, A, K>
    }
  ): Functions<keyof T, A, T> => {
    const go: Functions<keyof T, A, T> = T.F.zipWith(
      coalgs,
      T.F.map,
      T.embed,
      <K extends keyof T>(coalg: (typeof coalgs)[K], map: (typeof T.F.map)[K], embed: (typeof T.embed)[K]) =>
        (a: A[K]): T[K] =>
          embed(map(coalg(a), go))
    )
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
    type Steps = { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }
    const go: Functions<keyof T, A, T> = T.F.zipWith(
      coalgs,
      T.F.map,
      T.embed,
      <K extends keyof T>(coalg: (typeof coalgs)[K], map: (typeof T.F.map)[K], embed: (typeof T.embed)[K]) =>
        (a: A[K]): T[K] =>
          embed(map(coalg(a), next))
    )
    // No unfold runs before `apo` returns, so the functions of `go` read `next` after it is set.
    const next: Functions<keyof T, Steps, T> = T.F.zipWith(
      go,
      go,
      go,
      <K extends keyof T>(unfold: (typeof go)[K]) =>
        (step: Steps[K]): T[K] =>
          'seed' in step ? unfold(step.seed) : step.done
    )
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
      readonly [K in keyof T]: (a: A[K]) => Layer<F, R, O, E, FreeFamily<F, R, O, E, keyof T, A>, K>
    }
  ): Functions<keyof T, A, T> => {
    const unfold: Functions<keyof T, FreeFamily<F, R, O, E, keyof T, A>, T> = T.F.zipWith(
      coalgs,
      T.F.map,
      T.embed,
      <K extends keyof T>(coalg: (typeof coalgs)[K], map: (typeof T.F.map)[K], embed: (typeof T.embed)[K]) =>
        (free: FreeFamily<F, R, O, E, keyof T, A>[K]): T[K] =>
          embed(map(free.type === 'Pure' ? coalg(free.value) : free.layer, unfold))
    )
    return T.F.zipWith(
      unfold,
      unfold,
      unfold,
      <K extends keyof T>(from: (typeof unfold)[K]) =>
        (a: A[K]): T[K] =>
          from({ type: 'Pure', value: a })
    )
  }
