/**
 * Foldable instances for `Set` and `ReadonlySet`. A Set folds in the order its elements were added.
 *
 * There is no Covariant instance, because mapping a Set breaks the composition law. A Set merges equal elements,
 * so `map(map(set, f), g)` and `map(set, a => g(f(a)))` can have different sizes. For example, let `f` send both 1
 * and 2 to 0, and let `g = x => ({ x })` return a new object on every call. Mapping `{1, 2}` with `f` and then `g`
 * gives one element. Mapping it once with their composition gives two. Traversable needs Covariant, so there is no
 * Traversable instance either.
 *
 * The module also exports `reduceSet`, the plain function that generated code calls directly. The instances are
 * built from it.
 */
import type { TypeLambda } from '../HKT.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'

/** The TypeLambda for `Set`. */
export interface SetTypeLambda extends TypeLambda {
  readonly type: Set<this['Target']>
}

/** The TypeLambda for `ReadonlySet`. */
export interface ReadonlySetTypeLambda extends TypeLambda {
  readonly type: ReadonlySet<this['Target']>
}

/** A strict left fold over the elements, in the order in which they were added. */
export const reduceSet = <A, B>(self: ReadonlySet<A>, b: B, f: (b: B, a: A) => B): B => {
  for (const a of self) b = f(b, a)
  return b
}

/** The Foldable instance for `Set`. There is no Covariant or Traversable instance: see the top of this module. */
export const SetFoldable: Foldable<SetTypeLambda> = /*#__PURE__*/ makeFoldable<SetTypeLambda>(reduceSet)

/** The same as {@link SetFoldable}, for `ReadonlySet`. */
export const ReadonlySetFoldable: Foldable<ReadonlySetTypeLambda> =
  /*#__PURE__*/ makeFoldable<ReadonlySetTypeLambda>(reduceSet)
