/**
 * The Covariant type class, which Haskell calls Functor: a type whose values can be mapped with `map`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Invariant } from './Invariant.ts'

/**
 * A type class for types that can be mapped. `map(self, f)` applies `f` to every `A` in `self` and returns a new
 * structure of the same form.
 *
 * `map` takes the structure first or the function first:
 *
 *     ArrayCovariant.map([1, 2], n => n + 1)            // [2, 3]
 *     ArrayCovariant.map((n: number) => n + 1)([1, 2])  // [2, 3]
 *
 * Laws:
 *
 * - Identity: `map(x, a => a)` equals `x`.
 * - Composition: `map(map(x, f), g)` equals `map(x, a => g(f(a)))`.
 *
 * Every Covariant is also an {@link Invariant}. Its `imap(self, to, from)` is `map(self, to)`, and `from` is not
 * used.
 *
 * This is the same interface as `Covariant` from `@effect/typeclass`.
 */
export interface Covariant<F extends TypeLambda> extends Invariant<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B): Kind<F, R, O, E, B>
  }
}

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>

/**
 * Builds a {@link Covariant} from a `map` that takes the structure first. Use this to write an instance by hand:
 *
 *     const BoxCovariant = make<BoxTypeLambda>((self, f) => ({ value: f(self.value) }))
 *
 * The `map` of the instance can be called with the structure first or with the function first. The `imap` of the
 * instance calls `map` with `to`.
 */
export const make = <F extends TypeLambda>(map: DataFirst<F>): Covariant<F> => ({ map: dual(2, map), imap: imap(map) })

/**
 * Returns the `imap` of a Covariant type, given its `map`: `imap(self, to, from)` is `map(self, to)`. It has the name
 * and the type of `imap` in `@effect/typeclass/Covariant`.
 */
export const imap = <F extends TypeLambda>(map: DataFirst<F>): Invariant<F>['imap'] =>
  dual(
    3,
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, to: (a: A) => B, _from: (b: B) => A): Kind<F, R, O, E, B> =>
      map(self, to)
  )

/**
 * Builds a {@link Covariant} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `map` whose type arguments are already filled in with placeholder types. A placeholder type is a
 * string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<ListTypeLambda>(mapList<"Target", "NewTarget">)
 *
 * With the placeholders in place, the compiler compares two concrete function types and has nothing to infer. That
 * keeps large generated files quick to type-check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"NewTarget"` stands for the type that `f` returns. A function for a different type, or over a different type
 * parameter, is a type error, as it is with `make`.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  map: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (a: 'Target') => 'NewTarget'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'NewTarget'>
): Covariant<F> =>
  // The cast replaces each placeholder type with a type parameter. It is sound when `map` is a generic function that
  // was given the placeholders as its type arguments, as in the example above: a generic function has one body for
  // every choice of type arguments, so it cannot treat a placeholder differently from any other type. Generated code
  // always passes such a function. The cast would be unsound for a function that was written for the literal types
  // `'Target'` and `'NewTarget'` themselves, which is why `makeAt` is internal.
  make<F>(map as DataFirst<F>)
