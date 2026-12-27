import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as Effect from 'effect/Effect'

import { EffectApplicative, EffectMonad } from '@markandrus/effect-derive-runtime/instances/Effect'
import {
  MapCovariant,
  MapFoldable,
  MapTraversable,
  ReadonlyMapCovariant,
  ReadonlyMapFoldable,
  ReadonlyMapTraversable
} from '@markandrus/effect-derive-runtime/instances/Map'
import {
  PromiseApplicative,
  PromiseMonad,
  type Task,
  TaskApplicative,
  TaskMonad
} from '@markandrus/effect-derive-runtime/instances/Promise'
import { ReadonlySetFoldable, SetFoldable } from '@markandrus/effect-derive-runtime/instances/Set'
import { anaM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { toArray } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import type { RoseTree } from '../../example/RoseTree.ts'
import * as derived from '../example/derived.ts'
import { checkLaws } from '../laws.ts'

const { RoseTreeInstances, ListInstances, ListFInstances } = derived

const tree: RoseTree<number> = {
  rootLabel: 1,
  subForest: [
    { rootLabel: 2, subForest: [{ rootLabel: 3, subForest: [] }] },
    { rootLabel: 4, subForest: [] }
  ]
}

const later = <A>(a: A, ms: number): Promise<A> => new Promise(resolve => setTimeout(() => resolve(a), ms))

describe('Map', () => {
  const sample = new Map<string | number, number>([
    ['b', 2],
    [1, 1],
    ['a', 3]
  ])

  test('obeys the laws, and keeps its keys in order', () => {
    checkLaws({ Covariant: MapCovariant(), Foldable: MapFoldable(), Traversable: MapTraversable() }, sample)
    checkLaws(
      { Covariant: ReadonlyMapCovariant(), Foldable: ReadonlyMapFoldable(), Traversable: ReadonlyMapTraversable() },
      sample
    )
    assert.deepStrictEqual(
      [
        ...MapCovariant<string | number>()
          .map(sample, n => n * 2)
          .keys()
      ],
      ['b', 1, 'a']
    )
    assert.deepStrictEqual(toArray(MapFoldable())(sample), [2, 1, 3])
  })
})

describe('Set', () => {
  test('folds in the order of insertion', () => {
    assert.deepStrictEqual(toArray(SetFoldable)(new Set(['b', 'a', 'b'])), ['b', 'a'])
    assert.strictEqual(ReadonlySetFoldable.reduce(new Set([1, 2]), 0, (sum, n) => sum + n), 3) // biome-ignore format: short
  })
})

describe('Promise', () => {
  test('a traversal starts every call before any has finished, and keeps the order of the structure', async () => {
    const events: Array<string> = []
    const result = RoseTreeInstances.Traversable.traverse(PromiseApplicative)(tree, async n => {
      events.push(`start ${n}`)
      await later(null, 5 - n)
      events.push(`end ${n}`)
      return String(n)
    })
    assert.deepStrictEqual(events, ['start 1', 'start 2', 'start 3', 'start 4'])
    assert.deepStrictEqual(toArray(RoseTreeInstances.Foldable)(await result), ['1', '2', '3', '4'])
    assert.deepStrictEqual(events.slice(4).sort(), ['end 1', 'end 2', 'end 3', 'end 4'])
  })

  test('the first rejection rejects the whole', async () => {
    const result = RoseTreeInstances.Traversable.traverse(PromiseApplicative)(tree, n =>
      n === 3 ? Promise.reject(new Error('three')) : Promise.resolve(n)
    )
    await assert.rejects(result, /three/)
  })

  test('of, map, product and flatMap', async () => {
    assert.strictEqual(await PromiseApplicative.of(1), 1)
    assert.deepStrictEqual(await PromiseApplicative.product(later('a', 2), later(1, 1)), ['a', 1])
    assert.strictEqual(await PromiseMonad.flatMap(later(1, 1), n => later(n + 1, 1)), 2)
    assert.strictEqual(await PromiseMonad.map(later(1, 1), n => n + 1), 2)
  })
})

describe('Task', () => {
  test('a traversal runs nothing until it is called, and then one at a time, in order', async () => {
    const events: Array<string> = []
    const task = RoseTreeInstances.Traversable.traverse(TaskApplicative)(
      tree,
      (n): Task<string> =>
        async () => {
          events.push(`start ${n}`)
          await later(null, 5 - n)
          events.push(`end ${n}`)
          return String(n)
        }
    )
    assert.deepStrictEqual(events, [])
    assert.deepStrictEqual(toArray(RoseTreeInstances.Foldable)(await task()), ['1', '2', '3', '4'])
    assert.deepStrictEqual(events, ['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3', 'start 4', 'end 4'])
  })

  test('a rejection stops what has not started', async () => {
    const started: Array<number> = []
    const task = RoseTreeInstances.Traversable.traverse(TaskApplicative)(
      tree,
      (n): Task<number> =>
        () => {
          started.push(n)
          return n === 2 ? Promise.reject(new Error('two')) : Promise.resolve(n)
        }
    )
    await assert.rejects(task(), /two/)
    assert.deepStrictEqual(started, [1, 2])
  })

  test('of, map and flatMap', async () => {
    assert.strictEqual(await TaskApplicative.of(1)(), 1)
    assert.strictEqual(await TaskMonad.map(TaskMonad.of(1), n => n + 1)(), 2)
    assert.strictEqual(await TaskMonad.flatMap(TaskMonad.of(1), n => () => later(n + 1, 1))(), 2)
  })
})

describe('Effect', () => {
  test('a traversal runs in order, and collects what each effect can fail with', async () => {
    const events: Array<number> = []
    const visit = (n: number): Effect.Effect<string, 'odd' | 'big'> =>
      Effect.suspend(() => {
        events.push(n)
        return n > 3 ? Effect.fail('big' as const) : Effect.succeed(String(n))
      })
    const traverse = RoseTreeInstances.Traversable.traverse(EffectApplicative)

    const failing: Effect.Effect<RoseTree<string>, 'odd' | 'big'> = traverse(tree, visit)
    assert.deepStrictEqual(events, [])
    await assert.rejects(Effect.runPromise(failing))
    assert.deepStrictEqual(events, [1, 2, 3, 4])

    const ok = await Effect.runPromise(traverse(tree, n => Effect.succeed(n * 2)))
    assert.deepStrictEqual(toArray(RoseTreeInstances.Foldable)(ok), [2, 4, 6, 8])
  })

  test('is a monad for the schemes with effects', async () => {
    const countdown = anaM(
      ListInstances.Corecursive<number>(),
      ListFInstances.Traversable,
      EffectMonad
    )(
      (n: number): Effect.Effect<derived.ListF<number, number>, string> =>
        n < 0
          ? Effect.fail('negative')
          : Effect.succeed(n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
    )
    assert.deepStrictEqual(toArray(ListInstances.Foldable)(await Effect.runPromise(countdown(3))), [3, 2, 1])
    await assert.rejects(Effect.runPromise(countdown(-1)))
    assert.strictEqual(await Effect.runPromise(EffectMonad.flatMap(EffectMonad.of(1), n => Effect.succeed(n + 1))), 2)
  })
})
