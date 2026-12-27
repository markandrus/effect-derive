import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../dual.ts'

/**
 * Haskell's Functor. Structurally compatible with `@effect/typeclass/Covariant`, minus `imap`.
 */
export interface Covariant<F extends TypeLambda> extends TypeClass<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B): Kind<F, R, O, E, B>
  }
}

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>

/** Build a {@link Covariant} from a data-first `map`. This is the one to use for an instance written by hand. */
export const make = <F extends TypeLambda>(map: DataFirst<F>): Covariant<F> => ({ map: dual(2, map) })

/**
 * Build a {@link Covariant} from a generic data-first `map` that is given at fixed type arguments, as generated code
 * does: `makeAt<ListTypeLambda>(mapList<"A", "B">)`. The type arguments are literal types that stand for any type:
 * `"R"`, `"O"`, `"E"` and `"A"` for the `In`, `Out2`, `Out1` and `Target` of the TypeLambda, and `"B"` for what `f`
 * returns. A function for another type, or over another type parameter, is rejected as {@link make} rejects it.
 *
 * It is here for the time the compiler takes. `make` has it infer one generic signature from another, which for a
 * type alias means working out how the alias varies in its parameters: in a large group of types that refer to one
 * another that is most of the time of a build. Here the two sides are the same type, and nothing is inferred.
 */
export const makeAt = <F extends TypeLambda>(
  map: (self: Kind<F, 'R', 'O', 'E', 'A'>, f: (a: 'A') => 'B') => Kind<F, 'R', 'O', 'E', 'B'>
): Covariant<F> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<F>(map as DataFirst<F>)
