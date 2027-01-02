// @derive BaseFunctor, Recursive, Corecursive
// @derive Functor, Foldable, Traversable for PeanoF
export type Peano = { type: 'Z' } | { type: 'S'; succ: Peano }
