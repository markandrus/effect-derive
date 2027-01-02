// Base functors. The types in this file cover the kinds of type that a recursive reference can pass through, and the
// parts of a type that its base functor keeps.

/** A union without a tag. The generated code tells its members apart with `typeof` and `isArray`. */
// @derive BaseFunctor
// @derive Covariant, Foldable, Traversable for JsonF
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export type Pair<X, Y = X> = { x: X; y: Y }

/**
 * Both children are in one `Pair<Split>`, whose second type argument is left to its default. The second directive
 * asks for the Traversable of the base functor by name.
 */
// @derive BaseFunctor
// @derive Traversable for SplitF
export type Split = { type: 'Leaf'; size: number } | { type: 'Split'; parts: Pair<Split> }

// @derive Foldable
// @derive BaseFunctor
// @derive Covariant for EvenF
export type Even<A> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: Odd<A> }

// @derive Traversable
export type Odd<A> = { type: 'SuccOdd'; head: A; tail: Even<A> }

export type Both<A, B> = { a: A; b: B }

export type Either<L, R> = { t: 'l'; l: L } | { t: 'r'; r: R }

export type Arm<A, B> = { both: Both<A, B>; swapped: Both<B, A>; rec: Entries<A, B>; e: Either<A, Entries<A, B>> }

/**
 * `Entries` is derived over both of its type parameters at once. The `bimap` of its base functor therefore takes an
 * object with a function for each of them, and a function for the children:
 * `bimapEntriesF(layer, { A: f, B: g }, h)`.
 */
// @derive Covariant over A, B
// @derive BaseFunctor
// @derive Bifunctor for EntriesF over A, B
export type Entries<A, B> = { a: A; arms: ReadonlyArray<Arm<A, B>>; next: () => Entries<A, B> }

/** `// @discriminator id` chooses `id` as the tag of the type. The base functor uses the same tag. */
// @derive BaseFunctor
// @derive Covariant for DiscriminatedF
// @derive Covariant, Foldable, Traversable for DiscriminatedF over A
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

/** `Branch` is a member of the union. It inherits its tag, `kind`, from the interface `Tagged`. */
// @derive Covariant
export type Tree<A> = Branch<A> | { kind: 'leaf' }

/**
 * `// @allow-unlawful` above an interface applies to the properties that the interface declares, including where
 * another interface inherits them. Here it allows `alias?: Call` in `Call`.
 */
// @allow-unlawful
export interface Aliasable {
  alias?: Call
}

// @derive BaseFunctor
// @derive Covariant for CallF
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

/**
 * `Neg`, `Add` and `Mul` have comments in every position where a comment can go. The base functor has a copy of each
 * of the three types, and the copies leave the comments out.
 */
// @derive BaseFunctor
export type E =
  // before the first member
  | Neg /* a block */
  /** JSDoc on a member. */
  | Add // a trailing comment
  | Mul

interface Listed<X> {
  all: X[]
  first: [X?]
}

/** A type argument that is put in place of a type parameter gets parentheses where it needs them. */
// @derive BaseFunctor
export interface Keyed<A> extends Listed<keyof A> {
  rest: Keyed<A>[]
}
