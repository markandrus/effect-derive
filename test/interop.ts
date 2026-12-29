// Never run: `pnpm typecheck` and `pnpm typecheck:effect3` are the test. The runtime declares `TypeLambda` and
// `Kind` itself (its `HKT`), so that generated code needs nothing of Effect; this is what says the two are one
// encoding, and what the one difference costs.

import type * as Ours from '@markandrus/effect-derive-runtime/HKT'
import type { ReadonlyArrayTypeLambda } from '@markandrus/effect-derive-runtime/instances/Array'
import { type Covariant, makeAt } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { ReadonlyArrayTypeLambda as EffectsReadonlyArrayTypeLambda } from 'effect/Array'
import type { EffectTypeLambda } from 'effect/Effect'
import type * as Effects from 'effect/HKT'
import type { Option, OptionTypeLambda } from 'effect/Option'
import type { ReadonlyRecordTypeLambda } from 'effect/Record'
import { ExprInstances, type ExprTypeLambda } from '../example/Expr.derived.ts'
import type { Expr } from '../example/Expr.ts'

type Equal<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false
declare function same<_ extends true>(): void

export const equal = () => [
  same<Equal<Ours.TypeLambda, Effects.TypeLambda>>(),
  // Our `Kind` of Effect's TypeLambdas is Effect's.
  same<Equal<Ours.Kind<OptionTypeLambda, unknown, never, never, number>, Option<number>>>(),
  same<
    Equal<Ours.Kind<EffectTypeLambda, 'R', never, 'E', number>, Effects.Kind<EffectTypeLambda, 'R', never, 'E', number>>
  >(),
  same<
    Equal<
      Ours.Kind<ReadonlyRecordTypeLambda<'a' | 'b'>, unknown, never, never, number>,
      Effects.Kind<ReadonlyRecordTypeLambda<'a' | 'b'>, unknown, never, never, number>
    >
  >(),
  same<
    Equal<
      Ours.Kind<EffectsReadonlyArrayTypeLambda, unknown, never, never, number>,
      Ours.Kind<ReadonlyArrayTypeLambda, unknown, never, never, number>
    >
  >(),
  // Effect's `Kind` of a generated TypeLambda is the type.
  same<Equal<Effects.Kind<ExprTypeLambda, unknown, never, never, number>, Expr<number>>>(),
  // What a TypeLambda without a `type` is applied to.
  same<Equal<Ours.Kind<Ours.TypeLambda, 1, 2, 3, 4>, Effects.Kind<Effects.TypeLambda, 1, 2, 3, 4>>>()
]

// While `F` is a type parameter neither `Kind` is worked out, and a value of one is still a value of the other.
export const toEffects = <F extends Ours.TypeLambda, R, O, E, A>(
  self: Ours.Kind<F, R, O, E, A>
): Effects.Kind<F, R, O, E, A> => self
export const toOurs = <F extends Effects.TypeLambda, R, O, E, A>(
  self: Effects.Kind<F, R, O, E, A>
): Ours.Kind<F, R, O, E, A> => self

/** Covariant as a library that is written against `effect/HKT` declares it. */
interface EffectsCovariant<F extends Effects.TypeLambda> extends Effects.TypeClass<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Effects.Kind<F, R, O, E, A>) => Effects.Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Effects.Kind<F, R, O, E, A>, f: (a: A) => B): Effects.Kind<F, R, O, E, B>
  }
}
declare const theirs: EffectsCovariant<OptionTypeLambda>
declare function takesOurs<F extends Ours.TypeLambda>(F: Covariant<F>): F
declare function takesTheirs<F extends Effects.TypeLambda>(F: EffectsCovariant<F>): F

// An instance of either is one of the other.
export const asOurs: Covariant<OptionTypeLambda> = theirs
export const asTheirs: EffectsCovariant<ExprTypeLambda> = ExprInstances.Covariant

// The difference: `F` is inferred from a property of the class whose key is a symbol of the library, `URI`, and ours
// is not Effect's. So across the two the type argument is written.
export const written = [takesOurs<OptionTypeLambda>(theirs), takesTheirs<ExprTypeLambda>(ExprInstances.Covariant)]
export const inferred = () => [
  // @ts-expect-error `F` is not inferred
  takesOurs(theirs),
  // @ts-expect-error `F` is not inferred
  takesTheirs(ExprInstances.Covariant)
]

// `makeAt` takes a function that is generic in what it maps from and to: one at the marker types, whatever its
// other type arguments. A function that does less is not one.
export const notAMap = () => [
  makeAt<ReadonlyArrayTypeLambda>((self, f) => self.map(a => f(a))),
  // @ts-expect-error the elements are not mapped
  makeAt<ReadonlyArrayTypeLambda>(self => self)
]
