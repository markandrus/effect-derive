import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { toArray } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { cata } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import type { Index, Pending, Seen } from '../../example/Collections.ts'
import type { Entity } from '../../example/Entity.ts'
import type { List } from '../../example/List.ts'
import type { Result } from '../../example/Result.ts'
import type { Keyed, Tagged } from '../../example/Tagged.ts'
import type { Fetched, Input, Pages, Remote } from '../../example/Xor.ts'
import { checkLaws, checkRecursionLaws } from '../laws.ts'
import * as derived from './derived.ts'

describe('type parameters with constraints', () => {
  type Tag = 'a' | 'b'
  const tree: Tagged<Tag, number> = {
    tag: 'a',
    value: 1,
    children: [
      { tag: 'b', value: 2, children: [] },
      { tag: 'a', value: 3, children: [{ tag: 'b', value: 4, children: [] }] }
    ]
  }

  test('Tagged', () => {
    checkLaws(derived.TaggedInstances, tree)
    checkLaws(derived.TaggedFInstances, { tag: 'a', value: 'x', children: [1, 2] })
    assert.deepStrictEqual(toArray(derived.TaggedInstances.Foldable)(tree), [1, 2, 3, 4])
    // The result is still a tree of the same tags, which is what copying the constraint buys.
    const tags: Tagged<Tag, string> = derived.mapTagged(tree, String)
    assert.strictEqual(tags.children[0].tag, 'b')
  })

  test('Tagged folds and unfolds', () => {
    checkRecursionLaws(
      derived.TaggedInstances.Recursive<Tag, number>(),
      derived.TaggedInstances.Corecursive<Tag, number>(),
      tree,
      2,
      (n): derived.TaggedF<Tag, number, number> => ({
        tag: n % 2 === 0 ? 'a' : 'b',
        value: n,
        children: n === 0 ? [] : [n - 1, n - 1]
      }),
      (layer): number => layer.value + layer.children.reduce((sum, child) => sum + child, 0)
    )
  })

  test('Keyed, whose constraint is about another type parameter', () => {
    const keyed: Keyed<'x' | 'y', { key: 'x' | 'y' }, number> = { owner: { key: 'x' }, byKey: { x: 1, y: 2 } }
    checkLaws(derived.KeyedInstances, keyed)
    assert.deepStrictEqual(derived.mapKeyed(keyed, n => n * 2).byKey, { x: 2, y: 4 })
  })
})

describe('an interface that extends others', () => {
  const entity: Entity<number> = {
    createdAt: new Date(0),
    updatedAt: new Date(1),
    version: 3,
    history: [1, 2],
    id: 'e',
    current: 3
  }

  test('Entity', () => {
    checkLaws(derived.EntityInstances, entity)
    assert.deepStrictEqual(
      derived.reduceEntity(entity, [] as Array<number>, (all, n) => [...all, n]),
      [1, 2, 3]
    )
    assert.strictEqual(derived.mapEntity(entity, String).createdAt, entity.createdAt)
  })
})

describe('a union told apart by a property that is null in one member', () => {
  const ok: Result<number> = { error: null, data: 1 }
  const failed: Result<number> = { error: 'no', data: null }

  test('Result', () => {
    checkLaws(derived.ResultInstances, ok)
    checkLaws(derived.ResultInstances, failed)
    assert.deepStrictEqual(
      derived.mapResult(ok, n => n + 1),
      { error: null, data: 2 }
    )
    assert.strictEqual(
      derived.mapResult<number, number>(failed, n => n + 1),
      failed
    )
  })
})

describe('unions told apart by which property has a value', () => {
  test('Fetched, by the one property that is never there in one member', () => {
    const ok: Fetched<number> = { data: 1 }
    const failed: Fetched<number> = { error: 'no' }
    checkLaws(derived.FetchedInstances, ok)
    checkLaws(derived.FetchedInstances, failed)
    assert.deepStrictEqual(
      derived.mapFetched(ok, n => n + 1),
      { data: 2 }
    )
    assert.strictEqual(
      derived.mapFetched<number, number>(failed, n => n + 1),
      failed
    )
    // A property that is there and undefined is as good as absent, which is why nothing is tested with `in`.
    const explicit: Fetched<number> = { data: 1, error: undefined }
    assert.deepStrictEqual(
      derived.mapFetched(explicit, n => n + 1),
      { data: 2, error: undefined }
    )
    // An `A` may be undefined: it is not what the members are told apart by.
    const nothing: Fetched<undefined> = { data: undefined }
    assert.deepStrictEqual(
      derived.mapFetched(nothing, () => 1),
      { data: 1 }
    )
  })

  test('Remote, by one property after another', () => {
    const rows: Remote<number> = { rows: [1, 2], total: 2 }
    const failed: Remote<number> = { error: 'no', stale: [3] }
    const pending: Remote<number> = { pending: true }
    for (const remote of [rows, failed, pending]) checkLaws(derived.RemoteInstances, remote)
    assert.deepStrictEqual(derived.mapRemote(rows, String), { rows: ['1', '2'], total: 2 })
    assert.deepStrictEqual(derived.mapRemote(failed, String), { error: 'no', stale: ['3'] })
    assert.strictEqual(derived.mapRemote<number, string>(pending, String), pending)
    assert.deepStrictEqual(toArray(derived.RemoteInstances.Foldable)(failed), [3])
  })

  test('Pages, and its base functor', () => {
    const pages: Pages<number> = { rows: [1, 2], rest: { rows: [3], rest: { done: true } } }
    checkLaws(derived.PagesInstances, pages)
    checkLaws(derived.PagesFInstances, { rows: ['a'], rest: 1 })
    checkLaws(derived.PagesFInstances, { done: true })
    assert.deepStrictEqual(toArray(derived.PagesInstances.Foldable)(pages), [1, 2, 3])
    assert.strictEqual(
      derived.cataPages(pages, (layer: derived.PagesF<number, number>): number =>
        layer.rows === undefined ? 0 : layer.rows.length + layer.rest
      ),
      3
    )
    checkRecursionLaws(
      derived.PagesInstances.Recursive<number>(),
      derived.PagesInstances.Corecursive<number>(),
      pages,
      3,
      (n): derived.PagesF<number, number> => (n === 0 ? { done: true } : { rows: [n, n], rest: n - 1 }),
      (layer): number => (layer.rows === undefined ? 0 : layer.rows.reduce((sum, row) => sum + row, layer.rest))
    )
  })

  test('Input, whose members only the type parameter tells apart, as long as it is not undefined', () => {
    const parsed: Input<number> = { parsed: 1 }
    const raw: Input<number> = { raw: 2 }
    checkLaws(derived.InputInstances, parsed)
    checkLaws(derived.InputInstances, raw)
    assert.deepStrictEqual(derived.mapInput(parsed, String), { parsed: '1' })
    assert.deepStrictEqual(derived.mapInput(raw, String), { raw: '2' })
    // What the directive accepts: a value that is undefined is taken for the other member.
    const check = (n: number): number | undefined => (n < 2 ? n : undefined)
    const orZero = (n: number | undefined): number => n ?? 0
    const large: Input<number> = { parsed: 5 }
    assert.deepStrictEqual(derived.mapInput(derived.mapInput(large, check), orZero), { parsed: undefined, raw: 0 })
    assert.deepStrictEqual(
      derived.mapInput(large, n => orZero(check(n))),
      { parsed: 0 }
    )
  })
})

describe('Map, Set and Promise', () => {
  const index: Index<number> = {
    byId: new Map([
      ['a', 1],
      ['b', 2]
    ]),
    groups: new Map([
      [1, [3, 4]],
      [2, []]
    ])
  }

  test('Index, through Map and ReadonlyMap', () => {
    checkLaws(derived.IndexInstances, index)
    checkLaws(derived.IndexInstances, { byId: new Map(), groups: new Map() })
    const mapped = derived.mapIndex(index, n => n * 10)
    assert.deepStrictEqual([...mapped.byId], [['a', 10], ['b', 20]]) // biome-ignore format: one entry each
    assert.deepStrictEqual(toArray(derived.IndexInstances.Foldable)(index), [1, 2, 3, 4])
    assert.notStrictEqual(mapped.byId, index.byId)
  })

  test('Seen folds its Sets in the order of insertion', () => {
    const seen: Seen<number> = { all: new Set([3, 1, 2]), pinned: new Set([9]) }
    assert.deepStrictEqual(toArray(derived.SeenInstances.Foldable)(seen), [3, 1, 2, 9])
    assert.deepStrictEqual(
      derived.reduceSeen({ all: new Set<number>(), pinned: null }, 0, (sum, n) => sum + n),
      0
    )
  })

  test('Pending maps what its Promise resolves to', async () => {
    const pending: Pending<number> = { id: 'p', result: Promise.resolve(20) }
    const mapped = derived.mapPending(pending, n => n + 1)
    assert.strictEqual(mapped.id, 'p')
    assert.strictEqual(await mapped.result, 21)
  })

  // Why a Set has no Covariant: this is what any `map` for it would do.
  test('mapping a Set twice is not mapping it once with the composed function', () => {
    const map = <A, B>(self: Set<A>, f: (a: A) => B): Set<B> => new Set([...self].map(f))
    const parity = (n: number): number => n % 2
    const wrap = (n: number): { n: number } => ({ n })
    const numbers = new Set([1, 2, 3])
    assert.strictEqual(map(map(numbers, parity), wrap).size, 2)
    assert.strictEqual(map(numbers, n => wrap(parity(n))).size, 3)
  })
})

describe('the fold and the unfold of a type as plain functions', () => {
  const { cataList, anaList, cataExpr, ListInstances } = derived
  const countdown = (n: number): List<number> =>
    anaList(
      n,
      (seed): derived.ListF<number, number> =>
        seed === 0 ? { type: 'Nil' } : { type: 'Cons', head: seed, tail: seed - 1 }
    )

  test('unfold builds what ana builds, and fold gives what cata gives', () => {
    const xs = countdown(3)
    assert.deepStrictEqual(toArray(ListInstances.Foldable)(xs), [3, 2, 1])
    // The element type comes from the list and the result type from the annotation: no type arguments.
    const sum = cataList(xs, (layer): number => (layer.type === 'Nil' ? 0 : layer.head + layer.tail))
    assert.strictEqual(sum, 6)
    assert.strictEqual(
      cata(ListInstances.Recursive<number>())<number>(layer => (layer.type === 'Nil' ? 0 : layer.head + layer.tail))(
        xs
      ),
      sum
    )
  })

  test('fold of a tree whose children are in arrays', () => {
    const depth = cataExpr(
      { type: 'Add', ann: null, args: [{ type: 'Lit', ann: null, value: 1 }, { type: 'Neg', ann: null, arg: { type: 'Lit', ann: null, value: 2 } }] }, // biome-ignore format: one tree
      (layer): number => {
        switch (layer.type) {
          case 'Lit':
          case 'Var':
            return 1
          case 'Neg':
            return 1 + layer.arg
          case 'Add':
            return 1 + Math.max(0, ...layer.args)
          case 'Let':
            return 1 + Math.max(layer.value, layer.body)
        }
      }
    )
    assert.strictEqual(depth, 3)
  })
})
