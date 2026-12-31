// Type parameters: the forms that they can take, and how a directive chooses the ones to derive over.

// Constraints ---------------------------------------------------------------------------------------------------------

export type HasKey<K> = { key: K }

/**
 * A type parameter that is not derived over can have a constraint. Here the constraint of `T` mentions another type
 * parameter, `K`.
 */
// @derive Traversable
export type Constrained<K extends string | number, T extends HasKey<K>, A> = { owner: T; byKey: Record<K, A> }

// Defaults ------------------------------------------------------------------------------------------------------------

export type Three<X, Y = X[], Z = { y: Y }> = { x: X; y: Y; z: Z }

export type Fns<X, Y = X> = { x: (x: X) => void; y: Y }

/**
 * `Three<A>` leaves out two type arguments. Their defaults mention the first type argument, so `A` also occurs in
 * `y` and `z`.
 */
// @derive Foldable
export type Defaults<A> = { three: Three<A> }

/**
 * `Fns<A>` leaves `Y` to its default, which is `X`. `A` is therefore consumed in `x` and produced in `y`, so
 * `DefaultFns` is Invariant.
 */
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

/**
 * An interface that extends two interfaces. One of them, `Between`, extends a third interface and passes it
 * different type arguments.
 */
// @derive Foldable
export interface Inheriting<A> extends Between<A[]>, Named {
  own: A
}

/** In an interface, the type `this` stands for the interface with its own type parameters: here, `Self<A>`. */
// @derive Traversable
export interface Self<A> {
  head: A
  tail: this | null
}

/**
 * An interface with a method, which is not a property, and with a type predicate `this is string`, in which `this`
 * refers to a value and not to the type.
 */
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

/**
 * Derived over two of the three type parameters at once. The generated functions take an object with a function for
 * each of the two: `{ A: f, B: g }`.
 */
// @derive Traversable over A, B
export type Several<A, B, C> = { a: A; b: B[]; c: C; again: Several<A, B, C> | null; swapped: Swapped<B, A> }

/**
 * `SeveralDefault` refers to itself with a type argument left out (`SeveralDefault<A, B>`) and with different type
 * arguments (`SeveralDefault<B[], A, C>`).
 */
// @derive Covariant over A, B
export type SeveralDefault<A, B, C = string> = {
  c: C
  same: SeveralDefault<A, B>[]
  other: SeveralDefault<B[], A, C> | null
}

/**
 * The derivation is named `ReadonlyArray`. The generated file then exports names that the runtime also exports, such
 * as `ReadonlyArrayTypeLambda` and `traverseReadonlyArray`.
 */
// @derive Traversable as ReadonlyArray
export type Renamed<A> = { a: ReadonlyArray<A> }

/** The type is named `Kind`, which is also the name of a type that generated code imports from the runtime. */
// @derive Traversable
export type Kind<A> = { kind: A }

/**
 * The type is named `F`, which is the name that `traverse` would give to its own type parameter for the applicative.
 * That type parameter is named `F1` here.
 */
// @derive Traversable
export type F<A> = { a: A }

// Record parameters ---------------------------------------------------------------------------------------------------

/**
 * The type parameter `P` is constrained to an object type, which makes it a record parameter. The derivation is over
 * its properties, `P['X']` and `P['a-b']`.
 */
// @derive Covariant, Foldable
// @allow-unlawful
export type Indexed<A, P extends { X: object; 'a-b': object }> = { a: A; x: Map<string, P['X']>; y: P['a-b'] | null }
