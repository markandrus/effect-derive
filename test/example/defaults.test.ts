import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import {
  anaSplit,
  cataMenu,
  cataSplit,
  mapKind,
  mapMenu,
  mapSegment,
  reduceMenu,
  reduceRightLazySegment,
  reduceSegment,
  traverseKind,
  traverseMenu,
  traverseSegment
} from '../../example/Defaults.derived.ts'
import type { Menu, Segment, Split } from '../../example/Defaults.ts'
import { IdentityApplicative } from '../../packages/effect-derive-runtime/src/instances/Identity.ts'

const push = <A>(as: ReadonlyArray<A>, a: A): ReadonlyArray<A> => [...as, a]
const inc = (n: number): number => n + 1

describe('what a type leaves out', () => {
  test('a type argument left to a default that is another one', () => {
    const segment: Segment<number> = { ends: { x: 1, y: 2 }, label: 's' }
    const mapped = { ends: { x: 2, y: 3 }, label: 's' }
    assert.deepStrictEqual(mapSegment(segment, inc), mapped)
    assert.deepStrictEqual(reduceSegment(segment, [] as ReadonlyArray<number>, push), [1, 2])
    assert.strictEqual(
      reduceRightLazySegment(
        segment,
        () => '',
        (rest, n) => `${n}${rest()}`
      ),
      '12'
    )
    assert.deepStrictEqual(traverseSegment(IdentityApplicative)(segment, inc), mapped)
  })

  const menu: Menu<number> = {
    label: 1,
    aliases: [2, 3],
    items: [{ label: 4, aliases: [], items: [] }]
  }

  test('an inherited default, and this', () => {
    const mapped = { label: 2, aliases: [3, 4], items: [{ label: 5, aliases: [], items: [] }] }
    assert.deepStrictEqual(mapMenu(menu, inc), mapped)
    assert.deepStrictEqual(reduceMenu(menu, [] as ReadonlyArray<number>, push), [1, 2, 3, 4])
    assert.deepStrictEqual(traverseMenu(IdentityApplicative)(menu, inc), mapped)
  })

  test('in a base functor', () => {
    assert.strictEqual(
      cataMenu(menu, (layer): number => 1 + layer.items.reduce((sum, n) => sum + n, 0)),
      2
    )
    const split: Split = anaSplit(3, n =>
      n <= 1 ? { type: 'Leaf', size: n } : { type: 'Split', parts: { x: 1, y: n - 1 } }
    )
    assert.strictEqual(
      cataSplit(split, (layer): number => (layer.type === 'Leaf' ? layer.size : layer.parts.x + layer.parts.y)),
      3
    )
  })

  test('a type named as one that the generated file imports', () => {
    assert.deepStrictEqual(mapKind({ kind: 1 }, inc), { kind: 2 })
    assert.deepStrictEqual(traverseKind(IdentityApplicative)({ kind: 1 }, inc), { kind: 2 })
  })
})
