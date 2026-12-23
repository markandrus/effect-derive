import type { Maybe } from './Maybe.ts'

/** @derive Covariant, Foldable, Traversable */
export type NonEmptyList<A> = { type: 'NonEmptyList'; head: A; tail: Maybe<NonEmptyList<A>> }
