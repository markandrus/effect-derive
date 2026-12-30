/**
 * The Foldable type class: a type whose elements can be combined into one value with `reduce`.
 *
 * The module also exports two functions that work with any Foldable instance: `toArray` and `combineMap`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * A type class for types whose elements can be combined into one value. `reduce` is a strict left fold. It visits
 * every element, in order, and passes the result so far to `f` as `b`.
 *
 *     ArrayFoldable.reduce([1, 2, 3], 0, (sum, n) => sum + n) // 6
 *
 * `reduce` takes the structure first or last: `F.reduce(self, b, f)` or `F.reduce(b, f)(self)`.
 *
 * This is the same interface as `Foldable` from `@effect/typeclass`.
 */
export interface Foldable<F extends TypeLambda> extends TypeClass<F> {
  readonly reduce: {
    <A, B>(b: B, f: (b: B, a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B): B
  }
}

type Reduce<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B) => B

/**
 * Builds a {@link Foldable} from a `reduce` that takes the structure first. Use this to write an instance by hand:
 *
 *     const BoxFoldable = make<BoxTypeLambda>((self, b, f) => f(b, self.value))
 */
export const make = <F extends TypeLambda>(reduce: Reduce<F>): Foldable<F> => ({ reduce: dual(3, reduce) })

/**
 * Builds a {@link Foldable} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `reduce` whose type arguments are already filled in with placeholder types. A placeholder type is a
 * string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<ListTypeLambda>(reduceList<"Target", "NewTarget">)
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
  reduce: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    b: 'NewTarget',
    f: (b: 'NewTarget', a: 'Target') => 'NewTarget'
  ) => 'NewTarget'
): Foldable<F> =>
  // The cast is safe. Generated code passes a generic function with the placeholder types filled in, and a generic
  // function works the same way for every choice of type arguments.
  make<F>(reduce as Reduce<F>)

/**
 * The two members of a monoid that `combineMap` uses: the `empty` value and `combine`. A `Monoid` from
 * `@effect/typeclass` has both, and so can any object of your own.
 */
export interface Monoid<M> {
  readonly empty: M
  readonly combine: (self: M, that: M) => M
}

/**
 * Maps every element into a monoid and combines the results, in order. This is Haskell's `foldMap`. It has the name
 * and the type of `combineMap` in `@effect/typeclass`.
 *
 *     const Sum = { empty: 0, combine: (a: number, b: number) => a + b }
 *     combineMap(ArrayFoldable)(Sum)(['a', 'bcd'], s => s.length) // 4
 *     combineMap(ArrayFoldable)(Sum)((s: string) => s.length)(['a', 'bcd']) // 4
 */
export const combineMap =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <M>(
    M: Monoid<M>
  ): {
    <A>(f: (a: A) => M): <R, O, E>(self: Kind<F, R, O, E, A>) => M
    <R, O, E, A>(self: Kind<F, R, O, E, A>, f: (a: A) => M): M
  } =>
    dual(
      2,
      <R, O, E, A>(self: Kind<F, R, O, E, A>, f: (a: A) => M): M =>
        F.reduce(self, M.empty, (m, a) => M.combine(m, f(a)))
    )

/** Collects the elements into an array, in order. It has the name and the type of `toArray` in `@effect/typeclass`. */
export const toArray =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): Array<A> => {
    const as: Array<A> = []
    F.reduce(self, undefined, (_, a) => void as.push(a))
    return as
  }
