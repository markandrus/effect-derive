import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

export interface Foldable<F extends TypeLambda> extends TypeClass<F> {
  /** A strict left fold: every element, in order. */
  readonly reduce: {
    <A, B>(b: B, f: (b: B, a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B): B
  }
  /**
   * A right fold that is lazy in what follows: Haskell's `foldr` and Cats' `foldRight`, with the accumulator first
   * as in `reduce` and in JavaScript's `reduceRight`. `f` gets an element and a function that folds the rest; the
   * rest is only visited if `f` calls that function. The initial `b` is called once the fold reaches the end. A fold
   * can therefore stop early, and can run on an infinite structure. An `f` that always calls its `b` recurses as
   * deep as the structure is long, so it is not stack-safe; use `reduce` for that.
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
 * Build a {@link Foldable} from a data-first `reduce`, and a `reduceRightLazy` where there is one. Without,
 * `reduceRightLazy` first collects every element with `reduce`, so it is lazy in name only. This is the one to use
 * for an instance written by hand.
 */
export const make = <F extends TypeLambda>(reduce: Reduce<F>, reduceRightLazy?: ReduceRightLazy<F>): Foldable<F> => {
  const F: Foldable<F> = {
    reduce: dual(3, reduce),
    reduceRightLazy: dual(
      3,
      reduceRightLazy ??
        // From the last element back, each one's fold is a function that is given the fold of those after it.
        (<R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: () => B, f: (b: () => B, a: A) => B): B =>
          toArray(F)(self).reduceRight<() => B>((rest, a) => () => f(rest, a), b)())
    )
  }
  return F
}

/**
 * {@link make} for generated code: it takes the generic function at fixed type arguments that stand for any type, so
 * the compiler compares two types and infers nothing. Use `make` for an instance written by hand. Why: "Why generated
 * code writes type arguments out" in CONTRIBUTING.md.
 *
 * `"TargetB"` is the accumulator.
 */
export const makeAt = <F extends TypeLambda>(
  reduce: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    b: 'TargetB',
    f: (b: 'TargetB', a: 'Target') => 'TargetB'
  ) => 'TargetB',
  reduceRightLazy: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    b: () => 'TargetB',
    f: (b: () => 'TargetB', a: 'Target') => 'TargetB'
  ) => 'TargetB'
): Foldable<F> =>
  // The functions are generic as they were written; what is passed is those functions, at one choice of type arguments.
  make<F>(reduce as Reduce<F>, reduceRightLazy as ReduceRightLazy<F>)

/**
 * What `combineMap` needs of a monoid: its `empty` value and its `combine`. A `Monoid` of `@effect/typeclass` is
 * one, and so is any object with these two members.
 */
export interface Monoid<M> {
  readonly empty: M
  readonly combine: (self: M, that: M) => M
}

/**
 * Map every element into a monoid and combine the results in order: Haskell's `foldMap`, under the name it has in
 * `@effect/typeclass`, and with the same arguments.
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

export const toArray =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): Array<A> => {
    const as: Array<A> = []
    F.reduce(self, undefined, (_, a) => void as.push(a))
    return as
  }

/** A lazy list cell: the first element, and a function that computes the cell for the rest. */
type Cell<A> = { head: A; tail: () => Cell<A> } | null

/**
 * The elements as a lazy iterable: each element is computed only when the loop asks for it, so a loop may stop early
 * and the structure may be infinite. Stepping to the next element uses stack in proportion to how deeply the
 * structure is nested at that point, not to how many elements came before.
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

/** The first element that `predicate` holds for, or `undefined`. Stops at that element. */
export const find =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): A | undefined => {
    for (const a of toIterable(F)(self)) if (predicate(a)) return a
    return undefined
  }

/** Whether `predicate` holds for any element. Stops at the first element that passes. */
export const some =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean => {
    for (const a of toIterable(F)(self)) if (predicate(a)) return true
    return false
  }

/** Whether `predicate` holds for every element. Stops at the first element that fails. */
export const every =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean =>
    !some(F)(self, a => !predicate(a))

/** The first element, or `undefined` when there is none. */
export const head =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): A | undefined =>
    find(F)(self, () => true)
