import type { Option } from 'effect/Option'

// @derive Covariant, Foldable, Traversable
export type NonEmptyList<A> = { type: 'NonEmptyList'; head: A; tail: Option<NonEmptyList<A>> }
