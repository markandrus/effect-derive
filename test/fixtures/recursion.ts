// Base functors: what the recursion of a type goes through, and what its base functor keeps of the type.

/** A union without a tag: its members are told apart by `typeof` and by being an array. */
// @derive BaseFunctor
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export type Pair<X, Y = X> = { x: X; y: Y }

/** Two children in one Pair, whose second type argument is left to its default. Its Traversable is asked for by name. */
// @derive BaseFunctor
// @derive Traversable for SplitF
export type Split = { type: 'Leaf'; size: number } | { type: 'Split'; parts: Pair<Split> }

// @derive Foldable
// @derive BaseFunctor
export type Even<A> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: Odd<A> }

// @derive Traversable
export type Odd<A> = { type: 'SuccOdd'; head: A; tail: Even<A> }

export type Both<A, B> = { a: A; b: B }

export type Either<L, R> = { t: 'l'; l: L } | { t: 'r'; r: R }

export type Arm<A, B> = { both: Both<A, B>; swapped: Both<B, A>; rec: Entries<A, B>; e: Either<A, Entries<A, B>> }

/** Derived over both type parameters at once, so the `bimap` of its base functor takes a record for them. */
// @derive Covariant over A, B
// @derive BaseFunctor
// @derive Bifunctor for EntriesF over A, B
export type Entries<A, B> = { a: A; arms: ReadonlyArray<Arm<A, B>>; next: () => Entries<A, B> }

/** The directive names the tag of the type, and so that of its base functor. */
// @derive BaseFunctor
// @discriminator id
export type Discriminated<A> =
  { type: 'Bar'; id: 1; value: A } | { type: 'Baz'; id: 2; value: A; next: Discriminated<A> }

interface Tagged {
  kind: 'node'
}

export interface Branch<A> extends Tagged {
  value: A
  children: Tree<A>[]
}

/** A member of the union is an interface that inherits its tag. */
// @derive Covariant
export type Tree<A> = Branch<A> | { kind: 'leaf' }

/** A directive above the interface that a property is inherited from accepts what is in it. */
// @allow-unlawful
export interface Aliasable {
  alias?: Call
}

// @derive BaseFunctor
export interface Call extends Aliasable {}

export type Neg = { type: 'Neg' /* why */; arg: E } // the argument

export type Add = {
  // before the first field
  type: 'Add' // no separator but the line break
  /** The right one. */
  /* before a field */ right: E // after a separator
  // after the last field
}

export interface Mul {
  // before the first member
  type: 'Mul' // tag
  /** The factors. */
  args: Array</* of */ E> // after the last member
}

/** Comments in the types that a base functor copies are left out of the copies. */
// @derive BaseFunctor
export type E =
  // before the first member
  | Neg /* a block */
  /** JSDoc on a member. */
  | Add // a trailing comment
  | Mul
