import type { Expr, Ping } from './crossA.ts'

// @derive Traversable
export type Pong<A> = { type: 'Pong'; value: A; next: Ping<A> | null }

// @derive Covariant
export type Maybe<E, A> = { type: 'Nothing'; why: E } | { type: 'Just'; value: A }

export interface Phase {
  Column: unknown
  Table: unknown
}

// @derive Covariant
export type Stmt<P extends Phase> = { from: P['Table']; where: Expr<P> | null }
