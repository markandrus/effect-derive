import type { List } from './List.ts'

/**
 * A list with one element in focus. List derives its own instances in List.ts, so the code generated for Zipper
 * imports ListInstances from List.derived.ts instead of deriving the same functions again.
 */
// @derive Covariant, Foldable, Traversable
export type Zipper<A> = { before: List<A>; focus: A; after: List<A> }
