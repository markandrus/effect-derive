import type { Kind, TypeLambda } from '../HKT.ts'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'

export interface ArrayTypeLambda extends TypeLambda {
  readonly type: Array<this['Target']>
}

/** The same as `ReadonlyArrayTypeLambda` of `effect/Array`, which may be used in its place. */
export interface ReadonlyArrayTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Target']>
}

/** `Array.isArray`, typed so that it also narrows readonly arrays and tuples. */
export const isArray: (u: unknown) => u is ReadonlyArray<unknown> = Array.isArray

// The functions that the instances below are made of. Generated code calls them directly.

export const mapArray = <A, B>(self: ReadonlyArray<A>, f: (a: A) => B): Array<B> => self.map(a => f(a))

export const reduceArray = <A, B>(self: ReadonlyArray<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

export const reduceRightLazyArray = <A, B>(self: ReadonlyArray<A>, b: () => B, f: (b: () => B, a: A) => B): B => {
  // `i` is in range where `self[i]` is read, which the type of an indexed read does not say.
  const from = (i: number): B => (i < self.length ? f(() => from(i + 1), self[i] as A) : b())
  return from(0)
}

/** A list that grows at its end and shares everything before it: what `traverse` collects results in. */
type Snoc<B> = readonly [Snoc<B>, B] | null

function fromSnoc<B>(snoc: Snoc<B>): Array<B> {
  const bs: Array<B> = []
  for (let cur = snoc; cur !== null; cur = cur[0]) bs.push(cur[1])
  return bs.reverse()
}

export const traverseArray =
  <F extends TypeLambda>(F: Applicative<F>) =>
  <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Array<B>> => {
    // An applicative may run its continuation more than once (a list or nondeterminism applicative does), so results
    // cannot be pushed into one shared mutable array. Each run extends its own immutable snoc list instead.
    let acc: Kind<F, R, O, E, Snoc<B>> = F.of<Snoc<B>, R, O, E>(null)
    // The pair `[list so far, b]` that `product` gives is a `Snoc<B>` as it stands. The cast says so, and drops the
    // `R & R`, `O | O` and `E | E` of `product`: `Kind` of a generic `F` is invariant in each, so the compiler does
    // not widen the one to the other itself.
    for (const a of self) acc = F.product(acc, f(a)) as Kind<F, R, O, E, Snoc<B>>
    return F.map(acc, fromSnoc)
  }

// An `Array<B>` is a `ReadonlyArray<B>`, and an applicative is covariant in its target. The cast is needed because
// `Kind` of a generic `F` is invariant in its target, so the compiler does not widen the result itself.
export const traverseReadonlyArray = traverseArray as <F extends TypeLambda>(
  F: Applicative<F>
) => <A, R, O, E, B>(self: ReadonlyArray<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, ReadonlyArray<B>>

export const ArrayCovariant: Covariant<ArrayTypeLambda> = makeCovariant<ArrayTypeLambda>(mapArray)
export const ArrayFoldable: Foldable<ArrayTypeLambda> = makeFoldable<ArrayTypeLambda>(reduceArray, reduceRightLazyArray)
export const ArrayTraversable: Traversable<ArrayTypeLambda> = makeTraversable<ArrayTypeLambda>(traverseArray)

// ReadonlyArray uses Effect's own TypeLambda, so these work wherever an instance for it is expected.
export const ReadonlyArrayCovariant: Covariant<ReadonlyArrayTypeLambda> =
  makeCovariant<ReadonlyArrayTypeLambda>(mapArray)
export const ReadonlyArrayFoldable: Foldable<ReadonlyArrayTypeLambda> = makeFoldable<ReadonlyArrayTypeLambda>(
  reduceArray,
  reduceRightLazyArray
)
export const ReadonlyArrayTraversable: Traversable<ReadonlyArrayTypeLambda> =
  makeTraversable<ReadonlyArrayTypeLambda>(traverseReadonlyArray)
