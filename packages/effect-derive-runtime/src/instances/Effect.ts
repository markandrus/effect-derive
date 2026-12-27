import * as Effect from 'effect/Effect'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Monad, make as makeMonad } from '../typeclass/Monad.ts'

// Like `instances/Option`, this module is about a type of Effect's own, so it loads the `effect` package when it
// is imported. Nothing else in the runtime imports it.

export const EffectCovariant: Covariant<Effect.EffectTypeLambda> = makeCovariant<Effect.EffectTypeLambda>((self, f) =>
  Effect.map(self, f)
)

/**
 * Effects run one after the other, left to right, and the first failure stops the rest. Errors and requirements
 * accumulate in the type, as with `Effect.zip`.
 */
export const EffectApplicative: Applicative<Effect.EffectTypeLambda> = {
  ...EffectCovariant,
  of: a => Effect.succeed(a),
  product: (self, that) => Effect.zip(self, that)
}

export const EffectMonad: Monad<Effect.EffectTypeLambda> = makeMonad<Effect.EffectTypeLambda>(
  EffectApplicative,
  (self, f) => Effect.flatMap(self, f)
)
