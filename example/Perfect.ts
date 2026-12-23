/**
 * A perfectly balanced binary tree. The recursion is at a different type argument each level, which `map`, `reduce`
 * and `traverse` handle like any other reference.
 *
 * @derive Covariant, Foldable, Traversable
 */
export type Perfect<A> = { type: 'Leaf'; value: A } | { type: 'Succ'; next: Perfect<[A, A]> }
