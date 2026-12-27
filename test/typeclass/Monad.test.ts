import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import { IdentityMonad } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import type { Monad } from '@markandrus/effect-derive-runtime/typeclass/Monad'
// Effect's, on purpose: the laws are stated with the `Kind` of `effect/HKT` and checked on the runtime's instances.
import type { Kind, TypeLambda } from 'effect/HKT'
import * as Option from 'effect/Option'

function checkMonadLaws<F extends TypeLambda>(
  M: Monad<F>,
  samples: ReadonlyArray<Kind<F, unknown, never, never, number>>,
  f: (n: number) => Kind<F, unknown, never, never, string>,
  g: (s: string) => Kind<F, unknown, never, never, number>
): void {
  for (const a of [0, 1, 7]) {
    assert.deepStrictEqual(M.flatMap(M.of(a), f), f(a), 'left identity')
  }
  for (const m of samples) {
    assert.deepStrictEqual(
      M.flatMap(m, a => M.of(a)),
      m,
      'right identity'
    )
    assert.deepStrictEqual(
      M.flatMap(M.flatMap(m, f), g),
      M.flatMap(m, a => M.flatMap(f(a), g)),
      'associativity'
    )
    assert.deepStrictEqual(M.flatMap(f)(m), M.flatMap(m, f), 'data-last flatMap')
    assert.deepStrictEqual(
      M.map(m, a => a + 1),
      M.flatMap(m, a => M.of(a + 1)),
      'map agrees with flatMap'
    )
    assert.deepStrictEqual(
      M.product(m, M.flatMap(m, f)),
      M.flatMap(m, a => M.map(M.flatMap(m, f), (b): [number, string] => [a, b])),
      'product agrees with flatMap'
    )
  }
}

describe('Monad laws', () => {
  test('Option', () => {
    checkMonadLaws(
      OptionMonad,
      [Option.none(), Option.some(0), Option.some(1), Option.some(7)],
      n => (n % 2 === 0 ? Option.some(`<${n}>`) : Option.none()),
      s => (s.length > 3 ? Option.none() : Option.some(s.length))
    )
  })

  test('Identity', () => {
    checkMonadLaws(
      IdentityMonad,
      [0, 1, 7],
      n => `<${n}>`,
      s => s.length
    )
  })
})
