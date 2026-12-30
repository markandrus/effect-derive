/**
 * The Traversable type class: a type whose elements can each be given to a function that returns an effect, with
 * the results collected in the same structure inside that effect. The effect is any Applicative, such as Promise.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
import type { Applicative } from './Applicative.ts'

/** This is the same interface as `Traversable` from `@effect/typeclass`. */
export interface Traversable<T extends TypeLambda> extends TypeClass<T> {
  readonly traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => {
    <A, R, O, E, B>(
      f: (a: A) => Kind<F, R, O, E, B>
    ): <TR, TO, TE>(self: Kind<T, TR, TO, TE, A>) => Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>
    <TR, TO, TE, A, R, O, E, B>(
      self: Kind<T, TR, TO, TE, A>,
      f: (a: A) => Kind<F, R, O, E, B>
    ): Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>
  }
}

type DataFirst<T extends TypeLambda> = <F extends TypeLambda>(
  F: Applicative<F>
) => <TR, TO, TE, A, R, O, E, B>(
  self: Kind<T, TR, TO, TE, A>,
  f: (a: A) => Kind<F, R, O, E, B>
) => Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>

/** Builds a {@link Traversable} from a data-first `traverse`. Use this to write an instance by hand. */
export const make = <T extends TypeLambda>(traverse: DataFirst<T>): Traversable<T> => ({
  traverse: F => dual(2, traverse(F))
})

/**
 * Builds a {@link Traversable} from a `traverse` whose type arguments are fixed marker types. Generated code calls this
 * function. Use {@link make} for an instance that you write by hand.
 *
 * Generated code passes its generic function at literal types that stand for any type:
 *
 *     makeAt<ListTypeLambda>(F => traverseList(F)<"Target", "TargetB", "FIn", "FOut2", "FOut1">)
 *
 * The compiler then compares two concrete function types and has nothing to infer, which keeps large generated files
 * quick to check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"TargetB"` stands for the type of the new elements. The applicative `F` stays generic, and `"FIn"`, `"FOut2"` and
 * `"FOut1"` stand for its other three parameters.
 *
 * @internal
 */
export const makeAt = <T extends TypeLambda>(
  traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => (
    self: Kind<T, 'In', 'Out2', 'Out1', 'Target'>,
    f: (a: 'Target') => Kind<F, 'FIn', 'FOut2', 'FOut1', 'TargetB'>
  ) => Kind<F, 'FIn', 'FOut2', 'FOut1', Kind<T, 'In', 'Out2', 'Out1', 'TargetB'>>
): Traversable<T> =>
  // The cast is safe. `traverse` is a generic function that generated code passes at the marker types, and it works the
  // same way at every other choice of type arguments.
  make<T>(traverse as DataFirst<T>)
