import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../dual.ts'
import type { Applicative } from './Applicative.ts'

export interface Traversable<T extends TypeLambda> extends TypeClass<T> {
  readonly traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => {
    <A, R, O, E, B>(
      f: (a: A) => Kind<F, R, O, E, B>
    ): <TR, TO, TE>(self: Kind<T, TR, TO, TE, A>) => Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>
    <TR, TO, TE, A, R, O, E, B>(
      self: Kind<T, TR, TO, TE, A>,
      f: (a: A) => Kind<F, R, O, E, B>
    ): Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>
  }
}

type DataFirst<T extends TypeLambda> = <F extends TypeLambda>(
  F: Applicative<F>
) => <TR, TO, TE, A, R, O, E, B>(
  self: Kind<T, TR, TO, TE, A>,
  f: (a: A) => Kind<F, R, O, E, B>
) => Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>

/** Build a {@link Traversable} from a data-first `traverse`. This is the one to use for an instance written by hand. */
export const make = <T extends TypeLambda>(traverse: DataFirst<T>): Traversable<T> => ({
  traverse: F => dual(2, traverse(F))
})

/**
 * Build a {@link Traversable} from a generic data-first `traverse` that is given at fixed type arguments, as
 * generated code does; see `makeAt` in `Covariant`. The applicative stays generic, and what it is applied to is
 * `"FR"`, `"FO"` and `"FE"`: `makeAt<ListTypeLambda>(F => traverseList(F)<"A", "B", "FR", "FO", "FE">)`.
 */
export const makeAt = <T extends TypeLambda>(
  traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => (
    self: Kind<T, 'R', 'O', 'E', 'A'>,
    f: (a: 'A') => Kind<F, 'FR', 'FO', 'FE', 'B'>
  ) => Kind<F, 'FR', 'FO', 'FE', Kind<T, 'R', 'O', 'E', 'B'>>
): Traversable<T> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<T>(traverse as DataFirst<T>)
