/**
 * The Bicovariant type class, which Haskell calls Bifunctor: a type that can be mapped over two type parameters at
 * once with `bimap`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * The two parameters are the `Out1` and the `Target` of the TypeLambda. This is the same interface as `Bicovariant`
 * from `@effect/typeclass`.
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

/** Builds a {@link Bicovariant} from a data-first `bimap`. Use this to write an instance by hand. */
export const make = <F extends TypeLambda>(bimap: DataFirst<F>): Bicovariant<F> => ({ bimap: dual(3, bimap) })

/**
 * Builds a {@link Bicovariant} from a `bimap` whose type arguments are fixed marker types. Generated code calls this
 * function. Use {@link make} for an instance that you write by hand.
 *
 * Generated code passes its generic function at literal types that stand for any type:
 *
 *     makeAt<TheseTypeLambda>(bimapThese<"Out1", "Target", "Out1B", "TargetB">)
 *
 * The compiler then compares two concrete function types and has nothing to infer, which keeps large generated files
 * quick to check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"Out1B"` stands for the type that `f` returns, and `"TargetB"` for the type that `g` returns.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  bimap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (e: 'Out1') => 'Out1B',
    g: (a: 'Target') => 'TargetB'
  ) => Kind<F, 'In', 'Out2', 'Out1B', 'TargetB'>
): Bicovariant<F> =>
  // The cast is safe. `bimap` is a generic function that generated code passes at the marker types, and it works the
  // same way at every other choice of type arguments.
  make<F>(bimap as DataFirst<F>)
