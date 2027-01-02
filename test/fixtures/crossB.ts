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

/**
 * The `traverse` of this type is named `traverseArrayF`. That is also the name that a generated function gives to the
 * constant for the traversal of an array, so in this file the constant is named `traverseArrayF_`.
 */
// @derive Traversable
export type ArrayF<A> = { items: A[] }
