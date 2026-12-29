// What a type's parameters can be, and which of them a directive is about.

// Constraints ---------------------------------------------------------------------------------------------------------

export type HasKey<K> = { key: K }

/** A type parameter that is not derived over may be constrained, here to something of another type parameter. */
// @derive Traversable
export type Constrained<K extends string | number, T extends HasKey<K>, A> = { owner: T; byKey: Record<K, A> }

// Defaults ------------------------------------------------------------------------------------------------------------

export type Three<X, Y = X[], Z = { y: Y }> = { x: X; y: Y; z: Z }

export type Fns<X, Y = X> = { x: (x: X) => void; y: Y }

/** A reference that leaves type arguments to their defaults, which mention the first. */
// @derive Foldable
export type Defaults<A> = { three: Three<A> }

/** A default that puts the type parameter where it is consumed. */
// @derive Invariant
export type DefaultFns<A> = { p: Fns<A> }

// Interfaces ----------------------------------------------------------------------------------------------------------

export interface Root<T, U = string> {
  first: T
  label: U
}

interface Between<V> extends Root<V[]> {}

interface Named {
  name: string
}

/** An interface that inherits from two, one of which inherits in turn, at other type arguments. */
// @derive Foldable
export interface Inheriting<A> extends Between<A[]>, Named {
  own: A
}

/** `this` is the type at its own type parameters. */
// @derive Traversable
export interface Self<A> {
  head: A
  tail: this | null
}

/** A member that is not a property, and a `this` that is a value. */
// @derive Covariant
export interface Guard<A> {
  a: A
  is(): this is string
}

// @derive Covariant
export default interface Default<A> {
  a: A
}

// Several type parameters at once -------------------------------------------------------------------------------------

export type Swapped<X, Y> = { x: X; y: Y }

/** Over two of three: the functions take a record with a function for each. */
// @derive Traversable over A, B
export type Several<A, B, C> = { a: A; b: B[]; c: C; again: Several<A, B, C> | null; swapped: Swapped<B, A> }

/** The type in itself with a type argument left out, and at other type arguments. */
// @derive Covariant over A, B
export type SeveralDefault<A, B, C = string> = {
  c: C
  same: SeveralDefault<A, B>[]
  other: SeveralDefault<B[], A, C> | null
}

/** A name that the runtime exports too. */
// @derive Traversable as ReadonlyArray
export type Renamed<A> = { a: ReadonlyArray<A> }

/** A type may have the name of one that the generated code imports from the runtime. */
// @derive Traversable
export type Kind<A> = { kind: A }

// Record parameters ---------------------------------------------------------------------------------------------------

/** `P` is constrained to an object type, so the derivation is over its properties. */
// @derive Covariant, Foldable
// @allow-unlawful
export type Indexed<A, P extends { X: object; 'a-b': object }> = { a: A; x: Map<string, P['X']>; y: P['a-b'] | null }
