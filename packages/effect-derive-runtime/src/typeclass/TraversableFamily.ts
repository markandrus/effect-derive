import type { Kind, TypeLambda } from '../HKT.ts'

import type { LayerAt } from '../internal/family.ts'
import type { Applicative } from './Applicative.ts'
import type { Carriers, Layer, Markers } from './CovariantFamily.ts'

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

/**
 * {@link make} for generated code: it takes the generic function of each sort at fixed type arguments that stand for
 * any type, so the compiler compares two types and infers nothing. Use `make` for an instance written by hand. Why:
 * "Why generated code writes type arguments out" in CONTRIBUTING.md.
 *
 * The carriers are `Markers` of `"A"` and of `"B"`. The applicative stays generic, and what it is applied to is
 * `"FR"`, `"FO"` and `"FE"`.
 */
export const makeAt = <F extends TypeLambda, S extends PropertyKey>(
  traverse: {
    readonly [K in S]: <M extends TypeLambda>(
      M: Applicative<M>
    ) => (
      self: LayerAt<F, S, 'A', K>,
      f: { readonly [J in S]: (a: Markers<'A', S>[J]) => Kind<M, 'FR', 'FO', 'FE', Markers<'B', S>[J]> }
    ) => Kind<M, 'FR', 'FO', 'FE', LayerAt<F, S, 'B', K>>
  }
): TraversableFamily<F, S> =>
  // The functions are generic as they were written; what is passed is those functions, at one choice of type arguments.
  make<F, S>(traverse as TraversableFamily<F, S>['traverse'])

/** Build a {@link TraversableFamily} from the `traverse` of each sort's base functor. This is the one to use for an instance written by hand. */
export const make = <F extends TypeLambda, S extends PropertyKey>(
  traverse: TraversableFamily<F, S>['traverse']
): TraversableFamily<F, S> => ({ traverse })
