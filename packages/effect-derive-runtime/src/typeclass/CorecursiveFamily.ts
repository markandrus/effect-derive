import type { Kind, TypeLambda } from 'effect/HKT'

import type { FreeFamily } from '../data/Free.ts'
import { type Carriers, type CovariantFamily, forEachSort, type Layer } from './CovariantFamily.ts'
import type { Monad } from './Monad.ts'
import type { TraversableFamily } from './TraversableFamily.ts'

/**
 * A family of types `T`, a record from the name of each sort to its type, whose every sort can be built one layer at
 * a time from the family's functor `F`.
 */
export interface CorecursiveFamily<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: CovariantFamily<F, keyof T>
  readonly embed: { readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, T, K>) => T[K] }
}

/** An unfold for each sort of the family `T`, from the seed that `A` has for the sort. */
export type Unfolds<T, A extends Carriers<keyof T>> = { readonly [K in keyof T]: (a: A[K]) => T[K] }

/** Unfold every sort from a seed, with a coalgebra for each: the seed type of a sort is what `A` has for it. */
export const ana =
  <T, F extends TypeLambda, R, O, E>(T: CorecursiveFamily<T, F, R, O, E>) =>
  <A extends Carriers<keyof T>>(
    coalgs: {
      readonly [K in keyof T]: (a: A[K]) => Layer<F, R, O, E, keyof T, A, K>
    }
  ): Unfolds<T, A> => {
    const go: Unfolds<T, A> = forEachSort(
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
  ): Unfolds<T, A> => {
    const next: Unfolds<T, { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }> = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (step: { seed: A[K] } | { done: T[K] }): T[K] =>
          'seed' in step ? go[sort](step.seed) : step.done
    )
    const go: Unfolds<T, A> = forEachSort(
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
  ): Unfolds<T, A> => {
    const unfold: Unfolds<T, FreeFamily<F, R, O, E, keyof T, A>> = forEachSort(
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

/**
 * Unfold every sort from a seed, with effects in the monad `M`. A coalgebra produces one layer inside `M`; the
 * layer's seeds are then unfolded left to right with the family's Traversable `F`, and the result embedded.
 */
export const anaM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: CorecursiveFamily<T, F, R, O, E>,
    F: TraversableFamily<F, keyof T>,
    M: Monad<M>
  ) =>
  <A extends Carriers<keyof T>, MR, MO, ME>(
    coalgs: {
      readonly [K in keyof T]: (a: A[K]) => Kind<M, MR, MO, ME, Layer<F, R, O, E, keyof T, A, K>>
    }
  ): { readonly [K in keyof T]: (a: A[K]) => Kind<M, MR, MO, ME, T[K]> } => {
    const go: { readonly [K in keyof T]: (a: A[K]) => Kind<M, MR, MO, ME, T[K]> } = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) => {
        const traverse = F.traverse[sort](M)
        return (a: A[K]): Kind<M, MR, MO, ME, T[K]> =>
          M.flatMap(coalgs[sort](a), layer => M.map(traverse(layer, go), T.embed[sort]))
      }
    )
    return go
  }

/**
 * {@link apo} with effects in the monad `M`. A coalgebra produces one layer inside `M`; its seeds are then unfolded
 * left to right, and a finished substructure is kept as it is, with no effect.
 */
export const apoM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: CorecursiveFamily<T, F, R, O, E>,
    F: TraversableFamily<F, keyof T>,
    M: Monad<M>
  ) =>
  <A extends Carriers<keyof T>, MR, MO, ME>(
    coalgs: {
      readonly [K in keyof T]: (
        a: A[K]
      ) => Kind<
        M,
        MR,
        MO,
        ME,
        Layer<F, R, O, E, keyof T, { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }, K>
      >
    }
  ): { readonly [K in keyof T]: (a: A[K]) => Kind<M, MR, MO, ME, T[K]> } => {
    type Steps = { readonly [J in keyof T]: { seed: A[J] } | { done: T[J] } }
    const next: { readonly [K in keyof T]: (step: Steps[K]) => Kind<M, MR, MO, ME, T[K]> } = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (step: Steps[K]): Kind<M, MR, MO, ME, T[K]> =>
          'seed' in step ? go[sort](step.seed) : M.of<T[K], MR, MO, ME>(step.done)
    )
    const go: { readonly [K in keyof T]: (a: A[K]) => Kind<M, MR, MO, ME, T[K]> } = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) => {
        const traverse = F.traverse[sort](M)
        return (a: A[K]): Kind<M, MR, MO, ME, T[K]> =>
          M.flatMap(coalgs[sort](a), layer =>
            M.map(traverse<R, O, E, Steps, T, MR, MO, ME>(layer, next), T.embed[sort])
          )
      }
    )
    return go
  }

/**
 * {@link futu} with effects in the monad `M`. A coalgebra produces its layers inside `M`, in one effect; the seeds
 * in them are then unfolded left to right, in the order of the positions of the outermost layer and, within a
 * position, of the further layers that it holds.
 */
export const futuM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: CorecursiveFamily<T, F, R, O, E>,
    F: TraversableFamily<F, keyof T>,
    M: Monad<M>
  ) =>
  <A extends Carriers<keyof T>, MR, MO, ME>(
    coalgs: {
      readonly [K in keyof T]: (
        a: A[K]
      ) => Kind<M, MR, MO, ME, Layer<F, R, O, E, keyof T, FreeFamily<F, R, O, E, keyof T, A>, K>>
    }
  ): { readonly [K in keyof T]: (a: A[K]) => Kind<M, MR, MO, ME, T[K]> } => {
    type Layers = FreeFamily<F, R, O, E, keyof T, A>
    const unfold: { readonly [K in keyof T]: (free: Layers[K]) => Kind<M, MR, MO, ME, T[K]> } = forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) => {
        const traverse = F.traverse[sort](M)
        const layer = (fa: Layer<F, R, O, E, keyof T, Layers, K>): Kind<M, MR, MO, ME, T[K]> =>
          M.map(traverse<R, O, E, Layers, T, MR, MO, ME>(fa, unfold), T.embed[sort])
        return (free: Layers[K]): Kind<M, MR, MO, ME, T[K]> =>
          free.type === 'Pure' ? M.flatMap(coalgs[sort](free.a), layer) : layer(free.fa)
      }
    )
    return forEachSort(
      T.embed,
      <K extends keyof T>(sort: K) =>
        (a: A[K]): Kind<M, MR, MO, ME, T[K]> =>
          unfold[sort]({ type: 'Pure', a })
    )
  }
