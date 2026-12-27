/** A union without a literal tag: `error` is null in one member and never null in the other. */
// @derive Covariant, Foldable, Traversable
export type Result<A> = { error: null; data: A } | { error: string; data: null }
