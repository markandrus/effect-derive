# Layout

A pnpm workspace with two packages that are published, and everything else
at the root, which is not.

| Path                             | What it is                                                         |
|:-------------------------------- |:------------------------------------------------------------------ |
| `packages/effect-derive`         | `@markandrus/effect-derive`: the command line and the generator. Depends on ts-morph. |
| `packages/effect-derive-runtime` | `@markandrus/effect-derive-runtime`: type classes, instances, schemes, Free and Cofree. No dependencies; `effect` is an optional peer. |
| `example`                        | Types with directives, and their checked-in `.derived.ts` files.   |
| `test`                           | Tests of both packages and of the examples.                        |
| `bench`                          | The measurements behind the note on stack safety in `docs/ideas.md`. |

The generator never imports the runtime: it only writes its name into the
files it generates. The examples and the tests import the runtime by that
name, `@markandrus/effect-derive-runtime/...`, as a user's code does, and
the workspace links it into the root's `node_modules`.

# Tools

Everything runs TypeScript directly on Node.js 23.6 or later (type
stripping), so sources use erasable syntax only: no enums, namespaces or
parameter properties. Nothing has to be built first. The `exports` of the
runtime have a condition of our own, `effect-derive-source`, that leads to
`src/*.ts` instead of `lib`; the test scripts pass it to Node
(`node -C effect-derive-source`) and the root `tsconfig.json` to the
compiler (`customConditions`). Nobody else sets it, so a published package
resolves to `lib`.

```
pnpm install
pnpm generate         # regenerate example/*.derived.ts
pnpm generate:check   # the same with --check: fails when a checked-in output is missing or stale
pnpm typecheck        # both packages, example and test; then the runtime and example again, as below
pnpm test             # test/**/*.test.ts, about 25 seconds
pnpm test:all         # those, then all of them again on Effect 3, then test/**/*.slow.ts
pnpm check            # lint and format; pnpm fix applies what it can
pnpm build            # compile each package to its lib, as publishing does
```

The runtime is built twice, with plain `tsc`: `tsconfig.json` writes ES
modules to `lib/esm`, and `tsconfig.cjs.json` writes CommonJS to `lib/cjs`,
where the build also puts a `package.json` that says `"type": "commonjs"`,
so that Node.js and TypeScript read the `.js` and `.d.ts` files there as
CommonJS. Every entry of `exports` has an `import` and a `require`
condition, each with its `types`. `typesVersions` says the same about the
CommonJS declarations to TypeScript's `moduleResolution: node`, which does
not read `exports`. A build for each is safe because no module of the
runtime has state: there is no class, no symbol and no cache that the two
copies would disagree about. The tool is ES modules only.

The second pass of `pnpm typecheck` is `tsconfig.exact.json`: the runtime's
sources and `example`, with `exactOptionalPropertyTypes`,
`noUncheckedIndexedAccess`, `noUnusedParameters` and `noUnusedLocals`. A
project that has those on compiles the files
we generate, so they have to pass, and the runtime's sources are held to
the same. The generator's own sources and the tests are not held to
`noUncheckedIndexedAccess` (about 110 and 50 errors).

A file named `*.test.ts` is part of `pnpm test`. One named `*.slow.ts` only
runs in `pnpm test:slow` and `pnpm test:all`: `test/pack.slow.ts` packs both
packages and installs the tarballs with pnpm into projects in the temporary
directory, one for each configuration that the README says is supported: ES
modules and CommonJS, each module resolution, Effect 3, Effect 4 and no
Effect at all, and TypeScript 5.6. In each it runs the tool, which goes by
the project's `tsconfig.json` for the extension of the imports it writes,
compiles its output with the options of `tsconfig.exact.json` and without
`skipLibCheck`, and runs that. It needs
the packages it installs to be in pnpm's store or reachable on the network. The other files
in `test` are helpers.

`effect` is an optional peer dependency of the runtime, for `>=3.0.0 <5`.
The development dependency is Effect 4, and Effect 3 is installed next to it
under the name `effect-3`. Two scripts run against that one:

```
pnpm typecheck:effect3   # tsconfig.effect3.json maps `effect` to `effect-3`
pnpm test:effect3        # the fast tests, with test/effect3.ts as a resolve hook that does the same
```

Neither package imports `effect`, and neither does the generated code, so
that a project without Option and Effect in its types needs no file of it.
The runtime's `src/HKT.ts` (`TypeLambda`, `Kind` and `TypeClass`, as in
`effect/HKT`) and `src/dual.ts` are there for that reason.
`instances/Option` and `instances/Effect` are the exceptions, since they
have to build Effect's own values. `test/runtime.test.ts` fails on any other
import, and on a module of the runtime that its `exports` do not list.

The two encodings are the same structurally, which
`test/typeclass/interop.ts` states in types for both versions of Effect. The
one difference is `URI`, the symbol that keys the property which the `F` of
an instance is inferred from: across the two libraries `F` has to be
written. `test/typeclass/effect-typeclass.ts` shows that on the instances
of `@effect/typeclass`. That package is for Effect 3, so the file is left
out of `tsconfig.json` and checked by `pnpm typecheck:effect3` alone, and
`pnpm.peerDependencyRules` in the root `package.json` says that Effect 4
next to it is meant. A few tests import `effect/HKT` on purpose
(`test/typeclass/writer.ts`, `Monad.test.ts`), and so does `bench/impl.ts`,
which imports nothing of the packages.

# Words

The README has the [terms](README.md#terms) that the documentation, the
error messages and the comments use, and no others for the same things: type
parameter, position, record parameter, base functor, sort, carrier
and seed. A type parameter that is derived over is not a "hole", and a base functor
is not a "layer": a layer is one value of a base functor. `In`, `Out2`, `Out1` and `Target` are
the TypeLambda's four type parameters, as Effect calls them, and are named
directly where one is meant ("the TypeLambda's `Out1`"). Those of a type
that are none of the four are the type's remaining type parameters, which
the TypeLambda carries (`QueryTypeLambda<Tbl, Col>`).

In the generator, the properties of a record parameter, and the carriers in the
base functors of a family, are analysed as type parameters are, under their
keys. `TypeParam` in a Shape is any of the three.

# The pipeline

A source file goes through these steps, each a file in
`packages/effect-derive/src/derive`.

1. `derive.ts` reads the directives of a file, decides which type
   parameters each `@derive` is about and what its exports are called
   (`resolveTags`), and drives the rest. `deriveFiles` does this for every
   file of a run and hands each one the list of the others. Errors are
   collected, one for each declaration that fails, and thrown together as a
   `DeriveErrors`.
2. `directives.ts` parses the directives, and reports those that
   would otherwise be ignored: misspelt, malformed, in a block comment, or
   not directly above a type.
3. `analyze.ts`, the front end, turns a declaration and the type
   parameters that a derivation is over into a Shape. It works on syntax,
   through ts-morph, and uses the type checker only to resolve names.
4. `emit.ts`, the back end, names the functions, resolves the types a shape
   refers to, and declares TypeLambdas, the exported instance objects, base
   functors and the `fold` and `unfold` of a type.
5. `print.ts` writes the body of each function from a Shape, as plain
   recursive code: `map`, `contramap` and `imap` (one fold, `convert`),
   `reduce`, `reduceRightLazy` and `traverse`. It writes type arguments
   that TypeScript would infer; see
   [below](#why-generated-code-writes-type-arguments-out).
6. `Out.ts` collects the imports and declarations of one output file,
   checks that no two names clash, and renders the file; `layout.ts` then
   breaks the lines that are longer than 120
   columns. The printer writes every expression on one line and leaves the
   breaking to that step, which only ever turns the whitespace inside a pair
   of brackets, or before a `|` of a union, into line breaks.

## Shape

`Shape.ts` is the intermediate representation, and the place to
start reading. A Shape says where the type parameters that a derivation is
over occur in a type. Most derivations are over one, `A` below, and what is
said of `A` goes for each of several:

| Variant   | Meaning                                                            |
|:--------- |:------------------------------------------------------------------ |
| Const     | `A` does not occur                                                 |
| TypeParam | `A` itself, and which one                                          |
| Struct    | an object type or an intersection of them; only fields with `A`    |
| Tuple     | a tuple; every element, at most one of them a rest element         |
| Union     | object types told apart by a tag (a literal, `null`, `undefined`, a member of an enum), or without one by which property has a value |
| Choice    | a union told apart by `typeof`, `Array.isArray`, `null`, `undefined` |
| App       | another type constructor applied to something with `A`, in one type argument or several |
| Fn        | a function with `A` in its parameters, its result, or both         |

Choice covers both `T | null` and unions such as `string | A[] | { value: A }`.
Each of its cases is recognised by a runtime test; `rest` is the one member
that is whatever fails them all, which is where the objects go.

A Union has a `tag` that is switched on, or `null` for one, and then a test
for each case but the last (`Case.when`), tried in order: a property that
has a value in that member and is `null`, `undefined` or `never` in those
not found yet, or the other way around (`Analyzer.untagged`, which also says
in what order they are looked for). When one property finds every member, it
is the `tag` after all, with the member that has the value as the case
without values, `default`. A test of a property that is `A` in its
member needs `allowUnlawful`, and from it on each case has the member to
cast the value to (`Case.cast`), because TypeScript does not narrow a union
by a property whose type is a type parameter.

For a type with an `@allow-unlawful` directive, and for every type with the
`allowUnlawful` option, `rest` may be `A` itself: `A | null`, `a?: A`
and `A | string`. Nothing at runtime tells an `A` from the other members, so
such a `map` is not lawful, and otherwise `Analyzer.union`, `Analyzer.struct`
and `Analyzer.discriminate` reject these positions. `A` next to an object
type is rejected either way, since both would have to be `rest`. In a base
functor, where what is next to an object type or to another of its kind is
a child, the error is one of its own (`carriers` in `analyze.ts`): it says
that the carriers are what cannot be told apart, and shows the members
wrapped. In the
generated code a member that stays as it is next to `A` is cast to the
output type (`Printer.unchanged`), because TypeScript narrows `A` too
(`A & string`), which a literal type does not accept.

## Polarity

A Shape says where `A` is, not whether it is produced or consumed there. The analyzer does not track that: it analyses a parameter of a
function type exactly as it does the result, and Fn lists both. Polarity is
a property of a walk over the Shape, and there are two such walks.

`Emitter.variance` computes it, as two bits: `A` occurs in covariant
positions, which produce it, in contravariant ones, which consume it, in
both or in neither. TypeParam is covariant; Fn swaps the bits of its parameters; App passes on the bits of
its argument, swapped when the type it goes through consumes its parameter,
and in both places when it does both. How a referenced type varies
(`Emitter.through`) is what its `@instance` directives say, and otherwise the
variance of its own Shape. Since a type can refer to itself inside a
parameter (`type T<A> = { f: (t: T<A>) => A }`), `varianceOf` is a least
fixed point: every type starts at "neither" and is looked at again until
nothing changes.

`Printer.convert` writes `map`, `contramap` and `imap` as one fold with a
direction. Going `to`, a value of the type as written becomes one with `A`
replaced, and an `A` itself is converted by the function from `A` (`f` in
`map`, `to` in `imap`). Going `from` is the reverse, with the function into
`A` (`f` in `contramap`, `from` in `imap`). A function is
converted by a new function that converts its arguments in the opposite
direction, calls the old one, and converts the result in the same direction.
So a parameter of a parameter is back in the direction it started in, which
is why a type that takes a callback is Covariant. An App goes through the
target's `map` in the same direction, its `contramap` in the opposite one,
or its `imap` with a function for each.

The class decides which functions there are: Covariant has only the one for
`to`, Contravariant only the one for `from`, Invariant both. Needing the one
that is absent is the error (`Printer.fn`), reported where `A` occurs, with the
class that `variance` says the type does have. No polarity is rejected earlier,
so the error is always about the class asked for. `reduce`, `reduceRightLazy`
and `traverse` have no direction: they reject every Fn that takes parameters.

## Several type parameters

A derivation is over groups of type parameters (`Derivation.groups`,
`Analyzer.grouped`), and the function that is generated from it takes an
argument for each group. Its Shape is the result of one walk that classifies
every field against all of them: a TypeParam says which it is, by its index
in `Derivation.names`, which has the names of every group one after the
other. A Group is one of three things, and its `record` says whether its
argument is a function or a record of them:

- One type parameter. The argument is a function.
- Several, from `// @derive ... over A, B` with Covariant, Foldable or
  Traversable. The argument is a record, and the function for `A` is `f.A`.
- A record parameter: a type parameter constrained to an object type of the
  user's (`propertyKeys`). The group is then over its properties,
  `Group.keys`; one is written `P['Key']` (`Analyzer.typeParamAt`), and the
  argument is a record with a function for each. A record parameter is always a group
  of its own.

`map`, `reduce`, `reduceRightLazy` and `traverse` are over one group, and
their argument is `f`. `bimap` and `dimap` are over two, `f` and `g`
(`Printer.holders`). Two groups of one type parameter each are Bicovariant
and Profunctor (`Emitter.instanceOfTwo`); the `bimap` of a base functor has
whatever groups its two `map`s have ([below](#base-functors)). The printer
looks a type parameter up in one table, `Printer.fns`: the parameter of the
function that converts it, by direction, `f` and `g` both `to` for `bimap`,
`f` `from` and `g` `to` for `dimap`. `Printer.at` writes it, as `g` or as
`g.Expr`, and notes that the parameter is used: one that no part of the body
asked for is declared with an underscore (`parameters`), which is decided
from that and never from the text of the body. `self` is used when the
function tests it or finds something in it.

Variance is computed for each of the names (`Emitter.varianceOf` gives an
array), and a function for a record requires every one to be covariant.

An App has an Arg for every type argument with one of them in it, and lists
the record parameters that it is given whole, `Select<P>`, in `App.recordParams`. With one
Arg and no record parameter, it is as it always was: the target's function over that
parameter. Otherwise, for a target of the user's, `App.together` is the
target's own derivation over all of those parameters, in groups that follow
ours (`Analyzer.reference` says how), and the printer calls its one function
(`Printer.together`) with an argument for each of its groups: the record at
hand for a record parameter; a function that converts what the parameter is applied to
for one type parameter; and for several a record of those
(`Printer.functions`), which is the record at hand where the names agree.
So a function of two is called with two functions (`bimap`, or `dimap` when
the target varies that way), a keyed one with a record, and the `bimap` of a
part of a base functor with `f` and `g` as they are. Where there is no such
function, a type of the standard library or one with `@instance` directives,
`convert` goes through the instances one argument after the other, and
`reduce` and `traverse` are an error (`Printer.whole`), because the
instances would not visit the values in the order of the fields.

A derivation over one type parameter that is in several type arguments of one
of the user's types, `Pair<A, A>`, goes through that type's function over all
of them, with a record that has the same function for each.
A keyed function has no class, so it gets no TypeLambda and no instance
(`Emitter.functionOf`), and another file of the run imports the function
itself. `reduce` and `reduceRightLazy` take a function for some of them
(`Printer.record` with optional properties); where one has none,
`reduce` leaves the accumulator and `reduceRightLazy` goes on to the rest.

## The TypeLambda's type parameters

`Emitter.assign` makes the type parameter that is derived over the
TypeLambda's `Target`, and the last of the other type parameters its `Out1`
and `Out2` (and `In`, for a Profunctor). The ones that are left over stay
under their own names, and `Emitter.lambda` declares them as type parameters
that the TypeLambda carries, with their constraints. A Lambda
therefore has a `ref`, such as `QueryTypeLambda<Tbl, Col>`, and `params`, and
`Emitter.instance` writes an instance of such a type as a function of them.
A type that fits has no `params`, and is written as it always was.

## References are kept, not expanded

When a field refers to another generic type, such as `Maybe<A>` or
`ReadonlyArray<Foo<A>>`, the analyzer does not look inside that type. It
records an App node with a Target: the type's name, its declaration when it
is one of the user's, and which of its parameters the argument with `A` is
for. The
emitter resolves the Target when it generates code, for the class that
`through` says the target has, in this order (`Emitter.resolve`):

1. an `@instance` directive of the file;
2. a built-in instance, from the table `builtins` in `emit.ts`: Array,
   ReadonlyArray, Record, Map, ReadonlyMap, Set, ReadonlySet, Promise and
   Effect's Option. An entry says which module of the runtime has the
   instances, and for a class the type has no lawful instance of, why;
3. the function of the target, which is one of the user's types
   (`Emitter.ensureFunction`): imported from the output of another file of
   the run, when the target is declared there with a `@derive` for this
   class and type parameter, and otherwise a private helper, derived on
   demand from the target's own Shape. Another file's instances are never
   used: a plain function calls plain functions;
4. otherwise an error that shows the `@instance` line to add.

Expanding the alias instead would be simpler to analyse and wrong in three
ways: a recursive type has no finite expansion; the generated code would
repeat a type's body at every use instead of calling one function; and there
would be nowhere to substitute a hand-written or imported instance. Keeping
the reference is also what lets recursion at a different type argument
(`PerfectTree<[A, A]>`) work, since the helper is an ordinary generic
function.

The exception is deliberate: to find a discriminator, to tell union members
apart at runtime and to list the properties of an intersection, the analyzer
does look through aliases (`tagsOf`, `kindsOf`, `membersOf`). Those questions
are about what a value is, not about where `A` is.

## Base functors

A base functor is not a different analysis. `Emitter.baseFunctor` rewrites
the type's source text, with the recursive references replaced by a new type
parameter and without its comments (`rewrite`, which every piece of type
text in the output goes through), into a scratch source file and derives over that parameter there.
Types that the recursion goes through are rewritten into the same file, as
copies. In the output, a type parameter that an alias no longer mentions is
declared with an underscore (the end of `Emitter.cut`); the scratch file
keeps the names, since the functions are derived from it. Foldable and Traversable are tried in a scratch emitter and dropped
when the shape does not allow them. Errors raised in the scratch file are
reported at the field of the user's declaration that they are about, and in
its terms (`origins` in `analyze.ts`).

`Emitter.bimapOf` adds the `bimap` of a base functor, as Haskell's
recursion-schemes has it. For a single type that is when the type has a
`map` under its own name (`mapped` in `derive.ts`), and it is over what
that `map` is over. A family with type parameters has it for every sort,
over all of them, whatever the sorts derive: the record says what the type
parameters are. It is the function of the derivation over two groups:
those type parameters, and the children. So it is one walk over a layer in
every form, and takes what each of the two `map`s takes: with one type
parameter each, two functions, which is the derivation that Bicovariant
has, and its instance; with several type parameters, a record parameter or the sorts
of a family, a record for that group, and no instance. A part of the base
functor (`SqlF_Call`) gets a `bimap` of its own, a helper, also when it has
nothing of one group, and that parameter then has an underscore. The `map`
over the first, named `mapExprFOverP` as any derivation that is not over the
last type parameter is, is exported with it, and `bimap` does not call it:
it is what changes the type's own parameters in one layer and leaves the
children. Both are tried in a scratch emitter, and left out when the base
functor is not Covariant in the first. For a family they are tried for all
its base functors at once, and any DeriveError leaves them all out, since
no directive asked for them: a type parameter that is consumed, one in an
unlawful or unsupported position, and a record parameter next to other type
parameters, which would be a third group. `Analyzer.grouped` forgets a
derivation whose analysis failed, so that a directive which asks for the
same one later gets the error and not an empty Shape. A part of a base functor that is
given a record parameter and has nothing of the derivation in it gets no function: the
printer leaves the value as it is (`Printer.inert`).

## Families of types

A record with a `// @family` directive is a family, and only the directive
says so (`familyTag` in `directives.ts` is the one place that spells it;
`Emitter.sortsOf` reads it and checks the record). The base functors of a
family are derived over a record of carriers, as over a record parameter, and are made
from the two things above:

- `Emitter.cut` is what `baseFunctor` and `family` share. It writes the
  scratch file: each root as an alias with the references to the roots
  replaced, and a copy of every type that lies between two roots. A base
  functor has one root, replaced by `X`. A family has a root for each sort,
  replaced by `R["Sort"]`, where `R` is one more type parameter that is
  constrained to the record of sorts (`SyntaxSorts`), declared in the same
  file.
- In that file the base functor of a sort is a type with a parameter that
  is constrained to a record, so `Analyzer.derivation` and the printer treat
  it as one with a record parameter (`propertyKeys`), and its `map`, `reduce`,
  `reduceRightLazy` and `traverse` are the keyed functions, with nothing
  written for families in `print.ts`.
  A copy takes `R` whole, as `Select<P>` takes `P`.

What `Emitter.family` adds is text: the record of sorts, the interface of
the base functors and its TypeLambda, whose `Target` is the record of
carriers, the instances (`familyInstance`), and `cataX` and `anaX`. The one
cast in the generated `cata` is explained there. `reduce` and `traverse` are
tried in a scratch emitter for each base functor on its own
(`whenSupported`), so one that cannot be folded or traversed costs the
others nothing; the `Traversable` of the instances is declared when every
one has a `traverse`, since a `TraversableFamily` needs them all.

In the runtime, `typeclass/CovariantFamily.ts` has the encoding: `Layer` is
the functor of the family applied to a record of carriers, at one sort, which
is that sort's base functor at those carriers. The
schemes in `RecursiveFamily.ts` and `CorecursiveFamily.ts` are those of
`Recursive.ts` and `Corecursive.ts` with a function for each sort, built by
`forEachSort` in `internal/family.ts` (a file the package does not export),
which holds the only casts: the keys of a record as its
sorts (`Reflect.ownKeys`, so that a sort named by a symbol is one), and the
record that the loop has filled. The type of a pair in
`CofreeFamily` is an alias of its own (`CofreeOf`) so that the compiler
does not work out a `Layer` while it is still working out the record that
it is at.

## Scratch source files

The analyzer reads syntax, so two things that are not syntax of the
declaration at hand are first written out as text, into a source file that
exists only in the ts-morph project, and analysed there:

- a base functor, and those of a family (above), in `Emitter.cut`;
- a declaration that leaves something out, in `Emitter.flatten`: type arguments
  left to a default that depends on the others (`leavesOut`) and `this` are
  written out (`Emitter.complete`), and an interface with an `extends`
  clause has its own members and the inherited ones, with the type arguments
  of each `extends` filled in, as one object type. `Analyzer.body` returns
  that in place of the declaration, and its base functor is made from it. An
  error in such an alias is reported through `expanded`.

An error raised in a scratch file is reported in the user's file: at the
field for a base functor (`origins`), and for a flattened interface at the
property as it is declared, which may be in an interface that it inherits
from, in another file (`scratchMembers`; `flattened` for what is not in a
member). `scratchMembers` also says which members are inherited from a
declaration with an `@allow-unlawful` directive: the directive is about the
declaration it is above, so `Analyzer.struct` accepts what is in such a
member whatever type inherits it, and `Emitter.cut` carries that over to
the copy of a flattened interface in a base functor.

## Names

Generated functions are named after the exports of their type: `mapList`
goes with ListInstances, and `mapTheseLeft` with a derivation named
`as TheseLeft`. `deriveOne` therefore gives every derivation that has a
directive its name (`Analyzer.name`) before anything is generated; one
without a directive is named by `Analyzer.nameOf`, after its type and, when
it is not over the last type parameter alone, the parameters it is over
(`mapArmOverCF`). A
function is exported when a directive asks for its class, and is a private
helper otherwise; `Emitter.ensureFunction` turns a helper into an export
when the directive comes later in the file. A function that another one
calls is given its name while that one is written, and is written after it
(`Emitter.write`), not inside it: a chain of a few hundred types that refer
to one another would otherwise overflow the stack. The file still has each
function after the ones it calls. `Emitter.varianceOf` and
`Analyzer.typeParamIn` stay shallow for the same reason. Constants inside a function,
such as `traverseReadonlyArray`, are reserved through `Out.reserve`, so that
they do not shadow a function of the file.

## Why generated code writes type arguments out

Nothing in the generated code needs a type argument to be correct:
TypeScript infers every one of them. They are written because inferring
them is what makes a large group of types that refer to one another slow to
check, and a generated file is checked on every build of the user's. Three
places write them, and a new call that the printer learns to write should
be measured the same way.

- A call from one generated function to another, `mapList<A, B>(x, f)`
  (`Printer.typeArgs`): those of the type, then what the call puts in place
  of the type parameters it is over, or the accumulator's type, or the applicative's. On 153
  types of one type parameter that refer to one another, with Covariant,
  Foldable and Traversable, tsc 7.1.2 checks the output in 4.08 seconds
  without them and in 0.22 with.
- The `map` of an array, `self.args.map<Expr<B>>(x => ...)`
  (`Printer.elementArg`): the type of the elements after the conversion.
  Without it TypeScript infers the argument from the callback and from the
  type that the result is returned as. On a family of 153 types with a type
  parameter, whose base functors have two (`P` and `R`), tsc 7.1.2 checks the output
  in 1.72 seconds without it and in 0.37 with. It is written for every
  array, also where the callback is `a => f(a)`, so that the output has one
  form.
- A function that is handed to an instance,
  `makeCovariantAt<ListTypeLambda>(mapList<"A", "B">)`
  (`Emitter.atMarkers`). Handed over as it is, to `make`, a generic function
  meets a generic parameter, and TypeScript infers the one signature from
  the other. For a type alias that takes working out how the alias varies
  in its parameters, which for a union with two or more of them walks every
  type that it refers to, once for each instance: 150 types of two type
  parameters that refer to one another in a chain, with Covariant alone,
  are 1,364,000 types and 1.58 seconds on tsc 7.1.2, and on 5.9.3 and 6.0.3
  300 errors, "Excessive stack depth comparing types". So the function is
  written at marker types, literal types that stand for any type, and
  `makeAt` of the runtime has the method of the class at the same ones.
  The two are then the same type, nothing is inferred, and a function for
  another type or another type parameter is still an error on that line
  (`test/example/markers.test.ts`): 39,000 types, 0.04 seconds, and no
  errors. With Foldable and Traversable too it is 1,495,000 types and 1.78
  seconds before, 167,000 and 0.22 after; for a bushy group of the same
  size 623,000 and 0.59 before, 85,000 and 0.11 after; and the 153 types of
  one type parameter of the first bullet go from 177,000 types to 159,000.
  `traverse` is handed over as `F => traverseList(F)<...>`, because its
  type parameters are those of the function that it returns. The instances
  of a family are written the same way, with `Markers` of the runtime for
  the carriers: on a family of 153 types and 30 sorts, 767,000 types and
  2.25 seconds before, 354,000 and 1.78 after. The markers have to be
  written exactly as the TypeLambda applies the type, `"E" & Phase` for a
  parameter with a constraint: a type that is merely equal is compared
  member by member, which is the cost again.

`Recursive` and `Corecursive` are not written this way and cannot be:
`project: t => t` is checked by comparing a type with its base functor at
itself, which are two types, and that comparison is what the line is for.
In a large family it is most of what is left, and on TypeScript 5.9 and
6.0 it is where a family of 153 types still fails: measured in December
2026, with 5 sorts, 24 errors in `cataX`, `anaX`, Recursive and Corecursive
on 5.9.3 and on 6.0.3 (17 of them TS2321), and none on 7.1.2. The other
case that is left is in a user's code: `make<T0TypeLambda>(mapT0)`, which
infers as the generated files once did, is TS2321 on those two versions from
a chain of 24 types of two type parameters on. Neither version is part of
the tests; `docs/types.md` has both cases under "At compile time".

The argument of an array's `map` is left out for an element type that names
a type which is not exported, because the file may have no other need to
import that type, and for one that is written inline and is longer than
`maxElement` characters. A call through an instance, such as
`OptionCovariant.map(x, f)`, has none: its type parameters are those of
the class (`R`, `O`, `E`, `A`, `B`), which would not read as anything. In
`traverse` the types are
pinned already: `F.of` has its type arguments, and every callback of
`F.map` has its result type.

# Adding a kind of field

1. Add a variant to Shape, or a field to an existing one.
2. Produce it in `Analyzer.shape` in `analyze.ts`. Reject what cannot be
   handled with a DeriveError that names the node; never fall through to
   Const for something that mentions `A`.
3. Handle it in `convert`, `reduce`, `right` and `traverse` in `print.ts`,
   and in `Emitter.variance`. The compiler lists the `switch` statements for
   you. `traverse` needs the exact output type of every sub-expression, which
   is what `outText` is for; `convert` asks `side` for a type, since the
   direction decides which side has `A` replaced.
4. Add a field to `example/Complex.ts` (or to `example/Field.ts` when it
   needs `@allow-unlawful`), run `pnpm generate` and read the diff, then add
   samples to `test/example/laws.test.ts`, an arbitrary to
   `test/example/properties.test.ts`, and unit tests of the generated text
   and of every new error to a file in `test/derive`. If the new kind can
   hold a recursive value, add it to `example/Knot.ts` and a sample to
   `test/example/positions.test.ts` as well.

A type that only needs an instance, not new syntax, is a smaller change: an
entry in `builtins` in `emit.ts`, a module in the runtime's `src/instances`,
an entry for it in the `exports` of the runtime's `package.json`, and its name
in `objects` in `analyze.ts` if its values are objects.

Things that could be added this way:

- built-in instances for Effect's Chunk, Either and HashMap;
- optional tuple elements (`[A, B?]`);
- a union inside an intersection, by distributing the intersection.

Things that cannot be supported, because the positions of `A` are not known
from the syntax:

- a conditional type over `A` (`A extends string ? X : Y`), and a mapped
  type over it (`{ [K in keyof A]: ... }`): what the type is depends on what
  `A` is, so there is no fixed set of positions to apply `f` at;
- `A` as a record key (`Record<A, string>`): changing keys can merge
  entries, which no `map` that obeys the laws does, and keys are also read
  back as strings at runtime;
- a type parameter applied to arguments, which TypeScript cannot express
  directly (`F<A>` for a parameter `F`); the `Kind<F, ..., A>` encoding of it
  would need an instance for `F` passed in at runtime, which a derived
  instance has no parameter for.

# Tests

- `test/derive`: unit tests of the deriver on small in-memory sources.
  `directives.test.ts` has the directives, the names of what is generated
  and `@instance`; `files.test.ts` imports and reuse of instances across
  files; `shapes.test.ts` the generated text for unions, functions,
  intersections, unlawful positions and families of types;
  `variance.test.ts` function parameters, Contravariant, Invariant, the
  classes over two parameters and `reduceRightLazy`; `several.test.ts` types
  with more parameters than a TypeLambda has, `bimap` and `dimap` in
  one pass, and derivations over several type parameters and over a record parameter;
  `families.test.ts` the `// @family` directive: the base functors, their
  `bimap`, the fold and unfold, and every error; `types.test.ts`
  constraints, inheritance, discriminators, the standard library's types,
  `@allow-unlawful` and the fold and unfold; `rejects.test.ts` every rejected
  input with its message and location; `layout.test.ts` line breaking.
- `test/cli.test.ts`: the command line, run as a process.
- `test/examples.test.ts`: that the files in `example` are up to date.
- `test/runtime.test.ts`: that the packages and the generated examples
  do not import `effect`, but for the two instance modules, which version of
  Effect a run has loaded, the `exports` of the runtime, and `dual`.
- `test/typeclass/interop.ts` and `effect-typeclass.ts`: types only, never
  run; see [Tools](#tools).
- `test/pack.slow.ts`: the packages as published (see above).
- `test/laws.ts`: `checkLaws`, the functor and traversable laws and the
  agreement of `map`, `reduce`, `reduceRightLazy` and `traverse` on one sample;
  `checkLawsOn`, the same as a fast-check property over generated samples and
  functions; identity and composition for `contramap`, `imap`, `bimap` and
  `dimap`; `checkRecursionLaws`, for `cata`, `ana` and `hylo`;
  `checkBaseFunctorLaws`, for the `bimap` of a base functor, the fold after
  a `map` as one fold, and `hoist`; and `checkFamilyLaws`, the laws of
  `checkRecursionLaws` at every sort of a family.
- `test/example/laws.test.ts` and `types.test.ts`: `checkLaws` on hand-picked
  values of every example type, and assertions about specific results.
- `test/example/positions.test.ts`: the same for types that have themselves
  in every kind of position, and the test that documents the call stack
  overflowing on a deep structure.
- `test/example/properties.test.ts`: `checkLawsOn` for every example type and
  base functor and for the built-in instances. Recursive values are
  generated with `anaM` in fast-check's Arbitrary monad. It also holds the
  tests that document known failures: composition with `@allow-unlawful`,
  arrays with holes, prototypes and class instances not being kept, and
  `this` in a mapped function field.
- `test/example/recursion.test.ts`: recursion schemes over derived base
  functors.
- `test/example/variance.test.ts`: the laws of the classes above on the
  examples that hold functions, which are compared by calling them.
- `test/example/several.test.ts`: the functions over several type
  parameters and over a record parameter, on the examples Phase, Several and Query:
  that they agree with the functions over one type parameter, the laws for
  each, and the order of visits.
- `test/example/markers.test.ts`: that an instance line is still checked.
  Functions that are not the method of the class for that TypeLambda are
  handed to `makeAt` under `@ts-expect-error`, so `pnpm typecheck` fails if
  one of them is accepted.
- `test/example/families.test.ts`: the families Syntax, Parity and Sql:
  folds with a carrier for each sort, the laws, that a sort and its base
  functor at the family are assignable to each other, and that the fold of
  Parity agrees with the fold of Even.
- `test/typeclass`: the runtime on its own: the schemes on hand-written
  instances, those with effects in `recursion.test.ts` (in Identity and in
  Option) and `monadic.test.ts` (the order of the effects, in a writer monad), those of a family
  in `families.test.ts` (on a hand-written family, and on a family of one
  sort against the schemes of the one type), Free and Cofree, the Monad laws, the instances for Map, Set,
  Promise, Task and Effect, and in `Foldable.test.ts` the lazy fold: where
  it stops, what it calls, and how much stack it takes.

Most of the time of `pnpm test` goes to `test/cli.test.ts` and `test/derive`.
Run `pnpm test:all` before you push.

fast-check 5 is asynchronous: `fc.assert` returns a promise, and a test that
does not await or return it passes whatever the property does.

`pnpm typecheck` matters as much as `pnpm test`: it is what proves the
generated code in `example` is well typed. After changing the generators, run
`pnpm generate` and read the diff.

# Benchmarks

`bench` holds hand-written recursive, explicit-stack and trampolined versions
of `map`, `reduce` and `traverse` for List and Expr, and `bench/explicit` a
prototype of generated code with an explicit stack, which uses the runtime's
types and schemes for comparison. They are what the note on stack safety in
`docs/ideas.md` rests on.

```
node bench/check.ts                 # the variants agree; where the recursive ones overflow (about 5 s)
node -C effect-derive-source bench/explicit/check.ts
node bench/run.ts                   # every group
node bench/run.ts --list            # group ids
node bench/run.ts --filter=expr-map # only groups whose id contains the text
```

`bench/README.md` describes the method, has the results of three runs, and
says which of the numbers are stable enough to rely on.

# Publishing

Each package is published from its own directory with `pnpm publish`, the
runtime first. `prepack` builds `lib`, and for the tool copies the README of
the repository next to its `package.json`. `files` in each `package.json`
says what goes into the tarball: `lib`, `src` (for the source maps and
declaration maps) and, for the tool, `bin`.
