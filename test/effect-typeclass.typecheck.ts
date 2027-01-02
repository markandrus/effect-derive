// This file checks that instances from `@effect/typeclass` work with this project's functions, and that generated
// instances work with the functions of `@effect/typeclass`.
//
// The file is never run. It passes when it compiles. Only `pnpm typecheck:effect3` compiles it, because
// `@effect/typeclass` needs Effect 3. `tsconfig.json` excludes it from `pnpm typecheck`.

import type * as EffectApplicative from '@effect/typeclass/Applicative'
import type * as EffectBicovariant from '@effect/typeclass/Bicovariant'
import type * as EffectContravariant from '@effect/typeclass/Contravariant'
import type * as EffectCovariant from '@effect/typeclass/Covariant'
import * as EitherInstances from '@effect/typeclass/data/Either'
import * as OptionInstances from '@effect/typeclass/data/Option'
import * as EffectPredicateInstances from '@effect/typeclass/data/Predicate'
import * as Foldable from '@effect/typeclass/Foldable'
import type * as EffectInvariant from '@effect/typeclass/Invariant'
import type * as EffectTraversable from '@effect/typeclass/Traversable'
import type { TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import { ArrayTraversable } from '@markandrus/effect-derive-runtime/instances/Array'
import { PromiseApplicative, type PromiseTypeLambda } from '@markandrus/effect-derive-runtime/instances/Promise'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { Bicovariant } from '@markandrus/effect-derive-runtime/typeclass/Bicovariant'
import type { Contravariant } from '@markandrus/effect-derive-runtime/typeclass/Contravariant'
import type { Covariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { Foldable as OurFoldable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import type { Invariant } from '@markandrus/effect-derive-runtime/typeclass/Invariant'
import type { Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'
import type * as Either from 'effect/Either'
import * as Option from 'effect/Option'
import type * as Predicate from 'effect/Predicate'
import {
  CodecInstances,
  type CodecTypeLambda,
  PredicateInstances,
  type PredicateTypeLambda
} from '../example/Codec.derived.ts'
import { ExprInstances, type ExprTypeLambda, traverseExpr } from '../example/Expr.derived.ts'
import type { Expr } from '../example/Expr.ts'
import { TheseInstances, type TheseTypeLambda } from '../example/These.derived.ts'

declare const expr: Expr<number>
const show = (n: number): Option.Option<string> => Option.some(String(n))

// A generated instance, or one of the runtime's, is an instance of the class of the same name in
// `@effect/typeclass`.
export const covariantOfExpr: EffectCovariant.Covariant<ExprTypeLambda> = ExprInstances.Covariant
export const foldableOfExpr: Foldable.Foldable<ExprTypeLambda> = ExprInstances.Foldable
export const traversableOfExpr: EffectTraversable.Traversable<ExprTypeLambda> = ExprInstances.Traversable
export const invariantOfCodec: EffectInvariant.Invariant<CodecTypeLambda> = CodecInstances.Invariant
export const contravariantOfPredicate: EffectContravariant.Contravariant<PredicateTypeLambda> =
  PredicateInstances.Contravariant
export const bicovariantOfThese: EffectBicovariant.Bicovariant<TheseTypeLambda> = TheseInstances.Bicovariant
export const applicativeOfPromise: EffectApplicative.Applicative<PromiseTypeLambda> = PromiseApplicative

// An instance from `@effect/typeclass` is an instance of the runtime's class of the same name.
export const covariant: Covariant<Option.OptionTypeLambda> = OptionInstances.Covariant
export const foldable: OurFoldable<Option.OptionTypeLambda> = OptionInstances.Foldable
export const traversable: Traversable<Option.OptionTypeLambda> = OptionInstances.Traversable
export const invariant: Invariant<Option.OptionTypeLambda> = OptionInstances.Invariant
export const contravariant: Contravariant<Predicate.PredicateTypeLambda> = EffectPredicateInstances.Contravariant
export const bicovariant: Bicovariant<Either.EitherTypeLambda> = EitherInstances.Bicovariant
export const applicative: Applicative<Option.OptionTypeLambda> = OptionInstances.Applicative

// Applicative and Traversable are the same interfaces as Effect's for every TypeLambda, and not only for the ones
// above.
export const applicatives = <F extends TypeLambda>(
  ours: Applicative<F>,
  theirs: EffectApplicative.Applicative<F>
): [EffectApplicative.Applicative<F>, Applicative<F>] => [ours, theirs]
export const traversables = <T extends TypeLambda>(
  ours: Traversable<T>,
  theirs: EffectTraversable.Traversable<T>
): [EffectTraversable.Traversable<T>, Traversable<T>] => [ours, theirs]

// Passing one to a generated function or to a runtime instance needs the type argument written out. The compiler
// infers `F` from a property whose key is Effect's `URI` symbol, and the runtime's classes use their own `URI`.
export const shown: Option.Option<Expr<string>> = traverseExpr<Option.OptionTypeLambda>(OptionInstances.Applicative)(
  expr,
  show
)
export const shownArray: Option.Option<Array<string>> = ArrayTraversable.traverse<Option.OptionTypeLambda>(
  OptionInstances.Applicative
)([1, 2], show)
// @ts-expect-error without it, `F` is not inferred
export const notInferred: Option.Option<Expr<string>> = traverseExpr(OptionInstances.Applicative)(expr, show)

// The same is true in the other direction, for a generated instance in a function of `@effect/typeclass`.
export const array: Array<number> = Foldable.toArray<ExprTypeLambda>(ExprInstances.Foldable)(expr)
// @ts-expect-error without it, `F` is not inferred
export const arrayNotInferred: Array<number> = Foldable.toArray(ExprInstances.Foldable)(expr)
