import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../dual.ts'

/**
 * A type that consumes its parameter, such as a predicate or an encoder: a function into what it accepts makes it
 * accept something else. As in `@effect/typeclass/Contravariant`, minus `imap`.
 */
export interface Contravariant<F extends TypeLambda> extends TypeClass<F> {
  readonly contramap: {
    <B, A>(f: (b: B) => A): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (b: B) => A): Kind<F, R, O, E, B>
  }
}

/** Build a {@link Contravariant} from a data-first `contramap`. */
export const make = <F extends TypeLambda>(
  contramap: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (b: B) => A) => Kind<F, R, O, E, B>
): Contravariant<F> => ({ contramap: dual(2, contramap) })
