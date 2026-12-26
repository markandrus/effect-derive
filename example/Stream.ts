/**
 * An infinite stream. Its tail is a function without parameters, which `map` leaves uncalled; `reduce` and
 * `traverse` would call it for ever, so they are not derived here.
 */
// @derive Covariant
// @derive BaseFunctor, Recursive, Corecursive
export type Stream<A> = { head: A; tail: () => Stream<A> }

/** A list that is computed as it is walked. `reduce` and `traverse` call each tail once. */
// @derive Covariant, Foldable, Traversable
export type LazyList<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: () => LazyList<A> }
