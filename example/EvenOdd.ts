// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Even<A> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: Odd<A> }

// @derive Covariant, Foldable, Traversable
export type Odd<A> = { type: 'SuccOdd'; head: A; tail: Even<A> }
