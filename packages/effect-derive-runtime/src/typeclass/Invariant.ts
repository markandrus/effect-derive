/**
 * The Invariant type class: a type that both gives out and takes in values of its parameter, such as a codec.
 * `imap` changes the parameter, given a function in each direction.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`. `fromCovariant` and `fromContravariant`
 * turn an instance of those classes into an Invariant instance.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
import type { Contravariant } from './Contravariant.ts'
import type { Covariant } from './Covariant.ts'

/** This is the same interface as `Invariant` from `@effect/typeclass`. */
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

/** Builds an {@link Invariant} from a data-first `imap`. Use this to write an instance by hand. */
export const make = <F extends TypeLambda>(imap: DataFirst<F>): Invariant<F> => ({ imap: dual(3, imap) })

/**
 * Builds an {@link Invariant} from a `imap` whose type arguments are fixed marker types. Generated code calls this
 * function. Use {@link make} for an instance that you write by hand.
 *
 * Generated code passes its generic function at literal types that stand for any type:
 *
 *     makeAt<CodecTypeLambda>(imapCodec<"Target", "TargetB">)
 *
 * The compiler then compares two concrete function types and has nothing to infer, which keeps large generated files
 * quick to check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"TargetB"` stands for the type that `to` returns and `from` takes.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  imap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    to: (a: 'Target') => 'TargetB',
    from: (b: 'TargetB') => 'Target'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'TargetB'>
): Invariant<F> =>
  // The cast is safe. `imap` is a generic function that generated code passes at the marker types, and it works the
  // same way at every other choice of type arguments.
  make<F>(imap as DataFirst<F>)

/** Every Covariant type is also Invariant. Its `imap` maps with `to` and ignores `from`. */
export const fromCovariant = <F extends TypeLambda>(F: Covariant<F>): Invariant<F> =>
  make<F>((self, to) => F.map(self, to))

/** Every Contravariant type is also Invariant. Its `imap` maps with `from` and ignores `to`. */
export const fromContravariant = <F extends TypeLambda>(F: Contravariant<F>): Invariant<F> =>
  make<F>((self, _, from) => F.contramap(self, from))
