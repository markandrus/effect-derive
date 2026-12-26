// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type RoseTree<A> = {
  rootLabel: A
  subForest: ReadonlyArray<RoseTree<A>>
}
