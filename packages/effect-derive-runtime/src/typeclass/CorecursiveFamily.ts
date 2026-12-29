import type { FreeFamily } from '../data/Free.ts'
import type { TypeLambda } from '../HKT.ts'
import { forEachSort } from '../internal/family.ts'
import type { Carriers, CovariantFamily, Functions, Layer } from './CovariantFamily.ts'

/**
 * A family of types `T`, a record from the name of each sort to its type, whose every sort can be built one layer at
 * a time from the family's functor `F`.
 */
export interface CorecursiveFamily<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: CovariantFamily<F, keyof T>
  readonly embed: { readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, T, K>) => T[K] }
}

/** Unfold every sort from a seed, with a coalgebra for each: the seed type of a sort is what `A` has for it. */
export const ana =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (a: A[K]) => Layer<F, R, O, E, keyof T, A, K>
    }
  ): Functions<keyof T, A, T> => {
    const go: Functions<keyof T, A, T> = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (a: A[K]): T[K] =>
          T.embed[sort](T.F.map[sort](coalgs[sort](a), go))
    )
    return go
  }

/**
 * Like {@link ana}, but each position of a layer is either a seed to go on from or a finished substructure of its
 * sort, as `{ seed }` or `{ done }`. The dual of `para`.
 */
export const apo =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (
        a: A[K]
      ) => Layer<F, R, O, E, keyof T, { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }, K>
    }
  ): Functions<keyof T, A, T> => {
    const next: Functions<keyof T, { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }, T> = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (step: { seed: A[K] } | { done: T[K] }): T[K] =>
          'seed' in step ? go[sort](step.seed) : step.done
    )
    const go: Functions<keyof T, A, T> = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (a: A[K]): T[K] =>
          T.embed[sort](T.F.map[sort](coalgs[sort](a), next))
    )
    return go
  }

/**
 * Like {@link ana}, but a coalgebra may produce several layers at once: each position of a layer is a seed of its
 * sort (`Pure`) or a further layer (`Free`); see {@link FreeFamily}. The dual of `histo`.
 */
export const futu =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (a: A[K]) => Layer<F, R, O, E, keyof T, FreeFamily<F, R, O, E, keyof T, A>, K>
    }
  ): Functions<keyof T, A, T> => {
    const unfold: Functions<keyof T, FreeFamily<F, R, O, E, keyof T, A>, T> = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (free: FreeFamily<F, R, O, E, keyof T, A>[K]): T[K] =>
          T.embed[sort](T.F.map[sort](free.type === 'Pure' ? coalgs[sort](free.a) : free.fa, unfold))
    )
    return forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (a: A[K]): T[K] =>
          unfold[sort]({ type: 'Pure', a })
    )
  }
