import type { Kind, TypeLambda } from 'effect/HKT'

import type { Covariant } from '../typeclass/Covariant.ts'
import type { Carriers, Layer } from '../typeclass/CovariantFamily.ts'

export type Free<F extends TypeLambda, R, O, E, A> =
  { type: 'Pure'; a: A } | { type: 'Free'; fa: Kind<F, R, O, E, Free<F, R, O, E, A>> }

export const mapComposition = <F extends TypeLambda>(
  F: Covariant<F>
): (<R, O, E, A, B>(self: Free<F, R, O, E, A>, f: (a: A) => B) => Free<F, R, O, E, B>) => {
  return function map<R, O, E, A, B>(self: Free<F, R, O, E, A>, f: (a: A) => B): Free<F, R, O, E, B> {
    switch (self.type) {
      case 'Pure':
        return { type: 'Pure', a: f(self.a) }
      case 'Free':
        return { type: 'Free', fa: F.map(self.fa, _ => map(_, f)) }
    }
  }
}

/**
 * Free over the functor of a family, which `futu` of a family takes from its steps: for each sort, a seed of what
 * `A` has for the sort (`Pure`), or a layer of that sort whose children are again one or the other (`Free`).
 */
export type FreeFamily<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = {
  readonly [K in S]:
    | { type: 'Pure'; a: A[K] }
    | { type: 'Free'; fa: Layer<F, R, O, E, S, FreeFamily<F, R, O, E, S, A>, K> }
}
