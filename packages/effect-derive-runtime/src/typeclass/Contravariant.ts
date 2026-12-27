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

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (b: B) => A) => Kind<F, R, O, E, B>

/** Build a {@link Contravariant} from a data-first `contramap`. This is the one to use for an instance written by hand. */
export const make = <F extends TypeLambda>(contramap: DataFirst<F>): Contravariant<F> => ({
  contramap: dual(2, contramap)
})

/**
 * Build a {@link Contravariant} from a generic data-first `contramap` that is given at fixed type arguments, as
 * generated code does; see `makeAt` in `Covariant`. `"B"` is what `f` takes.
 */
export const makeAt = <F extends TypeLambda>(
  contramap: (self: Kind<F, 'R', 'O', 'E', 'A'>, f: (b: 'B') => 'A') => Kind<F, 'R', 'O', 'E', 'B'>
): Contravariant<F> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<F>(contramap as DataFirst<F>)
