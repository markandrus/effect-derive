import type { Kind, TypeLambda } from 'effect/HKT'

import type { Covariant } from '../typeclass/Covariant.ts'
import type { Carriers, Layer } from '../typeclass/CovariantFamily.ts'

export type Cofree<F extends TypeLambda, R, O, E, A> = [A, Kind<F, R, O, E, Cofree<F, R, O, E, A>>]

export const unwrap = <F extends TypeLambda, R, O, E, A>(
  wa: Cofree<F, R, O, E, A>
): Kind<F, R, O, E, Cofree<F, R, O, E, A>> => {
  return wa[1]
}

export const extract = <F extends TypeLambda, R, O, E, A>(wa: Cofree<F, R, O, E, A>): A => {
  return wa[0]
}

export const duplicate = <F extends TypeLambda>(
  F: Covariant<F>
): (<R, O, E, A>(self: Cofree<F, R, O, E, A>) => Cofree<F, R, O, E, Cofree<F, R, O, E, A>>) => {
  return function duplicate<R, O, E, A>(self: Cofree<F, R, O, E, A>): Cofree<F, R, O, E, Cofree<F, R, O, E, A>> {
    return [self, F.map(unwrap(self), duplicate)]
  }
}

export const extend = <F extends TypeLambda>(
  F: Covariant<F>
): (<R, O, E, A, B>(self: Cofree<F, R, O, E, A>, f: (wa: Cofree<F, R, O, E, A>) => B) => Cofree<F, R, O, E, B>) => {
  return function extend<R, O, E, A, B>(
    self: Cofree<F, R, O, E, A>,
    f: (wa: Cofree<F, R, O, E, A>) => B
  ): Cofree<F, R, O, E, B> {
    return [f(self), F.map(unwrap(self), _ => extend(_, f))]
  }
}

export const mapComposition = <F extends TypeLambda>(
  F: Covariant<F>
): (<R, O, E, A, B>(self: Cofree<F, R, O, E, A>, f: (a: A) => B) => Cofree<F, R, O, E, B>) => {
  return function map<R, O, E, A, B>(self: Cofree<F, R, O, E, A>, f: (a: A) => B): Cofree<F, R, O, E, B> {
    return [f(self[0]), F.map(self[1], _ => map(_, f))]
  }
}

export const distHisto = <F extends TypeLambda>(
  F: Covariant<F>
): (<R, O, E, A>(self: Kind<F, R, O, E, Cofree<F, R, O, E, A>>) => Cofree<F, R, O, E, Kind<F, R, O, E, A>>) => {
  return function distHisto<R, O, E, A>(
    self: Kind<F, R, O, E, Cofree<F, R, O, E, A>>
  ): Cofree<F, R, O, E, Kind<F, R, O, E, A>> {
    return [F.map(self, extract), F.map(self, _ => distHisto(unwrap(_)))]
  }
}

/**
 * Cofree over the functor of a family, which `histo` of a family hands to its steps: for each sort, a value of what
 * `A` has for the sort, and the layer of that sort whose children are again such pairs, each of its own sort.
 */
export type CofreeFamily<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = {
  readonly [K in S]: CofreeOf<F, R, O, E, S, A, K>
}

/**
 * The pair that {@link CofreeFamily} has for the sort `K`. It is an alias of its own so that the compiler does not
 * work out the layer in it until something looks at it: a layer may need the pair of its own sort.
 */
export type CofreeOf<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>, K extends S> = [
  A[K],
  Layer<F, R, O, E, S, CofreeFamily<F, R, O, E, S, A>, K>
]
