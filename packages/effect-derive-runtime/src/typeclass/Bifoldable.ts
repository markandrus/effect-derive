/**
 * The Bifoldable type class: a type whose values of two type parameters can be combined into one value with
 * `bireduce`, in one pass.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * A type class for types that can be folded over two type parameters at once. `bireduce(self, b, f, g)` is a strict
 * left fold. It visits every value of the two type parameters in the order in which the structure holds them. It
 * passes a value of the first to `f` and a value of the second to `g`, each with the result so far:
 *
 *     TheseInstances.Bifoldable.bireduce(these, 0, (n, a) => n + a.length, (n, b) => n + b)
 *
 * The two parameters are the `Out1` and the `Target` of the TypeLambda. `f` folds the `Out1`, and `g` folds the
 * `Target`.
 *
 * `bireduce` takes the structure first or last: `F.bireduce(self, b, f, g)` or `F.bireduce(b, f, g)(self)`.
 *
 * `@effect/typeclass` has no such class. Haskell calls it `Bifoldable`, and `bireduce` is its `bifoldl`.
 */
export interface Bifoldable<F extends TypeLambda> extends TypeClass<F> {
  readonly bireduce: {
    <E, A, B>(b: B, f: (b: B, e: E) => B, g: (b: B, a: A) => B): <R, O>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, e: E) => B, g: (b: B, a: A) => B): B
  }
}

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(
  self: Kind<F, R, O, E, A>,
  b: B,
  f: (b: B, e: E) => B,
  g: (b: B, a: A) => B
) => B

/**
 * Builds a {@link Bifoldable} from a `bireduce` that takes the structure first. Use this to write an instance by
 * hand:
 *
 *     const PairBifoldable = make<PairTypeLambda>((self, b, f, g) => g(f(b, self.x), self.y))
 */
export const make = <F extends TypeLambda>(bireduce: DataFirst<F>): Bifoldable<F> => ({ bireduce: dual(4, bireduce) })

/**
 * Builds a {@link Bifoldable} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `bireduce` whose type arguments are already filled in with placeholder types. A placeholder type
 * is a string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<TheseTypeLambda>(bireduceThese<"Out1", "Target", "NewTarget">)
 *
 * With the placeholders in place, the compiler compares two concrete function types and has nothing to infer. That
 * keeps large generated files quick to type-check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"NewTarget"` stands for the type of the accumulator.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  bireduce: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    b: 'NewTarget',
    f: (b: 'NewTarget', e: 'Out1') => 'NewTarget',
    g: (b: 'NewTarget', a: 'Target') => 'NewTarget'
  ) => 'NewTarget'
): Bifoldable<F> =>
  // The cast is safe. Generated code passes a generic function with the placeholder types filled in, and a generic
  // function works the same way for every choice of type arguments.
  make<F>(bireduce as DataFirst<F>)
