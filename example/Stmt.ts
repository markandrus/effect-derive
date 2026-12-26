/**
 * Terms contain statements and statements contain terms. The base functor of Term cuts the recursion in both: its
 * copy of Stmt, TermF_Stmt, holds the results for the terms inside a statement.
 */
// @derive BaseFunctor, Recursive, Corecursive
export type Term =
  | { type: 'Num'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: Term; right: Term }
  | { type: 'Do'; body: ReadonlyArray<Stmt>; result: Term }

export type Stmt =
  | { type: 'Let'; name: string; value: Term }
  | { type: 'If'; test: Term; then: ReadonlyArray<Stmt> }
