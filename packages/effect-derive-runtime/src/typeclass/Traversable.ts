import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
import type { Applicative } from './Applicative.ts'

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

/** Build a {@link Traversable} from a data-first `traverse`. This is the one to use for an instance written by hand. */
export const make = <T extends TypeLambda>(traverse: DataFirst<T>): Traversable<T> => ({
  traverse: F => dual(2, traverse(F))
})

/**
 * {@link make} for generated code: it takes the generic function at fixed type arguments that stand for any type
 * (`makeAt<ListTypeLambda>(F => traverseList(F)<"Target", "TargetB", "FIn", "FOut2", "FOut1">)`), so the compiler
 * compares two types and infers nothing. Use `make` for an instance written by hand. Why: "Why generated code writes
 * type arguments out" in CONTRIBUTING.md.
 *
 * The applicative stays generic, and what it is applied to is `"FIn"`, `"FOut2"` and `"FOut1"`.
 */
export const makeAt = <T extends TypeLambda>(
  traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => (
    self: Kind<T, 'In', 'Out2', 'Out1', 'Target'>,
    f: (a: 'Target') => Kind<F, 'FIn', 'FOut2', 'FOut1', 'TargetB'>
  ) => Kind<F, 'FIn', 'FOut2', 'FOut1', Kind<T, 'In', 'Out2', 'Out1', 'TargetB'>>
): Traversable<T> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<T>(traverse as DataFirst<T>)
