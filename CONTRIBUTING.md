# Tools

The project runs TypeScript directly on Node.js 23 or later (type stripping),
so sources must use erasable syntax only. `pnpm build` compiles to `lib` for
publishing.

# Layout

- `src/derive/Shape.ts`: the intermediate representation. A `Shape` says how
  one type parameter occurs in a type. Start here.
- `src/derive/analyze.ts`: the front end, from ts-morph syntax to `Shape`.
  Nothing is inlined or substituted; a reference to another generic type
  becomes an `App` node that is resolved later.
- `src/derive/emit.ts`: the back end. `map`, `reduce` and `traverse` are each
  one `switch` over `Shape`. Also declares TypeLambdas, instances and base
  functors.
- `src/derive/derive.ts`: reads the `// @derive` directives of a file, names the exports and
  drives the rest.
- `src/typeclass`, `src/instances`, `src/data`: the runtime that generated
  code imports.

To support a new kind of field, add a variant to `Shape`, produce it in
`analyze.ts`, and handle it in the three `switch` statements in `emit.ts`; the
compiler lists them for you.

A base functor is not a different analysis. `Emitter.baseFunctor` rewrites the
type's source text, with the recursive references replaced, into a scratch
source file and derives over the new type parameter there. Types that the
recursion goes through are rewritten into the same file, as copies.

# Testing

- `test/derive.ts`: unit tests of the deriver, including every rejected
  input, and a check that the files in `example` are up to date.
- `test/example/laws.ts`: for each example, the functor laws, and that `map`,
  `reduce` and `traverse` agree with one another.
- `test/example/recursion.ts`: recursion schemes over derived base functors.

`pnpm typecheck` matters as much as `pnpm test`: it is what proves the
generated code in `example` is well typed. After changing the generators, run
`pnpm generate` and read the diff.
