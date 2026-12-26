import type { Kind, TypeLambda } from 'effect/HKT'

import { dual } from '../runtime/dual.ts'
import type { Applicative } from './Applicative.ts'

/**
 * Haskell's Monad: an {@link Applicative} whose next step may depend on the previous result. `flatMap` is `>>=`.
 */
export interface Monad<F extends TypeLambda> extends Applicative<F> {
  readonly flatMap: {
    <A, R2, O2, E2, B>(
      f: (a: A) => Kind<F, R2, O2, E2, B>
    ): <R1, O1, E1>(self: Kind<F, R1, O1, E1, A>) => Kind<F, R1 & R2, O1 | O2, E1 | E2, B>
    <R1, O1, E1, A, R2, O2, E2, B>(
      self: Kind<F, R1, O1, E1, A>,
      f: (a: A) => Kind<F, R2, O2, E2, B>
    ): Kind<F, R1 & R2, O1 | O2, E1 | E2, B>
  }
}

/** Build a {@link Monad} from an {@link Applicative} and a data-first `flatMap`. */
export const make = <F extends TypeLambda>(
  F: Applicative<F>,
  flatMap: <R1, O1, E1, A, R2, O2, E2, B>(
    self: Kind<F, R1, O1, E1, A>,
    f: (a: A) => Kind<F, R2, O2, E2, B>
  ) => Kind<F, R1 & R2, O1 | O2, E1 | E2, B>
): Monad<F> => ({ ...F, flatMap: dual(2, flatMap) })
