import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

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
 * {@link make} for generated code: it takes the generic function at fixed type arguments that stand for any type
 * (`makeAt<ListTypeLambda>(mapList<"Target", "TargetB">)`), so the compiler compares two types and infers nothing.
 * Use `make` for an instance written by hand. Why: "Why generated code writes type arguments out" in CONTRIBUTING.md.
 *
 * The literal types `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names,
 * and `"TargetB"` for what `f` returns. A function for another type, or over another type parameter, is rejected as
 * `make` rejects it.
 */
export const makeAt = <F extends TypeLambda>(
  map: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (a: 'Target') => 'TargetB'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'TargetB'>
): Covariant<F> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<F>(map as DataFirst<F>)
