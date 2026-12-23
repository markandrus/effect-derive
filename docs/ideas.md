# Ideas not yet built

## A config file for instances

Today an instance for a type the deriver cannot see inside is supplied with a
JSDoc tag on a type in the file that needs it:

    @instance Covariant Chunk from "./Chunk.instances.ts#ChunkCovariant"

That is the right default: it sits next to the code it affects and needs no
second file. It gets repetitive when one third-party type is used across many
files, since every file repeats the tag. A project-level config file would
state it once.

Sketch, as `effect-derive.config.ts` at the project root, found by walking up
from each input file:

    import { defineConfig } from '@markandrus/effect-derive'

    export default defineConfig({
      // Options that are command-line flags today.
      runtime: '@markandrus/effect-derive/*',
      importExtension: '.js',

      instances: [
        // Same information as an @instance tag, plus where the type lives,
        // so that two types named Chunk do not collide.
        {
          type: { name: 'Chunk', from: 'effect/Chunk' },
          Covariant: './src/instances/Chunk.ts#ChunkCovariant',
          Foldable: './src/instances/Chunk.ts#ChunkFoldable'
        },
        // A hole other than the last parameter.
        { type: { name: 'Either', from: 'effect/Either' }, over: 'L', Covariant: './src/instances/Either.ts#Left' }
      ]
    })

Points to settle:

- Precedence. Proposed: @instance tag in the file, then config, then built-in
  instances, then a derived helper.
- Matching by declaration rather than by name. `from` would be resolved to a
  module and the type looked up in it, which fixes the one place the deriver
  still matches types by name (see below).
- A TypeScript config must be loaded and run; JSON would not need that but
  cannot be type-checked. `defineConfig` only helps the former.
- Whether `@derive` itself belongs in the config (deriving for types in files
  you do not own). Probably not: such instances have nowhere obvious to be
  written.

## Smaller things

- `@instance` matches the type by its declared name only. Two different types
  with the same name in one file cannot be given different instances.
- Reuse across files. A field of type `Maybe<A>` gets a private helper in each
  file that uses it, even when `Maybe` has its own `@derive` and an exported
  instance one import away. Importing that instead would shrink the output.
- Stack safety: explicit-stack or trampolined versions of the generated
  functions and of `cata`/`ana`, for very deep structures.
- More classes from the same `Shape`: Contravariant (hole only in function
  parameters), Invariant, and Bicovariant for a hole in two type arguments.
- Built-in instances for `Map`, `Set`, `Promise` (Covariant only) and Effect's
  `Either`, `Chunk` and `HashMap`.
- Intersections of object types.
- Base functors for mutually recursive families, as in Haskell's multirec.
- Property-based law tests with fast-check instead of hand-picked samples.
