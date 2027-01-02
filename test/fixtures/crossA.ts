// The types in this file and in crossB.ts refer to each other. When the tool is given both files in one run, the
// generated file for each one imports functions from the generated file for the other.

import type { Maybe, Phase, Pong, Stmt } from './crossB.ts'

/**
 * `Ping` and `Pong` (in crossB.ts) are mutually recursive across the two files. `traversePing` calls `traversePong`,
 * which the generated file imports from crossB.derived.ts, and the other way around.
 */
// @derive Traversable
export type Ping<A> = { type: 'Ping'; value: A; next: Pong<A> | null }

/**
 * crossB.ts derives only Covariant for `Maybe`, and only over `A`. `Holder` needs a `reduce` for `Maybe` and a `map`
 * for `Maybe` over `E`. crossB.derived.ts does not export either, so the generated file for this file has private
 * copies of them: `reduceMaybe` and `mapMaybeOverE`.
 */
// @derive Foldable
// @derive Covariant over E as HolderLeft
export type Holder<E, A> = { maybe: Maybe<E, A>; again: Holder<E, A> | null }

/** `Expr` passes its record parameter `P` on to `Stmt`, which is declared in crossB.ts. */
// @derive Covariant
export type Expr<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; body: Stmt<P>[] }
