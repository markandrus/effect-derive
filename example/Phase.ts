/**
 * A syntax tree that is indexed by a phase: one type parameter, constrained to an object type whose properties are
 * its extension fields (the "Trees that Grow" pattern). A derivation over `P` is over all of them at once, and its functions
 * take an object with a function for each: `mapColumnExpr(e, { Column: ..., Function: ..., ... })` takes a
 * `ColumnExpr<Parsed>` to a `ColumnExpr<Resolved>` in one walk.
 */
export interface Phase {
  Column: unknown
  Function: unknown
  Table: unknown
  Window: unknown
  Expr: unknown
}

/** After parsing, a name is what was written. */
export interface Parsed extends Phase {
  Column: string[]
  Function: string
  Table: string[]
  Window: string
  Expr: undefined
}

/** After resolution, a name is what it refers to, and every expression has a type. */
export interface Resolved extends Phase {
  Column: { table: string; column: string }
  Function: { name: string; arity: number }
  Table: { database: string; table: string }
  Window: { name: string }
  Expr: { type: string }
}

/** On every expression node. */
export interface ExprBase<P extends Phase> {
  span?: [number, number]
  ann: P['Expr']
}

export interface Ident<P extends Phase> extends ExprBase<P> {
  typ: 'Ident'
  name: P['Column']
}

// @allow-unlawful
export interface Call<P extends Phase> extends ExprBase<P> {
  typ: 'Call'
  name: P['Function']
  args: ColumnExpr<P>[]
  over?: P['Window']
}

export interface Sub<P extends Phase> extends ExprBase<P> {
  typ: 'Sub'
  query: Select<P>
}

// @derive Functor, Foldable, Traversable
export type ColumnExpr<P extends Phase = Parsed> = Ident<P> | Call<P> | Sub<P>

// @derive Functor, Foldable, Traversable
export type Table<P extends Phase = Parsed> = { typ: 'TIdent'; name: P['Table'] } | { typ: 'TSub'; query: Select<P> }

/** Not a type with a directive of its own: structure that passes the phase through. */
export interface OrderBy<P extends Phase> {
  expr: ColumnExpr<P>
  desc: boolean
}

// @derive Functor, Foldable, Traversable
export interface Select<P extends Phase = Parsed> {
  typ: 'Select'
  exprs: [ColumnExpr<P>, ...ColumnExpr<P>[]]
  from?: Table<P>
  where?: ColumnExpr<P>
  orderBy: OrderBy<P>[]
}
