/**
 * A perfectly balanced binary tree. The recursion is at a different type argument each level, which `map`, `reduce`
 * and `traverse` handle like any other reference.
 */
// @derive Covariant, Foldable, Traversable
export type PerfectTree<A> = { type: 'Leaf'; value: A } | { type: 'Succ'; next: PerfectTree<[A, A]> }
