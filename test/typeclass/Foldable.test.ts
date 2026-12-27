import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import { ArrayFoldable, type ArrayTypeLambda } from '@markandrus/effect-derive-runtime/instances/Array'
import { MapFoldable } from '@markandrus/effect-derive-runtime/instances/Map'
import { OptionFoldable } from '@markandrus/effect-derive-runtime/instances/Option'
import { RecordFoldable } from '@markandrus/effect-derive-runtime/instances/Record'
import { SetFoldable } from '@markandrus/effect-derive-runtime/instances/Set'
import {
  every,
  find,
  head,
  make,
  some,
  toArray,
  toIterable
} from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import * as Option from 'effect/Option'
import type { Expr } from '../../example/Expr.ts'
import type { List } from '../../example/List.ts'
import type { LazyList, Stream } from '../../example/Stream.ts'
import * as derived from '../example/derived.ts'

const { ExprInstances, ListInstances, LazyListInstances, RoseTreeInstances, StreamInstances, reduceRightLazyList } =
  derived

const naturals = (n = 0): Stream<number> => ({ head: n, tail: () => naturals(n + 1) })

function list(length: number): List<number> {
  let out: List<number> = { type: 'Nil' }
  for (let i = length - 1; i >= 0; i--) out = { type: 'Cons', head: i, tail: out }
  return out
}

/** The elements that `f` was given, and how often each `rest` may be called without anything changing. */
const firstOver =
  <A>(limit: A, seen: Array<A>) =>
  (rest: () => A | undefined, a: A): A | undefined => {
    seen.push(a)
    if (a > limit) return a
    rest()
    return rest()
  }

describe('reduceRightLazy', () => {
  test('stops where f does not call rest', () => {
    const seen: Array<number> = []
    assert.strictEqual(
      reduceRightLazyList(list(10), () => undefined, firstOver(2, seen)),
      3
    )
    // Each element up to the first match twice as often as the one before it: `rest` is called twice.
    assert.deepStrictEqual([...new Set(seen)], [0, 1, 2, 3])
    assert.strictEqual(seen.length, 1 + 2 + 4 + 8)
  })

  test('built-in instances: every element in order, any number of times, and none after f stops', () => {
    const cases: Array<[name: string, fold: (seen: Array<number>) => number | undefined]> = [
      ['Array', seen => ArrayFoldable.reduceRightLazy([1, 2, 3, 4], () => undefined, firstOver(2, seen))],
      [
        'Record',
        seen => RecordFoldable().reduceRightLazy({ a: 1, b: 2, c: 3, d: 4 }, () => undefined, firstOver(2, seen))
      ],
      ['Set', seen => SetFoldable.reduceRightLazy(new Set([1, 2, 3, 4]), () => undefined, firstOver(2, seen))],
      [
        'Map',
        seen =>
          MapFoldable<string>().reduceRightLazy(
            new Map(Object.entries({ a: 1, b: 2, c: 3, d: 4 })),
            () => undefined,
            firstOver(2, seen)
          )
      ]
    ]
    for (const [name, fold] of cases) {
      const seen: Array<number> = []
      assert.strictEqual(fold(seen), 3, name)
      assert.deepStrictEqual(seen, [1, 2, 3, 3, 2, 3, 3], name)
    }
    assert.strictEqual(
      OptionFoldable.reduceRightLazy(
        Option.some(1),
        () => 0,
        (rest, a) => rest() + a
      ),
      1
    )
    assert.strictEqual(
      OptionFoldable.reduceRightLazy(
        Option.none<number>(),
        () => 0,
        (rest, a) => rest() + a
      ),
      0
    )
  })

  test('an instance made from reduce alone gets one that folds an array of the elements', () => {
    const viaReduce = make<ArrayTypeLambda>((self, b, f) => self.reduce((acc, a) => f(acc, a), b))
    const seen: Array<number> = []
    assert.strictEqual(
      viaReduce.reduceRightLazy([1, 2, 3, 4], () => undefined, firstOver(2, seen)),
      3
    )
    assert.deepStrictEqual(seen, [1, 2, 3, 3, 2, 3, 3])
    assert.deepStrictEqual([...toIterable(viaReduce)([1, 2, 3])], [1, 2, 3])
  })

  test('works on a structure without an end', () => {
    const firstSquareOver = (n: number): number =>
      StreamInstances.Foldable.reduceRightLazy(
        naturals(),
        () => -1,
        (rest, a) => (a * a > n ? a * a : rest())
      )
    assert.strictEqual(firstSquareOver(50), 64)
  })

  test('calls a function without parameters only when the fold gets there', () => {
    const calls = { n: 0 }
    const lazy = (i: number): LazyList<number> => {
      if (i === 5) return { type: 'Nil' }
      const tail = (): LazyList<number> => {
        calls.n++
        return lazy(i + 1)
      }
      return { type: 'Cons', head: i, tail }
    }
    assert.strictEqual(
      find(LazyListInstances.Foldable)(lazy(0), n => n === 2),
      2
    )
    assert.strictEqual(calls.n, 2)
  })
})

describe('toIterable, find, some, every and head', () => {
  test('give the elements in the order of reduce', () => {
    const tree = {
      rootLabel: 1,
      subForest: [
        { rootLabel: 2, subForest: [{ rootLabel: 3, subForest: [] }] },
        { rootLabel: 4, subForest: [] }
      ]
    }
    assert.deepStrictEqual([...toIterable(RoseTreeInstances.Foldable)(tree)], toArray(RoseTreeInstances.Foldable)(tree))
    assert.deepStrictEqual([...toIterable(ArrayFoldable)([] as Array<number>)], [])

    const xs = toIterable(ListInstances.Foldable)(list(3))
    assert.deepStrictEqual(
      [[...xs], [...xs]],
      [
        [0, 1, 2],
        [0, 1, 2]
      ],
      'it can be walked more than once'
    )
  })

  test('look no further than they have to', () => {
    const F = ListInstances.Foldable
    assert.strictEqual(
      some(F)(list(5), n => n === 1),
      true
    )
    assert.strictEqual(
      some(F)(list(5), n => n === 9),
      false
    )
    assert.strictEqual(
      every(F)(list(5), n => n < 9),
      true
    )
    assert.strictEqual(
      every(F)(list(5), n => n < 2),
      false
    )
    assert.strictEqual(head(F)(list(5)), 0)
    assert.strictEqual(head(F)(list(0)), undefined)

    const visited: Array<number> = []
    every(F)(list(5), n => {
      visited.push(n)
      return n < 1
    })
    assert.deepStrictEqual(visited, [0, 1])
  })

  test('terminate on an infinite Stream', () => {
    const F = StreamInstances.Foldable
    assert.strictEqual(
      find(F)(naturals(), n => n > 1000),
      1001
    )
    assert.strictEqual(
      some(F)(naturals(), n => n === 7),
      true
    )
    assert.strictEqual(
      every(F)(naturals(), n => n < 7),
      false
    )
    assert.strictEqual(head(F)(naturals(5)), 5)

    const firstFive: Array<number> = []
    for (const n of toIterable(F)(naturals())) {
      if (firstFive.length === 5) break
      firstFive.push(n)
    }
    assert.deepStrictEqual(firstFive, [0, 1, 2, 3, 4])
  })

  test('walk a long List, and a long way into a Stream, without growing the stack', () => {
    const long = list(200_000)
    assert.throws(() => ListInstances.Foldable.reduce(long, 0, (sum, n) => sum + n), RangeError)
    let count = 0
    for (const _ of toIterable(ListInstances.Foldable)(long)) count++
    assert.strictEqual(count, 200_000)
    assert.strictEqual(
      find(ListInstances.Foldable)(long, n => n === 199_999),
      199_999
    )
    assert.strictEqual(
      find(StreamInstances.Foldable)(naturals(), n => n === 200_000),
      200_000
    )
  })

  test('an f that always calls rest recurses as deep as the structure is long', () => {
    const sum = (xs: List<number>): number =>
      reduceRightLazyList(
        xs,
        () => 0,
        (rest, n) => rest() + n
      )
    assert.strictEqual(sum(list(100)), 4950)
    assert.throws(() => sum(list(200_000)), RangeError)
  })

  test('go from one element to the next of a tree in stack proportional to its depth there', () => {
    // A wide Add of literals inside a deep chain of Neg: 100,000 elements, 50 levels.
    type E = Expr<number>
    let expr: E = {
      type: 'Add',
      ann: 0,
      args: Array.from({ length: 100_000 }, (_, i): E => ({ type: 'Lit', ann: i + 1, value: i }))
    }
    for (let i = 0; i < 50; i++) expr = { type: 'Neg', ann: 0, arg: expr }
    let count = 0
    for (const _ of toIterable(ExprInstances.Foldable)(expr)) count++
    assert.strictEqual(count, 100_051)
  })
})
