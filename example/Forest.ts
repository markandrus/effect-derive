import type { List } from './List.ts'

/**
 * A tree whose children are a List, which List.ts declares and derives for. The code generated for Tree uses what
 * List.derived.ts exports: ListInstances, and with `--recursion trampoline` the functions for List in
 * continuation-passing style, which List.derived.ts then exports because this file needs them.
 */
// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Tree<A> = { label: A; children: List<Tree<A>> }
