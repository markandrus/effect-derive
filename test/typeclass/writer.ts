import { make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { type Monad, make as makeMonad } from '@markandrus/effect-derive-runtime/typeclass/Monad'
// Effect's, on purpose: a TypeLambda that is declared with `effect/HKT` is one of the runtime's.
import type { TypeLambda } from 'effect/HKT'

/** A value with a log of what was done to get it. */
export type Logged<A> = readonly [log: ReadonlyArray<string>, a: A]

export interface LoggedTypeLambda extends TypeLambda {
  readonly type: Logged<this['Target']>
}

/** The writer monad over a list of lines: the log of a computation is that of its steps, in the order they ran. */
export const LoggedMonad: Monad<LoggedTypeLambda> = makeMonad<LoggedTypeLambda>(
  {
    ...makeCovariant<LoggedTypeLambda>(([log, a], f) => [log, f(a)]),
    of: a => [[], a],
    product: ([first, a], [second, b]) => [
      [...first, ...second],
      [a, b]
    ]
  },
  ([log, a], f) => {
    const [more, b] = f(a)
    return [[...log, ...more], b]
  }
)

export const logged = <A>(line: string, a: A): Logged<A> => [[line], a]
