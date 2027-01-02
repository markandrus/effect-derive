# Layout

- `packages/effect-derive`: the tool. It is written as ES modules and needs
  Node.js 22.
- `packages/effect-derive-runtime`: the library that generated code imports.
  It has no dependencies, and is built as ES modules and as CommonJS.
- `example`: the six examples that the README links to (`These`, `Peano`,
  `Expr`, `Syntax`, `Codec` and `Rule`), each with its generated file.
- `test/fixtures`: one small type for every shape and directive that the tool
  supports, each with its generated file.
- `test`: everything else (see [Tests](#tests)).

# Commands

```
pnpm install            # also copies the runtime's sources into the generator (see below)
pnpm generate           # regenerate example/, test/fixtures/ and the generator's own *.derived.ts
pnpm generate:check     # fail if any of those files is stale
pnpm typecheck          # type-check everything, with stricter options for the runtime, examples and fixtures
pnpm typecheck:effect3  # type-check against Effect 3
pnpm test               # run the tests
pnpm test:effect3       # run the tests that import effect, against Effect 3
pnpm check              # lint and check formatting with Biome
pnpm fix                # apply Biome's fixes
pnpm build              # compile both packages to lib/
pnpm smoke              # build, then load the runtime as an ES module and as CommonJS
pnpm test:all           # pnpm test, pnpm test:effect3 and pnpm smoke
```

Node.js runs the TypeScript sources directly. The custom export condition
`effect-derive-source` makes imports of the runtime resolve to its sources.
You can therefore run the tool and the tests from a checkout without building
anything.

The runtime's sources are in git once, in `packages/effect-derive-runtime/src`.
`scripts/copy-runtime.js` copies them, with the runtime's `LICENSE.md`, to
`packages/effect-derive/src/runtime`. Git ignores the copy, and so do Biome
and the root `tsconfig.json`. The generator uses the copy for two things:

- Its own generated files import it by relative path (they are generated
  with the option `runtime` of `deriveFiles`, which the command line does
  not have). The generator therefore has no dependency on the runtime
  package, and the build compiles the copy into `lib/runtime`.
- `--vendor` copies from it into a user's project. The published package
  contains it, because `src` is published.

Never edit the copy. `pnpm install` makes it (the root `prepare` script), and
so does every command above that needs it. The commands therefore also work
after `pnpm install --ignore-scripts`, and the copy is fresh after you change
the runtime. `pnpm generate:check` fails when the copy differs from the
runtime's sources, and makes the copy when there is none. If you run the tool
or one test file by hand after you changed the runtime, run
`node scripts/copy-runtime.js` first.

`scripts/generate.js` is what `pnpm generate` runs. It makes the copy first,
because the generator cannot start without it. It then runs the command line
for the examples and the fixtures, which import the runtime package as a
user's files do. Last, it calls `deriveFiles` with the option `runtime` for
the generator's own four files.

After you change the generator, run `pnpm generate` and read the diff of the
generated files. The diff shows what your change does to the output.

# The pipeline

The pipeline is an unfold into a `Type`, an unfold of a `Shape` from the
`Type`, folds of the `Shape` into `Code`, and a fold of the `Code` into a
`Doc`. The steps below say which file does each part.

The generator is in `packages/effect-derive/src/derive`. A file is named
after its main export: `Emitter.ts` exports the class `Emitter`, and
`lower.ts` exports the function `lower`. A file that has several exports and
no main one is named for what the exports have in common: `directives.ts`,
`errors.ts`, `Printer/common.ts`, `Printer/vocabulary.ts`. When a file is
split into several modules, the modules are in a directory with the same name
as the file: `Printer.ts` and `Printer/`.

1. `directives.ts` reads the `// @...` lines above each declaration.
2. `lower.ts` converts each declaration into a `Type`, which is declared in
   `Type.ts`. `Type` is the generator's own tree. Every node of the tree keeps
   the syntax node that it came from. This step also fills in inherited
   members, `this`, and default type arguments that were left out. Each of
   these is a function over `Type`.
3. `Analyzer.ts` classifies how the type parameters of a derivation occur in
   a `Type`. The result is a `Shape`, which is declared in `Shape.ts`. The
   classification follows GHC's `DeriveFunctor`. The errors that reject a
   type whatever the class are raised here, and in `lower.ts` for a type
   that cannot be found or completed. The later steps raise the errors that
   depend on the class or on the generated file: `Printer/map.ts` raises the
   variance error (`Mismatch`), `Printer/Context.ts` rejects a position that
   a class cannot be derived for, the modules in `Emitter/` reject a type
   that has no base functor, and `Emitter.ts` and `Out.ts` reject names that
   the generated file cannot declare or import. The analysis is an unfold of
   the `Shape` from the `Type`. The comment above the class `Analyzer`
   explains the unfold.
4. `Printer.ts` writes one function from a `Shape`. It writes the header of
   the function itself, and the modules in `Printer/` write the body. They
   build the body as a `Code`, which is declared in `Code.ts`: a tree of
   expressions and statements. `Code.ts` converts the tree to a `Doc`, and
   decides there where an expression needs parentheses and whether a value
   needs a local name.

   `Printer/visit.ts` has the one algebra that every method is written with.
   The algebra decides which values a method visits and in which order: the
   fields of a struct, the elements of a tuple, one member of a union. It
   leaves the code of each step to a `Visitor`, an interface with a few
   operations in the manner of an applicative: lift a value that is kept
   (`pure`), call the user's function (`apply`), combine the parts of a
   struct (`product`), choose between the members of a union (`choose`), and
   go through another type (`through`) or a function field (`call`). Three
   modules implement the interface, and each is named after the method that
   it writes: `map.ts` (which also writes `contramap`, `imap`, `bimap` and
   `dimap`) writes expressions that stand where the old values were,
   `reduce.ts` (which also writes `bireduce`) writes statements, and
   `traverse.ts` (which also writes `bitraverse`) writes calls of `F.map`,
   `F.product` and `F.of`. It keeps the effects of a value apart from the
   function that rebuilds the value, so nested structs and tuples are
   rebuilt by one `F.map`. A struct that is rebuilt is a `Copy` in the
   `Code` tree: the old struct and its new properties. `sequenced` in
   `Code.ts` decides how every `Copy` of a function is written, whatever
   the method and wherever the struct is. A `Copy` without an optional
   property is one object literal. A `Copy` with an optional property is
   statements: one spread, and an assignment for each property. The
   comment above `sequenced` says where the statements go when the struct
   is inside an expression. The operation `optional` of a `Visitor` keeps
   the new value of an optional field apart from the test for the field,
   so that the field can be written as an assignment under that test.
   `reduce.ts` has one more operation, `chooseByTag`.
   For a union with a tag inside a type, it writes a test for every member
   that is folded, and a check for the compiler that no other member is left
   (`self.window satisfies never`). Function fields with parameters, and the
   choice between `map`, `contramap` and `imap` for a referenced type, are in
   `map.ts` only. To change which values are visited, change `visit.ts`, and
   all three methods change together.

   The modules share `Printer/Context.ts`, which holds the state of the
   function being written, and `Printer/common.ts`, which has the helpers
   that need no state.
   `Printer/vocabulary.ts` has the types and constants that the rest of the
   generator also uses: the methods, the class of each method, and variance.
5. `Emitter.ts` decides what a generated file contains: names, imports,
   TypeLambdas and instances. `Out.ts` collects the imports and the
   declarations of the file, and keeps their names from clashing. The
   modules in `Emitter/` write base functors. `cut.ts` copies a type and
   replaces each recursive reference with a type parameter. `baseFunctor.ts`
   and `schemes.ts` write the base functor and the recursion schemes of a
   single type. `family.ts` and `familySchemes.ts` write the base functors
   and the schemes of a family. A generated scheme has its own recursion and
   calls the generated `map` by name: the generator writes the scheme out for
   each type, so that a JavaScript engine compiles it for that type alone.
   `schemes.ts` has one row for each scheme, with its name and the types of
   its parameters, and the schemes of a single type and of a family are
   written from the same rows. The rows of the Mendler-style schemes are
   written for every base functor. Such a scheme calls its algebra once with
   `recur`, and calls the function that comes back with the node itself, so
   it needs neither `map` nor an instance. The other rows
   are written when Covariant is derived for the base functor. Each of the two modules writes the bodies of
   its schemes. The scheme of the same name in the runtime is generic in the
   instance, and `test/laws.test.ts` checks that the two agree.
   `common.ts` has the helpers for text that these modules write in the
   same way.
6. `derive.ts` runs these steps for one file, or for several files whose
   generated files may import from each other. With `--vendor`, `vendor.ts`
   copies the modules of the runtime that the generated files import.

`errors.ts` declares `DeriveError`, which every step throws, with the place
in the source that the error is about.

The generator derives parts of itself. `Type.ts`, `Shape.ts`, `Code.ts` and
`Doc.ts` have a `// @derive` directive, and their generated files
(`Type.derived.ts`, `Shape.derived.ts`, `Code.derived.ts` and
`Doc.derived.ts`) are committed. The generator uses them like this:

- `lower.ts` builds a `Type` with the generated `anaType`: it is an unfold
  from a syntax node.
- `Analyzer.ts` builds a `Shape` with the generated `futuShape`: it is an
  unfold from a `Type` and the context to analyse the type in. The coalgebra
  returns one layer of the shape, and each child of the layer is a seed or
  another layer. A union such as `A[] | { value: A } | null` gives two
  layers at once.
- Any other pass over a `Type` (substitution, printing, checking whether a
  type mentions a parameter) is an algebra for `cataType`.
- `visit` in `Printer/visit.ts` is an algebra over `ShapeF`, and `paraShape`
  folds a `Shape` with it. The three printers are its `Visitor`s.
- The functions in `Code.ts` that convert a `Code` to a `Doc`, replace a
  variable by its value, and count the mentions of a variable are algebras
  for `cataCode` and `paraCode`.
- `text` in `Doc.ts` is an algebra for `cataDoc`.

The tool imports those four generated files when it runs. If you break one,
restore it with `git checkout` and run `pnpm generate`. When you remove an
export from `Type.ts`, `Shape.ts`, `Code.ts` or `Doc.ts`, run `pnpm generate`
before you delete the last use of that export.

Design notes are in comments, next to the code that they explain.

# Tests

The examples and the fixtures are described under [Layout](#layout). The
test files:

- `test/fixtures.test.ts` checks that the committed generated files of the
  examples and fixtures are what the tool writes now.
- `test/rejects.test.ts` has one table with every error: a source, and the
  message it produces. A new error needs a new row.
- `test/laws.test.ts` checks the laws of each class with fast-check
  properties, on the generated instances of the examples and fixtures. It
  also covers the few behaviours that are not laws (stack depth,
  `@allow-unlawful`). The law checks themselves are in `test/laws.ts`.
- `test/runtime.test.ts` tests the runtime without the generator: the
  recursion schemes and the built-in instances. The two types it uses, with
  their hand-written instances, are declared at the top of the file.
- `test/cli.test.ts` runs the command line as a process.
- `test/*.typecheck.ts` are compiled and never run. They pass when they
  compile. `effect-hkt.typecheck.ts` checks that the runtime's `HKT` is
  interchangeable with `effect/HKT` (`pnpm typecheck` and
  `pnpm typecheck:effect3`). `effect-typeclass.typecheck.ts` checks interop
  with `@effect/typeclass`, which needs Effect 3 (`pnpm typecheck:effect3`
  only).

`test/helpers.ts` derives from a source string in memory.
`scripts/use-effect3.js` is the loader hook that makes `pnpm test:effect3`
resolve `effect` to Effect 3.

Test a behaviour once. Before adding a test, look for the fixture or the
table row that already covers it.

fast-check 5 is asynchronous: return or await `fc.assert`.

# Publishing

Both packages have the same version. Publish each package from its own
directory with `pnpm publish`, the runtime first. `prepack` builds `lib`. For
the tool, it also makes the copy of the runtime in `src/runtime`, and copies
the root README into the package. Neither package has a script that runs when
a user installs it. The first line of a file that `--vendor` writes has the
version of the tool.
