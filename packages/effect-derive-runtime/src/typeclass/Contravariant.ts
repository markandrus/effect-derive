/**
 * The Contravariant type class: a type that takes values of its parameter in, such as a predicate or an encoder.
 * `contramap` adapts it to accept a different type, given a function from the new type to the old one.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * `contramap` has the same type as in `Contravariant` from `@effect/typeclass`. That interface also requires `imap`,
 * and this one does not.
 */
export interface Contravariant<F extends TypeLambda> extends TypeClass<F> {
  readonly contramap: {
    <B, A>(f: (b: B) => A): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (b: B) => A): Kind<F, R, O, E, B>
  }
}

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (b: B) => A) => Kind<F, R, O, E, B>

/** Builds a {@link Contravariant} from a data-first `contramap`. Use this to write an instance by hand. */
export const make = <F extends TypeLambda>(contramap: DataFirst<F>): Contravariant<F> => ({
  contramap: dual(2, contramap)
})

/**
 * Builds a {@link Contravariant} from a `contramap` whose type arguments are fixed marker types. Generated code calls this
 * function. Use {@link make} for an instance that you write by hand.
 *
 * Generated code passes its generic function at literal types that stand for any type:
 *
 *     makeAt<PredicateTypeLambda>(contramapPredicate<"Target", "TargetB">)
 *
 * The compiler then compares two concrete function types and has nothing to infer, which keeps large generated files
 * quick to check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"TargetB"` stands for the type that `f` takes.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  contramap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (b: 'TargetB') => 'Target'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'TargetB'>
): Contravariant<F> =>
  // The cast is safe. `contramap` is a generic function that generated code passes at the marker types, and it works
  // the same way at every other choice of type arguments.
  make<F>(contramap as DataFirst<F>)
