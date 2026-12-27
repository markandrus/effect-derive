/** A tree whose labels are limited to some strings: a constraint on a type parameter that is not derived over. */
// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Tagged<T extends string, A = unknown> = { tag: T; value: A; children: ReadonlyArray<Tagged<T, A>> }

export type HasKey<K> = { key: K }

/** A constraint that refers to another type parameter. */
// @derive Covariant, Foldable, Traversable
export type Keyed<K extends PropertyKey, T extends HasKey<K>, A> = { owner: T; byKey: Record<K, A> }
