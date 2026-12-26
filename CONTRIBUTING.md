# Tools

The project runs TypeScript directly on Node.js 23 or later (type stripping),
so sources must use erasable syntax only. `pnpm build` compiles to `lib` for
publishing. `pnpm test:effect3` needs Node.js 23.5 or later, for
`module.registerHooks`.

```
pnpm install
pnpm generate    # regenerate example/*.derived.ts, and example/lax with --allow-unlawful
pnpm generate:check   # the same commands with --check: fails when a checked-in output is missing or stale
pnpm typecheck   # src, example and test
pnpm test        # every test file
pnpm test:all    # those, and then all of them again on Effect 3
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

A source file goes through these steps.

1. `src/derive/derive.ts` reads the directives of a file, decides which type
   parameter each `@derive` is about and what its exports are called
   (`resolveTags`), and drives the rest. `deriveFiles` does this for every
   file of a run and hands each one the list of the others. Errors are
   collected, one for each declaration that fails, and thrown together as a
   `DeriveErrors`.
2. `src/derive/directives.ts` parses the directives, and reports those that
   would otherwise be ignored: misspelt, malformed, in a block comment, or
   not directly above a type.
3. `src/derive/analyze.ts`, the front end, turns a declaration and one of its
   type parameters (the hole) into a Shape. It works on syntax, through
   ts-morph, and uses the type checker only to resolve names.
4. `src/derive/emit.ts`, the back end, names the functions, resolves the
   types a shape refers to, and declares TypeLambdas, the exported instance
   objects and base functors.
5. `src/derive/print.ts` writes the body of each `map`, `reduce` and
   `traverse` from a Shape, as plain recursive code.
6. `src/derive/Out.ts` collects the imports and declarations of one output
   file, checks that no two names clash, and renders the file;
   `src/derive/layout.ts` then breaks the lines that are longer than 120
   columns. The printer writes every expression on one line and leaves the
   breaking to that step, which only ever turns the whitespace inside a pair
   of brackets, or before a `|` of a union, into line breaks.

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
next to the hole is cast to the output type (`Printer.unchanged`), because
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
reported at the field of the user's declaration that they are about, and in
its terms (`origins` in `analyze.ts`).

# Adding a kind of field

1. Add a variant to Shape, or a field to an existing one.
2. Produce it in `Analyzer.shape` in `analyze.ts`. Reject what cannot be
   handled with a DeriveError that names the node; never fall through to
   Const for something that mentions the hole.
3. Handle it in `map`, `reduce` and `traverse` in `print.ts`. The compiler
   lists the `switch` statements for you. `traverse` needs the exact output
   type of every sub-expression, which is what `outText` is for.
4. Add a field to `example/Complex.ts` (or to `example/lax/Field.ts` when it
   needs `--allow-unlawful`; `pnpm generate` runs the tool once for each
   directory, and so does the up-to-date check in `test/examples.ts`), run
   `pnpm generate` and read the diff, then add samples to
   `test/example/laws.ts`, an arbitrary to `test/example/properties.ts`, and
   unit tests of the generated text and of every new error to
   `test/derive.ts`. If the new kind can hold a recursive value, add it to
   `example/Knot.ts` and a sample to `test/example/positions.ts` as well.

A type that only needs an instance, not new syntax, is a smaller change: an
entry in `builtins` in `emit.ts` and a module in `src/instances`.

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
  generated text for each feature, every rejected input with its message and
  location, directives that are misplaced or malformed, and reuse of
  instances across files.
- `test/cli.ts`: the command line, run as a process.
- `test/examples.ts`: that the files in `example` are up to date.
- `test/runtime.ts`: that `src` and the generated examples import `effect`
  for its types only, which version of Effect a run has loaded, and `dual`.
- `test/laws.ts`: `checkLaws`, the functor and traversable laws and the
  agreement of `map`, `reduce` and `traverse` on one sample; `checkLawsOn`,
  the same as a fast-check property over generated samples and functions;
  and `checkRecursionLaws`, for `cata`, `ana` and `hylo`.
- `test/example/laws.ts`: `checkLaws` on hand-picked values of every example
  type, and assertions about specific results.
- `test/example/positions.ts`: the same for types that have themselves in
  every kind of position, and the test that documents the call stack
  overflowing on a deep structure.
- `test/example/properties.ts`: `checkLawsOn` for every example type and base
  functor and for the built-in instances. Recursive values are generated with
  `anaM` in fast-check's Arbitrary monad. It also holds the tests that
  document known failures: composition under `--allow-unlawful`, arrays with
  holes, prototypes and class instances not being kept, and `this` in a
  mapped function field.
- `test/example/recursion.ts`: recursion schemes over derived base functors.
- `test/typeclass`: the runtime on hand-written instances, independent of the
  generator: the schemes, Free and Cofree, and the Monad laws.

`pnpm test` takes about 25 seconds, most of it in `test/cli.ts` and
`test/derive.ts`. `pnpm test:all` runs every file again on Effect 3; run it
before you push.

fast-check 5 is asynchronous: `fc.assert` returns a promise, and a test that
does not await or return it passes whatever the property does.

`pnpm typecheck` matters as much as `pnpm test`: it is what proves the
generated code in `example` is well typed. After changing the generators, run
`pnpm generate` and read the diff.

# Benchmarks

`bench` holds hand-written recursive, explicit-stack and trampolined versions
of `map`, `reduce` and `traverse` for List and Expr, and `bench/explicit` a
prototype of generated code with an explicit stack. Nothing there imports
`src` or `example`. They are what the note on stack safety in
`docs/ideas.md` rests on.

```
node bench/check.ts                 # the variants agree; where the recursive ones overflow (about 5 s)
node bench/run.ts                   # every group
node bench/run.ts --list            # group ids
node bench/run.ts --filter=expr-map # only groups whose id contains the text
```

`bench/README.md` describes the method, has the results of three runs, and
says which of the numbers are stable enough to rely on.
