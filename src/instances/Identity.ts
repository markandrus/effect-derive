import type { TypeLambda } from 'effect/HKT'

import type { Applicative as Applicative_ } from '../typeclass/Applicative.ts'
import { make } from '../typeclass/Covariant.ts'

export interface IdentityTypeLambda extends TypeLambda {
  readonly type: this['Target']
}

export const IdentityApplicative: Applicative_<IdentityTypeLambda> = {
  ...make<IdentityTypeLambda>((self, f) => f(self)),
  of: a => a,
  product: (self, that) => [self, that]
}
