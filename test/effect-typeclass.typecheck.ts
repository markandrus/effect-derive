// This file checks that instances from `@effect/typeclass` work with this project's functions, and that generated
// instances work with the functions of `@effect/typeclass`.
//
// The file is never run. It passes when it compiles. Only `pnpm typecheck:effect3` compiles it, because
// `@effect/typeclass` needs Effect 3. `tsconfig.json` excludes it from `pnpm typecheck`.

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

// An instance from `@effect/typeclass` can be used as an instance of the runtime's classes.
export const applicative: Applicative<Option.OptionTypeLambda> = OptionInstances.Applicative
export const covariant: Covariant<Option.OptionTypeLambda> = OptionInstances.Covariant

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
