import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../runtime/dual.ts'

/**
 * Haskell's Functor. Structurally compatible with `@effect/typeclass/Covariant`, minus `imap`.
 */
export interface Covariant<F extends TypeLambda> extends TypeClass<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B): Kind<F, R, O, E, B>
  }
}

/** Build a {@link Covariant} from a data-first `map`. */
export const make = <F extends TypeLambda>(
  map: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>
): Covariant<F> => ({ map: dual(2, map) })
