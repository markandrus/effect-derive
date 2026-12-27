import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../dual.ts'

export interface Foldable<F extends TypeLambda> extends TypeClass<F> {
  /** A strict left fold: every element, in order. */
  readonly reduce: {
    <A, B>(b: B, f: (b: B, a: A) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B): B
  }
  /**
   * A right fold that is lazy in what follows, as Haskell's `foldr`: `f` gets an element and a function that folds
   * the rest, and nothing of the rest is looked at unless `f` calls it. `b` is called at the end. So a fold can stop
   * early, and can work on a structure without an end. An `f` that always calls `rest` recurses as deep as the
   * structure is long; use `reduce` for that.
   */
  readonly foldRight: {
    <A, B>(b: () => B, f: (a: A, rest: () => B) => B): <R, O, E>(self: Kind<F, R, O, E, A>) => B
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: () => B, f: (a: A, rest: () => B) => B): B
  }
}

/**
 * Build a {@link Foldable} from a data-first `reduce`, and a `foldRight` where there is one. Without, `foldRight`
 * first collects every element with `reduce`, so it is lazy in name only.
 */
export const make = <F extends TypeLambda>(
  reduce: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: B, f: (b: B, a: A) => B) => B,
  foldRight?: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: () => B, f: (a: A, rest: () => B) => B) => B
): Foldable<F> => {
  const F: Foldable<F> = {
    reduce: dual(3, reduce),
    foldRight: dual(
      3,
      foldRight ??
        (<R, O, E, A, B>(self: Kind<F, R, O, E, A>, b: () => B, f: (a: A, rest: () => B) => B): B => {
          const as = toArray(F)(self)
          const from = (i: number): B => (i < as.length ? f(as[i], () => from(i + 1)) : b())
          return from(0)
        })
    )
  }
  return F
}

/** Map every element into a monoid, given as its `empty` value and its `combine`, and combine the results in order. */
export const foldMap =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <M>(empty: M, combine: (x: M, y: M) => M) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, f: (a: A) => M): M =>
    F.reduce(self, empty, (m, a) => combine(m, f(a)))

export const toArray =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): Array<A> =>
    F.reduce(self, [] as Array<A>, (as, a) => {
      as.push(a)
      return as
    })

/** What `foldRight` gives when `f` never calls `rest`: the first element, and a function for the others. */
type Cell<A> = { head: A; tail: () => Cell<A> } | null

/**
 * The elements one at a time, each found only when it is asked for, so a loop over it may stop early and the
 * structure may be without an end. The loop calls `rest` itself, from the top of the stack: going from one element
 * to the next takes stack in proportion to how deeply the structure is nested there, not to how many elements came
 * before.
 */
export const toIterable =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): Iterable<A> => ({
    *[Symbol.iterator]() {
      const first = (): Cell<A> =>
        F.foldRight(
          self,
          (): Cell<A> => null,
          (head: A, tail) => ({ head, tail })
        )
      for (let cell = first(); cell !== null; cell = cell.tail()) yield cell.head
    }
  })

/** The first element that `predicate` holds for, or `undefined`. Nothing after it is looked at. */
export const find =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): A | undefined => {
    for (const a of toIterable(F)(self)) if (predicate(a)) return a
    return undefined
  }

/** Whether `predicate` holds for any element. Nothing after the first such element is looked at. */
export const some =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean => {
    for (const a of toIterable(F)(self)) if (predicate(a)) return true
    return false
  }

/** Whether `predicate` holds for every element. Nothing after the first that it fails for is looked at. */
export const every =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>, predicate: (a: A) => boolean): boolean =>
    !some(F)(self, a => !predicate(a))

/** The first element, or `undefined` when there is none. */
export const head =
  <F extends TypeLambda>(F: Foldable<F>) =>
  <R, O, E, A>(self: Kind<F, R, O, E, A>): A | undefined =>
    find(F)(self, () => true)
