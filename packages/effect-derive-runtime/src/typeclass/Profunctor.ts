import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * A type that consumes one parameter and produces another, as a function does: `dimap` changes what goes in with
 * `f` and what comes out with `g`. The parameter it consumes is the `In` of its TypeLambda and the one it produces
 * the `Target`. Effect has no such class; the name is Haskell's.
 */
export interface Profunctor<F extends TypeLambda> extends TypeClass<F> {
  readonly dimap: {
    <C, A, B, D>(f: (c: C) => A, g: (b: B) => D): <O, E>(self: Kind<F, A, O, E, B>) => Kind<F, C, O, E, D>
    <A, O, E, B, C, D>(self: Kind<F, A, O, E, B>, f: (c: C) => A, g: (b: B) => D): Kind<F, C, O, E, D>
  }
}

type DataFirst<F extends TypeLambda> = <A, O, E, B, C, D>(
  self: Kind<F, A, O, E, B>,
  f: (c: C) => A,
  g: (b: B) => D
) => Kind<F, C, O, E, D>

/** Build a {@link Profunctor} from a data-first `dimap`. This is the one to use for an instance written by hand. */
export const make = <F extends TypeLambda>(dimap: DataFirst<F>): Profunctor<F> => ({ dimap: dual(3, dimap) })

/**
 * {@link make} for generated code: it takes the generic function at fixed type arguments that stand for any type, so
 * the compiler compares two types and infers nothing. Use `make` for an instance written by hand. Why: "Why generated
 * code writes type arguments out" in CONTRIBUTING.md.
 *
 * `"InB"` is what `f` takes.
 */
export const makeAt = <F extends TypeLambda>(
  dimap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (r: 'InB') => 'In',
    g: (a: 'Target') => 'TargetB'
  ) => Kind<F, 'InB', 'Out2', 'Out1', 'TargetB'>
): Profunctor<F> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<F>(dimap as DataFirst<F>)
