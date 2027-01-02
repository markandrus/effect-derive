// Each type or field in this file covers one shape of data that the generator handles in its own way.

import type { Effect, Option } from 'effect'
import type { Option as LocalOption } from './reexport.ts'

export type Box<T> = { value: T }

export type Meta = { id: number }

/** `Hidden` is not exported, so the generated file cannot refer to it by name. */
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

/**
 * The member `fork` has an optional property that `map` rebuilds. `map` copies such a member with one spread and
 * assigns the new values to the copy, in the order of the properties:
 *
 *     const out1 = { ...(self as Omit<typeof self, "left-hand" | "value" | "rest">) } as Mutable<Extract<Sparse<B>, { kind: "fork" }>>
 *     if (self["left-hand"] !== undefined) out1["left-hand"] = mapSparse<A, B>(self["left-hand"], f)
 *     out1.value = f(self.value)
 *
 * The member `leaf` has no optional property, and is rebuilt as one object literal. `readonly` properties are assigned
 * too: the copy is not yet known to any other code.
 */
// @derive Covariant, Foldable
export type Sparse<A> =
  | { kind: 'leaf'; value: A }
  | {
      readonly kind: 'fork'
      readonly 'left-hand'?: Sparse<A>
      readonly value: A
      note: string
      readonly rest: Sparse<A>[]
    }

/**
 * A struct with an optional property is written as statements wherever it stands. Each property of this type has
 * such a struct in another place:
 *
 * - `maybe`: a branch of a conditional expression, which becomes an `if` statement.
 * - `rows`: the result of a callback, which gets a block with the statements.
 * - `pair`: an element of a tuple, where the statements are in a function that is called on the spot.
 * - `both`: an intersection with another type, whose new value is spread into the copy before the assignments. Its
 *   optional property holds two values, which `traverse` combines before it tests for the property.
 */
// @derive Covariant, Traversable
export type Nested<A> = {
  maybe: { o?: A[]; a: A } | null
  rows: ({ o?: A[]; a: A } | null)[]
  pair: [A, { o?: A[]; a: A }]
  both: Box<A> & { o?: [A, A] }
}

/**
 * The element type of `hidden` mentions `Hidden`, which the generated file cannot name. The generated code does not
 * need the name. It calls the array's `map` without a type argument, and the compiler infers the element type. The
 * copy of an element is cast to a type that is written as a path from the result type:
 *
 *     self.hidden.map(x1 => {
 *       const out2 = { ...(x1 as Omit<typeof x1, "v" | "o">) } as Mutable<Unnameable<B>["hidden"][number]>
 */
// @derive Covariant
export type Unnameable<A> = { hidden: { v: A; o?: A[]; h: Hidden }[] }

/**
 * The generated code writes the property `__proto__` as a computed key: `{ ...self, ["__proto__"]: v1, b: v2 }`.
 * Written as a plain key, it would set the prototype of the new object and not add a property.
 */
// @derive Traversable
export type Proto<A> = { __proto__: A; b: A }

/**
 * The struct has an optional property, so its properties are assigned to a copy. An assignment to `__proto__` would
 * set the prototype of the copy, so the generated code defines that property:
 *
 *     Object.defineProperty(out1, "__proto__", { value: v1 satisfies ..., writable: true, ... })
 */
// @derive Traversable
export type ProtoAssigned<A> = { __proto__: A; b?: A[] }

export const self = { n: 1 }

/**
 * The type of an item has a type query on the value `self`. Every generated function has a parameter named `self`, so
 * the generated file imports the value as `self_`, and writes the type with that name: `{ a: B; meta: typeof self_ }`.
 */
// @derive Traversable
export type Queried<A> = { items: { a: A; meta: typeof self }[] }

/** The whole type is a tuple, with a rest element in the middle. */
// @derive Foldable
export type Middle<A> = [first: A, ...middle: A[], last: string]

/**
 * The last element is read with an expression that TypeScript does not narrow: `self[self.length - 1] as ...`. The
 * generated code gives the element a name before it tests it for `null`.
 */
// @derive Traversable
export type Trailing<A> = [...labels: string[], last: { a: A } | null]

/**
 * The type is its own type parameter. Its `traverse` calls no function of the applicative, so the generated function
 * declares the parameter as `_F`.
 */
// @derive Traversable
export type Bare<T> = T

// Unions with a tag ---------------------------------------------------------------------------------------------------

type Empty = 'nil' | 'none'

/** Each member of the union has several values for its tag. The values of the first are behind the alias `Empty`. */
// @derive Covariant
export type ManyValued<A> = { type: Empty } | { type: 'one' | 'some'; value: A }

const empties = ['nil', 'none'] as const
const full = { one: 1, some: 2 }

/** The values of the tags are not written in the type: they are the elements of an array and the keys of an object. */
// @derive Covariant
export type Looked<A> = { type: (typeof empties)[number] } | { type: keyof typeof full; value: A }

/** Each member of the union is an intersection of object types. The tag is in the second part of each. */
// @derive Covariant
export type Intersected<A> = ({ id: number } & { type: 'a'; a: A }) | ({ id: number } & { type: 'b' })

export type End = { typ: 'End' }

/**
 * `tail` is a union of `Ended<A>`, which is a union itself, and `End`. The tag `typ` that tells the members of
 * `Ended` apart also tells them apart from `End`.
 */
// @derive Covariant
export type Ended<A> = { typ: 'Nil' } | { typ: 'Cons'; head: A; tail: Ended<A> | End }

/**
 * Two unions with a tag, each the type of a field. `reduce` writes a test for every member that holds an `A`.
 *
 * Every member of `all` holds an `A`. After the two tests, the generated code checks that no member is left:
 * `self.all satisfies never`. The check is for the compiler, and fails when the union gets a member that the
 * generated file does not know.
 *
 * In `byError`, the member whose `error` is a string has no value of the tag to test. It is folded when `error` is
 * not `undefined`, which is the tag of the member that holds no `A`.
 */
// @derive Foldable
export type TagInField<A> = {
  all: { kind: 'one'; value: A } | { kind: 'many'; values: A[] }
  byError: { error: string; data: A } | { error: undefined; data: null } | { error: null; data: A[] }
}

// Unions without a tag ------------------------------------------------------------------------------------------------

/** The union has no tag. `error` is absent in the first member and a string in the second. */
// @derive Traversable
export type Fetched<A> = { data: A; error?: undefined } | { error: string; data?: undefined }

/**
 * Three members without a tag. `error` is a string, `undefined` or `null`, so the generated code tells the members
 * apart with one `switch` on `self.error`.
 */
// @derive Covariant
export type ByNull<A> = { error: string; data: null } | { error: undefined; data: A } | { error: null; data: A[] }

// @derive Covariant
export type ByAbsence<A> = { error: null; data: A[] } | { error?: string; data: null }

/** Three members that no single property tells apart. The generated code tests a different property for each. */
// @derive Foldable
export type Xor<A> = {
  r: { a: A[]; b?: never; c?: never } | { b: string; a?: never; c?: never } | { c: A[]; a?: never; b?: never }
}

/**
 * The last member holds no `A`, and both members before it do. The generated code needs the tests of both.
 */
// @derive Covariant
export type XorKept<A> = {
  r: { a: A[]; b?: never; c?: never } | { c: A[]; a?: never; b?: never } | { b: string; a?: never; c?: never }
}

// @derive Foldable
export type XorOnce<A> =
  { a: A[]; b?: never; c?: never } | { b: string; a?: never; c?: never } | { c: number; a?: never; b?: never }

/**
 * The generated code is the same text for all three members, and each member still has its own test. TypeScript checks
 * the code of a member against that member alone. For the union of the three, `Omit<typeof self, "o">` would have
 * neither `b` nor `c`, and the result would not be an `XorSame<B>`.
 */
// @derive Covariant
export type XorSame<A> =
  | { o?: { a: A }; b?: never; c?: never }
  | { o?: { a: A }; b: string; c?: never }
  | { o?: { a: A }; c: number; b?: never }

interface Base {
  id: string
  error?: never
}

export interface Ok<T> extends Base {
  value: T
}

export type Err = { id: string } & { error: Error; value?: never }

/** The members are an interface that extends another interface, and an intersection of object types. */
// @derive Covariant
export type Inherited<A> = Ok<A[]> | Err

// Unions told apart by what their members are at runtime --------------------------------------------------------------

export type Scalar = string | number | null

/** The members of the union are references to type aliases and to named types. */
// @derive Covariant
export type Aliased<A> = Scalar | Box<A> | ReadonlyArray<A>

// @derive Covariant
export type Literals<A> = 'none' | 1 | true | { fixed: string } | A[]

// @derive Covariant
export type Mixed<A> = string | { type: 'a'; a: A } | { type: 'b' } | null

// Positions that are not lawful ---------------------------------------------------------------------------------------

/** `A` is in a union with values that cannot be told apart from an `A` at runtime. */
// @derive Traversable
// @allow-unlawful
export type Unlawful<A> = { value: A | undefined; initial?: A; draft: A | string }

/** In the first two members, the only property that tells the member apart holds an `A`. */
// @derive Traversable
// @allow-unlawful
export type UnlawfulXor<A> =
  { a: A; b?: never; c?: never } | { b: A; a?: never; c?: never } | { c: A[]; a?: never; b?: never }

/**
 * The two members are told apart by `x1`, which holds an `A` in the first member. TypeScript does not narrow a union
 * by such a property, so the generated code casts the value to the type of the member:
 * `self.v as { x1: A; b?: never }`. The type derives all three classes, so that every printer writes the cast.
 *
 * The property is named `x1`, which is also the name of the first local variable in a generated function. The
 * generated code always reads the property from an object, as in `x2 => ({ ...x2, x1: f(x2.x1) })`, so the two do
 * not clash.
 */
// @allow-unlawful
// @derive Covariant, Foldable, Traversable
export type UnlawfulNames<A> = { v: { x1: A; b?: never } | { b: A; x1?: never } }

/**
 * The second member holds no `A`. TypeScript narrows the value to neither member, so the generated code casts the
 * value that it keeps as well: `self.v as { x1?: never }`.
 */
// @allow-unlawful
// @derive Covariant
export type UnlawfulKept<A> = { v: { x1: A } | { x1?: never } }

/**
 * The union is the whole type, and its second member holds no `A`. `reduce` reads nothing from that member, so it
 * does not cast the value there.
 */
// @allow-unlawful
// @derive Foldable
export type UnlawfulEmpty<A> = { x1: A } | { x1?: never }

// References ----------------------------------------------------------------------------------------------------------

/**
 * `Nonregular` refers to itself with a different type argument (`Nonregular<[A, A]>`), and inside another type of
 * this file (`Box<Nonregular<A>>`).
 */
// @derive Traversable
export type Nonregular<A> = { slot: Box<Nonregular<A>> | null; next: Nonregular<[A, A]> | null; value: A }

/** `Knot` refers to itself in each kind of position: in a tuple, in an array and through an intersection. */
// @derive Covariant, Foldable
export type Knot<A> = {
  tuple: [Knot<A> | null, A, ...Knot<A>[]]
  sparse: ReadonlyArray<Knot<A> | null>
  intersection: Tied<A> & { extra: A }
}

/** `Knot` refers to `Tied`, and `Tied` refers back to `Knot`. */
export type Tied<A> = { tie: A; back: Knot<A> | null }

// Types of the `effect` package ---------------------------------------------------------------------------------------

/**
 * Effect's `Option` is built in. The generated code calls the functions of Effect for it, and needs no directive:
 *
 *     Option.map(self.one, f)
 *     if (Option.isSome(self.one)) b = f(b, self.one.value)
 *
 * The `Option` in `last` is read with an expression that TypeScript does not narrow, so the generated code gives it a
 * name before it tests it.
 */
// @derive Covariant, Foldable, Traversable
export type Maybe<A> = { one: Option.Option<A>; many: Option.Option<A[]>; last: [...string[], Option.Option<A>] }

/**
 * A built-in type is recognised by the package that declares it, and not by the module that the source imports it
 * from. This `Option` is imported from a local module that re-exports Effect's, under another name, and the generated
 * code still calls Effect's functions for it.
 */
// @derive Functor, Foldable, Traversable
export type Reexported<A> = { one: LocalOption.Option<A> }

/** Effect's `Effect` is built in too. It is Covariant only, over the value that it succeeds with: `Effect.map`. */
// @derive Covariant
export type Deferred<A> = { run: Effect.Effect<A, Error>; all: Effect.Effect<A[]> }
