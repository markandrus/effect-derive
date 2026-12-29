import type { TypeLambda } from '../HKT.ts'

import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { reduceRightLazyArray } from './Array.ts'

export interface SetTypeLambda extends TypeLambda {
  readonly type: Set<this['Target']>
}

export interface ReadonlySetTypeLambda extends TypeLambda {
  readonly type: ReadonlySet<this['Target']>
}

// The functions that the instances below are made of. Generated code calls them directly.

export const reduceSet = <A, B>(self: ReadonlySet<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

// The elements are copied first: an iterator can be stepped once, and `rest` may be called any number of times.
export const reduceRightLazySet = <A, B>(self: ReadonlySet<A>, b: () => B, f: (b: () => B, a: A) => B): B =>
  reduceRightLazyArray([...self], b, f)

/**
 * A Set folds in the order its elements were added. There is no Covariant: a Set merges equal elements, and a
 * function that returns a new object on every call gives equal elements unequal results. With `f` sending 1 and 2 to
 * the same value and `g = x => ({ x })`, mapping with `f` and then `g` leaves one element where mapping once with
 * their composition leaves two, which breaks the composition law. Traversable needs Covariant.
 */
export const SetFoldable: Foldable<SetTypeLambda> = makeFoldable<SetTypeLambda>(reduceSet, reduceRightLazySet)

export const ReadonlySetFoldable: Foldable<ReadonlySetTypeLambda> = makeFoldable<ReadonlySetTypeLambda>(
  reduceSet,
  reduceRightLazySet
)
