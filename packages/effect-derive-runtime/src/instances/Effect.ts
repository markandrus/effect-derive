/**
 * Covariant and Applicative instances for Effect's `Effect`.
 *
 * This module imports the `effect` package, which is an optional peer dependency of the runtime. Install `effect`
 * to use it.
 */
import * as Effect from 'effect/Effect'
import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'

/** Maps the success value of an effect, with `Effect.map`. */
export const EffectCovariant: Covariant<Effect.EffectTypeLambda> = makeCovariant<Effect.EffectTypeLambda>((self, f) =>
  Effect.map(self, f)
)

/**
 * Runs effects one after the other, from left to right. The first failure stops the effects after it. The error and
 * requirement types of the combined effect are the unions of the parts' types, as with `Effect.zip`.
 */
export const EffectApplicative: Applicative<Effect.EffectTypeLambda> = {
  ...EffectCovariant,
  of: a => Effect.succeed(a),
  product: (self, that) => Effect.zip(self, that)
}
