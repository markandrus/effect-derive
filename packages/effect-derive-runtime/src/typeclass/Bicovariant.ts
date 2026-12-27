import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../dual.ts'

/**
 * Haskell's Bifunctor: a type that is {@link Covariant} in two parameters, which are the `Out1` and `Target` of its
 * TypeLambda. As in `@effect/typeclass/Bicovariant`.
 */
export interface Bicovariant<F extends TypeLambda> extends TypeClass<F> {
  readonly bimap: {
    <E1, E2, A, B>(f: (e: E1) => E2, g: (a: A) => B): <R, O>(self: Kind<F, R, O, E1, A>) => Kind<F, R, O, E2, B>
    <R, O, E1, A, E2, B>(self: Kind<F, R, O, E1, A>, f: (e: E1) => E2, g: (a: A) => B): Kind<F, R, O, E2, B>
  }
}

/** Build a {@link Bicovariant} from a data-first `bimap`. */
export const make = <F extends TypeLambda>(
  bimap: <R, O, E1, A, E2, B>(self: Kind<F, R, O, E1, A>, f: (e: E1) => E2, g: (a: A) => B) => Kind<F, R, O, E2, B>
): Bicovariant<F> => ({ bimap: dual(3, bimap) })
