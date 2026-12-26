/** A union without a tag: its members are told apart by `typeof` and by being an array. */
// @derive BaseFunctor, Recursive, Corecursive
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Arrays nested to any depth, with boxed leaves. An array is never taken for a box, whatever `A` is. */
// @derive Covariant, Foldable, Traversable
export type Nested<A> = { leaf: A } | Nested<A>[] | null
