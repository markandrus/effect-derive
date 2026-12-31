/**
 * The Invariant type class: a type that both gives out and takes in values of its parameter, such as a codec.
 * `imap` changes the parameter, given a function in each direction.
 *
 * Use `make` to write an instance by hand. Generated code uses `makeAt`. Every Covariant instance and every
 * Contravariant instance is also an Invariant instance.
 */
import { dual } from '../dual.ts'
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'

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
 * Builds an {@link Invariant} for generated code, from an `imap` whose type arguments are placeholder types. See
 * `makeAt` in `Covariant.ts` for what a placeholder type is and why generated code uses one.
 *
 *     makeAt<CodecTypeLambda>(imapCodec<"Target", "NewTarget">)
 *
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
  // See the comment on the cast in `makeAt` of `Covariant.ts`.
  make<F>(imap as DataFirst<F>)
