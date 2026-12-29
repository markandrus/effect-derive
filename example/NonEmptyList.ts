import type { Option } from 'effect/Option'

// @instance Covariant, Foldable, Traversable Option from "@markandrus/effect-derive-runtime/instances/Option#OptionInstance"
// @derive Covariant, Foldable, Traversable
export type NonEmptyList<A> = { type: 'NonEmptyList'; head: A; tail: Option<NonEmptyList<A>> }
