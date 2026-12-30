/**
 * The Foldable type class: a type whose elements can be combined into one value. It has a strict left fold,
 * `reduce`, and a lazy right fold, `reduceRightLazy`.
 *
 * The module also exports functions that work with any Foldable instance: `toArray`, `combineMap`, `toIterable`,
 * `find`, `some`, `every` and `head`.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

/**
 * A type class for types whose elements can be combined into one value. It has two folds: `reduce` is strict and
 * starts from the left, and `reduceRightLazy` is lazy and starts from the right. The two folds of an instance must
 * visit the same elements in the same order.
 *
 * Both folds take the structure first or last: `F.reduce(self, b, f)` or `F.reduce(b, f)(self)`.
 *
 * `reduce` has the same type as in `Foldable` from `@effect/typeclass`. That interface has no `reduceRightLazy`.
 */
export interface Foldable<F extends TypeLambda> extends TypeClass<F> {
  /**
   * A strict left fold. It visits every element, in order, and passes the result so far to `f` as `b`.
   *
   *     ArrayFoldable.reduce([1, 2, 3], 0, (sum, n) => sum + n) // 6
   */
  readonly reduce: {
    <A, B>(b: B, f: (b: B, a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B): B
  }
  /**
   * A lazy right fold, like Haskell's `foldr` and Cats' `foldRight`.
   *
   * `f` receives a function that folds the rest of the structure, and the current element. The rest is only visited
   * if `f` calls that function, so a fold can stop early and can run on an infinite structure. The fold calls the
   * initial `b` when it reaches the end.
   *
   *     // The first negative number. Nothing after it is visited.
   *     F.reduceRightLazy(numbers, () => undefined, (rest, n) => (n < 0 ? n : rest()))
   *
   * The accumulator comes first in `f`, as in `reduce` and in JavaScript's `reduceRight`.
   *
   * This fold is not stack-safe when `f` calls `rest` before it returns: the calls then nest as deep as the
   * structure is long. Use `reduce` to visit every element, or {@link toIterable} to visit elements lazily in a
   * loop.
   */
  readonly reduceRightLazy: {
    <A, B>(b: () => B, f: (b: () => B, a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: () => B, f: (b: () => B, a: A) => B): B
  }
}

type Reduce<F extends TypeLambda> = <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B) => B

type ReduceRightLazy<F extends TypeLambda> = <R, O, E, A, B>(
  self: Kind<F, R, O, E, A>,
  b: () => B,
  f: (b: () => B, a: A) => B
) => B

/**
 * Builds a {@link Foldable} from a `reduce` and, optionally, a `reduceRightLazy`. Both take the structure first.
 * Use this to write an instance by hand:
 *
 *     const BoxFoldable = make<BoxTypeLambda>((self, b, f) => f(b, self.value))
 *
 * Without a `reduceRightLazy`, the instance gets one that first collects every element into an array with `reduce`.
 * That version returns the right result, but it is not lazy: it always visits the whole structure.
 */
export const make = <F extends TypeLambda>(reduce: Reduce<F>, reduceRightLazy?: ReduceRightLazy<F>): Foldable<F> => {
  const F: Foldable<F> = {
    reduce: dual(3, reduce),
    reduceRightLazy: dual(
      3,
      reduceRightLazy ??
        // Collect the elements, then build the fold from the last element back to the first. Each step is a
        // function that receives the fold of the elements after it as `rest`.
        (<R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: () => B, f: (b: () => B, a: A) => B): B =>
          toArray(F)(self).reduceRight<() => B>((rest, a) => () => f(rest, a), b)())
    )
  }
  return F
}

/**
 * Builds a {@link Foldable} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes a `reduce` and a `reduceRightLazy` whose type arguments are already filled in with placeholder types.
 * A placeholder type is a string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<ListTypeLambda>(
 *       reduceList<"Target", "NewTarget">,
 *       reduceRightLazyList<"Target", "NewTarget">
 *     )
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
  ) => 'NewTarget',
  reduceRightLazy: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    b: () => 'NewTarget',
    f: (b: () => 'NewTarget', a: 'Target') => 'NewTarget'
  ) => 'NewTarget'
): Foldable<F> =>
  // The casts are safe. Generated code passes generic functions with the placeholder types filled in, and a generic
  // function works the same way for every choice of type arguments.
  make<F>(reduce as Reduce<F>, reduceRightLazy as ReduceRightLazy<F>)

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
 * and the arguments of `combineMap` in `@effect/typeclass`.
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

/** Collects the elements into an array, in order. */
export const toArray =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): Array<A> => {
    const as: Array<A> = []
    F.reduce(self, undefined, (_, a) => void as.push(a))
    return as
  }

/** A cell of a lazy list: the first element, and a function that computes the cell for the rest. */
type Cell<A> = { head: A; tail: () => Cell<A> } | null

/**
 * Returns the elements as a lazy iterable. Each element is computed when the loop asks for it, so a loop can stop
 * early and the structure can be infinite.
 *
 *     for (const a of toIterable(F)(structure)) if (isWanted(a)) break
 *
 * Unlike `reduceRightLazy`, this is stack-safe on long structures. Moving to the next element uses stack in
 * proportion to how deeply the structure is nested at that point, not to the number of elements before it.
 */
export const toIterable =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): Iterable<A> => ({
    *[Symbol.iterator]() {
      const first = (): Cell<A> =>
        F.reduceRightLazy(
          self,
          (): Cell<A> => null,
          (tail, head: A) => ({ head, tail })
        )
      for (let cell = first(); cell !== null; cell = cell.tail()) yield cell.head
    }
  })

/**
 * Returns the first element that satisfies `predicate`, or `undefined` when there is none. The elements after it are
 * not visited.
 *
 * Like the methods of an instance, `find`, {@link some} and {@link every} take the structure first, or the predicate
 * first and the structure in a second call:
 *
 *     find(ArrayFoldable)([1, 2, 3], n => n > 1) // 2
 *     find(ArrayFoldable)((n: number) => n > 1)([1, 2, 3]) // 2
 */
export const find = <F extends TypeLambda>(
  F: Foldable<F>
): {
  <A>(predicate: (a: A) => boolean): <R, O, E>(self: Kind<F, R, O, E, A>) => A | undefined
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): A | undefined
} =>
  dual(2, <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): A | undefined => {
    for (const a of toIterable(F)(self)) if (predicate(a)) return a
    return undefined
  })

/** Returns whether any element satisfies `predicate`. The elements after the first one that does are not visited. */
export const some = <F extends TypeLambda>(
  F: Foldable<F>
): {
  <A>(predicate: (a: A) => boolean): <R, O, E>(self: Kind<F, R, O, E, A>) => boolean
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean
} =>
  dual(2, <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean => {
    for (const a of toIterable(F)(self)) if (predicate(a)) return true
    return false
  })

/** Returns whether every element satisfies `predicate`. The elements after the first one that fails are not visited. */
export const every = <F extends TypeLambda>(
  F: Foldable<F>
): {
  <A>(predicate: (a: A) => boolean): <R, O, E>(self: Kind<F, R, O, E, A>) => boolean
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean
} =>
  dual(
    2,
    <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean => !some(F)(self, a => !predicate(a))
  )

/** Returns the first element, or `undefined` when there is none. The other elements are not visited. */
export const head =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): A | undefined =>
    find(F)(self, () => true)
