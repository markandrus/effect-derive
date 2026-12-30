/**
 * The Contravariant type class: a type that takes values of its parameter in, such as a predicate or an encoder.
 * `contramap` adapts it to accept a different type, given a function from the new type to the old one.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * A type class for types that take values of their type parameter in. `contramap(self, f)` returns a structure that
 * accepts `B`s. It converts each `B` to an `A` with `f` and gives the `A` to `self`. The function goes from the new
 * type to the old one, which is the opposite direction from `map`.
 *
 *     // `isLong` is a Predicate<string>, and `hasLongName` is a Predicate<User>.
 *     const hasLongName = PredicateInstances.Contravariant.contramap(isLong, (user: User) => user.name)
 *
 * Laws:
 *
 * - Identity: `contramap(x, a => a)` equals `x`.
 * - Composition, in reverse: `contramap(contramap(x, f), g)` equals `contramap(x, b => f(g(b)))`.
 *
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

/**
 * Builds a {@link Contravariant} from a `contramap` that takes the structure first. Use this to write an instance by
 * hand:
 *
 *     const PredicateContravariant = make<PredicateTypeLambda>((self, f) => ({ test: b => self.test(f(b)) }))
 */
export const make = <F extends TypeLambda>(contramap: DataFirst<F>): Contravariant<F> => ({
  contramap: dual(2, contramap)
})

/**
 * Builds a {@link Contravariant} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `contramap` whose type arguments are already filled in with placeholder types. A placeholder type is
 * a string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<PredicateTypeLambda>(contramapPredicate<"Target", "NewTarget">)
 *
 * With the placeholders in place, the compiler compares two concrete function types and has nothing to infer. That
 * keeps large generated files quick to type-check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"NewTarget"` stands for the type that `f` takes.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  contramap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (b: 'NewTarget') => 'Target'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'NewTarget'>
): Contravariant<F> =>
  // The cast is safe. Generated code passes a generic function with the placeholder types filled in, and a generic
  // function works the same way for every choice of type arguments.
  make<F>(contramap as DataFirst<F>)
