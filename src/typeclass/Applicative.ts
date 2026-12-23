import type { Kind, TypeLambda } from 'effect/HKT'

import type { Covariant } from './Covariant.ts'

/**
 * The minimum needed to traverse: `map`, `of` and `product`. Any `@effect/typeclass` Applicative satisfies this
 * interface structurally.
 */
export interface Applicative<F extends TypeLambda> extends Covariant<F> {
  readonly of: <A, R = unknown, O = never, E = never>(a: A) => Kind<F, R, O, E, A>
  readonly product: <R1, O1, E1, A, R2, O2, E2, B>(
    self: Kind<F, R1, O1, E1, A>,
    that: Kind<F, R2, O2, E2, B>
  ) => Kind<F, R1 & R2, O1 | O2, E1 | E2, [A, B]>
}
