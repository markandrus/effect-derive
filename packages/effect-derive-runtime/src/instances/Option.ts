import * as O from 'effect/Option'
import type { Kind, TypeLambda } from '../HKT.ts'

import type { Applicative } from '../typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../typeclass/Covariant.ts'
import { type Foldable, make as makeFoldable } from '../typeclass/Foldable.ts'
import { make as makeTraversable, type Traversable } from '../typeclass/Traversable.ts'

export const OptionCovariant: Covariant<O.OptionTypeLambda> = makeCovariant<O.OptionTypeLambda>((self, f) =>
  O.isSome(self) ? O.some(f(self.value)) : O.none()
)

export const OptionFoldable: Foldable<O.OptionTypeLambda> = makeFoldable<O.OptionTypeLambda>(
  (self, b, f) => (O.isSome(self) ? f(b, self.value) : b),
  (self, b, f) => (O.isSome(self) ? f(b, self.value) : b())
)

export const OptionTraversable: Traversable<O.OptionTypeLambda> = makeTraversable<O.OptionTypeLambda>(
  <F extends TypeLambda>(F: Applicative<F>) =>
    <A, R, E, O_, B>(self: O.Option<A>, f: (a: A) => Kind<F, R, O_, E, B>): Kind<F, R, O_, E, O.Option<B>> =>
      O.isSome(self) ? F.map(f(self.value), (b): O.Option<B> => O.some(b)) : F.of<O.Option<B>, R, O_, E>(O.none())
)

export const OptionApplicative: Applicative<O.OptionTypeLambda> = {
  ...OptionCovariant,
  of: a => O.some(a),
  product: (self, that) => (O.isSome(self) && O.isSome(that) ? O.some([self.value, that.value]) : O.none())
}

/**
 * Every instance above as one object, for a single `@instance` directive. The generator has no built-in instance for
 * Option, so a type that holds one names this, from `@markandrus/effect-derive-runtime/instances/Option`:
 *
 *     // @instance Covariant, Foldable, Traversable Option from "<this module>#OptionInstance"
 */
export const OptionInstance: Covariant<O.OptionTypeLambda> &
  Foldable<O.OptionTypeLambda> &
  Traversable<O.OptionTypeLambda> &
  Applicative<O.OptionTypeLambda> = { ...OptionFoldable, ...OptionTraversable, ...OptionApplicative }
