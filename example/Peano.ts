/** @derive BaseFunctor, Recursive, Corecursive */
export type Peano = { type: 'Z' } | { type: 'S'; succ: Peano }
