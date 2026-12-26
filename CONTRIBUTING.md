# Tools

The project runs TypeScript directly on Node.js 23 or later (type stripping),
so sources must use erasable syntax only. `pnpm build` compiles to `lib` for
publishing.

```
pnpm install
pnpm generate    # regenerate example/*.derived.ts, and example/lax with --lax
pnpm typecheck   # src, example and test
pnpm test
pnpm check       # lint and format; pnpm fix applies what it can
```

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
3. `src/derive/emit.ts`, the back end, generates `map`, `reduce` and
   `traverse` from a Shape, each as one `switch` over its variants. It also
   declares TypeLambdas, the exported instance objects and base functors.
4. `src/derive/Out.ts` collects the imports and declarations of one output
   file, checks that no two names clash, and renders the file.

`src/typeclass`, `src/instances` and `src/data` are the runtime that
generated code imports.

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

With the `lax` option, `rest` may be the hole itself: `A | null`, `a?: A`
and `A | string`. Nothing at runtime tells an `A` from the other members, so
such a `map` is not lawful, and without the option `Analyzer.union`,
`Analyzer.struct` and `Analyzer.discriminate` reject these positions. The
hole next to an object type is rejected either way, since both would have to
be `rest`. In the generated code a member that stays as it is next to the
hole is cast to the output type (`Emitter.same`), because TypeScript narrows
the hole too (`A & string`), which a literal type does not accept.

## References are kept, not expanded

When a field refers to another generic type, such as `Maybe<A>` or
`ReadonlyArray<Foo<A>>`, the analyzer does not look inside that type. It
records an App node with a Target: the type's name, its declaration when it
is one of the user's, and which of its parameters carries the hole. The
emitter resolves the Target when it generates code, in this order
(`Emitter.callee` and `Emitter.instance`):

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

# Adding a kind of field

1. Add a variant to Shape, or a field to an existing one.
2. Produce it in `Analyzer.shape` in `analyze.ts`. Reject what cannot be
   handled with a DeriveError that names the node; never fall through to
   Const for something that mentions the hole.
3. Handle it in `map`, `reduce` and `traverse` in `emit.ts`. The compiler
   lists the three `switch` statements for you. `traverse` needs the exact
   output type of every sub-expression, which is what `outText` is for.
4. Add a field to `example/Complex.ts` (or to `example/lax/Field.ts` when
   it needs `--lax`; `pnpm generate` runs the tool once for each directory,
   and so does the up-to-date check in `test/derive.ts`), run `pnpm generate`
   and read the diff, then add samples to `test/example/laws.ts`, an arbitrary to
   `test/example/properties.ts`, and unit tests of the generated text and of
   every new error to `test/derive.ts`.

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
  generated text for each feature, every rejected input with its message,
  reuse of instances across files, and a check that the files in `example`
  are up to date.
- `test/laws.ts`: `checkLaws`, the functor laws and the agreement of `map`,
  `reduce` and `traverse` on one sample; and `checkLawsOn`, the same as a
  fast-check property over generated samples and functions.
- `test/example/laws.ts`: `checkLaws` on hand-picked values of every example
  type, and assertions about specific results.
- `test/example/properties.ts`: `checkLawsOn` for every example type and base
  functor and for the built-in instances. Recursive values are generated with
  `anaM` in fast-check's Arbitrary monad. It also holds the tests that
  document known failures: composition under `--lax`, prototypes and class
  instances not being kept, and `this` in a mapped function field.
- `test/example/recursion.ts`: recursion schemes over derived base functors.
- `test/typeclass`: the runtime on hand-written instances, independent of the
  generator.

fast-check 5 is asynchronous: `fc.assert` returns a promise, and a test that
does not await or return it passes whatever the property does.

`pnpm typecheck` matters as much as `pnpm test`: it is what proves the
generated code in `example` is well typed. After changing the generators, run
`pnpm generate` and read the diff.

# Benchmarks

`bench` holds hand-written recursive, explicit-stack and trampolined versions
of `map`, `reduce` and `traverse` for List and Expr. It imports nothing from
`src` or `example`; its recursive variants are copies of the generated code,
so update them when the generators change what they emit for those two types.

```
node bench/check.ts                 # the variants agree; where the recursive ones overflow (about 5 s)
node bench/run.ts                   # every group (about 5 minutes)
node bench/run.ts --list            # group ids
node bench/run.ts --filter=expr-map # only groups whose id contains the text
```

`bench/README.md` describes the method, has the results of three runs, and
says which of the numbers are stable enough to rely on.
