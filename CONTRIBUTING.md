# Layout

- `packages/effect-derive`: the tool. ES modules, Node.js 22.
- `packages/effect-derive-runtime`: what generated code imports. No
  dependencies; built as ES modules and CommonJS.
- `example`: five types with their generated files, which the README links to.
- `test/fixtures`: one small type for every shape and directive, with the
  generated files. Their committed output is the test of generated text.
- `test`: everything else (see [Tests](#tests)).

# Commands

```
pnpm install
pnpm generate          # regenerate example/, test/fixtures/ and the generator's own *.derived.ts
pnpm generate:check    # fail if any of them is stale
pnpm typecheck         # also under exactOptionalPropertyTypes and noUncheckedIndexedAccess
pnpm typecheck:effect3 # the same against Effect 3
pnpm test              # pnpm test:effect3 runs the tests that import effect against Effect 3
pnpm check             # biome; pnpm fix applies its fixes
pnpm smoke             # build, then load the runtime as an ES module and as CommonJS
```

Node.js runs the TypeScript sources directly. The custom export condition
`effect-derive-source` makes imports of the runtime resolve to its sources,
so nothing needs building to run the tool or the tests from a checkout.

After changing the generator, run `pnpm generate` and read the diff of the
generated files: that diff is the review of your change.

# The pipeline

All of it is in `packages/effect-derive/src/derive`.

1. `directives.ts` reads the `// @...` lines above each declaration.
2. `lower.ts` reads the declaration into a `Type` (`Type.ts`): the
   generator's own tree, in which every node keeps the syntax node it came
   from. Inherited members, `this` and omitted default type arguments are
   filled in here, as functions over `Type`.
3. `analyze.ts` classifies how the type parameters of a derivation occur in
   a `Type`, as a `Shape` (`Shape.ts`). This follows GHC's `DeriveFunctor`.
   Every rejection of a type comes from here or from `lower.ts`.
4. `print.ts` writes one function from a `Shape`: the header itself, and the
   body with one of the four printers in `print/` (`convert.ts`, `reduce.ts`,
   `right.ts`, `traverse.ts`). `print/context.ts` is what they share.
5. `emit.ts` decides what a file contains: names, imports, TypeLambdas,
   instances, base functors and families.
6. `derive.ts` drives the above for a file, or for several files that may
   import from each other's output.

The generator uses itself. `Type.ts` and `Shape.ts` have
`// @derive BaseFunctor, Recursive`. Passes over a `Type` (substitution,
"does it mention this parameter", printing) are algebras for the generated
`cataType`, and the four printers in `print/` are algebras over `ShapeF`,
folded by `para`. `Type.derived.ts` and `Shape.derived.ts` are committed. If
you break one, `git checkout` it and run `pnpm generate`. When you remove an
export from `Type.ts` or `Shape.ts`, regenerate before deleting its last use:
the tool imports those files to run.

Design notes are next to the code they explain, as comments.

# Tests

- `test/fixtures.test.ts`: the committed generated files are what the tool
  writes now.
- `test/rejects.test.ts`: one table with every error, as a source and the
  message it gives. A new error needs a row.
- `test/laws.test.ts`: the laws of each class, as fast-check properties over
  the examples and samples of the fixtures; and the few behaviours that are
  not laws (stack depth, `@allow-unlawful`).
- `test/runtime.test.ts`: the schemes and the built-in instances, on
  hand-written types.
- `test/cli.test.ts`: the command line, run as a process.
- `test/interop.ts`, `test/effect-typeclass.ts`: compiled, never run. They
  check that instances and TypeLambdas are interchangeable with Effect's.

A behaviour is tested once. Before adding a test, look for the fixture or
the row that already covers it.

fast-check 5 is asynchronous: return or await `fc.assert`.

# Publishing

Both packages have the same version. Publish each from its own directory
with `pnpm publish`, the runtime first. `prepack` builds `lib`, and for the
tool copies the root README into its package.
