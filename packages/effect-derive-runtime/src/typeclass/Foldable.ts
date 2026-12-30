/**
 * The Foldable type class: a type whose elements can be combined into one value with `reduce`.
 *
 * The module also exports two functions that work with any Foldable instance: `toArray` and `combineMap`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`. To visit elements lazily, use the
 * `toIterableFoo` function that is generated next to each instance.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
import { reduceRightLazyArray } from '../internal/iterable.ts'

export { reduceRightLazyIterable } from '../internal/iterable.ts'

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

/**
 * A lazy list: `null` when it is empty, or else the first element and a function that computes the list of the
 * elements after it. A generated `toIterableFoo` builds one with the generated `reduceRightLazyFoo`.
 *
 * @internal
 */
export type LazyList<A> = { readonly head: A; readonly tail: () => LazyList<A> } | null

/**
 * Returns a lazy iterable from a lazy right fold. Generated code calls it with the fold of one structure:
 *
 *     export function toIterableList<A>(self: List<A>): Iterable<A> {
 *       return lazyIterable<A>((b, f) => reduceRightLazyList<A, LazyList<A>>(self, b, f))
 *     }
 *
 * The fold stops at the first element, because the step function returns a list cell without calling `rest`. The
 * iterator calls `rest` from a loop when the caller asks for the next element. Moving to the next element therefore
 * uses stack in proportion to how deeply the structure is nested at that point, and not to the number of elements
 * before it.
 *
 * Each call of `[Symbol.iterator]` starts the fold again, so the iterable can be walked more than once.
 *
 * @internal
 */
export const lazyIterable = <A>(
  fold: (b: () => LazyList<A>, f: (rest: () => LazyList<A>, a: A) => LazyList<A>) => LazyList<A>
): Iterable<A> => ({
  *[Symbol.iterator]() {
    const first = fold(
      () => null,
      (tail, head) => ({ head, tail })
    )
    for (let cell = first; cell !== null; cell = cell.tail()) yield cell.head
  }
})

/**
 * A lazy right fold for a structure that only has a strict `reduce`. It first collects every element into an array
 * with `reduce`, and then folds the array lazily. Generated code calls it for a field whose Foldable instance comes
 * from an `@instance` directive, when the field is not an iterable of its elements:
 *
 *     reduceRightLazyFromReduce<A, B>((as, push) => BoxFoldable.reduce(self.box, as, push), b, f)
 *
 * @internal
 */
export const reduceRightLazyFromReduce = <A, B>(
  reduce: (b: Array<A>, f: (b: Array<A>, a: A) => Array<A>) => Array<A>,
  b: () => B,
  f: (b: () => B, a: A) => B
): B =>
  reduceRightLazyArray(
    reduce([], (as, a) => {
      as.push(a)
      return as
    }),
    b,
    f
  )
