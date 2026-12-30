/** An expression tree in which every node carries an annotation, such as a source span or an inferred type. */
// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
// @derive Bifunctor for ExprF
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
