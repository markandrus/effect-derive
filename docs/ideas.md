# Ideas not yet built

## A config file for instances

Today an instance for a type the deriver cannot see inside is supplied with a
comment directive on a type in the file that needs it:

    // @instance Covariant Chunk from "./Chunk.instances.ts#ChunkCovariant"

That is the right default: it sits next to the code it affects and needs no
second file. It gets repetitive when one third-party type is used across many
files, since every file repeats the directive. A project-level config file
would state it once.

Sketch, as `effect-derive.config.ts` at the project root, found by walking up
from each input file:

    import { defineConfig } from '@markandrus/effect-derive'

    export default defineConfig({
      // Options that are command-line flags today.
      importExtension: '.js',

      instances: [
        // Same information as an @instance directive, plus where the type
        // lives, so that two types named Chunk do not collide.
        {
          type: { name: 'Chunk', from: 'effect/Chunk' },
          Covariant: './src/instances/Chunk.ts#ChunkCovariant',
          Foldable: './src/instances/Chunk.ts#ChunkFoldable'
        },
        // A type parameter other than the last.
        { type: { name: 'Either', from: 'effect/Either' }, over: 'L', Covariant: './src/instances/Either.ts#Left' }
      ]
    })

Points to settle:

- Precedence. Proposed: `@instance` directive in the file, then config, then
  instances another file of the run derives, then built-in instances, then a
  derived helper.
- Matching by declaration rather than by name. `from` would be resolved to a
  module and the type looked up in it. `@instance` matches the type by its
  declared name only, so two different types with the same name in one file
  cannot be given different instances today.
- A TypeScript config must be loaded and run; JSON would not need that but
  cannot be type-checked. `defineConfig` only helps the former.
- Whether `@derive` itself belongs in the config (deriving for types in files
  you do not own). Probably not: such instances have nowhere obvious to be
  written.
- A config could also list the files of the project, so that the output for a
  file no longer depends on which files were named on the command line.

## Stack safety

The generated functions and the recursion schemes recurse on the call stack.
Three ways around that were looked at; none is in the tool today.

- **A trampoline backend** was built and then removed, to keep the tool
  small. It is in the history up to commit 1fede36 (`--recursion
  trampoline`; `git show 1fede36:src/derive/backend/trampoline.ts`). Every
  function that could reach itself got a second form in continuation-passing
  style, `mapList_K`, which returns its next step instead of taking it, and a
  base functor got `mapListF_KK`, whose `f` takes a continuation too, so that
  `cata`, `para`, `histo`, `ana` and `cataM` could run in steps. It covered
  recursion that is direct, mutual, across files, and through arrays, tuples,
  Option, Record, generic types of the user's and functions without
  parameters. It took 1.1 to 4 times as long as the recursive code on inputs
  that both could handle, and made the generated files 1.7 times as long.
- **An explicit stack with typed data frames**, written by hand in
  `bench/explicit` as what a generator would emit: one loop for each
  operation, and a tagged record for each place where the walk is suspended.
  It ran at about the speed of plain recursion, and in 0.1 to 0.45 times the
  trampoline's time. But it does not compose function by function: the types
  of a recursive group have to be inlined into one loop, across files too.
- **A hybrid**: recurse as now while counting the depth, and switch to one of
  the above once a budget is used up, so that shallow structures pay nothing.

Limits that any of them has: a type whose instance an `@instance` directive
supplies calls back on the call stack, since the generator cannot see into
it; recursion at a different type argument (`PerfectTree<[A, A]>`) has no
finite set of frame types; an applicative or monad whose values are
computations still nests them as deep as the structure; and `anaM` recurses
through the monad's `flatMap`, so it needs something from the monad, such as
the `chainRec` of fp-ts or the `tailRecM` of Cats, and a variant of the
scheme that takes it.

## Monadic para, apo, histo and futu

`paraM`, `apoM`, `histoM` and `futuM` were built, for one type and for a
family, and then removed: Haskell's recursion-schemes has no monadic scheme
at all, and the libraries that do have them disagree on these four or lack
them. `cataM`, `anaM` and `hyloM` stay, since the libraries agree on their
order. The four are in the history up to commit 6143cec
(`git show 6143cec:packages/effect-derive-runtime/src/typeclass/Recursive.ts`,
and `Corecursive.ts`, `RecursiveFamily.ts` and `CorecursiveFamily.ts` next
to it), with their tests in `test/typeclass`.

## Generalised folds

Haskell's recursion-schemes defines each fold as `gcata` with a
distributive law: `histo` is `gcata distHisto`, and `para` and `zygo` are
others. That lets schemes be combined, as in `gzygo g distHisto`. The first
`histo` here was a port of that. It rebuilt the history at every node, which
an issue on Haskell's recursion-schemes describes (number 50 there):
quadratic for `histo`, and wrong results for `gzygo g distHisto`. So `histo`
was rewritten directly, in commit 19a8df5, and the distributive laws were
left unused. They are removed now: `distHisto`, `duplicate` and the `map` of
Cofree are in the history up to commit 090e5b3
(`git show 090e5b3:packages/effect-derive-runtime/src/data/Cofree.ts`).
`extend` and `unwrap` of Cofree and the `map` of Free, which no scheme used
either, went after them and are in commit a83ad5d. The
design that fixes the problem is Gather and Scatter in Scala's droste
(`gcata` with `Gather.histo`), which would be the way to bring combinable
schemes back. `zygo` alone does not need it: it is written directly, like
`histo`, in `typeclass/Recursive` and `typeclass/RecursiveFamily`.

## Iterators

`toIterable` in `typeclass/Foldable` is built on `reduceRightLazy`, which
allocates a function for each element. A derived generator, `function* iterate(self)`,
would not, but nested `yield*` is slow for deep trees, and it would be one
more function for every type. Not built; `reduceRightLazy` covers stopping
early and infinite structures.

## Deriving Applicative and Monad

Covariant, Foldable and Traversable have one lawful instance for a type, if
they have any, which is why they can be derived. Applicative and Monad do
not: lists have two lawful Applicatives (every combination, and zipping), and
a union such as `{ type: 'A'; a: A } | { type: 'B'; b: A }` has no obvious
one, since nothing says what the product of an A and a B is. So there is no
`@derive Applicative` that works in general. Three special cases do have a
canonical answer.

- **Pointwise Applicative for records.** A type with one shape and no union,
  such as `type V3<A> = { x: A; y: A; z: A }`, has the Applicative that
  works field by field: `of(a)` puts `a` in every field, and `product` pairs
  the fields of the same name. This is what Haskell's `Generically1` gives a
  product type. Fields that do not mention the type parameter need a Monoid
  (there is nothing to put in them for `of`), so the simple version accepts
  only types where every field is the type parameter, or another type with
  such an Applicative.
- **Monad for Free over a derived functor.** `Free<F, A>` in `data/Free` is a
  Monad for any Covariant `F`: `flatMap` grafts a tree onto every `Pure`.
  It needs no derivation, only a function `monad(F)` in the runtime, with the
  `map` of Free that was removed with the generalised folds. With a derived base functor that gives a monad of syntax
  trees with variables in them.
- **Substitution monads for syntax trees.** A type with a case that holds
  nothing but the type parameter, such as
  `type Expr<V> = { type: 'Var'; name: V } | { type: 'App'; fn: Expr<V>; arg: Expr<V> }`,
  is a Monad whose `flatMap` replaces each variable by an expression: `of` is
  the variable case, and `flatMap` is `map` followed by flattening at that
  case. It could be derived, given a directive that names the variable case.
  Binders make it harder: under a `Lam`, substitution must not capture, which
  is what Kmett's bound solves with a nested type (`Scope`), and that is
  recursion at a different type argument.

## More for families of types

A [family of types](recursion-schemes.md#families-of-types) has base
functors, the schemes and the instances. Left out on purpose:

- A class for the `reduce` of a base functor. `reduceSyntaxExprF` is a
  function of its own, as the keyed functions are everywhere; a
  `FoldableFamily` would be the place for `toArray` and the like at each
  sort.
- Working out the record of carriers from the algebras. TypeScript does
  not infer it from what the algebras return, so it is written once, as a
  type argument or on the parameters.
- Sorts at different type arguments, or with different type parameters from
  the family, which have no base functors, as such a type has none.

## A Traversal for effect/Optic

Effect 4's `effect/Optic` has Iso, Lens, Prism, Optional and Traversal, and
builds lenses and prisms from property names and tags itself (`.key` and
`.tag`), so per-field lenses need no code generation. What it cannot build
is a Traversal over every element of a user's recursive type. A Traversal there
is an Optional whose focus is the array of elements, which a derived
Traversable provides: read with `toArray` from Foldable, write back by
traversing with a state applicative that hands out replacements in order. A
small function in the runtime, `traversal(Foldable, Traversable)`, would be
enough; nothing new needs deriving.

## Memoising thunks

A field such as `tail: () => Stream<A>` is called again by every `reduce`,
and `map` returns a new function that recomputes on each call, so walking a
mapped stream twice applies `f` twice. The generated `map` could wrap the
function so that it computes once and remembers. That changes when and how
often user code runs and keeps results alive, so it should be opt-in, for
example with a directive on the type.

## Smaller things

- Built-in instances for Effect's Either, Chunk and HashMap.
- An optional parameter that mentions the type parameter (`(a?: A[]) => void`), which is rejected; it would be
  converted like `a: A[] | undefined`.
- An interface with an `extends` clause as a member of an intersection, and
  inheriting from a type of a package.
- Discriminators that are template literal types (`` `item-${string}` ``): a
  `switch` cannot match them, so they need a test of another kind.
- Reuse across files covers only instances that the other file exports. A
  type without its own `@derive` still gets a private helper in each file
  that uses it.
