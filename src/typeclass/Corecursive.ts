import type { Kind, TypeLambda } from 'effect/HKT'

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
