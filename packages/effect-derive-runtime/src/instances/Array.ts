/**
 * Covariant, Foldable and Traversable instances for `Array` and `ReadonlyArray`.
 *
 * The module also exports the plain functions that the instances are built from (`mapArray`, `reduceArray`,
 * `reduceRightLazyArray`, `traverseArray`). Generated code calls these directly.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import { traverseIterable } from '../internal/iterable.ts'
import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'

export interface ArrayTypeLambda extends TypeLambda {
  readonly type: Array<this['Target']>
}

/** This is the same as `ReadonlyArrayTypeLambda` in `effect/Array`, and either can be used in place of the other. */
export interface ReadonlyArrayTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Target']>
}

/** `Array.isArray`, with a type that also narrows readonly arrays and tuples. */
export const isArray: (u: unknown) => u is ReadonlyArray<unknown> = Array.isArray

export const mapArray = <A, B>(self: ReadonlyArray<A>, f: (a: A) => B): Array<B> => self.map(a => f(a))

export const reduceArray = <A, B>(self: ReadonlyArray<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

// This reads by index instead of using `reduceRightLazyIterable`, which measured about three times slower on arrays.
export const reduceRightLazyArray = <A, B>(self: ReadonlyArray<A>, b: () => B, f: (b: () => B, a: A) => B): B => {
  // The cast is safe because `i` is in range. With `noUncheckedIndexedAccess`, the type of `self[i]` includes
  // `undefined`.
  const from = (i: number): B => (i < self.length ? f(() => from(i + 1), self[i] as A) : b())
  return from(0)
}

export const traverseArray: <F extends TypeLambda>(
  F: Applicative<F>
) => <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, Array<B>> =
  traverseIterable

// An `Array<B>` is a `ReadonlyArray<B>`, so `traverseArray` is also a traversal for `ReadonlyArray`. The cast is
// needed because `Kind` of a generic `F` is invariant in its target, so the compiler does not widen the result type.
export const traverseReadonlyArray = traverseArray as <F extends TypeLambda>(
  F: Applicative<F>
) => <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, ReadonlyArray<B>>

export const ArrayCovariant: Covariant<ArrayTypeLambda> = makeCovariant<ArrayTypeLambda>(mapArray)
export const ArrayFoldable: Foldable<ArrayTypeLambda> = makeFoldable<ArrayTypeLambda>(reduceArray, reduceRightLazyArray)
export const ArrayTraversable: Traversable<ArrayTypeLambda> = makeTraversable<ArrayTypeLambda>(traverseArray)

export const ReadonlyArrayCovariant: Covariant<ReadonlyArrayTypeLambda> =
  makeCovariant<ReadonlyArrayTypeLambda>(mapArray)
export const ReadonlyArrayFoldable: Foldable<ReadonlyArrayTypeLambda> = makeFoldable<ReadonlyArrayTypeLambda>(
  reduceArray,
  reduceRightLazyArray
)
export const ReadonlyArrayTraversable: Traversable<ReadonlyArrayTypeLambda> =
  makeTraversable<ReadonlyArrayTypeLambda>(traverseReadonlyArray)
