/**
 * The Bicovariant type class, which Haskell calls Bifunctor: a type that can be mapped over two type parameters at
 * once with `bimap`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * A type class for types that can be mapped over two type parameters at once. `bimap(self, f, g)` maps the first of
 * the two with `f` and the second with `g`:
 *
 *     TheseInstances.Bicovariant.bimap(these, a => a.length, b => b + 1)
 *
 * The two parameters are the `Out1` and the `Target` of the TypeLambda. `f` maps the `Out1`, and `g` maps the
 * `Target`.
 *
 * Laws:
 *
 * - Identity: `bimap(x, a => a, b => b)` equals `x`.
 * - Composition: `bimap(bimap(x, f1, g1), f2, g2)` equals `bimap(x, a => f2(f1(a)), b => g2(g1(b)))`.
 *
 * This is the same interface as `Bicovariant` from `@effect/typeclass`.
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

/**
 * Builds a {@link Bicovariant} from a `bimap` that takes the structure first. Use this to write an instance by hand:
 *
 *     const PairBicovariant = make<PairTypeLambda>((self, f, g) => ({ x: f(self.x), y: g(self.y) }))
 */
export const make = <F extends TypeLambda>(bimap: DataFirst<F>): Bicovariant<F> => ({ bimap: dual(3, bimap) })

/**
 * Builds a {@link Bicovariant} for generated code, from a `bimap` whose type arguments are placeholder types. See
 * `makeAt` in `Covariant.ts` for what a placeholder type is and why generated code uses one.
 *
 *     makeAt<TheseTypeLambda>(bimapThese<"Out1", "Target", "NewOut1", "NewTarget">)
 *
 * `"NewOut1"` stands for the type that `f` returns, and `"NewTarget"` for the type that `g` returns.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  bimap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    f: (e: 'Out1') => 'NewOut1',
    g: (a: 'Target') => 'NewTarget'
  ) => Kind<F, 'In', 'Out2', 'NewOut1', 'NewTarget'>
): Bicovariant<F> =>
  // See the comment on the cast in `makeAt` of `Covariant.ts`.
  make<F>(bimap as DataFirst<F>)
