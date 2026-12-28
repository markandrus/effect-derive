Types
=====

Which type declarations the tool can derive for, which it rejects and with
what message, and how the derived code treats JavaScript values at runtime.
For what each class generates, see [classes.md](classes.md); for the terms,
the [README](../README.md#terms).

What it understands
-------------------

Below, `A` is the type parameter that a class is derived over. Each field
may be:

| Field                                   | Example                                   |
|:--------------------------------------- |:----------------------------------------- |
| `A`, or anything without it             | `A`, `string`                             |
| a nested object                         | `{ deep: { deeper: A } }`                 |
| a tuple, with or without a rest element | `[A, A]`, `readonly [A, ...A[]]`          |
| nullable or optional                    | `Tree<A> \| null`, `values?: A[]`         |
| a tagged union                          | `{ kind: 'one'; value: A } \| { kind: 'none' }` |
| a union told apart by which property has a value | `{ data: A; error?: never } \| { error: string; data?: never }` |
| a union without a tag                   | `string \| A[] \| { value: A }`           |
| an intersection of object types         | `Meta & { value: A }`                     |
| an array                                | `A[]`, `ReadonlyArray<A>`                 |
| a record                                | `Record<string, A>`, `{ [key: string]: A }` |
| a Map, over its values                  | `Map<string, A>`, `ReadonlyMap<K, A>`     |
| a Set (Foldable only)                   | `Set<A>`, `ReadonlySet<A>`                |
| a Promise (Covariant only)              | `Promise<A>`                              |
| Effect's Option                         | `Option<A>`                               |
| another of your generic types           | `Tree<NonEmptyList<A>>`                   |
| a function without parameters           | `() => Stream<A>`                         |
| a function (not Foldable or Traversable) | `(r: R) => A`, `(a: A) => boolean`       |
| `A` itself in a union, with [`@allow-unlawful`](#allow-unlawful) | `A \| null`, `value?: A` |

These compose freely. The declaration itself may be:

- a type alias or an interface, recursive, mutually recursive, or recursive
  at a different type argument (`PerfectTree<[A, A]>`);
- an interface with an `extends` clause. The inherited members are included,
  at the type arguments it extends with (`interface Entity<A> extends
  Versioned<number, A>`). What it extends has to be an interface, or an alias
  of an object type, in your own sources;
- generic in other type parameters, which may have constraints and defaults
  (`Tagged<T extends string, A = unknown>`). Constraints are copied into the
  generated signatures. `A` itself cannot have one: a functor maps to any
  type. The exception is a type parameter that is
  [a record parameter](#record-parameters).

Anything else is an error that names the offending type and its location;
the tool never skips a field it does not understand.
[example/Complex.ts](../example/Complex.ts) has one of nearly everything, and
the other files in [example](../example) are small types with their output
next to them.

### Unions

A union of object types is switched on a tag: a property that every member
has, with values that no two members share. The type of a tag is one of
these, or a union of them (`'nil' | 'none'`), written out or behind an alias:

- a string, number or bigint literal, negative ones included (`'Cons'`, `1`,
  `-1`, `1n`);
- `true` or `false`;
- `null` or `undefined`, which is also what an optional tag
  (`kind?: 'draft'`) is when it is absent;
- a member of an enum, or a whole enum.

Nothing else is a tag: not `string`, a template literal type or a symbol.
The tool prefers `_tag`, `type`, `kind`, `tag`, `case` and `__typename`. A
line `// @discriminator id` above the union type chooses another property to
switch on, when several would do. In a type with several unions it is about
those that have the property; the others are told apart as usual, and it is
an error when none has it.

```ts
// @derive Functor
export type Request<A> = { state: null } | { state: 'loading' } | { state: 'done'; value: A }
```

Without a tag, the members are told apart by which of their properties has
a value. That covers the exclusive-or idiom, where each member declares the
properties of the others as `?: never`, and a property that is `null` in
every member but one:

```ts
// @derive Functor
export type Fetched<A> = { data: A; error?: never } | { error: string; data?: never }

// @derive Functor
export type Result<A> = { error: null; data: A } | { error: string; data: null }
```

```ts
export function mapFetched<A, B>(self: Fetched<A>, f: (a: A) => B): Fetched<B> {
  switch (self.error) {
    case undefined:
      return { ...self, data: f(self.data) }
    default:
      return self
  }
}
```

In a member, a property

- has no value when it is `?: never`, `?: undefined`, `: undefined` or
  `: null`, or a union of the last two;
- has a value when it is required and its type cannot be `null` or
  `undefined`: a primitive, a literal, an array, a tuple, an object type, a
  function or an enum;
- is neither otherwise, as `string | null`, an optional `string` and a type
  the tool cannot see into are, and is then of no use here. Nor is a
  property that some member does not declare.

The properties of a member may be inherited through `extends`, or belong to
the members of an intersection.

One member is found at a time, among those not found yet. The members are
tried in the order written, and the properties of each in the order written,
for the first property that

- has a value in that member and none in the others, tested as
  `self.rows !== undefined`, or
- is `null` or `undefined` in that member and cannot be that in the others,
  tested as `self.error === null`.

The member that is left over needs no test. The values are compared with
`undefined` and `null`, never with `in`, so a property that is there and
`undefined` counts as absent, as it does for TypeScript without
`exactOptionalPropertyTypes`. When one property finds every member, as it
does for two, the code is a `switch` on that property, as above. Otherwise
each test returns:

```ts
// @derive Functor
export type Remote<A> =
  | { rows: ReadonlyArray<A>; total: number; error?: never; pending?: never }
  | { error: string; stale: ReadonlyArray<A>; rows?: never; pending?: never }
  | { pending: true; rows?: never; error?: never }
```

```ts
export function mapRemote<A, B>(self: Remote<A>, f: (a: A) => B): Remote<B> {
  if (self.rows !== undefined) {
    return { ...self, rows: self.rows.map<B>(a => f(a)) }
  }
  if (self.error !== undefined) {
    return { ...self, stale: self.stale.map<B>(a => f(a)) }
  }
  return self
}
```

A property whose type is `A` in its member, as both are in
`{ a: A; b?: never } | { b: A; a?: never }`, is used only when no other
property finds a member, and is then an
[unlawful position](#allow-unlawful): an `A` can be `undefined` too.
[example/Xor.ts](../example/Xor.ts) has these.

Any other union is told apart by what its members are at runtime: `null`,
`undefined`, the primitives by `typeof`, arrays and tuples by
`Array.isArray`. What is left must be one object type, or several that are
told apart as above.

```ts
// @derive Functor
export type Nested<A> = { leaf: A } | Nested<A>[] | null
```

So the order is: `null` and `undefined` as members of the union; then, for
members that are all object types, a tag (the one that `@discriminator`
names, or the first of the preferred names that is one, or the first
property that is one), and without a tag the properties that have a value;
and for other members what they are at runtime, with the object types among
them last, by a tag or by their properties in the same way.

### Functions

A function without parameters is left uncalled by `map`, which returns a new
function. `reduce` and `traverse` call it; `traverse` hands back a function
that returns what it found.

A function with parameters cannot be folded or traversed, and which of the
other classes it allows depends on the positions of `A`: only in results,
and the type is Covariant; only in parameters, Contravariant; in both,
Invariant.
[Contravariant and Invariant](classes.md#contravariant-and-invariant) has
the table, the generated code, and how callbacks and fields of other types
count.

Where `A` is in a parameter, every parameter of that function needs a
plain name and a type, and that one may not be optional.
[example/Functions.ts](../example/Functions.ts) has one of each.

### Intersections

Every member of an intersection must be an object type, an interface or an
alias of one. No property that mentions `A` may be in two members, and at
most one member that mentions `A` may be a reference to another type
(`Meta & Named<A> & { value: A }`); write the others out.

### Map, Set and Promise

A Map is mapped, folded and traversed over its values; keys and their order
stay. A Set can only be folded. It merges equal elements, and a function
that returns a new object each time gives equal elements unequal results, so
mapping a Set with one function and then another can leave fewer elements
than mapping it once with both; no `map` for it obeys the functor laws. Use
an array where you need to map. A Promise can only be mapped, with `then`;
its value is not there to fold.

### A field of another of your types

When a field refers to another of your generic types, the tool derives a
private helper function for that type in the same output file. Nothing needs
registering. When that type lives in another file of the same run and has
its own `@derive` for the class and the type parameter needed, the tool
imports the function that that file's output exports instead. For
`type Entry<A> = { key: string; values: Pair<A>; fallback: Maybe<A> }`, with
Pair a plain type next to it and Maybe derived in `src/Maybe.ts`:

```ts
function mapPair<A, B>(self: Pair<A>, f: (a: A) => B): Pair<B> {
  return { ...self, first: f(self.first), second: f(self.second) }
}

export function mapEntry<A, B>(self: Entry<A>, f: (a: A) => B): Entry<B> {
  return { ...self, values: mapPair<A, B>(self.values, f), fallback: mapMaybe<A, B>(self.fallback, f) }
}
```

A call from one generated function to another names its type arguments; see
[Covariant](classes.md#covariant) for why.

The import happens only when `src/Maybe.ts` is among the files of the same
run, and is of the plain function, never of that file's instances. Files
may refer to each other in a cycle.

For a type the tool cannot see inside, such as a class or a type from a
package, see [`@instance`](classes.md#instance).

### Defaults and `this`

What a type leaves out is filled in before it is analysed. With
`type Pair<X, Y = X> = { x: X; y: Y }`, a field `Pair<A>` is `Pair<A, A>`,
and both of its properties are mapped, folded and traversed. In an
interface, `this` is the interface at its own type parameters, so these two
are the same:

```ts
export interface List<A> { head: A; tail: this | null }
export interface List<A> { head: A; tail: List<A> | null }
```

### Record parameters

A type parameter that is constrained to an object type is a record
parameter: one type parameter that stands for several, its properties. A
derivation over `P` is over all of them at once.

One use is a syntax tree that goes through phases, where what a column name
is, what a table name is, and what is known about an expression change from
one phase to the next. This is the pattern of
[Trees that Grow][trees_that_grow], and the example here. Nothing in the
tool is about syntax trees: `Phase` below is a type like any other.

```ts
export interface Phase { Column: unknown; Table: unknown; Expr: unknown }
export interface Parsed extends Phase { Column: string[]; Table: string[]; Expr: undefined }
export interface Resolved extends Phase { Column: ColumnRef; Table: TableRef; Expr: { type: string } }

// @derive Functor, Foldable, Traversable
export type Expr<P extends Phase> =
  | { typ: 'Ident'; ann: P['Expr']; name: P['Column'] }
  | { typ: 'Call'; ann: P['Expr']; name: string; args: Expr<P>[] }
  | { typ: 'Sub'; ann: P['Expr']; query: Select<P> }

// @derive Functor, Foldable, Traversable
export interface Select<P extends Phase> { exprs: Expr<P>[]; from: P['Table']; where: Expr<P> | null }
```

`P['Column']` is the property Column of `P`, and `P` alone, handed to
another of the types as in `Select<P>`, takes the same functions there. The
functions are those of
[several type parameters at once](classes.md#several-type-parameters-at-once),
with the properties as the names:

```ts
export function mapExpr<P extends Phase, P1 extends Phase>(
  self: Expr<P>,
  f: { [K in keyof P1 & keyof Phase]: (a: P[K]) => P1[K] }
): Expr<P1>

export function reduceExpr<P extends Phase, B>(
  self: Expr<P>,
  b: B,
  f: { [K in keyof Phase]?: (b: B, a: P[K]) => B }
): B

export function traverseExpr<F extends TypeLambda>(F: Applicative<F>): <P extends Phase, P1 extends Phase, R, O, E>(
  self: Expr<P>,
  f: { [K in keyof P1 & keyof Phase]: (a: P[K]) => Kind<F, R, O, E, P1[K]> }
) => Kind<F, R, O, E, Expr<P1>>
```

```ts
const resolved: Expr<Resolved> = mapExpr(parsed, {
  Column: name => scope.column(name),
  Table: name => scope.table(name),
  Expr: () => ({ type: 'unknown' })
})

const tables = reduceExpr(parsed, [] as string[][], { Table: (names, name) => [...names, name] })
```

The whole tree is walked once. No type arguments are needed: `P` comes
from the value and `P1` from what the functions return, which is why the
type of `f` is written over `keyof P1`. The result is `Expr` at an object
type of those return types, which is assignable to `Expr<Resolved>` when
they fit. This is tested on TypeScript 5.6 and 7. Two things to know:

- The start value of `reduce` decides `B`, as it always does, so an empty
  array needs its type: `[] as string[][]`.
- A value that TypeScript has narrowed to an anonymous member of a union,
  as it does for `const e: Expr<Parsed> = { typ: 'Ident', ... }`, no longer
  says what `P` is. Give the type arguments, `mapExpr<Parsed, Resolved>(e, ...)`,
  or pass a value that has not been narrowed, such as a parameter.

To change one property and leave the others, write the record of
identities once and spread it:

```ts
const same = <P extends Phase>(): { [K in keyof Phase]: (a: P[K]) => P[K] } => ({
  Column: a => a,
  Table: a => a,
  Expr: a => a
})

const counted = mapExpr(parsed, { ...same<Parsed>(), Expr: () => 1 })
```

The same record serves every function that takes one for the extension
fields: those of a base functor, `mapExprFOverP` and `bimapExprF`, too.

The rules:

- The constraint is an interface or an object type of your own, exported, or
  an object type written in place. Every one of its properties is an
  property, including those it inherits.
- `P` may be used as `P['Name']`, with the name written out, and as the type
  argument of another of your types whose parameter is constrained to an
  object type with the same properties. Anything else is an error:
  `P` as a type of its own, `keyof P`, `Array<P>`, `Expr<{ Column: ... }>`.
- The type may have other type parameters, before or after.
- An optional property, `over?: P['Window']`, is an
  [unlawful position](#allow-unlawful) like any other, and is accepted with
  the same directive.
- The types of the tree may be in several files of one run. Each file's
  output calls the functions that the others export.
- There are no instances, as for several type parameters. BaseFunctor can
  be derived for such a type, and treats `P` as an ordinary type parameter.
- `reduceRightLazyExpr` is derived with Foldable too, and takes a function
  for any of the properties, as `reduceExpr` does.

The base functors of a
[family of types](recursion-schemes.md#families-of-types) are derived over
a record in the same way: theirs has a property for each sort, its carrier.

[example/Phase.ts](../example/Phase.ts) is a small tree of this kind.

@allow-unlawful
---------------

```ts
// @derive Functor
// @allow-unlawful
export type Field<A> = { label: string; value: A | undefined; initial?: A; draft: A | string }
```

Without the directive, each of the last three fields is an error:

```
effect-derive: "A | undefined" is not a lawful functor position: when A is itself undefined, or f returns undefined, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function. Wrap A in an object (for example Option), or accept this with a line "// @allow-unlawful" above Field (--allow-unlawful does so for every type of a run)
    at src/Field.ts:4:10
```

At runtime nothing tells an `A` from the `undefined` or the string next to
it. The `map` you get with the directive leaves `undefined` and strings as
they are, and applies `f` to anything else:

```ts
value: (self.value === undefined ? undefined : f(self.value)),
draft: (typeof self.draft === "string" ? (self.draft as B | string) : f(self.draft))
```

That breaks the composition law exactly when `f` returns one of the values
that share the position:

```ts
const age: Field<number> = { label: 'age', value: 200, draft: 200 }
const check = (n: number): number | undefined => (n < 150 ? n : undefined)
const orZero = (n: number | undefined): number => n ?? 0

mapField(mapField(age, check), orZero).value // undefined: the second map takes it for a value not filled in
mapField(age, n => orZero(check(n))).value // 0
```

### When it is safe

The directive is safe when `A` is never instantiated at, and your functions
never return, `null`, `undefined`, or whichever primitives and arrays stand
next to it. Otherwise wrap `A` in an object: `value: Option<A>`.

The directive covers `A` next to `null` and `undefined`, as an optional
property, and next to primitives and arrays. It also covers `A` as the one
property that [tells a member of a union](#unions) from the others,
`{ a: A; b?: never } | { b: A; a?: never }`: a value whose `a` is `undefined`
is taken for the second member. The generated code then casts `self` to each
member, because TypeScript does not narrow a union by a property whose type
is a type parameter. The directive does not cover `A` next to an object
type (`A | { x: number }`), which has no test of its own.
Positions where something else is nullable, such as `Tree<A> | null` and
`values?: A[]`, are lawful and need no directive.

The directive is about the declaration it is above: it accepts the
positions that are written in that type alias or interface, and what an
interface inherits. Above an interface that others extend, it accepts the
properties declared there wherever they are inherited, so a field such as
`alias?: P['Binder']` on a base interface needs it once, not on every
interface that extends it. A type that is only referred to needs its own.
The error points at the property, in the file that declares it, and says
which type the line goes above. Above a type with a base functor, or a
family, it also holds for all of the base functor.

`--allow-unlawful` on the command line does the same for every type of a
run. [example/Field.ts](../example/Field.ts) is the type above, and
[test/example/properties.test.ts](../test/example/properties.test.ts) has
the failures as tests.

### Recursive types with an optional child

For a type such as

```ts
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive
export type Expr<A> =
  | { type: 'Lit'; ann: A; value: number }
  | { type: 'If'; ann: A; test: Expr<A>; then: Expr<A>; else?: Expr<A> }
```

the first line derives without complaint: an `Expr<A>` is never `undefined`,
so `else?: Expr<A>` is a lawful position. The base functor of the second
line needs the directive: in `ExprF<A, X>` the child is `else?: X`, and `X`
can be anything. In a fold, `X` is the result type, so a `cataExpr` to
`number` is fine, while one whose algebra can return `undefined` will see a
missing `else` where a child returned it.

When a type cannot be derived
-----------------------------

For each type, the tool stops at the first field it cannot handle and says
why, with the file, line and column. It goes on to the other types and
files, reports every error it found, writes nothing, and exits with status 1.
The ones you are most likely to meet:

**A type parameter in a position where the class cannot have it.**

```ts
// @derive Functor
export type Predicate<A> = { test: (a: A) => boolean }
```

```
effect-derive: Field "test": A occurs in a contravariant position (a function parameter, or a type that consumes it), so Predicate has no Covariant instance over it; derive Contravariant instead
    at src/Predicate.ts:2:40
```

A function `A => B` cannot turn a test on `A` into a test on `B`; that takes
a function the other way, which is what `contramap` is given. The message
names the class that the type does have. Foldable and Traversable have no
such alternative: a type with `A` in a function that takes parameters is
neither.

**Union members that cannot be told apart.**

```ts
// @derive Functor
export type Shape<A> = { radius: A } | { width: A; height: A }
```

```
effect-derive: In Shape: Cannot tell the members of this union apart at runtime: they share no literal-typed property with distinct values, and no property that has a value in one of them and is null, undefined or never in the others
    at src/Shape.ts:2:24
```

Give each member a tag, such as `kind: 'circle'` and `kind: 'rectangle'`.
The message names the type and, for a union inside it, the field:
`In Drawing, field "layers.shape": ...`.

**A child in a union next to another child, or next to an object type.**
In a base functor a child is its carrier, which can be any type, so two
sorts of a family in one position, or the type itself next to an object
type, cannot be told apart, whatever tag the trees have:

```ts
export interface DataType<P extends Phase> { typ: 'DataType'; name: string; arguments?: (DataType<P> | Expr<P>)[] }
```

```
effect-derive: In the family Sql, in DataType, field "arguments": This position holds one of several sorts, DataType<P> or Expr<P>. In a fold each sort is replaced by its carrier, and the carriers can be any types (all of them could be numbers), so nothing at runtime tells them apart. Wrap each sort in an object with a tag of its own, for example:
    | { typ: 'DataType'; dataType: DataType<P> }
    | { typ: 'Expr'; expr: Expr<P> }
    at src/Sql.ts:4:77
```

Only the base functor is refused: `// @derive Functor` on such a type is
accepted, since its `map` sees the trees and their tag.

**A type with no instance.** The error has the `@instance` line to add:

```
effect-derive: No Covariant instance is known for WeakSet. Supply one with:
    // @instance Covariant WeakSet from "<module>#<export>"
    at src/Weak.ts:2:30
```

**A type parameter in a union with nothing to tell it by.** See
[`@allow-unlawful`](#allow-unlawful).

An error about a base functor is in terms of the type as you wrote it
(`In the base functor of Expr, field "else": ...`), and points at the field.

### What is not understood

These are limits of the tool:

- A type parameter in two type arguments of one type is understood when the
  type is one of your own (`Pair<A, A>`), and rejected when it is not
  (`Map<A, A>`). A derivation over
  [several type parameters](classes.md#several-type-parameters-at-once)
  accepts two of them in two type arguments, and can fold or traverse such a
  field only when the type is one of your own.
- A record parameter can be handed on whole only to a type of your own, and not in the
  parameter of a function.
- Mapped types, conditional types, the utility types built from them
  (`Partial`, `Pick`), optional tuple elements, template literal
  discriminators and unions inside intersections are not understood where
  they mention the type parameter.
- An interface that is declared more than once, a type declared inside a
  namespace, and an interface with an `extends` clause used as a member of
  an intersection are rejected.
- There is no Applicative or Monad to derive; see
  [ideas.md](ideas.md#deriving-applicative-and-monad) for why, and for the
  cases where one could be.

At runtime
----------

These follow from what JavaScript values are, and hold for code you would
write by hand as well.

- **Call-stack depth.** The derived functions and the recursion schemes
  recurse, so a structure that is deep enough overflows the stack with a
  RangeError. Width does not matter, only depth, and a level costs one call
  where the child is a field, two where it is in an array (the callback of
  `Array.map`), and three where its variant is an interface with a helper
  function of its own. On one machine (Node 23.6, default stack), `map`,
  `reduce`, `traverse` and `cata` overflowed at about 9,000, 9,000, 6,000
  and 3,000 elements of a List; at about 6,000, 5,500, 5,000 and 2,400
  levels of an Expr nested through a field; at about 2,100, 4,000, 1,650 and
  1,650 through an array field; and at about 1,650, 3,200, 1,250 and 1,650
  in [example/Phase.ts](../example/Phase.ts), a call inside the arguments of
  a call. `JSON.stringify` failed at about 3,300 levels through a field and
  1,700 through an array. An array of 100,000 children is no deeper than one
  child, and `node --stack-size=...` raises all of these. There is no
  stack-safe mode: [ideas.md](ideas.md#stack-safety) records what was tried. The functions
  built on `reduceRightLazy`, such as `find` and `toIterable`, do not grow the
  stack; see [Foldable](classes.md#foldable).
- **Spreads.** An object is rebuilt with a spread,
  `{ ...self, head: f(self.head) }`, which keeps the fields a derivation is
  not about without listing them.
- **Prototypes and class instances.** Because of the spread, the result is
  always a plain object. An instance of a class passed where an object type
  is expected comes back with its own data mapped and its methods gone.
  Classes are opaque to the tool; give one its own instances with
  [`@instance`](classes.md#instance).
- **Getters** are read once and their value copied, like any property.
- **`this`.** A mapped function field calls the original as a method of the
  object that was mapped, except in a union or an optional property, where
  it is called on its own. Use functions that close over what they need.
- **Arguments.** A mapped function passes on the parameters that its type
  declares, and no others.
- **Identity.** A variant that contains an `A` is always a new object:
  `map(x, a => a)` is equal to `x`, not identical to it. A value that occurs
  twice in a structure is mapped twice, into two results.
- **Cycles.** A value that contains itself is walked forever, or until the
  stack overflows.
- **Dense arrays.** On an array with holes, `map` keeps the hole without
  calling `f`, while `reduce` and `traverse` see `undefined` there.
- **Functions without parameters are not memoised**: `reduce` and `traverse`
  call one each time they run, and `map` wraps it without remembering its
  result.

At compile time
---------------

The generated files are compiled in the tests with TypeScript 7.1, and one
project with 5.6 (`test/pack.slow.ts`). TypeScript 5.9 and 6.0 are not part
of the tests. Measured by hand in December 2026, on 5.9.3 and 6.0.3, they
stop at a depth that 7.1.2 does not, with TS2321, "Excessive stack depth
comparing types", in two cases:

- **A large family.** `cataX`, `anaX` and the Recursive and Corecursive of
  a family compare each sort with its base functor at the family. For a
  family of 153 types that refer to one another, 5 of them sorts, that gave
  24 errors in the generated file (17 of them TS2321, and the rest what
  follows from those), and none on 7.1.2. The base functors, their `map`,
  `reduce` and `traverse`, and the instances of the family were not
  affected. In your own code, give the runtime's `cata`, `zip` and `zygo`
  algebras that are declared as `Algebras<...>` of
  `typeclass/RecursiveFamily`, or written in the call: that compiled on all
  three. Algebras annotated with the generated layer types (`FamK0F<...>`)
  did not go into `zip` or `zygo` on 5.9.3 and 6.0.3, and the result of
  `zip` went into the runtime's `cata` but not into the generated `cataX`.
  With such algebras, write the pair in the algebra of each sort:
  `[a.K0(mapFamK0F<P, Both, A>(layer, first)), b.K0(mapFamK0F<P, Both, B>(layer, second))]`,
  with the type arguments.
- **A long chain, where a call infers from a generated function.** With
  union types of two type parameters that refer to one another, handing a
  generated function to a generic parameter, as in
  `make<T0TypeLambda>(mapT0)` with `make` of `typeclass/Covariant`, was an
  error from 24 types on, and not with 23. Calling the function,
  `mapT0(value, f)`, was not, and neither is anything in the generated
  file, which writes its type arguments out. Use the instance that the
  file exports instead of making one.

[trees_that_grow]: https://www.microsoft.com/en-us/research/publication/trees-that-grow/
