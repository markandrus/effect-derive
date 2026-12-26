/** An array with at least one element: a tuple with a rest element. */
// @derive Covariant, Foldable, Traversable
export type NonEmptyArray<A> = readonly [A, ...A[]]
