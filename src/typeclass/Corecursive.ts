import type { Kind, TypeLambda } from 'effect/HKT'

import type { Covariant } from './Covariant.ts'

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
