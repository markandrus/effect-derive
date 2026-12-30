/**
 * The Covariant type class, which Haskell calls Functor: a type whose values can be mapped with `map`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * `map` has the same type as in `Covariant` from `@effect/typeclass`. That interface also requires `imap`, and this
 * one does not.
 */
export interface Covariant<F extends TypeLambda> extends TypeClass<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B): Kind<F, R, O, E, B>
  }
}

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>

/** Builds a {@link Covariant} from a data-first `map`. Use this to write an instance by hand. */
export const make = <F extends TypeLambda>(map: DataFirst<F>): Covariant<F> => ({ map: dual(2, map) })

/**
 * Builds a {@link Covariant} from a `map` whose type arguments are fixed marker types. Generated code calls this
 * function. Use {@link make} for an instance that you write by hand.
 *
 * Generated code passes its generic function at literal types that stand for any type:
 *
 *     makeAt<ListTypeLambda>(mapList<"Target", "TargetB">)
 *
 * The compiler then compares two concrete function types and has nothing to infer, which keeps large generated files
 * quick to check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"TargetB"` stands for the type that `f` returns. A function for a different type, or over a different type
 * parameter, is a type error, as it is with `make`.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  map: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (a: 'Target') => 'TargetB'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'TargetB'>
): Covariant<F> =>
  // The cast is safe. `map` is a generic function that generated code passes at the marker types, and it works the
  // same way at every other choice of type arguments.
  make<F>(map as DataFirst<F>)
