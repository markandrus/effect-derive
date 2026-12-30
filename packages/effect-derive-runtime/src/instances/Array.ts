/**
 * Covariant, Foldable and Traversable instances for `Array` and `ReadonlyArray`.
 *
 * The module also exports the plain functions that generated code calls directly: `mapArray`, `reduceArray` and
 * `traverseArray`, which the instances are built from, and `reduceRightLazyArray`, the lazy fold that a generated
 * `toIterableFoo` uses for an array.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import { traverseIterable } from '../internal/iterable.ts'
import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'

/** The TypeLambda for `Array`. */
export interface ArrayTypeLambda extends TypeLambda {
  readonly type: Array<this['Target']>
}

/**
 * The TypeLambda for `ReadonlyArray`. It is the same as `ReadonlyArrayTypeLambda` in `effect/Array`, and either can
 * be used in place of the other.
 */
export interface ReadonlyArrayTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Target']>
}

/**
 * Returns whether a value is an array. This is `Array.isArray` with a different type: it also narrows readonly
 * arrays and tuples, which the standard declaration does not.
 */
export const isArray: (u: unknown) => u is ReadonlyArray<unknown> = Array.isArray

/**
 * Maps every element with `f` and returns a new array. Unlike `Array.prototype.map`, it calls `f` with the element
 * only, and not with the index or the array.
 */
export const mapArray = <A, B>(self: ReadonlyArray<A>, f: (a: A) => B): Array<B> => self.map(a => f(a))

/** A strict left fold: calls `f` with the result so far and each element, in order. */
export const reduceArray = <A, B>(self: ReadonlyArray<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

export { reduceRightLazyArray } from '../internal/iterable.ts'

/**
 * Calls `f` on every element, in order, and returns the array of the results inside the applicative `F`.
 *
 *     const users: Promise<Array<User>> = traverseArray(PromiseApplicative)(ids, fetchUser)
 */
export const traverseArray: <F extends TypeLambda>(
  F: Applicative<F>
) => <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, Array<B>> =
  traverseIterable

/**
 * The same function as {@link traverseArray}, with `ReadonlyArray<B>` as the type of its result.
 *
 * An `Array<B>` is a `ReadonlyArray<B>`, so `traverseArray` is also a traversal for `ReadonlyArray`. The cast is
 * needed because `Kind` of a generic `F` is invariant in its target, so the compiler does not widen the result type.
 */
export const traverseReadonlyArray = traverseArray as <F extends TypeLambda>(
  F: Applicative<F>
) => <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, ReadonlyArray<B>>

/** `ArrayCovariant.map([1, 2], n => n + 1)` returns `[2, 3]`. */
export const ArrayCovariant: Covariant<ArrayTypeLambda> = makeCovariant<ArrayTypeLambda>(mapArray)
/** Folds the elements in order: `ArrayFoldable.reduce([1, 2, 3], 0, (sum, n) => sum + n)` returns `6`. */
export const ArrayFoldable: Foldable<ArrayTypeLambda> = makeFoldable<ArrayTypeLambda>(reduceArray)
/** Traverses the elements in order. See {@link traverseArray}. */
export const ArrayTraversable: Traversable<ArrayTypeLambda> = makeTraversable<ArrayTypeLambda>(traverseArray)

/** The same as {@link ArrayCovariant}, for `ReadonlyArray`. The result of `map` is typed as a `ReadonlyArray`. */
export const ReadonlyArrayCovariant: Covariant<ReadonlyArrayTypeLambda> =
  makeCovariant<ReadonlyArrayTypeLambda>(mapArray)
/** The same as {@link ArrayFoldable}, for `ReadonlyArray`. */
export const ReadonlyArrayFoldable: Foldable<ReadonlyArrayTypeLambda> =
  makeFoldable<ReadonlyArrayTypeLambda>(reduceArray)
/** The same as {@link ArrayTraversable}, for `ReadonlyArray`. The result is typed as a `ReadonlyArray`. */
export const ReadonlyArrayTraversable: Traversable<ReadonlyArrayTypeLambda> =
  makeTraversable<ReadonlyArrayTypeLambda>(traverseReadonlyArray)
