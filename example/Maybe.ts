/** @derive Covariant, Foldable, Traversable */
export type Maybe<A> = { type: 'Nothing' } | { type: 'Just'; a: A }
