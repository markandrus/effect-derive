/**
 * Unions without a tag, in the exclusive-or idiom: each member has a property of its own, which the others declare
 * as `?: never`, so that a value cannot have two of them. They are told apart by which property has a value.
 */

/** What a request came to. `error` is a string in one member and never there in the other, so it is switched on. */
// @derive Functor, Foldable, Traversable
export type Fetched<A> = { data: A; error?: never } | { error: string; data?: never }

/**
 * With three members no one property will do: `rows` finds the first, and then `error` the second, which keeps the
 * rows of the last request that worked.
 */
// @derive Functor, Foldable, Traversable
export type Remote<A> =
  | { rows: ReadonlyArray<A>; total: number; error?: never; pending?: never }
  | { error: string; stale: ReadonlyArray<A>; rows?: never; pending?: never }
  | { pending: true; rows?: never; error?: never }

/** A recursive one: pages of rows, each with the pages after it, up to the member that only says it is the end. */
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Pages<A> = { rows: ReadonlyArray<A>; rest: Pages<A>; done?: never } | { done: true; rows?: never; rest?: never }

/**
 * A form field that holds what was parsed or what was typed. Nothing but the hole tells the first member from the
 * second, and the hole can be `undefined` as well, so this needs the directive: see "@allow-unlawful" in
 * docs/types.md.
 */
// @derive Functor, Foldable, Traversable
// @allow-unlawful
export type Input<A> = { parsed: A; raw?: never } | { raw: A; parsed?: never }
