// This file checks that the runtime's `HKT` module is interchangeable with `effect/HKT`.
//
// The runtime declares its own `TypeLambda` and `Kind`, so that generated code does not need the `effect` package.
// The declarations below only compile if a TypeLambda, a `Kind` and a type class instance from either library can be
// used with the other.
//
// The file is never run. It passes when it compiles: `pnpm typecheck` compiles it against Effect 4, and
// `pnpm typecheck:effect3` against Effect 3. A line under `@ts-expect-error` has to fail to compile.
//
// There is one known difference from Effect's encoding. The compiler infers the `F` of an instance from a property
// whose key is the unique symbol `URI`, and each library declares its own `URI`. Passing an instance from one library
// to a function from the other therefore needs an explicit type argument. See `written` and `inferred` below.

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
  // The runtime's `Kind` gives the same type as Effect's `Kind` for Effect's TypeLambdas.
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
  // Effect's `Kind` applies a generated TypeLambda to give the type it was generated for.
  same<Equal<Effects.Kind<ExprTypeLambda, unknown, never, never, number>, Expr<number>>>(),
  // The two give the same opaque type for a TypeLambda that has no `type`.
  same<Equal<Ours.Kind<Ours.TypeLambda, 1, 2, 3, 4>, Effects.Kind<Effects.TypeLambda, 1, 2, 3, 4>>>()
]

// Inside a function that is generic in `F`, both `Kind`s are opaque types. A value of one is still a value of the
// other.
export const toEffects = <F extends Ours.TypeLambda, R, O, E, A>(
  self: Ours.Kind<F, R, O, E, A>
): Effects.Kind<F, R, O, E, A> => self
export const toOurs = <F extends Effects.TypeLambda, R, O, E, A>(
  self: Effects.Kind<F, R, O, E, A>
): Ours.Kind<F, R, O, E, A> => self

/** Covariant, declared the way a library that uses `effect/HKT` would declare it. */
interface EffectsCovariant<F extends Effects.TypeLambda> extends Effects.TypeClass<F> {
  readonly map: {
    <A, B>(f: (a: A) => B): <R, O, E>(self: Effects.Kind<F, R, O, E, A>) => Effects.Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Effects.Kind<F, R, O, E, A>, f: (a: A) => B): Effects.Kind<F, R, O, E, B>
  }
  readonly imap: {
    <A, B>(
      to: (a: A) => B,
      from: (b: B) => A
    ): <R, O, E>(self: Effects.Kind<F, R, O, E, A>) => Effects.Kind<F, R, O, E, B>
    <R, O, E, A, B>(self: Effects.Kind<F, R, O, E, A>, to: (a: A) => B, from: (b: B) => A): Effects.Kind<F, R, O, E, B>
  }
}
declare const theirs: EffectsCovariant<OptionTypeLambda>
declare function takesOurs<F extends Ours.TypeLambda>(F: Covariant<F>): F
declare function takesTheirs<F extends Effects.TypeLambda>(F: EffectsCovariant<F>): F

// An instance of either interface can be used as an instance of the other.
export const asOurs: Covariant<OptionTypeLambda> = theirs
export const asTheirs: EffectsCovariant<ExprTypeLambda> = ExprInstances.Covariant

// The known difference: `F` is not inferred across the two libraries, because each has its own `URI` symbol. The
// calls compile with the type argument written out, and fail without it.
export const written = [takesOurs<OptionTypeLambda>(theirs), takesTheirs<ExprTypeLambda>(ExprInstances.Covariant)]
export const inferred = () => [
  // @ts-expect-error `F` is not inferred
  takesOurs(theirs),
  // @ts-expect-error `F` is not inferred
  takesTheirs(ExprInstances.Covariant)
]

// `makeAt` only accepts a function that really maps the elements. The placeholder types make a function that returns
// its argument unchanged a type error.
export const notAMap = () => [
  makeAt<ReadonlyArrayTypeLambda>((self, f) => self.map(a => f(a))),
  // @ts-expect-error the elements are not mapped
  makeAt<ReadonlyArrayTypeLambda>(self => self)
]
