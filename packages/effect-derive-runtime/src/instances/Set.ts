/**
 * Foldable instances for `Set` and `ReadonlySet`. A Set folds in the order its elements were added.
 *
 * There is no Covariant instance, because mapping a Set breaks the composition law. A Set merges equal elements,
 * so `map(map(set, f), g)` and `map(set, a => g(f(a)))` can have different sizes. For example, let `f` send both 1
 * and 2 to 0, and let `g = x => ({ x })` return a new object on every call. Mapping `{1, 2}` with `f` and then `g`
 * gives one element. Mapping it once with their composition gives two. Traversable needs Covariant, so there is no
 * Traversable instance either.
 *
 * The module also exports the plain functions that the instances are built from (`reduceSet`,
 * `reduceRightLazySet`). Generated code calls these directly.
 */
import type { TypeLambda } from '../HKT.ts'
import { reduceRightLazyIterable } from '../internal/iterable.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'

export interface SetTypeLambda extends TypeLambda {
  readonly type: Set<this['Target']>
}

export interface ReadonlySetTypeLambda extends TypeLambda {
  readonly type: ReadonlySet<this['Target']>
}

export const reduceSet = <A, B>(self: ReadonlySet<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

export const reduceRightLazySet: <A, B>(self: ReadonlySet<A>, b: () => B, f: (b: () => B, a: A) => B) => B =
  reduceRightLazyIterable

export const SetFoldable: Foldable<SetTypeLambda> = makeFoldable<SetTypeLambda>(reduceSet, reduceRightLazySet)

export const ReadonlySetFoldable: Foldable<ReadonlySetTypeLambda> = makeFoldable<ReadonlySetTypeLambda>(
  reduceSet,
  reduceRightLazySet
)
