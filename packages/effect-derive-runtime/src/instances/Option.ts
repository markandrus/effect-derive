/**
 * Covariant, Foldable, Traversable and Applicative instances for Effect's `Option`.
 *
 * This module imports the `effect` package, which is an optional peer dependency of the runtime. Install `effect`
 * to use it.
 *
 * The generator does not know about `Option`. A type that holds an `Option<A>` names `OptionInstance` from this
 * module in an `@instance` directive.
 */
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
 * All of the instances above in one object, so that a single `@instance` directive can name it:
 *
 *     // @instance Covariant, Foldable, Traversable Option from "@markandrus/effect-derive-runtime/instances/Option#OptionInstance"
 */
export const OptionInstance: Covariant<O.OptionTypeLambda> &
  Foldable<O.OptionTypeLambda> &
  Traversable<O.OptionTypeLambda> &
  Applicative<O.OptionTypeLambda> = { ...OptionFoldable, ...OptionTraversable, ...OptionApplicative }
