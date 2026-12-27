import type { ColumnExpr, Phase, Select, Table } from './Phase.ts'

/**
 * The syntax tree of Phase.ts as a family with three sorts. The base functors keep the phase `P`, so one has the
 * extension fields of the phase where the tree has names, and the carrier of a sort where it has children. OrderBy,
 * Call and Sub are not sorts: they are part of the base functors that they are in. A child that may be absent, such
 * as `where`, is not a lawful position.
 */
// @family
// @allow-unlawful
// @derive BaseFunctor, Recursive, Corecursive
export type Sql<P extends Phase> = { Expr: ColumnExpr<P>; Table: Table<P>; Select: Select<P> }
