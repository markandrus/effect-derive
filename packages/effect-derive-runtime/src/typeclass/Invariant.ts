import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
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

type DataFirst<F extends TypeLambda> = <R, O, E, A, B>(
  self: Kind<F, R, O, E, A>,
  to: (a: A) => B,
  from: (b: B) => A
) => Kind<F, R, O, E, B>

/** Build an {@link Invariant} from a data-first `imap`. This is the one to use for an instance written by hand. */
export const make = <F extends TypeLambda>(imap: DataFirst<F>): Invariant<F> => ({ imap: dual(3, imap) })

/**
 * {@link make} for generated code: it takes the generic function at fixed type arguments that stand for any type, so
 * the compiler compares two types and infers nothing. Use `make` for an instance written by hand. Why: "Why generated
 * code writes type arguments out" in CONTRIBUTING.md.
 */
export const makeAt = <F extends TypeLambda>(
  imap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    to: (a: 'Target') => 'TargetB',
    from: (b: 'TargetB') => 'Target'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'TargetB'>
): Invariant<F> =>
  // The function is generic as it was written; what is passed is that function, at one choice of type arguments.
  make<F>(imap as DataFirst<F>)

/** Every Covariant is Invariant: its `imap` has no use for `from`. */
export const fromCovariant = <F extends TypeLambda>(F: Covariant<F>): Invariant<F> =>
  make<F>((self, to) => F.map(self, to))

/** Every Contravariant is Invariant: its `imap` has no use for `to`. */
export const fromContravariant = <F extends TypeLambda>(F: Contravariant<F>): Invariant<F> =>
  make<F>((self, _, from) => F.contramap(self, from))
