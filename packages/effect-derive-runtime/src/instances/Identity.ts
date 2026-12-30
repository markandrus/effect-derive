/**
 * The Applicative instance for Identity, the type constructor that leaves a type as it is: `Identity<A>` is `A`.
 *
 * A traversal with `IdentityApplicative` has no effect to combine, so it is the same as `map`.
 */
import type { TypeLambda } from '../HKT.ts'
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
