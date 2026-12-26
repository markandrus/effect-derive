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
      runtime: '@markandrus/effect-derive/*',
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

The derived functions, `cata` and `ana` recurse on the call stack and
overflow on deep structures (a few thousand levels; see the README's
limitations). Two ways to generate `map` for List without that, both taken
from `bench/impl.ts`.

An explicit stack: walk down, keeping what is needed to rebuild, then rebuild
from the bottom up.

    function mapListStack<A, B>(self: List<A>, f: (a: A) => B): List<B> {
      const nodes: Array<{ type: 'Cons'; head: A; tail: List<A> }> = []
      const heads: Array<B> = []
      let cur = self
      while (cur.type === 'Cons') {
        nodes.push(cur)
        heads.push(f(cur.head))
        cur = cur.tail
      }
      let acc: List<B> = cur
      for (let i = nodes.length - 1; i >= 0; i--) acc = { ...nodes[i], head: heads[i], tail: acc }
      return acc
    }

A trampoline: continuation-passing style in which every call and every
continuation returns a thunk, and a loop runs thunks until it gets a result.

    // Done is a class that holds the final value; done(value) makes one.
    type Bounce<T> = Done<T> | (() => Bounce<T>)

    function run<T>(start: Bounce<T>): T {
      let b = start
      while (typeof b === 'function') b = b()
      return b.value
    }

    function mapListK<A, B, T>(self: List<A>, f: (a: A) => B, k: (r: List<B>) => Bounce<T>): Bounce<T> {
      switch (self.type) {
        case 'Nil':
          return k(self)
        case 'Cons': {
          const head = f(self.head)
          return () => mapListK(self.tail, f, tail => () => k({ ...self, head, tail }))
        }
      }
    }

    function mapListTramp<A, B>(self: List<A>, f: (a: A) => B): List<B> {
      return run(mapListK(self, f, done<List<B>>))
    }

The trampoline is the mechanical translation and works for any Shape. The
explicit stack needs a frame layout per type; for a type with several
recursive fields, such as Expr, it is a real state machine.

`bench/README.md` measures both against the recursive code for List and Expr,
on one machine, in three runs. Where the recursive code can run at all, the
trampoline was slower than it in every group and run, by 1.8x to 3.3x for
`map`. The explicit stack was faster for `reduce` and close to the recursive
code for `map` and `traverse`, a little faster or up to about 1.5x slower
depending on the input. Absolute times moved by up to a factor of two between
runs, and differences under about 10% are not reliable; memory use, cold code
and lazy applicatives were not measured.

Open questions: whether to generate the explicit-stack form always or behind
a directive; what to do about `traverse` in a lazy applicative, whose result
is itself a deep nest of closures whatever the traversal does; and `cata` and
`ana`, which would need the same treatment in the runtime.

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

## Inlining built-in array handling

Generated code handles an array field by calling the array instance, whose
`map` calls back into the derived function for each element. Writing the loop
into the generated function saves a frame per level and the call through the
instance. In `bench/README.md` this variant ("a2") ran Expr `map` at 0.86x to
0.97x of the time and `reduce` at 0.90x to 0.99x in all but one group, and
`map` survived 5,859 levels of nesting instead of 4,790. That is a few
percent to about 14%, consistent in sign and close to the benchmark's noise
floor. For plain arrays of numbers, a loop into a preallocated array took
0.91x to 0.97x of the instance's time up to length 1,000, while a loop with
`push` was slower than `Array.prototype.map`. The cost is longer generated
code and a second code path for arrays.

## Smaller things

- Built-in instances for Map, Set, Promise (Covariant only) and Effect's
  Either, Chunk and HashMap.
- Reuse across files covers only instances that the other file exports. A
  type without its own `@derive` still gets a private helper in each file
  that uses it.
