import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../runtime/dual.ts'

export interface Foldable<F extends TypeLambda> extends TypeClass<F> {
  readonly reduce: {
    <A, B>(b: B, f: (b: B, a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B): B
  }
}

/** Build a {@link Foldable} from a data-first `reduce`. */
export const make = <F extends TypeLambda>(
  reduce: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B) => B
): Foldable<F> => ({ reduce: dual(3, reduce) })

/** Map every element into a monoid, given as its `empty` value and its `combine`, and combine the results in order. */
export const foldMap =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <M>(empty: M, combine: (x: M, y: M) => M) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, f: (a: A) => M): M =>
    F.reduce(self, empty, (m, a) => combine(m, f(a)))

export const toArray =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): Array<A> =>
    F.reduce(self, [] as Array<A>, (as, a) => {
      as.push(a)
      return as
    })
