/** @derive Covariant, Foldable, Traversable */
export type Sum<A, B> = { type: 'A'; a: A } | { type: 'B'; b: B }
