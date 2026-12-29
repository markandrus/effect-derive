// Families of types: `// @family` above a record of sorts.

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

/** The sorts are interfaces over a record parameter, which the base functors keep. */
// @family
// @allow-unlawful
// @derive BaseFunctor
export type Sql<P extends Phase> = { DataType: DataType<P>; Expr: Expr<P> }

export type Col<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; query: Query<P> }

export type Query<P extends Phase> = { exprs: Col<P>[]; order: OrderBy<P>[]; limit: Limit<P> }

/** Not a sort: the base functors that it is in have a copy of it. */
export type OrderBy<P extends Phase> = { expr: Col<P>; desc: boolean }

/** A sort that has no children, and so does not mention the record of carriers. */
export type Limit<P extends Phase> = { rows: P['Column'] }

// @family
// @derive BaseFunctor
export type Queries<P extends Phase> = { Col: Col<P>; Query: Query<P>; Limit: Limit<P> }

export type Item<A extends string, B> = { a: A; b: B; lists: List<A, B>[] }

export type List<A extends string, B> = { item: Item<A, B> }

/** Type parameters with constraints, which the base functors are mapped over. */
// @family
// @derive BaseFunctor
export type Lists<A extends string, B> = { Item: Item<A, B>; List: List<A, B> }

export type Opaque<A> = { a: WeakSet<object> & A; holders: Holder<A>[] }

export type Holder<A> = { opaque: Opaque<A>; a: A }

/** A position that no `map` over the type parameter is derived for: the family has no `bimap`. */
// @family
// @derive BaseFunctor, Recursive
export type Holders<A> = { Opaque: Opaque<A>; Holder: Holder<A> }

export type Thunk = { t: 'a'; f: (n: number) => Chain }

export type Chain = { t: 'b'; thunk: Thunk; chains: Chain[] }

/** A sort inside the result of a function: its base functor can be mapped, and not folded or traversed. */
// @family
// @derive BaseFunctor
export type Thunks = { Thunk: Thunk; Chain: Chain }

export interface Tree {
  label: number
}

export type Forest = { type: 'Nil' } | { type: 'Cons'; head: Tree; tail: Forest }

/** The record of sorts is an interface. */
// @family
// @derive BaseFunctor
export interface Rose {
  Forest: Forest
}
