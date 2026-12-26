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

Put a `// @derive` comment directly above a type:

```ts
// List.ts

// @derive Covariant, Foldable, Traversable
export type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }
```

Run the tool over your sources:

```sh
npx @markandrus/effect-derive src/*.ts
```

It writes `List.derived.ts` beside `List.ts`. That file exports
ListTypeLambda and an object, ListInstances, holding the instances:

```ts
import { ListInstances } from './List.derived.ts'
import type { List } from './List.ts'

const xs: List<number> = { type: 'Cons', head: 1, tail: { type: 'Nil' } }
ListInstances.Covariant.map(xs, n => n + 1)
ListInstances.Foldable.reduce(xs, 0, (sum, n) => sum + n)
```

The generated code:

```ts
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
Commit it, and run the tool with `--check` in CI to catch a stale file.

Directives are `//` comment lines directly above the declaration, with no
blank line in between. A JSDoc block may sit among them; it is not read.

### What it understands

Given the type parameter to derive over (the "hole"), each field may be:

| Field                                   | Example                                   |
|:--------------------------------------- |:----------------------------------------- |
| the hole, or anything without it        | `A`, `string`                             |
| a nested object                         | `{ deep: { deeper: A } }`                 |
| a tuple                                 | `[A, A]`, `readonly [label: string, A]`   |
| nullable or optional                    | `A \| null`, `value?: A`                  |
| a tagged union                          | `{ kind: 'one'; value: A } \| { kind: 'none' }` |
| an array, record or Effect `Option`     | `A[]`, `Record<string, A>`, `Option<A>`   |
| another of your generic types           | `Tree<NonEmptyList<A>>`                   |
| a function result (Covariant only)      | `(r: R) => A`                             |

These compose freely. Type aliases and interfaces are both supported, as are
unions whose cases are declared separately
(`type These<A, B> = This<A> | That<B> | Both<A, B>`), mutually recursive
types, and recursion at a different type argument (`PerfectTree<[A, A]>`). See
[example/Complex.ts](example/Complex.ts) for one of everything.

When a field refers to another of your generic types, the tool derives a
private helper for it in the same file. No registration is needed.

Anything else is an error that names the offending type and its location;
the tool never skips a field it does not understand.

### Choosing the type parameter

The last type parameter is the hole by default, or the first with
`--default-hole first`. Use `over` for another. The first hole you derive for
a type takes the type's name; a second one must be named with `as`:

```ts
// @derive Covariant, Foldable, Traversable
// @derive Covariant, Foldable, Traversable over A as TheseLeft
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

This exports TheseInstances and TheseTypeLambda (over `B`), and
TheseLeftInstances and TheseLeftTypeLambda (over `A`). `as` may also rename
the first hole.

### Supplying an instance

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
method (`map`, `reduce` or `traverse`). An `@instance` directive applies to every derivation in its file, and takes precedence over built-in
instances and derived helpers.

### Choosing the discriminator

A union needs a property to switch on. The tool picks one whose literal values
differ in every case, preferring `_tag`, `type`, `kind`, `tag`, `case` and
`__typename`.
Override it with `@discriminator`:

```ts
// @derive Covariant
// @discriminator id
export type Foo<A> = { type: 'Bar'; id: 1; value: A } | { type: 'Baz'; id: 2; value: A }
```

Recursion schemes
-----------------

`// @derive BaseFunctor` declares the base functor of a recursive type: the same
type with every recursive occurrence replaced by a new type parameter.
`Recursive` and `Corecursive` add the instances that connect the two.

```ts
// @derive BaseFunctor, Recursive, Corecursive
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

generates

```ts
export type ExprF<Ann, X> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: X }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<X> }
  | { type: 'Let'; ann: Ann; name: string; value: X; body: X }
```

along with `ExprFInstances.Covariant`, `ExprFInstances.Foldable`,
`ExprFInstances.Traversable`, `ExprInstances.Recursive` and
`ExprInstances.Corecursive`. A fold is then one function per pass,
with no hand-written recursion:

```ts
import { cata } from '@markandrus/effect-derive/typeclass/Recursive'

const freeVariables = cata(ExprInstances.Recursive<unknown>())<ReadonlySet<string>>(e => {
  switch (e.type) {
    case 'Var':
      return new Set([e.name])
    case 'Let':
      return new Set([...e.value, ...[...e.body].filter(name => name !== e.name)])
    default:
      // Every other node: the union of whatever its children found.
      return ExprFInstances.Foldable.reduce(e, new Set<string>(), (all, vars) => new Set([...all, ...vars]))
  }
})
```

Adding a node type to `Expr` leaves this pass correct without edits.
[test/example/recursion.ts](test/example/recursion.ts) has an evaluator, a
pretty-printer written with `para`, Fibonacci with `histo`, and unfolding with
`ana`.

`cata`, `para` and `histo` are in `typeclass/Recursive`; `ana` is in
`typeclass/Corecursive`. `Recursive` is not tied to derived types: a `number`
unrolls into Option, for instance.

Command line
------------

```
effect-derive [options] <file.ts>...

  --check                    Do not write; exit with status 1 if any output is missing or stale
  --default-hole <which>     The type parameter that @derive without "over" means: first or last (default)
  --import-extension <ext>   Extension for imports of your sources: .ts, .js or none (default: what the source
                             file's own first relative import uses, or .ts)
  --out <pattern>            Where to write, with {dir} and {name} for the source file's directory and name
                             (default "{dir}/{name}.derived.ts")
  --runtime <pattern>        Where to import type classes from (default "@markandrus/effect-derive/*")
  --tsconfig <path>          Use this tsconfig.json's compiler options to resolve imports
```

The same is available as a function: `deriveFiles(paths, options)`.

Limitations
-----------

- The recursion is on the call stack. Mapping a 200,000-element linked list
  overflows it; trees of ordinary depth are fine.
- `A | null` is not a lawful functor when `A` can itself be `null`: the two
  cannot be told apart, so `map` leaves such a value alone. The same holds for
  `undefined` and optional fields.
- A hole in a function parameter is rejected; Contravariant and Invariant are
  not derived.
- A hole in two type arguments of one type (`Map<A, A>`) is rejected.
- Type parameters with constraints are not supported, and Effect's TypeLambda
  encoding limits a type to three type parameters (two, for a base functor).
- Intersections, mapped types, conditional types and rest elements are not
  understood where they mention the hole.
- The base functor of a mutually recursive family replaces only the type's
  own recursive occurrences.

Developing
----------

```
pnpm install
pnpm generate    # regenerate example/*.derived.ts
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
