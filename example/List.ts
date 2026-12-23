/**
 * @derive Covariant, Foldable, Traversable
 * @derive BaseFunctor, Recursive, Corecursive
 */
export type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }
