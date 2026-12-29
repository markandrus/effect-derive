// One type, or one field, for each shape of data that the generator tells apart.

export type Box<T> = { value: T }

export type Meta = { id: number }

/** Not exported, so the generated file cannot name it. */
type Hidden = { n: number }

// @derive Foldable, Traversable
export type Fields<A> = {
  untouched: string
  'quoted-name': A
  '$&'?: { $1: A }
  variadic: [first: string, ...middle: A[], last: A]
  inline: { kind: 'one'; value: A; fallback?: A[] } | { kind: 'many'; values: A[] } | { kind: 'none' }
  intersection: Meta & Box<A> & { extra: A }
}

/** The element type of the array cannot be written in the generated file, so the call of `map` infers it. */
// @derive Covariant
export type Unnameable<A> = { hidden: { v: A; h: Hidden }[] }

/** A property named `__proto__` is written so that it does not set the prototype. */
// @derive Traversable
export type Proto<A> = { __proto__: A; b: A }

/** A tuple as the whole type, with a rest element in the middle. */
// @derive Foldable
export type Middle<A> = [first: A, ...middle: A[], last: string]

// Unions with a tag ---------------------------------------------------------------------------------------------------

type Empty = 'nil' | 'none'

/** A tag with several values for one member, some of them behind an alias. */
// @derive Covariant
export type ManyValued<A> = { type: Empty } | { type: 'one' | 'some'; value: A }

/** The members are intersections, and one of them is a reference. */
// @derive Covariant
export type Intersected<A> = ({ id: number } & { type: 'a'; a: A }) | ({ id: number } & { type: 'b' })

export type End = { typ: 'End' }

/** A union inside a union: the tag of the outer one tells its members from End as well. */
// @derive Covariant
export type Ended<A> = { typ: 'Nil' } | { typ: 'Cons'; head: A; tail: Ended<A> | End }

// Unions without a tag ------------------------------------------------------------------------------------------------

/** `error` is absent in one member and a string in the other. */
// @derive Traversable
export type Fetched<A> = { data: A; error?: undefined } | { error: string; data?: undefined }

/** Three members, which one property tells apart: a `switch` on what `error` is. */
// @derive Covariant
export type ByNull<A> = { error: string; data: null } | { error: undefined; data: A } | { error: null; data: A[] }

// @derive Covariant
export type ByAbsence<A> = { error: null; data: A[] } | { error?: string; data: null }

/** Three members that take a test each. */
// @derive Foldable
export type Xor<A> = {
  r: { a: A[]; b?: never; c?: never } | { b: string; a?: never; c?: never } | { c: A[]; a?: never; b?: never }
}

// @derive Foldable
export type XorOnce<A> =
  { a: A[]; b?: never; c?: never } | { b: string; a?: never; c?: never } | { c: number; a?: never; b?: never }

interface Base {
  id: string
  error?: never
}

export interface Ok<T> extends Base {
  value: T
}

export type Err = { id: string } & { error: Error; value?: never }

/** The members are an interface that inherits and an intersection. */
// @derive Covariant
export type Inherited<A> = Ok<A[]> | Err

// Unions told apart by what their members are at runtime --------------------------------------------------------------

export type Scalar = string | number | null

/** The members are behind aliases. */
// @derive Covariant
export type Aliased<A> = Scalar | Box<A> | ReadonlyArray<A>

// @derive Covariant
export type Literals<A> = 'none' | 1 | true | { fixed: string } | A[]

// @derive Covariant
export type Mixed<A> = string | { type: 'a'; a: A } | { type: 'b' } | null

// Positions that are not lawful ---------------------------------------------------------------------------------------

/** The type parameter next to values that cannot be told from it at runtime. */
// @derive Traversable
// @allow-unlawful
export type Unlawful<A> = { value: A | undefined; initial?: A; draft: A | string }

/** Nothing but an `A` tells the members apart. */
// @derive Traversable
// @allow-unlawful
export type UnlawfulXor<A> =
  { a: A; b?: never; c?: never } | { b: A; a?: never; c?: never } | { c: A[]; a?: never; b?: never }

/** A property named as a local variable of the generated code would be. */
// @allow-unlawful
// @derive Covariant, Foldable, Traversable
export type UnlawfulNames<A> = { v: { x1: A; b?: never } | { b: A; x1?: never } }

// References ----------------------------------------------------------------------------------------------------------

/** The type in itself at another type argument, and inside other types of the file. */
// @derive Traversable
export type Nonregular<A> = { slot: Box<Nonregular<A>> | null; next: Nonregular<[A, A]> | null; value: A }

/** The type itself in each kind of position. */
// @derive Covariant, Foldable
export type Knot<A> = {
  tuple: [Knot<A> | null, A, ...Knot<A>[]]
  sparse: ReadonlyArray<Knot<A> | null>
  intersection: Tied<A> & { extra: A }
}

/** Reached from Knot and leading back to it. */
export type Tied<A> = { tie: A; back: Knot<A> | null }
