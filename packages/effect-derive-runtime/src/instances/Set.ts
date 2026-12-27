import type { TypeLambda } from 'effect/HKT'

import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { ArrayFoldable } from './Array.ts'

export interface SetTypeLambda extends TypeLambda {
  readonly type: Set<this['Target']>
}

export interface ReadonlySetTypeLambda extends TypeLambda {
  readonly type: ReadonlySet<this['Target']>
}

const reduce = <A, B>(self: ReadonlySet<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

// The elements are copied first: an iterator can be stepped once, and `rest` may be called any number of times.
const foldRight = <A, B>(self: ReadonlySet<A>, b: () => B, f: (a: A, rest: () => B) => B): B =>
  ArrayFoldable.foldRight([...self], b, f)

/**
 * A Set folds in the order its elements were added. There is no Covariant: a Set merges equal elements, and a
 * function that returns a new object on every call gives equal elements unequal results. With `f` sending 1 and 2 to
 * the same value and `g = x => ({ x })`, mapping with `f` and then `g` leaves one element where mapping once with
 * their composition leaves two, which breaks the composition law. Traversable needs Covariant.
 */
export const SetFoldable: Foldable<SetTypeLambda> = makeFoldable<SetTypeLambda>(reduce, foldRight)

export const ReadonlySetFoldable: Foldable<ReadonlySetTypeLambda> = makeFoldable<ReadonlySetTypeLambda>(
  reduce,
  foldRight
)
