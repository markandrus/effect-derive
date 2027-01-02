/**
 * Expressions contain statements, and statements contain expressions. `Syntax` declares the two types as a family:
 * a record from the name of each sort to its type.
 *
 * Each sort gets its own base functor. In a base functor, every child is replaced by the carrier of the child's
 * sort, which is the type that the sort folds to. A fold of the family takes an algebra for each sort.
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
// @derive Functor, Foldable for SyntaxF
export type Syntax = { Expr: Expr; Stmt: Stmt }
