/**
 * Five type parameters, where Effect's TypeLambda has room for three. The first two are type parameters that
 * QueryTypeLambda carries, so the instances are functions of them: `QueryInstances.Covariant<Tbl, Col>()`.
 */
// @derive Covariant, Foldable, Traversable
// @derive Bicovariant
// @derive BaseFunctor, Recursive, Corecursive
export type Query<Tbl extends string, Col, Fn, Lit, Ann> =
  | { type: 'From'; ann: Ann; table: Tbl }
  | { type: 'Select'; ann: Ann; columns: ReadonlyArray<Col>; from: Query<Tbl, Col, Fn, Lit, Ann> }
  | { type: 'Where'; ann: Ann; fn: Fn; args: ReadonlyArray<Lit>; from: Query<Tbl, Col, Fn, Lit, Ann> }
