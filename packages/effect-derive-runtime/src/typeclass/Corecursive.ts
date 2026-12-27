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
