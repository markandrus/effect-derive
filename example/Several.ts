/** A branch of a Case. Its type parameters have other names than Scalar's, so it is handed a record of its own. */
export type Arm<C, F> = { when: Scalar<C, F>; result: Scalar<C, F> }

/**
 * Derived over each type parameter alone, and over both at once: `mapScalarBoth(scalar, { Col: ..., Fn: ... })`
 * changes columns and functions in one walk, where `mapScalar` and `mapScalarCol` take a walk each.
 */
// @derive Functor, Foldable, Traversable
// @derive Functor, Foldable, Traversable over Col as ScalarCol
// @derive Functor, Foldable, Traversable over Col, Fn as ScalarBoth
export type Scalar<Col, Fn> =
  | { type: 'Col'; ref: Col }
  | { type: 'Call'; fn: Fn; args: ReadonlyArray<Scalar<Col, Fn>> }
  | { type: 'Case'; arms: ReadonlyArray<Arm<Col, Fn>>; otherwise: Scalar<Col, Fn> | null }

/** A part of Entries: the base functor has it too, with a child where this has the tree. */
export type Section<K, V> = { label: K; entries: Entries<K, V> }

/**
 * Derived over both type parameters at once under its own name, so the `bimap` of its base functor takes the same
 * record for them, and a function for the children: `bimapEntriesF(layer, { K: ..., V: ... }, child => ...)`.
 */
// @derive Functor over K, V
// @derive BaseFunctor, Recursive
export type Entries<K, V> =
  | { type: 'Entry'; key: K; value: V }
  | { type: 'Sections'; sections: ReadonlyArray<Section<K, V>> }
