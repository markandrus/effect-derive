import type { Option } from 'effect/Option'

/** A generic type of this file that knows nothing of Chain. */
export type Slot<X> = { type: 'Empty' } | { type: 'Full'; item: X; note: string }

/**
 * Recursion through other type constructors: a Chain is inside a Slot, inside the values of a Record and inside an
 * Option. With `--recursion trampoline` the derived functions go through all three without recursing on the call
 * stack: Slot gets a function in continuation-passing style, and Record and Option have one in the runtime.
 */
// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Chain<A> = {
  value: A
  next: Slot<Chain<A>>
  named: Record<string, Chain<A>>
  other: Option<Chain<A>>
}
