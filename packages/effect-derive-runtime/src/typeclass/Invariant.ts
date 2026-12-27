import type { Kind, TypeClass, TypeLambda } from 'effect/HKT'

import { dual } from '../dual.ts'
import type { Contravariant } from './Contravariant.ts'
import type { Covariant } from './Covariant.ts'

/**
 * A type that both produces and consumes its parameter, such as a codec, so that changing the parameter takes a
 * function each way. As in `@effect/typeclass/Invariant`.
 */
export interface Invariant<F extends TypeLambda> extends TypeClass<F> {
  readonly imap: {
    <A, B>(to: (a: A) => B, from: (b: B) => A): <R, O, E>(self: Kind<F, R, O, E, A>) => Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Kind<F, R, O, E, A>, to: (a: A) => B, from: (b: B) => A): Kind<F, R, O, E, B>
  }
}

/** Build an {@link Invariant} from a data-first `imap`. */
export const make = <F extends TypeLambda>(
  imap: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, to: (a: A) => B, from: (b: B) => A) => Kind<F, R, O, E, B>
): Invariant<F> => ({ imap: dual(3, imap) })

/** Every Covariant is Invariant: its `imap` has no use for `from`. */
export const fromCovariant = <F extends TypeLambda>(F: Covariant<F>): Invariant<F> =>
  make<F>((self, to) => F.map(self, to))

/** Every Contravariant is Invariant: its `imap` has no use for `to`. */
export const fromContravariant = <F extends TypeLambda>(F: Contravariant<F>): Invariant<F> =>
  make<F>((self, _, from) => F.contramap(self, from))
