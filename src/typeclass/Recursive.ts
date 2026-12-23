import type { Kind, TypeLambda } from 'effect/HKT'

import { type Cofree, extract } from '../data/Cofree.ts'
import type { Covariant } from './Covariant.ts'

/**
 * A type `T` that can be unrolled one layer into its base functor `F`. `R`, `O` and `E` fill the base functor's
 * remaining type parameters.
 */
export interface Recursive<T, F extends TypeLambda, R = never, O = never, E = never> {
  readonly F: Covariant<F>
  readonly project: (t: T) => Kind<F, R, O, E, T>
}

/** Fold a structure bottom-up. */
export const cata =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, A>) => A): ((t: T) => A) =>
    function go(t: T): A {
      return alg(T.F.map(T.project(t), go))
    }

/** Like {@link cata}, but each step also sees the original substructure. */
export const para =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, [T, A]>) => A): ((t: T) => A) =>
    function go(t: T): A {
      return alg(T.F.map(T.project(t), (_): [T, A] => [_, go(_)]))
    }

/** Like {@link cata}, but each step also sees every earlier result. */
export const histo =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>) =>
  <A>(alg: (fa: Kind<F, R, O, E, Cofree<F, R, O, E, A>>) => A): ((t: T) => A) => {
    function go(t: T): Cofree<F, R, O, E, A> {
      const fa = T.F.map(T.project(t), go)
      return [alg(fa), fa]
    }
    return t => extract(go(t))
  }
