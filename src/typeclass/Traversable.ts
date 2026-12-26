import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'
import { dual } from '../runtime/dual.ts'

import type { Bounce, Cont } from '../runtime/Trampoline.ts'
import type { Applicative } from './Applicative.ts'

/** `traverse` of the functor `T` in continuation-passing style; see `MapKK` in `Covariant.ts`. */
export type TraverseKK<T extends TypeLambda> = <F extends TypeLambda, TR, TO, TE, A, R, O, E, B, X>(
  F: Applicative<F>,
  self: Kind<T, TR, TO, TE, A>,
  f: <Y>(a: A, k: Cont<Kind<F, R, O, E, B>, Y>) => Bounce<Y>,
  k: Cont<Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>, X>
) => Bounce<X>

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
  /**
   * Optional: the same `traverse` in continuation-passing style, which `cataM` runs on a trampoline when the
   * Traversable it is given has it. It has to agree with `traverse` as `mapKK` of Covariant does with `map`, down
   * to the calls of the applicative and their order.
   */
  readonly traverseKK?: TraverseKK<T>
}

/** Build a {@link Traversable} from a data-first `traverse`, and from its continuation-passing form when there is one. */
export const make = <T extends TypeLambda>(
  traverse: <F extends TypeLambda>(
    F: Applicative<F>
  ) => <TR, TO, TE, A, R, O, E, B>(
    self: Kind<T, TR, TO, TE, A>,
    f: (a: A) => Kind<F, R, O, E, B>
  ) => Kind<F, R, O, E, Kind<T, TR, TO, TE, B>>,
  traverseKK?: TraverseKK<T>
): Traversable<T> =>
  traverseKK === undefined
    ? { traverse: F => dual(2, traverse(F)) }
    : { traverse: F => dual(2, traverse(F)), traverseKK }
