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
        // A hole other than the default parameter.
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

## A lazy fold

`reduce` is a strict left fold: it cannot stop early, and it does not
terminate on an infinite structure such as Stream. Two candidates, undecided:

- An iterator. Derive `[Symbol.iterator]`-style generators, `function*
  iterate(self)`, that yield each hole in order. Callers stop by breaking out
  of the loop, `reduce` becomes a loop over it, and nothing recurses on the
  call stack for a List. Generators have a cost per element, and nested
  `yield*` is slow for deep trees.
- A lazy right fold, `reduceRight(self, b: () => B, f: (a: A, b: () => B) => B)`,
  as in Haskell's `foldr`. It composes like the other derived functions and
  can stop early by not calling its second argument, but it recurses on the
  call stack unless trampolined.

## Contravariant, Invariant and Profunctor

The hole in a function parameter is rejected today. The same Shape, with a
variance tracked through Fn, would support three more classes.

- Contravariant, when the hole occurs only in parameters:
  `type Predicate<A> = { test: (a: A) => boolean }`, with
  `contramap(self, f: (b: B) => A): Predicate<B>`.
- Invariant, when it occurs in both positions. A codec is the usual example:

      type Codec<A> = { decode: (s: string) => A; encode: (a: A) => string }

      function imapCodec<A, B>(self: Codec<A>, to: (a: A) => B, from: (b: B) => A): Codec<B> {
        return { decode: s => to(self.decode(s)), encode: b => self.encode(from(b)) }
      }

  `imap` takes a function for each direction; every Covariant and every
  Contravariant type is also Invariant.
- Profunctor, for a type with two holes, one in parameters and one in
  results: `type Fn<A, B> = { run: (a: A) => B }` with
  `dimap(self, f: (c: C) => A, g: (b: B) => D): Fn<C, D>`. This is the first
  class that derives over two parameters at once, so it also needs a way to
  say so in `@derive` and a TypeLambda that uses two slots.

Bicovariant, for two covariant holes, would be the same extension. It does
not make `Map<A, A>` derivable: that is one hole in two arguments, not two
holes.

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
  product type. Fields that do not mention the hole need a Monoid (there is
  nothing to put in them for `of`), so the simple version accepts only types
  where every field is the hole, or another type with such an Applicative.
- **Monad for Free over a derived functor.** `Free<F, A>` in `data/Free` is a
  Monad for any Covariant `F`: `flatMap` grafts a tree onto every `Pure`.
  It needs no derivation, only a function `monad(F)` in the runtime next to
  `mapComposition`. With a derived base functor that gives a monad of syntax
  trees with holes in them.
- **Substitution monads for syntax trees.** A type with a case that holds
  nothing but the hole, such as
  `type Expr<V> = { type: 'Var'; name: V } | { type: 'App'; fn: Expr<V>; arg: Expr<V> }`,
  is a Monad whose `flatMap` replaces each variable by an expression: `of` is
  the variable case, and `flatMap` is `map` followed by flattening at that
  case. It could be derived, given a directive that names the variable case.
  Binders make it harder: under a `Lam`, substitution must not capture, which
  is what Kmett's bound solves with a nested type (`Scope`), and that is
  recursion at a different type argument.

## Family folds for mutually recursive types

The base functor of Even treats the Odd inside each Even as part of the
layer: one algebra, one result type. A family fold would instead take one
algebra per member of the family and give one result type per member, as a
record:

    type EvenOddResults = { Even: number; Odd: string }

    foldFamily<EvenOddResults>({
      Even: layer => ...,   // sees Odd positions as string, returns number
      Odd: layer => ...     // sees Even positions as number, returns string
    })

Each member needs its own base functor with one type parameter per member of
the family, which goes beyond the single hole a Covariant has, so this would
be its own generated code and not an instance of Recursive. Haskell's
multirec is the prior art.

## A Traversal for effect/Optic

Effect 4's `effect/Optic` has Iso, Lens, Prism, Optional and Traversal, and
builds lenses and prisms from property names and tags itself (`.key` and
`.tag`), so per-field lenses need no code generation. What it cannot build
is a Traversal over every hole of a user's recursive type. A Traversal there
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
- An interface with an `extends` clause as a member of an intersection, and
  inheriting from a type of a package.
- Discriminators that are template literal types (`` `item-${string}` ``): a
  `switch` cannot match them, so they need a test of another kind.
- Reuse across files covers only instances that the other file exports. A
  type without its own `@derive` still gets a private helper in each file
  that uses it.
