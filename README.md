effect-derive
=============

Haskell-style deriving for TypeScript. Put a comment above a type, run the
tool, and it writes the `map`, `reduce` and `traverse` you would have written
by hand, as plain functions and as type class instances in
[Effect][effect]'s [encoding][hkt]. The classes are the ones you may know
from Haskell or Scala: Functor, Foldable, Traversable, Contravariant,
Invariant, Bifunctor, Profunctor, and base functors for recursion schemes.

```sh
npm install @markandrus/effect-derive-runtime
npm install --save-dev @markandrus/effect-derive
```

```ts
// src/List.ts

// @derive Functor, Foldable, Traversable
export type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }
```

```sh
npx effect-derive 'src/**/*.ts'
```

That writes `src/List.derived.ts`, which you commit like any other source:

```ts
export function mapList<A, B>(self: List<A>, f: (a: A) => B): List<B> {
  switch (self.type) {
    case "Nil":
      return self
    case "Cons":
      return { ...self, head: f(self.head), tail: mapList<A, B>(self.tail, f) }
  }
}

export function reduceList<A, B>(self: List<A>, b: B, f: (b: B, a: A) => B): B { /* ... */ }

export function reduceRightLazyList<A, B>(self: List<A>, b: () => B, f: (b: () => B, a: A) => B): B { /* ... */ }

export function traverseList<F extends TypeLambda>(F: Applicative<F>) { /* ... */ }

export const ListInstances = {
  Covariant: /*#__PURE__*/ makeCovariantAt<ListTypeLambda>(mapList<"A", "B">),
  Foldable: /*#__PURE__*/ makeFoldableAt<ListTypeLambda>(reduceList<"A", "B">, reduceRightLazyList<"A", "B">),
  Traversable: /*#__PURE__*/ makeTraversableAt<ListTypeLambda>(F => traverseList(F)<"A", "B", "FR", "FO", "FE">)
}
```

```ts
import { ListInstances, mapList, reduceList } from './List.derived.ts'

mapList(xs, n => n + 1)
reduceList(xs, 0, (sum, n) => sum + n)

// The same functions as instances, for code that is written against the type classes.
ListInstances.Covariant.map(xs, n => n + 1)
```

`@markandrus/effect-derive` is the tool, a development dependency.
`@markandrus/effect-derive-runtime` is what the generated code imports: the
type classes, instances for arrays, records and the like, and the recursion
schemes. It has no dependencies, and the generated code needs nothing else:
the runtime declares `TypeLambda` and `Kind` itself, in its `HKT`, as
`effect/HKT` does, so a TypeLambda of either is one of the other. Effect is
an optional peer dependency, for `>=3.0.0 <5`. Install it when a type of
yours holds an Effect's Option, or when you import `instances/Option` or
`instances/Effect`, which are about Effect's own types; nothing else imports
it, for its types or at runtime.

Terms
-----

- **Type parameter**: what a class is derived over. `// @derive Functor` on
  `List<A>` derives over `A`.
- **Position**: where a type parameter occurs in a type. It is covariant
  where values are given out, and contravariant where they are taken in.
- **Record parameter**: a type parameter that is constrained to an object
  type, `P extends { Name: unknown }`. A derivation over it is over its
  properties, `P['Name']`.
- **Base functor** (`Base t` in recursion-schemes): a recursive type with a
  type parameter in place of its children, `ListF<A, X>`. One value of it is
  a layer.
- **Sort**: one of the types of a family of mutually recursive types.
- **Carrier** and **seed**: what a fold produces, and what an unfold starts
  from.

What it derives
---------------

Below, `A` is the type parameter that a class is derived over. It is the
last one, as in Haskell, unless the directive says otherwise.

| `@derive`                 | You get               | What it does                                                    | In Haskell                                    |
|:------------------------- |:--------------------- |:--------------------------------------------------------------- |:--------------------------------------------- |
| Covariant, or Functor     | `map`                 | Changes every `A` inside into a `B`, and keeps the shape.       | [Functor][h_functor]                          |
| Foldable                  | `reduce`, `reduceRightLazy` | Combines every `A` inside into one value.                | [Foldable][h_foldable]: `foldl'`, `foldr`     |
| Traversable               | `traverse`            | Runs a function with an effect, such as an async one, on every `A`, and collects the results in the same shape. | [Traversable][h_traversable] |
| Contravariant             | `contramap`           | For a type that takes `A`s in: makes it take `B`s, given a function from `B` to `A`. | [Contravariant][h_contravariant] |
| Invariant                 | `imap`                | For a type that both takes `A`s and gives them: changes `A`, given a function each way. | [Invariant][h_invariant] |
| Bicovariant, or Bifunctor | `bimap`               | Maps two type parameters at once.                               | [Bifunctor][h_bifunctor]                      |
| Profunctor                | `dimap`               | For a type that takes one parameter in and gives the other out: adapts both ends. | [Profunctor][h_profunctor]  |
| BaseFunctor               | `ListF`, `mapListF`   | Declares the base functor of a recursive type: the type with a type parameter where the children were. With Functor, also `bimapListF`, which maps the elements and the children of one layer, and `mapListFOverA`, which maps the elements alone; the base functors of a family with type parameters have both without it. | [`makeBaseFunctor`][recursion_schemes] |
| Recursive, Corecursive    | `cataList`, `anaList` | Folds a recursive value one layer at a time, and builds one from a seed. | [recursion-schemes][recursion_schemes]: `cata`, `ana` |

Scala's Cats has the same classes under the same names, except that
Traversable is Traverse there. [docs/classes.md](docs/classes.md) describes
each class in full, with the laws that the derived instances obey.

A short tour
------------

### Mapping, folding and traversing

For a type List, a generated file exports `mapList`, `reduceList`,
`reduceRightLazyList` and `traverseList`, whichever you derived. They take the
value first. It also exports ListInstances, an object with a member for each
class, whose methods are the same functions; they can be called without the
value too, to get a function that waits for it:
`ListInstances.Covariant.map(f)(xs)`.

`reduce` folds from the left and visits every element. `reduceRightLazy` is
the lazy fold from the right, Haskell's `foldr` and Cats' `foldRight`, with
the accumulator first as in `reduce`. It hands its function a function `rest`
that folds what follows, and an element, so a fold can stop early:

```ts
const firstNegative = reduceRightLazyList(xs, () => undefined, (rest, n) => (n < 0 ? n : rest()))
```

`traverse` takes an Applicative, which says what the effect is, and returns
the function: `traverseList(OptionApplicative)(xs, f)` is `none` if `f`
returns `none` for any element. See [Foldable](docs/classes.md#foldable) and
[Traversable](docs/classes.md#traversable).

### Async functions and effects

With the Applicative for promises, `traverse` calls an async function on
every element and gives one promise of the whole result:

```ts
import { PromiseApplicative, TaskApplicative } from '@markandrus/effect-derive-runtime/instances/Promise'
import { traverseTree } from './Tree.derived.ts'

declare const ids: Tree<string>
declare function fetchUser(id: string): Promise<User>

const users: Promise<Tree<User>> = traverseTree(PromiseApplicative)(ids, fetchUser)
```

The requests run concurrently. To run them one after the other, traverse
with functions that have not been called yet, and call the result:

```ts
const inOrder: Promise<Tree<User>> = traverseTree(TaskApplicative)(ids, id => () => fetchUser(id))()
```

For a limit on concurrency, retries or cancellation, use Effect, with
EffectApplicative from `instances/Effect`: the result is one Effect that runs
the others in order. [Traversable](docs/classes.md#traversable) has the
details and the other Applicatives.

### Types that hold functions

A function `A => B` cannot turn a test on `A` into a test on `B`. That takes
a function the other way, which is what `contramap` is given. A type that
both reads and writes `A` needs a function each way, and gets `imap`.

```ts
// @derive Contravariant
export type Predicate<A> = { test: (a: A) => boolean }

// @derive Invariant
export type Codec<A> = { decode: (text: string) => A; encode: (value: A) => string }
```

```ts
export function contramapPredicate<A, B>(self: Predicate<A>, f: (b: B) => A): Predicate<B> {
  return { ...self, test: (a: B) => self.test(f(a)) }
}

export function imapCodec<A, B>(self: Codec<A>, to: (a: A) => B, from: (b: B) => A): Codec<B> {
  return { ...self, decode: (text: string) => to(self.decode(text)), encode: (value: B) => self.encode(from(value)) }
}
```

A type whose functions only return `A` is Covariant, and gets `map`. For a
type with two parameters, one taken in and one given out, Profunctor derives
`dimap`. See
[Contravariant and Invariant](docs/classes.md#contravariant-and-invariant)
and [Bicovariant and Profunctor](docs/classes.md#bicovariant-and-profunctor).

### Several things that change together

*Advanced.* A type parameter may be constrained to an object type, and
stand for several things at once, one for each property. An example is a
syntax tree that goes through phases, as in
[Trees that Grow][trees_that_grow]: what a column name is, what a table name
is and what is known about each expression all change from one phase to the
next.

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

The derived functions take an object with a function for each property
of `Phase`, and walk the whole tree once:

```ts
const resolved: Expr<Resolved> = mapExpr(parsed, {
  Column: name => scope.column(name),
  Table: name => scope.table(name),
  Expr: () => ({ type: 'unknown' })
})

const tables = reduceExpr(parsed, [] as string[][], { Table: (names, name) => [...names, name] })
```

`map` and `traverse` need a function for every property, and `reduce`
and `reduceRightLazy` take any of them. Separate type parameters can be
derived over together in the same way, with
`// @derive Functor over Col, Fn as ExprBoth`. See
[Record parameters](docs/types.md#record-parameters) and
[Several type parameters at once](docs/classes.md#several-type-parameters-at-once).

### Recursive types

A fold over a recursive type usually repeats the recursion in every function
that walks it. With a base functor, you write one function that handles a
single layer, in which the children have already been replaced by their
results.

```ts
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

The second directive declares `ExprF<Ann, X>`, which is Expr with `X` in
place of every `Expr<Ann>`, and the functions `cataExpr` and `anaExpr`.
Annotate the result of the function you pass to `cataExpr`, and the rest is
inferred:

```ts
type Env = Readonly<Record<string, number>>

const evaluate = (expr: Expr<unknown>): ((env: Env) => number) =>
  cataExpr(expr, (layer): ((env: Env) => number) => env => {
    switch (layer.type) {
      case 'Lit':
        return layer.value
      case 'Var':
        return env[layer.name]
      case 'Neg':
        return -layer.arg(env)
      case 'Add':
        return layer.args.reduce((sum, arg) => sum + arg(env), 0)
      case 'Let':
        return layer.body({ ...env, [layer.name]: layer.value(env) })
    }
  })
```

`cataExpr` is the catamorphism of Expr, a fold over the layers of its base
functor ExprF, and `anaExpr` is the anamorphism, the unfold. They are named
after `cata` and `ana` in the runtime, as in Haskell's recursion-schemes. The
runtime has the other schemes (`para`, `histo`, `apo`, `futu`, `hylo` and `hoist`),
`cataM`, `anaM` and `hyloM` for effects in a monad (advanced), and Free and Cofree. See [docs/recursion-schemes.md](docs/recursion-schemes.md),
which also covers lazy, infinite structures.

### Families of types

*Advanced.* Types that refer to one another can be folded together, each to a result of
its own. Name them in a record, with `// @family` above it:

```ts
export type Expr =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: Expr; right: Expr }
  | { type: 'Block'; body: Stmt[]; result: Expr }

export type Stmt =
  | { type: 'Let'; name: string; value: Expr }
  | { type: 'Print'; expr: Expr }
  | { type: 'While'; cond: Expr; body: Stmt[] }

// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Syntax = { Expr: Expr; Stmt: Stmt }
```

Each gets a base functor, `SyntaxExprF<R>` and `SyntaxStmtF<R>`, in which a child
is `R['Expr']` or `R['Stmt']`. `cataSyntax` takes a function for each, and
the record says what each folds to:

```ts
const print = cataSyntax<{ Expr: string; Stmt: string[] }>({
  Expr: layer => {
    switch (layer.type) {
      case 'Lit':
        return String(layer.value)
      case 'Var':
        return layer.name
      case 'Add':
        return `${layer.left} + ${layer.right}`
      case 'Block':
        return `{ ${[...layer.body.flat(), layer.result].join('; ')} }`
    }
  },
  Stmt: layer => {
    switch (layer.type) {
      case 'Let':
        return [`let ${layer.name} = ${layer.value}`]
      case 'Print':
        return [`print(${layer.expr})`]
      case 'While':
        return [`while (${layer.cond}) {`, ...layer.body.flat().map(line => `  ${line}`), '}']
    }
  }
})

print.Expr(expr) // a string
print.Stmt(stmt) // lines
```

The runtime has every scheme for a family as well. See
[Families of types](docs/recursion-schemes.md#families-of-types), which
also says when the base functor of one type is the better choice.

What it understands
-------------------

A type alias or an interface can be derived over a type parameter `A` when
each of its fields is one of these, in any combination:

- `A`, or anything without it;
- nested objects, tuples, arrays, records, and nullable or optional fields;
- unions, with a tag (`_tag`, `type`, `kind` and others) or without one;
- unions told apart by which property has a value, as in
  `{ data: A; error?: never } | { error: string; data?: never }`;
- intersections of object types, and interfaces with `extends`;
- Map, Set, Promise, and Effect's Option;
- another of your generic types, in the same file or another one;
- functions.

The type may be recursive, mutually recursive, or recursive at a different
type argument, and generic in other type parameters, with constraints and
defaults. [docs/types.md](docs/types.md) has every shape with an example,
and what each class can do with it.
[example/Complex.ts](example/Complex.ts) has one of nearly everything, and
the other files in [example](example) are small types with their output next
to them.

When a type cannot be derived
-----------------------------

Anything the tool does not understand is an error that names the offending
type and its location; it never skips a field. For each type, it stops at
the first field it cannot handle. It goes on to the other types and files,
reports every error it found, writes nothing, and exits with status 1.

```ts
// @derive Functor
export type Predicate<A> = { test: (a: A) => boolean }
```

```
effect-derive: Field "test": A occurs in a contravariant position (a function parameter, or a type that consumes it), so Predicate has no Covariant instance over it; derive Contravariant instead
    at src/Predicate.ts:2:40
```

The message names the class that the type does have.

```ts
// @derive Functor
export type Shape<A> = { radius: A } | { width: A; height: A }
```

```
effect-derive: In Shape: Cannot tell the members of this union apart at runtime: they share no literal-typed property with distinct values, and no property that has a value in one of them and is null, undefined or never in the others
    at src/Shape.ts:2:24
```

Give each member a tag, such as `kind: 'circle'` and `kind: 'rectangle'`.
[docs/types.md](docs/types.md#when-a-type-cannot-be-derived) has the other
errors you are likely to meet.

Directives
----------

A directive is a `//` comment line directly above a type alias or an
interface at the top level of a file, with no blank line in between. Several
may be stacked, and a JSDoc block may sit among them. The type has to be
exported.

| Directive | What it does |
|:--------- |:------------ |
| `// @derive <Class>, ... [over <Param>, ...] [as <Name>]` | Derives the classes. `over` names the type parameter, when it is not the last one, or several to derive over at once. `as` names a second derivation for the same type. [More](docs/classes.md#derive) |
| `// @instance <Class> <Type> [over <Param>] from "<module>#<export>"` | Points at an instance you have written, for a type the tool cannot see inside, such as a class or a type from a package. [More](docs/classes.md#instance) |
| `// @discriminator <property>` | Chooses the property that a union is switched on, when several would do. [More](docs/types.md#unions) |
| `// @family` | With `// @derive BaseFunctor`, says that the record below is a family of types: each property is a sort, and each gets a base functor and a carrier of its own. [More](docs/recursion-schemes.md#families-of-types) |
| `// @allow-unlawful` | Accepts the type parameter where it cannot be told from the rest of a union at runtime, such as `A \| null`, in the type it is above. Above an interface that others extend, that is the properties declared there, wherever they are inherited. The derived `map` can then break the composition law. [More](docs/types.md#allow-unlawful) |

```ts
// @derive Functor, Foldable, Traversable
// @derive Functor, Foldable, Traversable over A as TheseLeft
// @derive Bifunctor
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

This exports `mapThese` and TheseInstances, over `B`; `mapTheseLeft` and
TheseLeftInstances, over `A`; and `bimapThese`, which maps both in one pass.

A directive anywhere else is an error, not a comment that is silently
ignored: inside a `/** */` block, above a blank line, above a class or a
function, or one that cannot be parsed. So is a misspelt one:

```
effect-derive: Unknown directive "@derrive"; did you mean "@derive"?
    at src/List.ts:1:1
```

Command line
------------

```
Usage: effect-derive [options] <file.ts>...

Writes <file>.derived.ts next to every file that has a type with a "// @derive" directive. The output for one file
imports the instances that the other files given derive, so give the same files every time.

Options:
  --allow-unlawful           Treat every type as if it had a "// @allow-unlawful" directive: accept the type
                             parameter where it cannot be told from the rest of a union at runtime ("A | null",
                             "a?: A", "A | string"). The derived map then breaks the composition law
  --check                    Do not write; exit with status 1 if any output is missing, stale or left over
  --header <line>            A line to put under the first line of every output, as given; may be repeated.
                             For comments that switch your linter or formatter off for the file
  --import-extension <ext>   Extension for imports of your sources: .ts, .js or none (default: what the source
                             file's own first relative import uses; without one, what the tsconfig.json asks
                             for: .ts with allowImportingTsExtensions or rewriteRelativeImportExtensions, .js
                             with node16 to nodenext module resolution, otherwise none)
  --out <pattern>            Where to write, with {dir} and {name} for the source file's directory and name
                             (default "{dir}/{name}.derived.ts")
  --tsconfig <path>          The tsconfig.json whose compiler options resolve imports (default: the nearest one
                             in the working directory or above it)
  --help                     Print this
  --version                  Print the version
```

Every option is optional. A file argument may be a glob pattern in quotes
(`'src/**/*.ts'`), which the tool expands itself; files it wrote earlier are
never read as sources, so a pattern may match them. A run that finds no
`// @derive` in any file says so and exits with status 0. A run without
`--check` removes an output whose source no longer has a directive, if its
first line says that the tool wrote it.

`--out` collects the generated files somewhere else:
`--out '{dir}/__generated__/{name}.ts'` writes `src/__generated__/List.ts`
for `src/List.ts`, and the imports in it are relative to where it ends up.
Two sources with the same output are an error, and so is an output that
exists already and was not written by the tool.

The same is available as a function of the package:
`deriveFiles(paths, options)` returns the `path` and `contents` of every
output, and `deriveSourceFile(sourceFile, options)` takes one ts-morph source
file and returns the text, or `null` for a file without a directive. The
options are those of the command line in camel case (`allowUnlawful`,
`importExtension`, `out`). Both throw a DeriveErrors, whose `errors` each
have a `reason` and the `file`, `line` and `column` it is about.

Generated files in your repository
----------------------------------

The output is ordinary code that the TypeScript compiler checks.

**Commit the files, and check them in CI.** `effect-derive --check` writes
nothing, and exits with status 1 when a file is missing, differs from what
the tool would write, or is left over from a type that no longer has a
directive. Give the tool the same files every time, because what it writes
for one file can depend on the others
(see [A field of another of your types](docs/types.md#a-field-of-another-of-your-types)).

**Keep linters and formatters away from them.** `--check` compares byte for
byte, so a formatter that rewrites a generated file makes it stale. Either
ignore `*.derived.ts` in the tool's own configuration (`.prettierignore`,
`files.includes` in `biome.json`, `ignores` in `eslint.config.js`), or have
the comments that switch it off written into every file with `--header`,
which may be given more than once:

```sh
effect-derive --header '/* eslint-disable */' 'src/**/*.ts'
```

```ts
// @generated by effect-derive from ./List.ts. Do not edit.
/* eslint-disable */
```

The lines are written as given, under the first one. For Biome 2 the lines
are `// biome-ignore-all lint: generated`, and the same with `format` and
`assist`. Give the same `--header` lines to `--check`.

ESM and CommonJS
----------------

Generated code calls helpers of the runtime that are made for it, so keep
`@markandrus/effect-derive` and `@markandrus/effect-derive-runtime` at the
same version, and run the tool again after an upgrade.

The runtime is published as both: `import` gets ES modules and `require`
gets CommonJS, each with its own type declarations. It needs Node.js 18 or
later. Nothing in it keeps state, so a program that loads both builds is
none the worse for it. A generated file is TypeScript source, which your
compiler turns into whichever your project is. These settings are tested:

| Project    | `tsconfig.json`                                    | TypeScript                         |
|:---------- |:-------------------------------------------------- |:---------------------------------- |
| ES modules | `module: nodenext`, or `moduleResolution: bundler` | 5.6 or later                       |
| CommonJS   | `module: node16` or `nodenext`                     | 5.6 or later                       |
| CommonJS   | `module: commonjs` with `moduleResolution: node`   | 5.6 up to 6; 7 removed the setting |

A generated file imports your sources with the extension that the source
file's own first relative import has. For a source file without one, the
tool goes by the `tsconfig.json`: `.ts` with `allowImportingTsExtensions` or
`rewriteRelativeImportExtensions`, `.js` when modules are resolved as
Node.js does (`node16`, `node18`, `node20`, `nodenext`), and no extension
with `bundler` or the old `node` resolution. Without a `tsconfig.json` it
writes `.ts`. `--import-extension` overrides all of this.
Before TypeScript 5.9, write out the type of the layer that a function given
to `cataExpr` takes, as in `(layer: ExprF<unknown, number>): number => ...`.

Effect 3 is published as both as well. Effect 4 is ES modules only, so a
CommonJS project can use it only with `module: nodenext` on TypeScript 5.8 or
later, and its `instances/Option` and `instances/Effect` then need a Node.js
that can `require` an ES module: 20.19, 22.12, or later. The rest of the
runtime does not load Effect, whichever version it is.

The classes are those of `@effect/typeclass`, which is for Effect 3, and an
instance of either library is one of the other. Passed straight to a
function of the other library, though, it needs the type argument written,
because `F` is inferred from a property whose key is a symbol of the
library, and the runtime's is its own:

```ts
import * as OptionInstances from '@effect/typeclass/data/Option'
import type { OptionTypeLambda } from 'effect/Option'

traverseList<OptionTypeLambda>(OptionInstances.Applicative)(xs, f)
```

The runtime's own `OptionApplicative`, from `instances/Option`, needs none.

The tool, `@markandrus/effect-derive`, is ES modules only and needs Node.js
22. It is a command, so a project of either kind can run it.

Limitations
-----------

Some follow from what JavaScript values are
([docs/types.md](docs/types.md#at-runtime) explains each):

- **The call stack, at run time.** The derived functions and the recursion
  schemes recurse, so a structure that is deep enough overflows the stack
  with a RangeError. How deep depends on the function and on the shape: on
  Node.js 23 with the default stack, between about 1,250 and 9,000 levels.
  It is lowest for `traverse` and `cata` through array fields, which is
  roughly where `JSON.stringify` fails on the same value. Width does not
  count: an array of 100,000 elements is fine. `node --stack-size` raises
  the limit. There is no stack-safe mode;
  [docs/ideas.md](docs/ideas.md#stack-safety) has what was tried.
- An object is rebuilt with a spread, so the result is always a plain
  object: an instance of a class loses its prototype, and a getter is read
  once and copied.
- A value that contains itself is walked forever.
- `map(x, a => a)` is equal to `x`, not identical to it.

Others are limits of the tool
([the full list](docs/types.md#what-is-not-understood)), and one is a limit
of the compiler:

- **The compiler's stack, on TypeScript 5.9 and 6.0.** Those versions give
  up on some large groups of types that refer to one another, with TS2321,
  "Excessive stack depth comparing types". TypeScript 7 has neither of the
  two cases that are known. The `cata` and `ana` of a large family, and its
  Recursive and Corecursive, do not compile: a family of 153 types with 5
  sorts has 24 errors in its generated file. And a generated function that
  is handed to a generic function, as in `make<T0TypeLambda>(mapT0)`, is an
  error from a chain of 24 union types of two type parameters on; calling
  it is not. The generated files are tested on TypeScript 7.1 and 5.6, not
  on 5.9 or 6.0. See [docs/types.md](docs/types.md#at-compile-time).
- Mapped types, conditional types and the utility types built from them
  (`Partial`, `Pick`) are not understood where they mention the type
  parameter.
- A type parameter in two type arguments of one type that is not your own
  (`Map<A, A>`) is rejected.
- Effect's TypeLambda has four type parameters, of which a derived class
  uses three, and a Profunctor all four. A type with more keeps the first
  ones as type parameters that its TypeLambda carries, and its instances are
  then functions: `QueryInstances.Covariant<Tbl, Col>()`. See
  [More type parameters than a TypeLambda has](docs/classes.md#more-type-parameters-than-a-typelambda-has).
- A derivation over several type parameters at once, or over a record parameter, has
  functions and no instances.
- There is no Applicative or Monad to derive; see
  [docs/ideas.md](docs/ideas.md#deriving-applicative-and-monad) for why.

Documentation
-------------

- [docs/classes.md](docs/classes.md): what a generated file exports, each
  class and its laws, `@derive` and `@instance`.
- [docs/types.md](docs/types.md): every type shape that is understood,
  `@discriminator` and `@allow-unlawful`, the errors, and how derived code
  behaves at runtime.
- [docs/recursion-schemes.md](docs/recursion-schemes.md): base functors, the
  schemes, folds with effects, mutual recursion, families of types and lazy
  structures.
- [docs/ideas.md](docs/ideas.md): what has been considered and not built,
  stack safety among it.

Developing
----------

```
pnpm install
pnpm generate    # regenerate example/*.derived.ts
pnpm typecheck   # and pnpm typecheck:effect3, the same against Effect 3
pnpm test        # the fast tests; pnpm test:all adds Effect 3 and the packaging test
pnpm check       # lint and format
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is organised.

Related work
------------

The analysis is a port of [GHC's `DeriveFunctor`][ghc]: classify each field
by how the type parameter occurs in it, then generate `map`, `reduce` and
`traverse` as three folds over that classification. Base functors and the
folds over them follow Edward Kmett's [recursion-schemes][recursion_schemes].

[effect]: https://github.com/Effect-TS/effect/
[h_functor]: https://hackage.haskell.org/package/base/docs/Data-Functor.html
[h_foldable]: https://hackage.haskell.org/package/base/docs/Data-Foldable.html
[h_traversable]: https://hackage.haskell.org/package/base/docs/Data-Traversable.html
[h_contravariant]: https://hackage.haskell.org/package/base/docs/Data-Functor-Contravariant.html
[h_invariant]: https://hackage.haskell.org/package/invariant/docs/Data-Functor-Invariant.html
[h_bifunctor]: https://hackage.haskell.org/package/base/docs/Data-Bifunctor.html
[h_profunctor]: https://hackage.haskell.org/package/profunctors/docs/Data-Profunctor.html
[recursion_schemes]: https://hackage.haskell.org/package/recursion-schemes
[ghc]: https://gitlab.haskell.org/ghc/ghc/-/wikis/commentary/compiler/derive-functor
[hkt]: https://dev.to/effect/encoding-of-hkts-in-typescript-5c3
[trees_that_grow]: https://www.microsoft.com/en-us/research/publication/trees-that-grow/
