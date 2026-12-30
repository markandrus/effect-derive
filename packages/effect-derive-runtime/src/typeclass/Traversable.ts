/**
 * The Traversable type class: a type whose elements can each be given to a function that returns an effect, with
 * the results collected in the same structure inside that effect. The effect is any Applicative, such as Promise.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
import type { Applicative } from './Applicative.ts'

/**
 * A type class for types that can be traversed. `traverse(F)(self, f)` calls `f` on every element of `self`, in
 * order. `f` returns each result inside the applicative `F`, and `traverse` returns the whole new structure inside
 * `F`:
 *
 *     const users: Promise<Array<User>> = ArrayTraversable.traverse(PromiseApplicative)(ids, fetchUser)
 *
 * The applicative decides how the effects are combined: one at a time or all at once, and what a failure does.
 *
 * Laws: identity, naturality and composition, as for Haskell's `Traversable`. A traversal with
 * `IdentityApplicative` returns the same as `map`.
 *
 * This interface differs from `Traversable` from `@effect/typeclass` in one place: `traverse` takes this package's
 * `Applicative`, which has three methods, and Effect's takes its own, which has six. An instance of this interface
 * is therefore also an instance of Effect's. An instance of Effect's is not an instance of this one, because its
 * traversals may call the other three methods. A `// @instance Traversable` directive can still name one.
 */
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

/**
 * Builds a {@link Traversable} from a `traverse` that takes the structure first. Use this to write an instance by
 * hand:
 *
 *     const BoxTraversable = make<BoxTypeLambda>(F => (self, f) => F.map(f(self.value), value => ({ value })))
 */
export const make = <T extends TypeLambda>(traverse: DataFirst<T>): Traversable<T> => ({
  traverse: F => dual(2, traverse(F))
})

/**
 * Builds a {@link Traversable} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `traverse` whose type arguments are already filled in with placeholder types. A placeholder type is
 * a string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<ListTypeLambda>(F => traverseList(F)<"Target", "NewTarget", "FIn", "FOut2", "FOut1">)
 *
 * With the placeholders in place, the compiler compares two concrete function types and has nothing to infer. That
 * keeps large generated files quick to type-check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"NewTarget"` stands for the type of the new elements. The applicative `F` stays generic, and `"FIn"`, `"FOut2"` and
 * `"FOut1"` stand for its other three parameters.
 *
 * @internal
 */
export const makeAt = <T extends TypeLambda>(
  traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => (
    self: Kind<T, 'In', 'Out2', 'Out1', 'Target'>,
    f: (a: 'Target') => Kind<F, 'FIn', 'FOut2', 'FOut1', 'NewTarget'>
  ) => Kind<F, 'FIn', 'FOut2', 'FOut1', Kind<T, 'In', 'Out2', 'Out1', 'NewTarget'>>
): Traversable<T> =>
  // The cast is safe. Generated code passes a generic function with the placeholder types filled in, and a generic
  // function works the same way for every choice of type arguments.
  make<T>(traverse as DataFirst<T>)
