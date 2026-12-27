/** A branch of a Case. Its type parameters have other names than Scalar's, so it is handed a record of its own. */
export type Arm<C, F> = { when: Scalar<C, F>; result: Scalar<C, F> }

/**
 * Derived over each type parameter alone, and over both at once: `mapScalarSlots(scalar, { Col: ..., Fn: ... })`
 * changes columns and functions in one walk, where `mapScalar` and `mapScalarCol` take a walk each.
 */
// @derive Functor, Foldable, Traversable
// @derive Functor, Foldable, Traversable over Col as ScalarCol
// @derive Functor, Foldable, Traversable over Col, Fn as ScalarSlots
export type Scalar<Col, Fn> =
  | { type: 'Col'; ref: Col }
  | { type: 'Call'; fn: Fn; args: ReadonlyArray<Scalar<Col, Fn>> }
  | { type: 'Case'; arms: ReadonlyArray<Arm<Col, Fn>>; otherwise: Scalar<Col, Fn> | null }
