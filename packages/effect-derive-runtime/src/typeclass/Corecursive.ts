import type { Free } from '../data/Free.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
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
