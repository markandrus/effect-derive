import type { Kind, TypeLambda } from '../HKT.ts'

import type { Carriers, Layer } from '../typeclass/CovariantFamily.ts'

export type Free<F extends TypeLambda, R, O, E, A> =
  { type: 'Pure'; a: A } | { type: 'Free'; fa: Kind<F, R, O, E, Free<F, R, O, E, A>> }

/**
 * Free over the functor of a family, which `futu` of a family takes from its steps: for each sort, a seed of what
 * `A` has for the sort (`Pure`), or a layer of that sort whose children are again one or the other (`Free`).
 */
export type FreeFamily<F extends TypeLambda, R, O, E, S extends PropertyKey, A extends Carriers<S>> = {
  readonly [K in S]:
    | { type: 'Pure'; a: A[K] }
    | { type: 'Free'; fa: Layer<F, R, O, E, S, FreeFamily<F, R, O, E, S, A>, K> }
}
