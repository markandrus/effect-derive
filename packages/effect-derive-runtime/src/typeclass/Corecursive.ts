import type { Kind, TypeLambda } from 'effect/HKT'

import type { Free } from '../data/Free.ts'
import type { Covariant } from './Covariant.ts'
import type { Monad } from './Monad.ts'
import type { Traversable } from './Traversable.ts'

/** A type `T` that can be built one layer at a time from its base functor `F`. */
export interface Corecursive<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: Covariant<F>
  readonly embed: (ft: Kind<F, R, O, E, T>) => T
}

/** Unfold a structure from a seed. */
export const ana =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, A>): ((a: A) => T) =>
    function go(a: A): T {
      return T.embed(T.F.map(coalg(a), go))
    }

/**
 * Like {@link ana}, but each position of a layer is either a seed to go on from or a finished substructure, as
 * `{ seed }` or `{ done }`. The dual of `para`.
 */
export const apo =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, { seed: A } | { done: T }>): ((a: A) => T) =>
    function go(a: A): T {
      return T.embed(T.F.map(coalg(a), next => ('seed' in next ? go(next.seed) : next.done)))
    }

/**
 * Like {@link ana}, but the coalgebra may produce several layers at once: each position of a layer is a seed
 * (`Pure`) or a further layer (`Free`). The dual of `histo`.
 */
export const futu =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, Free<F, R, O, E, A>>): ((a: A) => T) => {
    const layer = (fa: Kind<F, R, O, E, Free<F, R, O, E, A>>): T => T.embed(T.F.map(fa, unfold))
    const unfold = (free: Free<F, R, O, E, A>): T => (free.type === 'Pure' ? layer(coalg(free.a)) : layer(free.fa))
    return a => layer(coalg(a))
  }

/**
 * Unfold a structure from a seed, with effects in the monad `M`. The coalgebra produces one layer inside `M`; the
 * layer's seeds are then unfolded left to right with the base functor's Traversable `F`, and the result embedded.
 */
export const anaM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: Corecursive<T, F, R, O, E>,
    F: Traversable<F>,
    M: Monad<M>
  ) =>
  <A, MR, MO, ME>(coalg: (a: A) => Kind<M, MR, MO, ME, Kind<F, R, O, E, A>>): ((a: A) => Kind<M, MR, MO, ME, T>) => {
    const traverse = F.traverse(M)
    return function go(a: A): Kind<M, MR, MO, ME, T> {
      return M.flatMap(coalg(a), fa => M.map(traverse(fa, go), T.embed))
    }
  }

/**
 * {@link apo} with effects in the monad `M`. The coalgebra produces one layer inside `M`; its seeds are then
 * unfolded left to right, and a finished substructure is kept as it is, with no effect.
 */
export const apoM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: Corecursive<T, F, R, O, E>,
    F: Traversable<F>,
    M: Monad<M>
  ) =>
  <A, MR, MO, ME>(
    coalg: (a: A) => Kind<M, MR, MO, ME, Kind<F, R, O, E, { seed: A } | { done: T }>>
  ): ((a: A) => Kind<M, MR, MO, ME, T>) => {
    const traverse = F.traverse(M)
    const next = (step: { seed: A } | { done: T }): Kind<M, MR, MO, ME, T> =>
      'seed' in step ? go(step.seed) : M.of<T, MR, MO, ME>(step.done)
    function go(a: A): Kind<M, MR, MO, ME, T> {
      return M.flatMap(coalg(a), fa => M.map(traverse(fa, next), T.embed))
    }
    return go
  }

/**
 * {@link futu} with effects in the monad `M`. The coalgebra produces its layers inside `M`, in one effect; the
 * seeds in them are then unfolded left to right, in the order of the positions of the outermost layer and, within
 * a position, of the further layers that it holds.
 */
export const futuM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: Corecursive<T, F, R, O, E>,
    F: Traversable<F>,
    M: Monad<M>
  ) =>
  <A, MR, MO, ME>(
    coalg: (a: A) => Kind<M, MR, MO, ME, Kind<F, R, O, E, Free<F, R, O, E, A>>>
  ): ((a: A) => Kind<M, MR, MO, ME, T>) => {
    const traverse = F.traverse(M)
    const layer = (fa: Kind<F, R, O, E, Free<F, R, O, E, A>>): Kind<M, MR, MO, ME, T> =>
      M.map(traverse(fa, unfold), T.embed)
    const unfold = (free: Free<F, R, O, E, A>): Kind<M, MR, MO, ME, T> =>
      free.type === 'Pure' ? go(free.a) : layer(free.fa)
    const go = (a: A): Kind<M, MR, MO, ME, T> => M.flatMap(coalg(a), layer)
    return go
  }
