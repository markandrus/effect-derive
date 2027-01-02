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
 * This is the same interface as `Traversable` from `@effect/typeclass`.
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
 * Builds a {@link Traversable} for generated code, from a `traverse` whose type arguments are placeholder types. See
 * `makeAt` in `Covariant.ts` for what a placeholder type is and why generated code uses one.
 *
 *     makeAt<ListTypeLambda>(F => traverseList(F)<"Target", "NewTarget", "FIn", "FOut2", "FOut1">)
 *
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
  // See the comment on the cast in `makeAt` of `Covariant.ts`.
  make<T>(traverse as DataFirst<T>)
