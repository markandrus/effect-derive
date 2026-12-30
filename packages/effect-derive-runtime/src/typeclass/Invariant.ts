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

/**
 * A type class for types that both take in and give out values of their type parameter. `imap(self, to, from)`
 * changes the parameter from `A` to `B`. `to` converts the values that `self` gives out, and `from` converts the
 * values that it takes in.
 *
 *     // `text` is a Codec<string>, and `date` is a Codec<Date>.
 *     const date = CodecInstances.Invariant.imap(text, s => new Date(s), d => d.toISOString())
 *
 * Laws:
 *
 * - Identity: `imap(x, a => a, a => a)` equals `x`.
 * - Composition: `imap(imap(x, to1, from1), to2, from2)` equals
 *   `imap(x, a => to2(to1(a)), c => from1(from2(c)))`.
 *
 * `to` and `from` do not have to undo each other for the laws to hold.
 *
 * This is the same interface as `Invariant` from `@effect/typeclass`.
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

/**
 * Builds an {@link Invariant} from an `imap` that takes the structure first. Use this to write an instance by hand:
 *
 *     const CellInvariant = make<CellTypeLambda>((self, to) => new Cell(to(self.value)))
 */
export const make = <F extends TypeLambda>(imap: DataFirst<F>): Invariant<F> => ({ imap: dual(3, imap) })

/**
 * Builds an {@link Invariant} for generated code. Use {@link make} for an instance that you write by hand.
 *
 * `makeAt` takes an `imap` whose type arguments are already filled in with placeholder types. A placeholder type is a
 * string literal type that stands for any type. Generated code fills them in like this:
 *
 *     makeAt<CodecTypeLambda>(imapCodec<"Target", "NewTarget">)
 *
 * With the placeholders in place, the compiler compares two concrete function types and has nothing to infer. That
 * keeps large generated files quick to type-check. See "Generated files" in the README.
 *
 * `"In"`, `"Out2"`, `"Out1"` and `"Target"` stand for the TypeLambda's parameters of the same names.
 * `"NewTarget"` stands for the type that `to` returns and `from` takes.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda>(
  imap: (
    self: Kind<F, 'In', 'Out2', 'Out1', 'Target'>,
    to: (a: 'Target') => 'NewTarget',
    from: (b: 'NewTarget') => 'Target'
  ) => Kind<F, 'In', 'Out2', 'Out1', 'NewTarget'>
): Invariant<F> =>
  // The cast is safe. Generated code passes a generic function with the placeholder types filled in, and a generic
  // function works the same way for every choice of type arguments.
  make<F>(imap as DataFirst<F>)

/**
 * Turns a Covariant instance into an Invariant instance. The `imap` of the result calls `map` with `to` and ignores
 * `from`.
 */
export const fromCovariant = <F extends TypeLambda>(F: Covariant<F>): Invariant<F> =>
  make<F>((self, to) => F.map(self, to))

/**
 * Turns a Contravariant instance into an Invariant instance. The `imap` of the result calls `contramap` with `from`
 * and ignores `to`.
 */
export const fromContravariant = <F extends TypeLambda>(F: Contravariant<F>): Invariant<F> =>
  make<F>((self, _, from) => F.contramap(self, from))
