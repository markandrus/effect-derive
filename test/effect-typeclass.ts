// Type-checked by `pnpm typecheck:effect3` only, and never run: `@effect/typeclass` is for Effect 3.

import * as OptionInstances from '@effect/typeclass/data/Option'
import * as Foldable from '@effect/typeclass/Foldable'
import { ArrayTraversable } from '@markandrus/effect-derive-runtime/instances/Array'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { Covariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import * as Option from 'effect/Option'
import { ExprInstances, type ExprTypeLambda, traverseExpr } from '../example/Expr.derived.ts'
import type { Expr } from '../example/Expr.ts'

declare const expr: Expr<number>
const show = (n: number): Option.Option<string> => Option.some(String(n))

// An instance of `@effect/typeclass` is one of ours.
export const applicative: Applicative<Option.OptionTypeLambda> = OptionInstances.Applicative
export const covariant: Covariant<Option.OptionTypeLambda> = OptionInstances.Covariant

// Handed to a function of ours, it needs the type argument: `F` is inferred from a property whose key is Effect's
// symbol, which the classes here do not have.
export const shown: Option.Option<Expr<string>> = traverseExpr<Option.OptionTypeLambda>(OptionInstances.Applicative)(
  expr,
  show
)
export const shownArray: Option.Option<Array<string>> = ArrayTraversable.traverse<Option.OptionTypeLambda>(
  OptionInstances.Applicative
)([1, 2], show)
// @ts-expect-error without it, `F` is not inferred
export const notInferred: Option.Option<Expr<string>> = traverseExpr(OptionInstances.Applicative)(expr, show)

// The same the other way around: an instance of ours in a function of `@effect/typeclass`.
export const array: Array<number> = Foldable.toArray<ExprTypeLambda>(ExprInstances.Foldable)(expr)
// @ts-expect-error without it, `F` is not inferred
export const arrayNotInferred: Array<number> = Foldable.toArray(ExprInstances.Foldable)(expr)
