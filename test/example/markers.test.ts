import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import { makeAt as makeBicovariantAt } from '@markandrus/effect-derive-runtime/typeclass/Bicovariant'
import { makeAt as makeCovariantAt } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { makeAt as makeFoldableAt } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { makeAt as makeTraversableAt } from '@markandrus/effect-derive-runtime/typeclass/Traversable'
import {
  bimapThese,
  mapThese,
  mapTheseLeft,
  reduceRightLazyThese,
  reduceRightLazyTheseLeft,
  reduceThese,
  reduceTheseLeft,
  type TheseTypeLambda,
  traverseThese,
  traverseTheseLeft
} from '../../example/These.derived.ts'
import type { These } from '../../example/These.ts'

// Functions that are wrong for TheseTypeLambda in ways that only their types show.
declare function mapSame<A, B, B1>(self: These<A, B>, f: (a: B) => B1): These<A, B>
declare function bimapSwapped<A, B, C, D>(self: These<A, B>, f: (b: B) => D, g: (a: A) => C): These<C, D>
declare function traverseSame<F extends TypeLambda>(
  F: Applicative<F>
): <A, B, B1, R, O, E>(self: These<A, B>, f: (a: B) => Kind<F, R, O, E, B1>) => Kind<F, R, O, E, These<A, B>>
declare function traverseBare<F extends TypeLambda>(
  F: Applicative<F>
): <A, B, B1, R, O, E>(self: These<A, B>, f: (a: B) => Kind<F, R, O, E, B1>) => These<A, B1>

/**
 * Never called: `pnpm typecheck` is the test. Generated code hands its functions to `makeAt` at marker types, which
 * the compiler checks without inferring anything, and that has to reject what `make` rejects.
 */
export const rejected = () => [
  // @ts-expect-error over the other type parameter
  makeCovariantAt<TheseTypeLambda>(mapTheseLeft<'E', 'A', 'B'>),
  // @ts-expect-error returns the type as it was
  makeCovariantAt<TheseTypeLambda>(mapSame<'E', 'A', 'B'>),
  // @ts-expect-error the markers in another order
  makeCovariantAt<TheseTypeLambda>(mapThese<'A', 'E', 'B'>),
  // @ts-expect-error reduce over the other type parameter
  makeFoldableAt<TheseTypeLambda>(reduceTheseLeft<'E', 'A', 'B'>, reduceRightLazyThese<'E', 'A', 'B'>),
  // @ts-expect-error reduceRightLazy over the other type parameter
  makeFoldableAt<TheseTypeLambda>(reduceThese<'E', 'A', 'B'>, reduceRightLazyTheseLeft<'E', 'A', 'B'>),
  // @ts-expect-error over the other type parameter
  makeTraversableAt<TheseTypeLambda>(F => traverseTheseLeft(F)<'E', 'A', 'B', 'FR', 'FO', 'FE'>),
  // @ts-expect-error returns the type as it was
  makeTraversableAt<TheseTypeLambda>(F => traverseSame(F)<'E', 'A', 'B', 'FR', 'FO', 'FE'>),
  // @ts-expect-error the result is not in the applicative
  makeTraversableAt<TheseTypeLambda>(F => traverseBare(F)<'E', 'A', 'B', 'FR', 'FO', 'FE'>),
  // @ts-expect-error each function is applied to the other type parameter
  makeBicovariantAt<TheseTypeLambda>(bimapSwapped<'E', 'A', 'E2', 'B'>),
  // @ts-expect-error the markers in another order
  makeBicovariantAt<TheseTypeLambda>(bimapThese<'E', 'A', 'B', 'E2'>)
]

describe('makeAt: an instance from a generic function at marker types', () => {
  const both: These<string, number> = { type: 'Both', a: 'a', b: 1 }

  test('the instance is of the function as it was written, for every type', () => {
    const covariant = makeCovariantAt<TheseTypeLambda>(mapThese<'E', 'A', 'B'>)
    assert.deepStrictEqual(
      covariant.map(both, n => n + 1),
      mapThese(both, n => n + 1)
    )
    assert.deepStrictEqual(covariant.map((n: number) => `${n}`)(both), { type: 'Both', a: 'a', b: '1' })

    const foldable = makeFoldableAt<TheseTypeLambda>(reduceThese<'E', 'A', 'B'>, reduceRightLazyThese<'E', 'A', 'B'>)
    assert.strictEqual(
      foldable.reduce(both, 10, (sum, n) => sum + n),
      11
    )

    const bicovariant = makeBicovariantAt<TheseTypeLambda>(bimapThese<'E', 'A', 'E2', 'B'>)
    assert.deepStrictEqual(
      bicovariant.bimap(
        both,
        s => s.length,
        n => `${n}`
      ),
      { type: 'Both', a: 1, b: '1' }
    )
  })

  test('the traverse of the instance takes any applicative', () => {
    const traversable = makeTraversableAt<TheseTypeLambda>(F => traverseThese(F)<'E', 'A', 'B', 'FR', 'FO', 'FE'>)
    const identity: Applicative<IdentityTypeLambda> = {
      map: makeCovariantAt<IdentityTypeLambda>((self, f) => f(self)).map,
      of: a => a,
      product: (self, that) => [self, that]
    }
    assert.deepStrictEqual(
      traversable.traverse(identity)(both, n => n * 2),
      { type: 'Both', a: 'a', b: 2 }
    )
  })
})

interface IdentityTypeLambda extends TypeLambda {
  readonly type: this['Target']
}
