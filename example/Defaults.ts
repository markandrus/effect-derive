/** The second type parameter is the first one unless it is given, so `Pair<A>` holds two of them. */
export type Pair<X, Y = X> = { x: X; y: Y }

// @derive Functor, Foldable, Traversable
export type Segment<A> = { ends: Pair<A>; label: string }

export interface Labelled<A, B = A[]> {
  label: A
  aliases: B
}

// `B` is `X[]` here, and `this` is `Menu<X>`.
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export interface Menu<X> extends Labelled<X> {
  items: this[]
}

// A type may have the name of one that the generated code imports from the runtime.
// @derive Functor, Foldable, Traversable
export type Kind<A> = { kind: A }

// Splits: the base functor has two children in one Pair.
// @derive BaseFunctor, Recursive, Corecursive
export type Split = { type: 'Leaf'; size: number } | { type: 'Split'; parts: Pair<Split> }
