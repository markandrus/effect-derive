// Recursion in every kind of position, and through other types and files. laws.ts has the non-recursive positions.

import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import { OptionApplicative } from '@markandrus/effect-derive-runtime/instances/Option'
import { cata } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import * as Option from 'effect/Option'
import type { Tree } from '../../example/Forest.ts'
import type { Knot } from '../../example/Knot.ts'
import type { List } from '../../example/List.ts'
import type { Ping } from '../../example/Ping.ts'
import type { Pong } from '../../example/Pong.ts'
import type { Sparse } from '../../example/Sparse.ts'
import type { Chain } from '../../example/Wrapped.ts'
import { checkLaws } from '../laws.ts'
import {
  ChainInstances,
  KnotInstances,
  ListInstances,
  PingInstances,
  PongInstances,
  SparseInstances,
  TreeInstances
} from './derived.ts'

function list<A>(items: ReadonlyArray<A>): List<A> {
  let acc: List<A> = { type: 'Nil' }
  for (let i = items.length - 1; i >= 0; i--) acc = { type: 'Cons', head: items[i], tail: acc }
  return acc
}

/** A Knot with nothing in its recursive positions. */
function end(): Knot<number> {
  return {
    value: 0,
    nullable: null,
    tuple: [null, 0],
    nested: { deep: { deeper: null } },
    inline: { kind: 'leaf', value: 0 },
    structural: 'text',
    matrix: [],
    lazy: () => null,
    intersection: { tie: 0, back: null, extra: 0 },
    last: 0
  }
}

/** A Knot with a smaller one in every recursive position at once, and distinct numbers where its type parameter is. */
function knot(levels: number, counter = { next: 0 }): Knot<number> {
  const fresh = (): number => counter.next++
  const child = (): Knot<number> => knot(levels - 1, counter)
  if (levels === 0) return { ...end(), value: fresh(), last: fresh() }
  const lazy = child()
  return {
    value: fresh(),
    nullable: child(),
    optional: child(),
    tuple: [child(), fresh(), child(), child()],
    nested: { deep: { deeper: child() } },
    inline: { kind: 'node', left: child(), value: fresh(), right: child() },
    structural: levels % 2 === 0 ? [child(), child()] : { boxed: fresh(), inner: child() },
    matrix: [[child()], [], [child(), child()]],
    lazy: () => lazy,
    intersection: { tie: fresh(), back: child(), extra: fresh() },
    last: fresh()
  }
}

/** A copy in which every function is replaced by what it returns, so that structures with functions compare. */
function called(value: unknown): unknown {
  if (typeof value === 'function') return { returns: called(value()) }
  if (Array.isArray(value)) return value.map(called)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, called(inner)]))
}

/** The end of a Chain: nothing in any of its three recursive positions. */
const link = (value: number): Chain<number> => ({ value, next: { type: 'Empty' }, named: {}, other: Option.none() })

/** A Chain with something in all three positions, and a key that only a careful Record instance keeps. */
const chain: Chain<number> = {
  value: 0,
  next: { type: 'Full', item: { ...link(1), other: Option.some(link(2)) }, note: 'first' },
  named: Object.fromEntries([
    ['b', link(3)],
    ['__proto__', { ...link(4), next: { type: 'Full', item: link(5), note: 'inner' } }],
    ['a', link(6)]
  ]),
  other: Option.some({ ...link(7), named: { only: link(8) } })
}

const leaf = (label: number): Tree<number> => ({ label, children: { type: 'Nil' } })

/** `pairs` of a Ping and the Pong after it. */
function pingPong(pairs: number): Ping<number> {
  let acc: Ping<number> | null = null
  for (let i = pairs - 1; i >= 0; i--) {
    const pong: Pong<number> = { type: 'Pong', value: 2 * i + 1, next: acc }
    acc = { type: 'Ping', value: 2 * i, next: pong }
  }
  return acc!
}

describe('laws, for recursive positions', () => {
  test('Knot has the type itself in every kind of position', () => {
    checkLaws(KnotInstances, knot(2), called)
    checkLaws(KnotInstances, knot(1), called)
    checkLaws(KnotInstances, end(), called)
  })

  test('Sparse has an array of itself or null', () => {
    const sparse: Sparse<number> = {
      value: 0,
      children: [null, { value: 1, children: [] }, null, { value: 2, children: [null] }]
    }
    checkLaws(SparseInstances, sparse)
  })

  test('Chain recurs through a generic type, a Record and an Option', () => {
    checkLaws(ChainInstances, chain)
    checkLaws(ChainInstances, link(0))
  })

  test('a Record with a key named __proto__ keeps it', () => {
    const mapped = ChainInstances.Covariant.map(chain, a => a + 1)
    assert.deepStrictEqual(Object.keys(mapped.named), ['b', '__proto__', 'a'])
    assert.strictEqual(Object.getPrototypeOf(mapped.named), Object.prototype)
  })

  test('Tree recurs through the List of another file', () => {
    checkLaws(TreeInstances, { label: 0, children: list([leaf(1), { label: 2, children: list([leaf(3)]) }, leaf(4)]) })
  })

  test('Ping and Pong recur through each other from two files', () => {
    checkLaws(PingInstances, pingPong(3))
    checkLaws(PongInstances, { type: 'Pong', value: 0, next: pingPong(2) })
  })
})

// A known limitation: the derived functions and the recursion schemes recurse on the call stack.
describe('a List of 100,000', () => {
  const deep = list(Array.from({ length: 100_000 }, (_, i) => i))

  test('overflows the call stack in map, reduce, traverse and cata', () => {
    const { Covariant, Foldable, Traversable, Recursive } = ListInstances
    assert.throws(() => Covariant.map(deep, a => a + 1), RangeError)
    assert.throws(() => Foldable.reduce(deep, 0, (b, a) => b + a), RangeError)
    assert.throws(() => Traversable.traverse(OptionApplicative)(deep, a => Option.some(a)), RangeError)
    const sum = cata(Recursive<number>())<number>(layer => (layer.type === 'Nil' ? 0 : layer.head + layer.tail))
    assert.throws(() => sum(deep), RangeError)
  })
})
