# Tools

The project runs TypeScript directly on Node.js 23 or later (type stripping),
so sources must use erasable syntax only. `pnpm build` compiles to `lib` for
publishing. `pnpm test:effect3` needs Node.js 23.5 or later, for
`module.registerHooks`.

```
pnpm install
pnpm generate    # regenerate example/*.derived.ts and example/lax, and example/trampoline from the same sources;
                 # the warnings about example/Parcel.ts in trampoline mode are expected
pnpm generate:check   # the same commands with --check: fails when a checked-in output is missing or stale
pnpm typecheck   # src, example and test
pnpm test        # the fast tests: every test file but *.slow.ts
pnpm test:all    # those, the slow ones, and then all of them again on Effect 3
pnpm check       # lint and format; pnpm fix applies what it can
```

`effect` is a peer dependency, for `>=3.0.0 <5`. The development dependency
is Effect 4, and Effect 3 is installed next to it under the name `effect-3`.
Two scripts run against that one:

```
pnpm typecheck:effect3   # tsconfig.effect3.json maps `effect` to `effect-3`
pnpm test:effect3        # every test file, with test/effect3.ts as a resolve hook that does the same
```

`src` and the generated code import `effect` for its types only, so that
nothing of it is loaded when derived code runs. `src/runtime/dual.ts` is there
for that reason, and `src/instances/Option.ts` is the one exception, since it
has to build Effect's Options. `test/runtime.ts` fails on any other import.

# The pipeline

A source file goes through four steps.

1. `src/derive/derive.ts` reads the `// @derive` and `// @instance`
   directives of a file, decides which type parameter each `@derive` is about
   and what its exports are called (`resolveTags`), and drives the rest.
   `deriveFiles` does this for every file of a run and hands each one the
   list of the others.
2. `src/derive/analyze.ts`, the front end, turns a declaration and one of its
   type parameters (the hole) into a Shape. It works on syntax, through
   ts-morph, and uses the type checker only to resolve names.
3. `src/derive/emit.ts`, the back end, names the functions, resolves the
   types a shape refers to, and declares TypeLambdas, the exported instance
   objects and base functors. The body of each `map`, `reduce` and `traverse`
   comes from a backend in `src/derive/backend`, chosen with `--recursion`;
   see [Backends](#backends).
4. `src/derive/Out.ts` collects the imports and declarations of one output
   file, checks that no two names clash, and renders the file.

`src/typeclass`, `src/instances`, `src/data` and `src/runtime` are the
runtime that generated code imports.

## Shape

`src/derive/Shape.ts` is the intermediate representation, and the place to
start reading. A Shape says how the hole occurs in a type:

| Variant | Meaning                                                              |
|:------- |:-------------------------------------------------------------------- |
| Const   | the hole does not occur                                              |
| Hole    | the hole itself                                                      |
| Struct  | an object type or an intersection of them; only fields with the hole |
| Tuple   | a tuple; every element, at most one of them a rest element           |
| Union   | object types told apart by a literal-typed property                  |
| Choice  | a union told apart by `typeof`, `Array.isArray`, `null`, `undefined` |
| App     | another type constructor applied to something with the hole          |
| Fn      | a function with the hole in its result only                          |

Choice covers both `T | null` and unions such as `string | A[] | { value: A }`.
Each of its cases is recognised by a runtime test; `rest` is the one member
that is whatever fails them all, which is where the objects go.

With the `allowUnlawful` option, `rest` may be the hole itself: `A | null`,
`a?: A` and `A | string`. Nothing at runtime tells an `A` from the other
members, so such a `map` is not lawful, and without the option
`Analyzer.union`, `Analyzer.struct` and `Analyzer.discriminate` reject these
positions. The hole next to an object type is rejected either way, since both
would have to be `rest`. In the generated code a member that stays as it is
next to the hole is cast to the output type (`Recursive.same`), because
TypeScript narrows the hole too (`A & string`), which a literal type does not
accept.

## References are kept, not expanded

When a field refers to another generic type, such as `Maybe<A>` or
`ReadonlyArray<Foo<A>>`, the analyzer does not look inside that type. It
records an App node with a Target: the type's name, its declaration when it
is one of the user's, and which of its parameters carries the hole. The
emitter resolves the Target when it generates code, in this order
(`Emitter.resolve`):

1. an `@instance` directive of the file;
2. the instances exported by another file of the run, when the target is
   declared there with a `@derive` for this class and type parameter;
3. a built-in instance (Array, ReadonlyArray, Record, Effect's Option);
4. a private helper function, derived on demand from the target's own Shape;
5. otherwise an error that shows the `@instance` line to add.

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
are about what a value is, not about where the hole is.

## Base functors

A base functor is not a different analysis. `Emitter.baseFunctor` rewrites
the type's source text, with the recursive references replaced by a new type
parameter, into a scratch source file and derives over that parameter there.
Types that the recursion goes through are rewritten into the same file, as
copies. Foldable and Traversable are tried in a scratch emitter and dropped
when the shape does not allow them. Errors raised in the scratch file are
reported at the user's declaration (`origins` in `analyze.ts`).

# Backends

A backend generates the function for one type and one class. It is the only
part that knows how the function recurses.

```ts
interface Backend {
  /** The source text of the function named `ctx.name`, and of any others it needs. */
  emit(cls: 'Covariant' | 'Foldable' | 'Traversable', ctx: Context): string
  /** The variant that is `map` and `traverse` in continuation-passing style, for a base functor's instances. */
  readonly schemeVariant?: string
}
```

`Context` (`src/derive/backend/Backend.ts`) is what a backend may ask of the
emitter: the name to define and the derivation (`ctx.d`, with its Shape);
fresh type parameter and local variable names; the text of a type as written
(`inText`) and with the hole replaced (`outText`); `resolve`, which says
whether a referenced type is an instance object or one of the file's own
types; `ensure`, which has the function of such a type generated and returns
its name; `declare`, to reserve the name of a further private function;
`import` and `runtime` for imports; and `warn`, for a warning about the
generated code. Everything else, including the names and
types of what a file exports, is the emitter's and is the same for every
backend.

A backend may need the function of a type in more than one form. It asks for
a *variant* by name, with `ctx.ensure(cls, d, variant)` for a type of the
file and `resolved.derived.variant(variant)` for a type that another file of
the run derives; the emitter names the function (`mapList_K` for the variant
`K`), calls the backend again with `ctx.variant` set, and for the other file
has that file's output export it. Because a file's exports then depend on
what other files ask of it, `deriveSourceFiles` in `derive.ts` generates all
files of a run again until nobody asks for anything new (`Demands`).
`schemeVariant` names the variant that a base functor's Covariant and
Traversable instances are built from besides the plain function, as their
`mapKK` and `traverseKK`.

There are two backends, in `src/derive/backend`:

- `recursive.ts` generates `map` and `traverse` as one expression and
  `reduce` as statements, calling the functions of other types directly. Its
  output for the examples is what `example/*.derived.ts` holds.
- `trampoline.ts` generates stack-safe code. For a type that cannot reach
  itself it returns what `recursive.ts` generates. For one that can, the
  function the instance holds only starts a run, and the work is in a *step
  function* in continuation-passing style, which exists in two variants:
  - `K` takes the same `f` as the plain function, and a continuation `k` for
    its result. Wherever the walk enters a value of a type that leads back,
    it returns a function that makes the call, and `run`
    (`src/runtime/Trampoline.ts`) calls those one after the other.
  - `KK` is for when `f` itself is where the recursion comes back in: a
    generic type applied to something that recurs (`Slot<Chain<A>>`), or a
    base functor, whose `f` is the fold. There `f` takes a continuation too,
    and is polymorphic in the answer type so that the same `f` serves nested
    runs. Option and Record have hand-written `KK` forms in `src/instances`
    (`OptionKK`, `RecordKK`); arrays are looped over in place.

  `KK` is also the form that the recursion schemes need. Covariant and
  Traversable have an optional member for it, `mapKK` and `traverseKK`, and
  the instances of a base functor are built with both functions:
  `makeCovariant<ListFTypeLambda>(mapListF, mapListF_KK)`. The schemes in
  `src/typeclass/Recursive.ts` and `Corecursive.ts` read `mapKK` from the
  base functor of the instance they are given (`T.F`), and `cataM` reads
  `traverseKK` from the Traversable it is given; with the member they run on
  the trampoline, and without it they recurse plainly. Recursive and
  Corecursive themselves are `{ F, project }` and `{ F, embed }` in both
  modes. The instances of other types do not carry the member, even where a
  `KK` function exists for them: whether it exists depends on what the other
  files of the run ask for, and no scheme would read it.

The invariant of `trampoline.ts`: **text from the recursive generator is only
used for a part of a shape that cannot lead back to the function being
generated.** `Steps.leads` decides that (the type itself, a type that reaches
it, in this file or another, and in `KK` form the hole), and every use of the
recursive generator goes through `Steps.plain`, which throws an internal
error for a part that leads back.

There is one exception, and it is a case of its own in the code, not a gap in
that check: a part that leads back and cannot be written in steps, which
today means it goes through an `@instance`. `Steps.callee` returns
`{ onStack }` for it, from `Steps.onStack`, which is the only place that
decides this and which warns every time (`ctx.warn`). The three walks then
call the instance's own method with an ordinary function from
`Steps.reentry`: one that starts a run of its own, of `f` in `KK` form and
otherwise of steps generated for what the type is applied to. None of that
text comes from the recursive generator, and none of it goes through
`Steps.plain`. The recursion is on the call stack at that place and nowhere
else. There is no silent fallback: code that does not go through
`Steps.plain` or `Steps.onStack` for a part that leads back is a bug.

Warnings are collected by the emitter (`Emitter.warnings`, one for each
message) and returned with a file's output; with the `failOnWarning` option the
emitter throws them instead, as the `DeriveError` they are. A base functor's
trial emitter hands its warnings on only when the trial succeeds, like its
demands. `deriveSourceFiles` returns the warnings of the last time round its
loop, so generating a file again does not repeat them, and the command line
prints each message once for a run.

Things in `trampoline.ts` that are easy to get wrong:

- Order of evaluation. The recursive code is one expression, evaluated left
  to right. Once part of it happens after a suspension, everything written
  before that part has to be computed before it too, so `sequence` and
  `product` bind a value to a variable whenever something later suspends.
  `test/example/deep.ts` compares the order of every call across the modes.
- Repetition. The code after a union would be printed once in every branch,
  and so on for every union after it. `join` gives it a name instead.
- Calling a continuation. A continuation that the code was handed (`k`,
  `done`) returns to the trampoline before it does anything, so it may be
  called, or passed on as it is in a tail call, from anywhere. One that
  `join` named does its work when called; passing it on as some other
  function's `k` makes a chain of direct calls as long as the structure on
  the way back. `Steps.call` therefore passes a continuation on by name only
  when it is in `given`, and wraps any other in a function that returns a
  step.
- Loops. An array is walked by a local function that is called again for the
  next element. From a continuation that the trampoline called, it calls
  itself; from anywhere else it returns a step that does, because an element
  that did not suspend would otherwise add a level of nesting for every
  element before it. The `direct` flag on a continuation says which case it
  is.

`test/example/deep.slow.ts` measures the depth of the call stack inside `f`,
the applicative and the algebras for two sizes of every example structure, and
fails if the larger one is deeper; a mistake of the last two kinds shows up
there, and on the structures a few hundred thousand levels deep in the same
file.

To add a backend, implement `Backend`: `recursive.ts` shows the smallest
complete one, and its `Recursive` class can be reused for the parts of a
shape that need no special treatment. Then add it to `backends` in
`backend/index.ts`, which is where `--recursion` and the `recursion` option
look names up, and extend `pnpm generate` and `generate:check`, the `runs` in
`test/examples.ts` and `test/example/derived.ts` so that the examples are
generated and tested in the new mode. A backend must not handle a shape by
silently doing something that has other properties than it advertises: throw
a `DeriveError` for what it cannot do, and call `ctx.warn` where the code it
generates is correct but falls short of what the mode promises.

# Adding a kind of field

1. Add a variant to Shape, or a field to an existing one.
2. Produce it in `Analyzer.shape` in `analyze.ts`. Reject what cannot be
   handled with a DeriveError that names the node; never fall through to
   Const for something that mentions the hole.
3. Handle it in `map`, `reduce` and `traverse` in `backend/recursive.ts`,
   and in the three of the same names in `backend/trampoline.ts`, as well as
   in `reaches` there, which has to know whether a value of the new kind can
   contain the type being derived. The compiler lists the `switch` statements
   for you. `traverse` needs the exact output type of every sub-expression,
   which is what `outText` is for.
4. Add a field to `example/Complex.ts` (or to `example/lax/Field.ts` when it
   needs `--allow-unlawful`; `pnpm generate` runs the tool once for each
   directory, and so does the up-to-date check in `test/examples.ts`), run
   `pnpm generate` and read the diff, then add samples to
   `test/example/laws.ts`, an arbitrary to `test/example/properties.ts`, and
   unit tests of the generated text and of every new error to
   `test/derive.ts`. Those two test files run once for each `--recursion`
   mode; if the new kind can hold a recursive value, add a sample to
   `test/example/deep.slow.ts` as well.

A type that only needs an instance, not new syntax, is a smaller change: an
entry in `builtins` in `emit.ts` and a module in `src/instances`. For
trampoline mode the module also needs a `KK` object like `OptionKK`, listed
in `builtinKK` in `backend/trampoline.ts`; without one, a type that recurs
through the new instance does so on the call stack in that mode, with a
warning.

Things that could be added this way:

- built-in instances for Map (over its values), Set and Promise (Covariant
  only), and Effect's Chunk, Either and HashMap;
- optional tuple elements (`[A, B?]`);
- interfaces with an `extends` clause, by collecting inherited members;
- a union inside an intersection, by distributing the intersection.

Things that cannot be supported, because the hole's positions are not known
from the syntax:

- a conditional type over the hole (`A extends string ? X : Y`), and a mapped
  type over it (`{ [K in keyof A]: ... }`): what the type is depends on what
  `A` is, so there is no fixed set of positions to apply `f` at;
- the hole as a record key (`Record<A, string>`): changing keys can merge
  entries, which no `map` that obeys the laws does, and keys are also read
  back as strings at runtime;
- a type parameter applied to arguments, which TypeScript cannot express
  directly (`F<A>` for a parameter `F`); the `Kind<F, ..., A>` encoding of it
  would need an instance for `F` passed in at runtime, which a derived
  instance has no parameter for.

The hole in a function parameter is a different case: it is rejected today,
and would be handled by deriving another class (Contravariant or Invariant;
see `docs/ideas.md`), not by a new kind of field.

# Tests

- `test/derive.ts`: unit tests of the deriver on small in-memory sources: the
  generated text for each feature, every rejected input with its message,
  and reuse of instances across files.
- `test/cli.ts`: the command line, run as a process.
- `test/examples.ts`: that the files in `example` are up to date, and what
  the two modes' outputs have in common.
- `test/runtime.ts`: that `src` and the generated examples import `effect`
  for its types only, which version of Effect a run has loaded, and `dual`.
- `test/laws.ts`: `checkLaws`, the functor laws and the agreement of `map`,
  `reduce` and `traverse` on one sample, and of `mapKK` and `traverseKK` with
  them where an instance has those; and `checkLawsOn`, the same as a
  fast-check property over generated samples and functions.
- `test/example/laws.ts`: `checkLaws` on hand-picked values of every example
  type, and assertions about specific results.
- `test/example/properties.ts`: `checkLawsOn` for every example type and base
  functor and for the built-in instances. Recursive values are generated with
  `anaM` in fast-check's Arbitrary monad. It also holds the tests that
  document known failures: composition under `--allow-unlawful`, prototypes
  and class instances not being kept, and `this` in a mapped function field.
- `test/example/recursion.ts`: recursion schemes over derived base functors.
- `test/example/trampoline.ts`: the three files above again, against the
  code in `example/trampoline`. Each test file runs in a process of its own,
  so it chooses the mode in `test/example/derived.ts` and then imports the
  three. `test/example/modes` re-exports what the generated files of each
  mode export.
- `test/example/deep.ts`: that the two modes make the same calls in the same
  order, for `map`, `reduce`, `traverse` and the recursion schemes, and one
  List of 100,000 that trampoline mode handles and recursive mode does not.
- `test/example/deep.slow.ts`: that trampoline mode handles structures on
  which recursive mode throws a RangeError, one for every way a type gets
  back to itself; that the call stack is no deeper for a larger structure;
  that the schemes go by the `mapKK` and `traverseKK` of the base functor
  they are given; and the cases that stay on the call stack, each with a test
  that shows it, among them recursion through an `@instance`
  (`example/Parcel.ts`), which the generator warns about.
  `test/example/structures.ts` builds the inputs of both files.
- `test/typeclass`: the runtime on hand-written instances, independent of the
  generator.

A test file named `*.slow.ts` is left out of `pnpm test`, which is for
running while you work and takes about 15 seconds; a test that takes more
than a second or so belongs in one. `pnpm test:slow` runs only those, and
`pnpm test:all` runs every file, then every file again on Effect 3 (about two
minutes). Run `pnpm test:all` before you push, and after any change to
`backend/trampoline.ts` or to the recursion schemes, whose tests are mostly
the slow ones.

fast-check 5 is asynchronous: `fc.assert` returns a promise, and a test that
does not await or return it passes whatever the property does.

`pnpm typecheck` matters as much as `pnpm test`: it is what proves the
generated code in `example` is well typed. After changing the generators, run
`pnpm generate` and read the diff.

# Benchmarks

`bench` holds hand-written recursive, explicit-stack and trampolined versions
of `map`, `reduce` and `traverse` for List and Expr. `bench/impl.ts`,
`data.ts` and `check.ts` import nothing from `src` or `example`; the recursive
variants there are copies of the generated code, so update them when the
generators change what they emit for those two types. `bench/run.ts` also
times the generated code itself, in both modes, in the groups whose id
starts with `gen-`; those import `example` and `example/trampoline`.

```
node bench/check.ts                 # the variants agree; where the recursive ones overflow (about 5 s)
node bench/run.ts                   # every group (about 15 minutes)
node bench/run.ts --filter=gen-     # only the generated code of the two modes
node bench/run.ts --list            # group ids
node bench/run.ts --filter=expr-map # only groups whose id contains the text
```

`bench/README.md` describes the method, has the results of three runs, and
says which of the numbers are stable enough to rely on.
