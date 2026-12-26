import type { Kind, TypeLambda } from 'effect/HKT'

import { type Bounce, type Cont, done, run } from '../runtime/Trampoline.ts'
import type { Covariant } from './Covariant.ts'
import type { Monad } from './Monad.ts'
import type { MapKK } from './Recursive.ts'
import type { Traversable } from './Traversable.ts'

/**
 * A type `T` that can be built one layer at a time from its base functor `F`.
 *
 * `mapKK` is optional. An instance that has it is unfolded on a trampoline, so the call stack does not grow with the
 * depth of the structure; one that does not is unfolded by plain recursion.
 */
export interface Corecursive<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: Covariant<F>
  readonly embed: (ft: Kind<F, R, O, E, T>) => T
  readonly mapKK?: MapKK<F>
}

/** Unfold a structure from a seed. */
export const ana =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, A>): ((a: A) => T) => {
    const { mapKK } = T
    if (mapKK == null) {
      return function go(a: A): T {
        return T.embed(T.F.map(coalg(a), go))
      }
    }
    const go = <X>(a: A, k: Cont<T, X>): Bounce<X> => mapKK(coalg(a), each, ft => k(T.embed(ft)))
    const each =
      <X>(a: A, k: Cont<T, X>): Bounce<X> =>
      () =>
        go(a, k)
    return a => run(go(a, done))
  }

/**
 * Unfold a structure from a seed, with effects in the monad `M`. The coalgebra produces one layer inside `M`; the
 * layer's seeds are then unfolded left to right with the base functor's Traversable `F`, and the result embedded.
 *
 * This one is plain recursion whatever the instance has. The seeds of a layer are only known inside the function
 * handed to `M.flatMap`, which has to return a finished value in `M`: a monad that calls that function at once, as
 * Identity and Option do, therefore has the whole unfolding below it on the call stack, and nothing here can take
 * it off. A monad that keeps the function for later, as an Effect does, returns at once at every level, and how
 * deep it can then run is its own affair.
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
