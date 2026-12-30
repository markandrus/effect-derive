// Families of mutually recursive types. Each family is a record of sorts with `// @family` above it.

export interface Phase {
  Column: unknown
}

export interface DataType<P extends Phase> {
  name: string
  arguments?: ({ typ: 'DataType'; dataType: DataType<P> } | { typ: 'Expr'; expr: Expr<P> })[]
}

export interface Expr<P extends Phase> {
  typ: 'Expr'
  column: P['Column']
}

/** The sorts are interfaces with a record parameter `P`. The base functors keep `P` as a type parameter. */
// @family
// @allow-unlawful
// @derive BaseFunctor
export type Sql<P extends Phase> = { DataType: DataType<P>; Expr: Expr<P> }

export type Col<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; query: Query<P> }

export type Query<P extends Phase> = { exprs: Col<P>[]; order: OrderBy<P>[]; limit: Limit<P> }

/**
 * `OrderBy` is not a sort of `Queries`, but the sort `Query` refers to it. The generated file therefore has a copy
 * of it for the base functors, in which each sort is replaced by its carrier: `QueriesF_OrderBy`.
 */
export type OrderBy<P extends Phase> = { expr: Col<P>; desc: boolean }

/** A sort that has no children. Its base functor does not use the record of carriers. */
export type Limit<P extends Phase> = { rows: P['Column'] }

// @family
// @derive BaseFunctor
export type Queries<P extends Phase> = { Col: Col<P>; Query: Query<P>; Limit: Limit<P> }

export type Item<A extends string, B> = { a: A; b: B; lists: List<A, B>[] }

export type List<A extends string, B> = { item: Item<A, B> }

/**
 * A family whose type parameters have constraints.
 *
 * - The base functors and their functions keep the type parameters with their constraints:
 *   `ListsItemF<A extends string, B, R extends ListsSorts>`.
 * - `List` mentions `A` and `B` only in its reference to `Item`. Its base functor has `R["Item"]` there, so it
 *   declares the two type parameters with an underscore: `ListsListF<_A extends string, _B, R extends ListsSorts>`.
 * - The TypeLambda of the family intersects its member for `A` with the constraint:
 *   `ListsF<this["Out2"] & string, this["Out1"], this["Target"] & ListsSorts>`.
 */
// @family
// @derive BaseFunctor
export type Lists<A extends string, B> = { Item: Item<A, B>; List: List<A, B> }

export type Opaque<A> = { a: WeakSet<object> & A; holders: Holder<A>[] }

export type Holder<A> = { opaque: Opaque<A>; a: A }

/**
 * `WeakSet<object> & A` is a position that no `map` over `A` can be derived for. The base functors of this family
 * therefore have no `bimap` and no `map` over `A`.
 */
// @family
// @derive BaseFunctor, Recursive
export type Holders<A> = { Opaque: Opaque<A>; Holder: Holder<A> }

export type Thunk = { t: 'a'; f: (n: number) => Chain }

export type Chain = { t: 'b'; thunk: Thunk; chains: Chain[] }

/**
 * `Thunk` has the sort `Chain` in the result of a function that takes a parameter. Its base functor,
 * `ThunksThunkF`, can be mapped but not folded or traversed. `ThunksChainF` has all three.
 */
// @family
// @derive BaseFunctor
export type Thunks = { Thunk: Thunk; Chain: Chain }

export interface Tree {
  label: number
}

export type Forest = { type: 'Nil' } | { type: 'Cons'; head: Tree; tail: Forest }

/** The record of sorts can be an interface instead of a type alias. */
// @family
// @derive BaseFunctor
export interface Rose {
  Forest: Forest
}
