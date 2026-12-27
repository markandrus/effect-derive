import type { Kind, TypeLambda } from 'effect/HKT'

import type { Applicative } from './Applicative.ts'
import type { Carriers, Layer } from './CovariantFamily.ts'

/** Traversable for the functor of a family with the sorts `S`: a `traverse` for the base functor of each sort. */
export interface TraversableFamily<F extends TypeLambda, S extends PropertyKey> {
  readonly traverse: {
    readonly [K in S]: <M extends TypeLambda>(
      M: Applicative<M>
    ) => <R, O, E, A extends Carriers<S>, B extends Carriers<S>, MR, MO, ME>(
      self: Layer<F, R, O, E, S, A, K>,
      f: { readonly [J in S]: (a: A[J]) => Kind<M, MR, MO, ME, B[J]> }
    ) => Kind<M, MR, MO, ME, Layer<F, R, O, E, S, B, K>>
  }
}

/** Build a {@link TraversableFamily} from the `traverse` of each sort's base functor. */
export const make = <F extends TypeLambda, S extends PropertyKey>(
  traverse: TraversableFamily<F, S>['traverse']
): TraversableFamily<F, S> => ({ traverse })
