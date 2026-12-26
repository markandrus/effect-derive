import type { List } from './List.ts'

/**
 * A tree whose children are a List, which List.ts declares and derives for. The code generated for Tree uses the
 * ListInstances that List.derived.ts exports.
 */
// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Tree<A> = { label: A; children: List<Tree<A>> }
