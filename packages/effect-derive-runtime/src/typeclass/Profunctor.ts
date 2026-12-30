/**
 * The Profunctor type class: a type that takes values of one parameter in and gives values of another out, like a
 * function. `dimap` adapts both ends at once.
 *
 * Effect has no Profunctor class. The name comes from Haskell.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * The input parameter is the `In` of the TypeLambda, and the output parameter is the `Target`. `dimap` changes the
 * input with `f` and the output with `g`.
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

/** Builds a {@link Profunctor} from a data-first `dimap`. Use this to write an instance by hand. */
export const make = <F extends TypeLambda>(dimap: DataFirst<F>): Profunctor<F> => ({ dimap: dual(3, dimap) })

/**
 * Builds a {@link Profunctor} from a `dimap` whose type arguments are fixed marker types. Generated code calls this
 * function. Use {@link make} for an instance that you write by hand.
 *
 * Generated code passes its generic function at literal types that stand for any type:
 *
 *     makeAt<HandlerProfunctorTypeLambda>(dimapHandler<"In", "Target", "InB", "TargetB">)
 *
 * The compiler then compares two concrete function types and has nothing to infer, which keeps large generated files
 * quick to check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"InB"` stands for the type that `f` takes, and `"TargetB"` for the type that `g` returns.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  dimap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (r: 'InB') => 'In',
    g: (a: 'Target') => 'TargetB'
  ) => Kind<F, 'InB', 'Out2', 'Out1', 'TargetB'>
): Profunctor<F> =>
  // The cast is safe. `dimap` is a generic function that generated code passes at the marker types, and it works the
  // same way at every other choice of type arguments.
  make<F>(dimap as DataFirst<F>)
