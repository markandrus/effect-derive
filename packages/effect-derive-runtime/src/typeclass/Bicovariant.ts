import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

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

type DataFirst<F extends TypeLambda> = <R, O, E1, A, E2, B>(
  self: Kind<F, R, O, E1, A>,
  f: (e: E1) => E2,
  g: (a: A) => B
) => Kind<F, R, O, E2, B>

/** Build a {@link Bicovariant} from a data-first `bimap`. This is the one to use for an instance written by hand. */
export const make = <F extends TypeLambda>(bimap: DataFirst<F>): Bicovariant<F> => ({ bimap: dual(3, bimap) })

/**
 * {@link make} for generated code: it takes the generic function at fixed type arguments that stand for any type, so
 * the compiler compares two types and infers nothing. Use `make` for an instance written by hand. Why: "Why generated
 * code writes type arguments out" in CONTRIBUTING.md.
 *
 * `"Out1B"` is what `f` returns.
 */
export const makeAt = <F extends TypeLambda>(
  bimap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (e: 'Out1') => 'Out1B',
    g: (a: 'Target') => 'TargetB'
  ) => Kind<F, 'In', 'Out2', 'Out1B', 'TargetB'>
): Bicovariant<F> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<F>(bimap as DataFirst<F>)
