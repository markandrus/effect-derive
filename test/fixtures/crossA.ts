// With crossB.ts: what the output of one file imports from the output of another file of the same run.

import type { Maybe, Phase, Pong, Stmt } from './crossB.ts'

/** Two types that recur through each other from two files. Each file's output imports the other's. */
// @derive Traversable
export type Ping<A> = { type: 'Ping'; value: A; next: Pong<A> | null }

/** Maybe derives Covariant only, and not over `E`: the other functions are derived here. */
// @derive Foldable
// @derive Covariant over E as HolderLeft
export type Holder<E, A> = { maybe: Maybe<E, A>; again: Holder<E, A> | null }

/** A record parameter that is handed on to a type of the other file. */
// @derive Covariant
export type Expr<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; body: Stmt<P>[] }
