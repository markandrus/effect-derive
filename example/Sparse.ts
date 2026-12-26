/**
 * A tree with gaps among its children. The array holds the type itself next to null, so some of its elements are
 * walked and some are passed over.
 */
// @derive Covariant, Foldable, Traversable
export type Sparse<A> = { value: A; children: ReadonlyArray<Sparse<A> | null> }
