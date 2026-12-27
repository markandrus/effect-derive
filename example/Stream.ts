/**
 * An infinite stream. Its tail is a function without parameters, which `map` leaves uncalled, and which
 * `reduceRightLazy` calls only when asked for the rest. `reduce` is derived with it and never returns; `traverse` is
 * left out.
 */
// @derive Covariant, Foldable
// @derive BaseFunctor, Recursive, Corecursive
export type Stream<A> = { head: A; tail: () => Stream<A> }

/** A list that is computed as it is walked. `reduce` and `traverse` call each tail once. */
// @derive Covariant, Foldable, Traversable
export type LazyList<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: () => LazyList<A> }
