effect-derive
=============

Derive type class instances for your TypeScript data types, in the style of
Haskell's `deriving (Functor, Foldable, Traversable)`. You annotate a type;
the tool writes ordinary, readable TypeScript next to it.

| Derives                        | Haskell equivalent                       |
|:------------------------------ |:---------------------------------------- |
| Covariant                      | [Functor][h_functor]                     |
| Foldable                       | [Foldable][h_foldable]                   |
| Traversable                    | [Traversable][h_traversable]             |
| BaseFunctor                    | [`makeBaseFunctor`][recursion_schemes]   |
| Recursive, Corecursive         | [recursion-schemes][recursion_schemes]   |

It builds on [Effect][effect]'s [higher-kinded type encoding][hkt] and works
with Effect 3 and Effect 4. The type classes themselves ship with this
package, because Effect 4 no longer has `@effect/typeclass`.

Usage
-----

Install the package; the generated code imports its type classes from it.

```sh
npm install @markandrus/effect-derive effect
```

Put a `// @derive` comment directly above a type:

```ts
// src/List.ts

// @derive Covariant, Foldable, Traversable
export type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }
```

Run the tool over your sources:

```sh
npx effect-derive src/*.ts
```

It writes `src/List.derived.ts` beside `src/List.ts`. That file exports
ListTypeLambda and an object, ListInstances, holding the instances:

```ts
import { ListInstances } from './List.derived.ts'
import type { List } from './List.ts'

const xs: List<number> = { type: 'Cons', head: 1, tail: { type: 'Nil' } }
ListInstances.Covariant.map(xs, n => n + 1)
ListInstances.Foldable.reduce(xs, 0, (sum, n) => sum + n)
```

Part of the generated code:

```ts
export interface ListTypeLambda extends TypeLambda {
  readonly type: List<this["Target"]>
}

function mapList<A, B>(self: List<A>, f: (a: A) => B): List<B> {
  switch (self.type) {
    case "Nil":
      return self
    case "Cons":
      return { ...self, head: f(self.head), tail: mapList(self.tail, f) }
  }
}

export const ListInstances = {
  Covariant: makeCovariant<ListTypeLambda>(mapList),
  Foldable: makeFoldable<ListTypeLambda>(reduceList),
  Traversable: makeTraversable<ListTypeLambda>(traverseList)
}
```

The output is plain code that the TypeScript compiler checks like any other.
Commit it, and run the tool with `--check` in CI to catch a stale file. Give
the tool the same files every time: what it writes for one file can depend on
the others (see [A field of another of your types](#a-field-of-another-of-your-types)).

Directives
----------

A directive is a `//` comment line directly above a type alias or an
interface, with no blank line in between. Several may be stacked. A JSDoc
block may sit among them; it is not read.

### @derive

```ts
// @derive Covariant, Foldable, Traversable
// @derive Covariant over E as EitherLeft
// @derive BaseFunctor, Recursive, Corecursive
```

The syntax is `// @derive <Class>, ... [over <Param>] [as <Name>]`. The
classes are Covariant, Foldable, Traversable and TypeLambda (the TypeLambda
alone; the other three declare it too), and BaseFunctor, Recursive and
Corecursive, which are described under [Recursion schemes](#recursion-schemes).
`over` chooses the type parameter to derive over, the "hole"; `as` names the
exports. Both are explained next.

### Which type parameter, and what the exports are called

A `@derive` without `over` is about the last type parameter, or the first
with `--default-hole first`. Haskell derives over the last parameter, and
Effect's `Kind` puts the mapped parameter last as well. Effect's own data
types put it first (`Effect<A, E, R>`), because TypeScript only allows
defaults on trailing parameters. Use whichever your types follow.

The first hole you derive for a type takes the type's name: List gives
ListInstances and ListTypeLambda, whichever parameter that hole is. A second
hole for the same type must be named with `as`:

```ts
// @derive Covariant, Foldable, Traversable
// @derive Covariant, Foldable, Traversable over A as TheseLeft
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

This exports TheseInstances and TheseTypeLambda (over `B`), and
TheseLeftInstances and TheseLeftTypeLambda (over `A`). `as` may also rename
the first hole. Without it, the second line is an error that suggests a name:

```
effect-derive: Either already has instances over A; name the ones over E with "as", for example:
    // @derive Covariant over E as EitherOverE
    at /app/src/Either.ts:3
```

### @instance

For a type the tool cannot see inside, such as a class or a type from a
package, point it at an instance you have written:

```ts
// @derive Covariant, Foldable
// @instance Covariant Box from "./Box.ts#BoxCovariant"
// @instance Foldable Box from "./Box.ts#BoxFoldable"
export type Crate<A> = { boxes: ReadonlyArray<Box<A>>; spare: Box<A> | null }
```

The syntax is `// @instance <Class> <Type> [over <Param>] from "<module>#<export>"`,
one class per line. A relative module is resolved from the annotated file. The
export may be a dotted path into an exported object, such as
`"./List.derived.ts#ListInstances.Covariant"`. It must have the named class's
method (`map`, `reduce` or `traverse`). Without `over` it is about the type's
last parameter, or the first with `--default-hole first`. An `@instance`
directive applies to every derivation in its file, and takes precedence over
everything else the tool would use for that type.
[example/Box.ts](example/Box.ts) has the instances written out.

### @discriminator

A union of object types needs a property to switch on. The tool picks one
whose literal values differ in every case, preferring `_tag`, `type`, `kind`,
`tag`, `case` and `__typename`. Override it with `@discriminator`:

```ts
// @derive Covariant
// @discriminator id
export type Foo<A> = { type: 'Bar'; id: 1; value: A } | { type: 'Baz'; id: 2; value: A }
```

What it understands
-------------------

Given the hole, each field may be:

| Field                                   | Example                                   |
|:--------------------------------------- |:----------------------------------------- |
| the hole, or anything without it        | `A`, `string`                             |
| a nested object                         | `{ deep: { deeper: A } }`                 |
| a tuple, with or without a rest element | `[A, A]`, `readonly [A, ...A[]]`, `[string, ...A[], A]` |
| nullable or optional                    | `Tree<A> \| null`, `values?: A[]`         |
| the hole itself in a union, with `--lax` | `A \| null`, `value?: A`, `A \| string`   |
| a tagged union                          | `{ kind: 'one'; value: A } \| { kind: 'none' }` |
| a union without a tag                   | `string \| A[] \| { value: A }`           |
| an intersection of object types         | `Meta & { value: A }`                     |
| an array                                | `A[]`, `ReadonlyArray<A>`                 |
| a record                                | `Record<string, A>`, `{ [key: string]: A }` |
| Effect's Option                         | `Option<A>`                               |
| another of your generic types           | `Tree<NonEmptyList<A>>`                   |
| a function without parameters           | `() => Stream<A>`                         |
| a function result (Covariant only)      | `(r: R) => A`                             |

These compose freely. Type aliases and interfaces are both supported, as are
unions whose cases are declared separately
(`type These<A, B> = This<A> | That<B> | Both<A, B>`), mutually recursive
types, and recursion at a different type argument (`PerfectTree<[A, A]>`). See
[example/Complex.ts](example/Complex.ts) for one of everything that derives
without `--lax`. Two of the rows have a small example of their own: a tuple
with a rest element is a non-empty array
([example/NonEmptyArray.ts](example/NonEmptyArray.ts)),

```ts
// @derive Covariant, Foldable, Traversable
export type NonEmptyArray<A> = readonly [A, ...A[]]
```

and an intersection attaches the same fields to every node of a tree
([example/Located.ts](example/Located.ts)):

```ts
export type Span = { from: number; to: number }

// @derive Covariant, Foldable, Traversable
export type Located<A> = Span & { value: A; children: ReadonlyArray<Located<A>> }
```

Anything else is an error that names the offending type and its location;
the tool never skips a field it does not understand.

### A field of another of your types

When a field refers to another of your generic types, the tool derives a
private helper function for that type in the same output file. No
registration is needed. When that type lives in another file of the same run
and has its own `@derive` for the class and the type parameter needed, the
tool imports the instances that file exports instead.

```ts
// src/Maybe.ts

// @derive Covariant
export type Maybe<A> = { type: 'Nothing' } | { type: 'Just'; value: A }
```

```ts
// src/Entry.ts
import type { Maybe } from './Maybe.ts'

export type Pair<A> = { first: A; second: A }

// @derive Covariant
export type Entry<A> = { key: string; values: Pair<A>; fallback: Maybe<A> }
```

`npx effect-derive src/*.ts` writes this to `src/Entry.derived.ts`: a helper
for Pair, which has no `@derive`, and a call through MaybeInstances, which
`src/Maybe.derived.ts` exports.

```ts
import type { Entry, Pair } from "./Entry.ts"
import { MaybeInstances } from "./Maybe.derived.ts"
import { make as makeCovariant } from "@markandrus/effect-derive/typeclass/Covariant"
import type { TypeLambda } from "effect/HKT"

export interface EntryTypeLambda extends TypeLambda {
  readonly type: Entry<this["Target"]>
}

function mapPair<A, B>(self: Pair<A>, f: (a: A) => B): Pair<B> {
  return { ...self, first: f(self.first), second: f(self.second) }
}

function mapEntry<A, B>(self: Entry<A>, f: (a: A) => B): Entry<B> {
  return { ...self, values: mapPair(self.values, f), fallback: MaybeInstances.Covariant.map(self.fallback, f) }
}

export const EntryInstances = {
  Covariant: makeCovariant<EntryTypeLambda>(mapEntry)
}
```

The import happens only when `src/Maybe.ts` is among the files given to the
same run. Had Entry asked for Foldable, which Maybe does not derive, it would
get a private `reduceMaybe` next to the imported `map`. A type declared in the
same file always gets a helper, and an `@instance` directive wins over both.
Files may refer to each other in a cycle.

### Unions

A union whose members are all object types is switched on a literal-typed
property; see [@discriminator](#discriminator). Any other union is told apart
by what its members are at runtime: `null`, `undefined`, the primitives by
`typeof`, and arrays and tuples by `Array.isArray`. What is left must be one
object type, or several that have a tag.

```ts
// @derive Covariant
export type Nested<A> = { leaf: A } | Nested<A>[] | null
```

Two members that would pass the same test are an error, unless neither
mentions the hole. So is a member that is the hole itself (`A | string`): at
runtime an `A` could be anything, a string included. With `--lax` the hole is
accepted as what is left when the value is none of the other members, which
must then be `null`, `undefined`, primitives and arrays; next to an object
type (`A | { x: number }`) it is an error with or without the flag. See
[A hole that shares its position](#a-hole-that-shares-its-position).

### Functions

A function without parameters is left uncalled by `map`, which returns a new
function. `reduce` and `traverse` call it; `traverse` hands back a function
that returns what it found. Nothing is remembered: every `reduce` calls it
again. See [example/Stream.ts](example/Stream.ts).

A function with parameters can be mapped over when the hole is only in its
result, by composing. It cannot be folded or traversed, because there is no
argument to call it with.

### Intersections

Every member must be an object type, an interface or an alias of one. No
property that mentions the hole may be in two members, and at most one member
that mentions the hole may be a reference to another type
(`Meta & Named<A> & { value: A }`); write the others out.

When a type cannot be derived
-----------------------------

The tool stops at the first field it cannot handle and says why. The four
errors you are most likely to meet, as printed (paths shortened):

**The hole in a function parameter.**

```ts
// @derive Covariant
export type Predicate<A> = { test: (a: A) => boolean }
```

```
effect-derive: A occurs in a function parameter (a contravariant position); no Covariant, Foldable or Traversable instance exists
    at /app/src/Predicate.ts:2
```

A function `A => B` cannot turn a test on `A` into a test on `B`; that takes
a function the other way. No instance exists, so there is nothing to opt in
to.

**Foldable or Traversable through a function that takes parameters.**

```ts
// @derive Covariant, Foldable
export type Parser<A> = { run: (input: string) => A }
```

```
effect-derive: A occurs in the result of a function that takes parameters; Foldable cannot be derived
    at /app/src/Parser.ts:2
```

Derive Covariant alone for such a type.

<a id="a-hole-that-shares-its-position"></a>
**A hole that shares its position with other values.**

```ts
// @derive Covariant
export type Field<A> = {
  label: string
  value: A | undefined
  initial?: A
  draft: A | string
}
```

```
effect-derive: "A | undefined" is not a lawful functor position: when A is itself undefined, or f returns undefined, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function. Wrap A in an object (for example Option), or run with --lax to accept this
    at /app/src/Field.ts:4
```

This is a form field: its value may not be filled in yet, its initial value
may be absent, and its draft is either the text being typed or what that text
parses to. All three positions are rejected, for the same reason. The `map`
you want leaves an empty value empty and a text as it is, and applies `f` to
anything else. That is what `--lax` derives:

```ts
function mapField<A, B>(self: Field<A>, f: (a: A) => B): Field<B> {
  return { ...(self as Omit<typeof self, "initial">), value: (self.value === undefined ? undefined : f(self.value)), ...(self.initial === undefined ? {} : { initial: f(self.initial) }), draft: (typeof self.draft === "string" ? (self.draft as B | string) : f(self.draft)) }
}
```

The price is the composition law, when `f` itself can return `undefined` or
a string:

```ts
const { map } = FieldInstances.Covariant
const age: Field<number> = { label: 'age', value: 200, draft: 200 }

const check = (n: number): number | undefined => (n < 150 ? n : undefined)
const orZero = (n: number | undefined): number => n ?? 0
map(map(age, check), orZero).value // undefined: the second map takes the value for one not filled in
map(age, n => orZero(check(n))).value // 0

const digits = (n: number): string => String(n)
const length = (s: string): number => s.length
map(map(age, digits), length).draft // '200': the second map takes the draft for text
map(age, n => length(digits(n))).draft // 3
```

At runtime an `undefined` that `f` returned and a value not filled in are the
same thing, and so are a string that `f` returned and a text. For the same
reason a Field of strings never has its draft mapped at all. If `A` is never
one of the other members and your functions never return one, nothing goes
wrong; `--lax` says that you accept this, for every type of the run.
Otherwise wrap the hole in an object: `value: Option<A>` and
`draft: { type: 'text'; text: string } | { type: 'parsed'; value: A }` are
lawful.

`--lax` accepts the hole next to `null` and `undefined`, as an optional
property, and next to primitives and arrays, which the generated code tests
for first. It does not accept the hole next to an object type
(`A | { x: number }`), which has no test of its own. Fields where something
else is nullable, like `Tree<A> | null` or `values?: A[]`, are lawful and
need no flag. The same rules hold for the recursive position of a base
functor (`next: List | null`). [example/lax/Field.ts](example/lax/Field.ts)
is this type, and [test/example/properties.ts](test/example/properties.ts)
has the failures above as tests.

**Union members that cannot be told apart.**

```ts
// @derive Covariant
export type Shape<A> = { radius: A } | { width: A; height: A }
```

```
effect-derive: Cannot tell the members of this union apart at runtime: they share no literal-typed property with distinct values
    at /app/src/Shape.ts:2
```

Give each member a tag, such as `kind: 'circle'` and `kind: 'rectangle'`.

Other errors follow the same pattern. A type with no instance the tool knows
of, such as `Set<A>`, is reported with the `@instance` line to add.

Recursion schemes
-----------------

`// @derive BaseFunctor` declares the base functor of a recursive type: the same
type with every recursive occurrence replaced by a new type parameter.
Recursive and Corecursive add the instances that connect the two.

```ts
// @derive Covariant, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

The second directive generates, on one line,

```ts
export type ExprF<Ann, X> = | { type: 'Lit'; ann: Ann; value: number } | { type: 'Var'; ann: Ann; name: string } | { type: 'Neg'; ann: Ann; arg: X } | { type: 'Add'; ann: Ann; args: ReadonlyArray<X> } | { type: 'Let'; ann: Ann; name: string; value: X; body: X }
```

along with ExprFTypeLambda, ExprFInstances (Covariant, and Foldable and
Traversable when the type's shape allows them) and two more members of
ExprInstances, Recursive and Corecursive. A fold is then one function that
handles a single layer, in which the children have already been replaced by
their results:

```ts
import { cata } from '@markandrus/effect-derive/typeclass/Recursive'

// The same for every node type: one for the node itself, plus what its children counted.
const size = cata(ExprInstances.Recursive<unknown>())<number>(e =>
  ExprFInstances.Foldable.reduce(e, 1, (total, child) => total + child)
)

type Env = Readonly<Record<string, number>>

const evaluate = cata(ExprInstances.Recursive<unknown>())<(env: Env) => number>(e => env => {
  switch (e.type) {
    case 'Lit':
      return e.value
    case 'Var':
      return env[e.name]
    case 'Neg':
      return -e.arg(env)
    case 'Add':
      return e.args.reduce((sum, arg) => sum + arg(env), 0)
    case 'Let':
      return e.body({ ...env, [e.name]: e.value(env) })
  }
})
```

[test/example/recursion.ts](test/example/recursion.ts) has these, a
pretty-printer written with `para`, Fibonacci with `histo`, and unfolding with
`ana`.

`cata`, `para`, `histo` and `cataM` are in `typeclass/Recursive`; `ana` and
`anaM` are in `typeclass/Corecursive`. Recursive is not tied to derived types:
a `number` unrolls into Option, for instance.

### Folds and unfolds with effects

`cataM` and `anaM` take the base functor's Traversable and a Monad
(`typeclass/Monad`: an Applicative with `flatMap`), and run an algebra or
coalgebra that returns its result inside that monad, children left to right.
Monad instances for Option and Identity are included; `make` in
`typeclass/Monad` builds one for anything else that has a `flatMap`.

```ts
import * as Option from 'effect/Option'
import { OptionMonad } from '@markandrus/effect-derive/instances/Option'
import { anaM } from '@markandrus/effect-derive/typeclass/Corecursive'

// Counts down to zero, and fails on a negative seed.
const countdown = anaM(ListInstances.Corecursive<number>(), ListFInstances.Traversable, OptionMonad)(
  (n: number): Option.Option<ListF<number, number>> =>
    n < 0 ? Option.none() : Option.some(n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
)
```

The tests use `anaM` with fast-check's Arbitrary as the monad to generate
recursive values of bounded size
([test/example/properties.ts](test/example/properties.ts)).

### Mutually recursive types

When the recursion goes through other types, each of them gets a copy in
which it is cut as well:

```ts
// @derive BaseFunctor, Recursive, Corecursive
export type Even<A> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: Odd<A> }

export type Odd<A> = { type: 'SuccOdd'; head: A; tail: Even<A> }
```

generates

```ts
export type EvenF<A, X> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: EvenF_Odd<A, X> }

export type EvenF_Odd<A, X> = { type: 'SuccOdd'; head: A; tail: X }
```

One layer of Even is then an Even together with the Odd inside it, and the
algebra sees both at once: the Odd as plain data, and a result where the next
Even was.

```ts
const length = cata(EvenInstances.Recursive<number>())<number>(layer =>
  layer.type === 'Zero' ? 0 : 2 + layer.tail.tail
)
```

There is one result type, for Even; Odd gets no fold of its own from this
directive. The types of such a family must all have the same type parameters
and refer to one another at exactly those. Types that do not lead back to the
annotated one are left as they are. [example/Stmt.ts](example/Stmt.ts) has
terms that contain statements that contain terms.

### Lazy structures

A recursive position behind a function without parameters makes a structure
lazy, and possibly infinite:

```ts
// @derive Covariant
// @derive BaseFunctor, Recursive, Corecursive
export type Stream<A> = { head: A; tail: () => Stream<A> }
```

`map` and `ana` do no work until a tail is called, so they are safe on an
infinite stream, and walking the result does not grow the stack. `reduce`,
`traverse` and a `cata` with a strict result visit everything and do not
terminate on one; `cata` is lazy when its result is itself a function. See
[example/Stream.ts](example/Stream.ts) and the Stream tests in
[test/example/recursion.ts](test/example/recursion.ts).

Command line
------------

```
Usage: effect-derive [options] <file.ts>...

Writes <file>.derived.ts next to every file that has a type with a "// @derive" directive. The output for one file
imports the instances that the other files given derive, so give the same files every time.

Options:
  --check                    Do not write; exit with status 1 if any output is missing or stale
  --default-hole <which>     The type parameter that @derive without "over" means: first or last (default)
  --import-extension <ext>   Extension for imports of your sources: .ts, .js or none (default: what the source
                             file's own first relative import uses, or .ts)
  --lax                      Accept the type parameter where it cannot be told from the rest of a union at runtime:
                             "A | null", "a?: A", "A | string". The derived map then breaks the composition law
  --out <pattern>            Where to write, with {dir} and {name} for the source file's directory and name
                             (default "{dir}/{name}.derived.ts")
  --runtime <pattern>        Where to import type classes from (default "@markandrus/effect-derive/*")
  --tsconfig <path>          Use this tsconfig.json's compiler options to resolve imports
```

Every flag is optional.

**Where the output goes.** By default each output is written beside its
source. `--out` takes a pattern; to collect the generated files in a
directory of their own:

```sh
npx effect-derive --out '{dir}/__generated__/{name}.ts' src/*.ts
```

writes `src/__generated__/List.ts` for `src/List.ts`. Imports in the generated
code are relative to wherever it ends up. Files that match the pattern are
never read as sources, so a glob may include them.

**Import extensions.** Generated code imports your source files and each
other. The extension it uses is the one the source file itself uses in its
first relative import (`./x.ts`, `./x.js` or none), and `.ts` when it has no
relative import. `--import-extension` overrides that for every file.

**The runtime.** `--runtime` is for the unusual case that the type classes
are not imported from this package; `*` stands for the module, as in
`typeclass/Covariant`. A pattern that starts with `.` is a path relative to
the working directory, and is imported by a relative path.

**Unlawful positions.** `--lax` is off by default; see
[A hole that shares its position](#a-hole-that-shares-its-position) for what
it accepts and what that costs. It applies to every file of the run, so keep
the types that need it in files of their own and run the tool twice, as this
repository does for `example/lax`.

The same is available as a function, `deriveFiles(paths, options)`, and for
one ts-morph source file at a time as `deriveSourceFile(sourceFile, options)`.
The latter imports instances from other files only when they are passed as
`options.files`. The options are those of the command line, in camel case
(`lax`, `defaultHole`, `importExtension`).

Limitations
-----------

- The recursion is on the call stack. On the machine the benchmarks ran on
  (Node 23.6 with its default stack), the derived functions overflowed on a
  List of somewhere between about 4,500 and 8,800 elements, and on an Expr
  nested between about 2,800 and 6,600 levels deep, depending on the operation
  and on how warm the code was. Width does not matter, only depth. See
  [bench/README.md](bench/README.md) for the measurements and
  [docs/ideas.md](docs/ideas.md) for what stack safety would cost.
- A hole in two type arguments of one type (`Map<A, A>`) is rejected, as it
  is by GHC.
- A hole in a function parameter is rejected: there is no Contravariant,
  Invariant or Profunctor yet.
- Type parameters with constraints (`A extends string`) are not supported.
- Effect's TypeLambda encoding limits a type to three type parameters, and a
  type with a base functor to two.
- Classes are opaque. The tool does not look inside one; supply instances
  with `@instance`.
- An object is rebuilt with a spread, so the result is always a plain object,
  whatever the prototype of the original. An instance of a class passed where
  an object type or interface is expected comes back with its own data mapped
  and its methods gone; give the class its own type and instances with
  `@instance`, as [example/Box.ts](example/Box.ts) does.
- A mapped function field is called on its own, not as a method of its
  object, so `this` is undefined in it and a function that reads `this`
  throws. Use functions that close over what they need.
- Functions without parameters are not memoised: `reduce` and `traverse` call
  one each time they run, and `map` wraps it without remembering its result.
- Mapped types, conditional types, optional tuple elements and unions inside
  intersections are not understood where they mention the hole. An interface
  with an `extends` clause cannot be derived for at all.
- An interface is taken to be an object when telling the members of a union
  apart, also when it describes a function or extends an array type.

Developing
----------

```
pnpm install
pnpm generate    # regenerate example/*.derived.ts, and example/lax with --lax
pnpm typecheck
pnpm test
pnpm check       # lint and format
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is organised.

Related work
------------

The analysis is a port of [GHC's `DeriveFunctor`][ghc]: classify each field by
how the type parameter occurs in it, then generate `map`, `reduce` and
`traverse` as three folds over that classification. Base functors and the
folds over them follow Edward Kmett's [recursion-schemes][recursion_schemes].

[effect]: https://github.com/Effect-TS/effect/
[h_functor]: https://hackage.haskell.org/package/base/docs/Data-Functor.html
[h_foldable]: https://hackage.haskell.org/package/base/docs/Data-Foldable.html
[h_traversable]: https://hackage.haskell.org/package/base/docs/Data-Traversable.html
[recursion_schemes]: https://hackage.haskell.org/package/recursion-schemes
[ghc]: https://gitlab.haskell.org/ghc/ghc/-/wikis/commentary/compiler/derive-functor
[hkt]: https://dev.to/effect/encoding-of-hkts-in-typescript-5c3
