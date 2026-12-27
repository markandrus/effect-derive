/**
 * Expressions contain statements and statements contain expressions. Syntax declares the two as a family: a record
 * from the name of each sort to its type. Each sort gets a base functor of its own, with the carrier of a sort in
 * place of each child, and a fold of the family has an algebra and a carrier for each.
 */
export type Expr =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: Expr; right: Expr }
  | { type: 'Block'; body: Stmt[]; result: Expr }

export type Stmt =
  | { type: 'Let'; name: string; value: Expr }
  | { type: 'Print'; expr: Expr }
  | { type: 'While'; cond: Expr; body: Stmt[] }

// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Syntax = { Expr: Expr; Stmt: Stmt }
