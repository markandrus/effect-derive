import type { TypeLambda } from 'effect/HKT'

import type { Applicative as Applicative_ } from '../typeclass/Applicative.ts'
import { make } from '../typeclass/Covariant.ts'
import { type Monad, make as makeMonad } from '../typeclass/Monad.ts'

export interface IdentityTypeLambda extends TypeLambda {
  readonly type: this['Target']
}

export const IdentityApplicative: Applicative_<IdentityTypeLambda> = {
  ...make<IdentityTypeLambda>((self, f) => f(self)),
  of: a => a,
  product: (self, that) => [self, that]
}

export const IdentityMonad: Monad<IdentityTypeLambda> = makeMonad<IdentityTypeLambda>(IdentityApplicative, (self, f) =>
  f(self)
)
