/**
 * The Bitraversable type class: a type whose values of two type parameters can each be given to a function that
 * returns an effect, with the results collected in the same structure inside that effect.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
import type { Applicative } from './Applicative.ts'

/**
 * A type class for types that can be traversed over two type parameters at once. `bitraverse(F)(self, f, g)` visits
 * every value of the two type parameters in the order in which the structure holds them. It calls `f` on a value of
 * the first and `g` on a value of the second. Each returns its result inside the applicative `F`, and `bitraverse`
 * returns the whole new structure inside `F`:
 *
 *     TheseInstances.Bitraversable.bitraverse(PromiseApplicative)(these, fetchUser, fetchOrder)
 *
 * The two parameters are the `Out1` and the `Target` of the TypeLambda. `f` is for the `Out1`, and `g` is for the
 * `Target`.
 *
 * Laws: identity, naturality and composition, as for Haskell's `Bitraversable`. A traversal with
 * `IdentityApplicative` returns the same as `bimap`.
 *
 * `@effect/typeclass` has no such class.
 */
export interface Bitraversable<T extends TypeLambda> extends TypeClass<T> {
  readonly bitraverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => {
    <E1, A, R, O, E, E2, B>(
      f: (e: E1) => Kind<F, R, O, E, E2>,
      g: (a: A) => Kind<F, R, O, E, B>
    ): <TR, TO>(self: Kind<T, TR, TO, E1, A>) => Kind<F, R, O, E, Kind<T, TR, TO, E2, B>>
    <TR, TO, E1, A, R, O, E, E2, B>(
      self: Kind<T, TR, TO, E1, A>,
      f: (e: E1) => Kind<F, R, O, E, E2>,
      g: (a: A) => Kind<F, R, O, E, B>
    ): Kind<F, R, O, E, Kind<T, TR, TO, E2, B>>
  }
}

type DataFirst<T extends TypeLambda> = <F extends TypeLambda>(
  F: Applicative<F>
) => <TR, TO, E1, A, R, O, E, E2, B>(
  self: Kind<T, TR, TO, E1, A>,
  f: (e: E1) => Kind<F, R, O, E, E2>,
  g: (a: A) => Kind<F, R, O, E, B>
) => Kind<F, R, O, E, Kind<T, TR, TO, E2, B>>

/**
 * Builds a {@link Bitraversable} from a `bitraverse` that takes the structure first. Use this to write an instance by
 * hand:
 *
 *     const PairBitraversable = make<PairTypeLambda>(F => (self, f, g) =>
 *       F.map(F.product(f(self.x), g(self.y)), ([x, y]) => ({ x, y }))
 *     )
 */
export const make = <T extends TypeLambda>(bitraverse: DataFirst<T>): Bitraversable<T> => ({
  bitraverse: F => dual(3, bitraverse(F))
})

/**
 * Builds a {@link Bitraversable} for generated code, from a `bitraverse` whose type arguments are placeholder types.
 * See `makeAt` in `Covariant.ts` for what a placeholder type is and why generated code uses one.
 *
 *     makeAt<TheseTypeLambda>(F =>
 *       bitraverseThese(F)<"Out1", "Target", "NewOut1", "NewTarget", "FIn", "FOut2", "FOut1">
 *     )
 *
 * `"NewOut1"` stands for the type of the values that `f` returns, and `"NewTarget"` for the type of the values that
 * `g` returns. The applicative `F` stays generic, and `"FIn"`, `"FOut2"` and `"FOut1"` stand for its other three
 * parameters.
 *
 * @internal
 */
export const makeAt = <T extends TypeLambda>(
  bitraverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => (
    self: Kind<T, 'In', 'Out2', 'Out1', 'Target'>,
    f: (e: 'Out1') => Kind<F, 'FIn', 'FOut2', 'FOut1', 'NewOut1'>,
    g: (a: 'Target') => Kind<F, 'FIn', 'FOut2', 'FOut1', 'NewTarget'>
  ) => Kind<F, 'FIn', 'FOut2', 'FOut1', Kind<T, 'In', 'Out2', 'NewOut1', 'NewTarget'>>
): Bitraversable<T> =>
  // See the comment on the cast in `makeAt` of `Covariant.ts`.
  make<T>(bitraverse as DataFirst<T>)
