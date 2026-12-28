import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import type * as Free from '@markandrus/effect-derive-runtime/data/Free'
import { ReadonlyArrayFoldable } from '@markandrus/effect-derive-runtime/instances/Array'
import { ana, apo, futu } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { combineMap } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { cata, hoist, hylo, zip, zygo } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import * as fc from 'fast-check'
import { checkRecursionLaws } from '../laws.ts'
import {
  fromArray,
  type List,
  ListCorecursive,
  type ListF,
  ListFCovariant,
  type ListFTypeLambda,
  ListRecursive,
  type Tree,
  TreeCorecursive,
  type TreeF,
  TreeFCovariant,
  TreeRecursive
} from './samples.ts'

const toArray = cata(ListRecursive<number>())<Array<number>>(listF =>
  listF.type === 'Nil' ? [] : [listF.head, ...listF.tail]
)

const countdown = (n: number): ListF<number, number> =>
  n <= 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }

const sum = (listF: ListF<number, number>): number => (listF.type === 'Nil' ? 0 : listF.head + listF.tail)

describe('hylo', () => {
  test('factorial: unfold a countdown and multiply it up, with no list in between', () => {
    const factorial = hylo(ListFCovariant)(
      (listF: ListF<number, number>) => (listF.type === 'Nil' ? 1 : listF.head * listF.tail),
      countdown
    )
    assert.deepStrictEqual([0, 1, 5, 10].map(factorial), [1, 1, 120, 3628800])
  })

  test('merge sort: split into a tree of halves, then merge', () => {
    type Split = TreeF<ReadonlyArray<number>, ReadonlyArray<number>>
    const split = (as: ReadonlyArray<number>): Split =>
      as.length <= 1
        ? { type: 'Node', left: [], value: as, right: [] }
        : { type: 'Node', left: as.slice(0, as.length / 2), value: [], right: as.slice(as.length / 2) }
    const merge = (l: ReadonlyArray<number>, r: ReadonlyArray<number>): ReadonlyArray<number> =>
      l.length === 0
        ? r
        : r.length === 0
          ? l
          : l[0] <= r[0]
            ? [l[0], ...merge(l.slice(1), r)]
            : [r[0], ...merge(l, r.slice(1))]
    const sort = hylo(TreeFCovariant)(
      (tree: TreeF<ReadonlyArray<number>, ReadonlyArray<number>>) =>
        tree.type === 'Leaf' ? [] : merge(merge(tree.left, tree.value), tree.right),
      (as: ReadonlyArray<number>): Split => (as.length === 0 ? { type: 'Leaf' } : split(as))
    )
    return fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 20 }), as => {
        assert.deepStrictEqual(
          sort(as),
          as.toSorted((a, b) => a - b)
        )
      })
    )
  })
})

describe('hoist', () => {
  const node = (left: Tree<number>, value: number, right: Tree<number>): Tree<number> => ({
    type: 'Node',
    left,
    value,
    right
  })
  const leaf: Tree<number> = { type: 'Leaf' }
  const tree = node(node(leaf, 1, leaf), 2, node(node(leaf, 3, leaf), 4, leaf))

  test('with the identity, is the identity', () => {
    assert.deepStrictEqual(hoist(TreeRecursive<number>(), TreeCorecursive<number>())(layer => layer)(tree), tree)
  })

  test('mirror: each layer with its children the other way around', () => {
    const mirror = hoist(
      TreeRecursive<number>(),
      TreeCorecursive<number>()
    )(layer => (layer.type === 'Leaf' ? layer : { ...layer, left: layer.right, right: layer.left }))
    assert.deepStrictEqual(mirror(tree), node(node(leaf, 4, node(leaf, 3, leaf)), 2, node(leaf, 1, leaf)))
    assert.deepStrictEqual(mirror(mirror(tree)), tree)
  })

  test('to a type with another base functor: the right spine of a tree as a list', () => {
    const spine = hoist(
      TreeRecursive<number>(),
      ListCorecursive<number>()
    )(layer => (layer.type === 'Leaf' ? { type: 'Nil' } : { type: 'Cons', head: layer.value, tail: layer.right }))
    assert.deepStrictEqual(spine(tree), fromArray([2, 4]))
  })
})

describe('zip', () => {
  const text = (listF: ListF<number, string>): string => (listF.type === 'Nil' ? '.' : listF.head + listF.tail)
  const recursive = ListRecursive<number>()

  test('gives the pair of what the two folds give', () =>
    fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 12 }), as => {
        const list = fromArray(as)
        const both: readonly [number, string] = cata(recursive)(zip(recursive)(sum, text))(list)
        assert.deepStrictEqual(both, [cata(recursive)(sum)(list), cata(recursive)(text)(list)])
      })
    ))

  test('of a zip is three algebras in one walk, each called once for each layer', () => {
    let calls = 0
    const count = (listF: ListF<number, number>): number => {
      calls++
      return listF.type === 'Nil' ? 0 : 1 + listF.tail
    }
    const three = zip(recursive)(zip(recursive)(sum, text), count)
    assert.deepStrictEqual(cata(recursive)(three)(fromArray([4, 5, 6])), [[15, '456.'], 3])
    assert.strictEqual(calls, 4)
  })
})

describe('zygo', () => {
  const recursive = ListRecursive<number>()
  const even = (listF: ListF<number, boolean>): boolean => listF.type === 'Nil' || !listF.tail

  test('a step sees the result of the helper at each child, before that of the main algebra', () => {
    // The elements that have an even number of elements after them.
    const kept = zygo(recursive)(even, (listF: ListF<number, readonly [boolean, ReadonlyArray<number>]>) =>
      listF.type === 'Nil' ? [] : listF.tail[0] ? [listF.head, ...listF.tail[1]] : listF.tail[1]
    )
    assert.deepStrictEqual(kept(fromArray([1, 2, 3, 4, 5])), [1, 3, 5])
    assert.deepStrictEqual(kept(fromArray([1, 2])), [2])
    assert.deepStrictEqual(kept(fromArray([])), [])
  })

  test('is cata on pairs, and with a main algebra that ignores the helper, cata', () =>
    fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 12 }), as => {
        const list = fromArray(as)
        const main = (listF: ListF<number, readonly [boolean, number]>): number =>
          listF.type === 'Nil' ? 0 : listF.tail[1] + (listF.tail[0] ? listF.head : -listF.head)
        const [, viaCata] = cata(recursive)<readonly [boolean, number]>(listF => [
          listF.type === 'Nil' || !listF.tail[0],
          main(listF)
        ])(list)
        assert.strictEqual(zygo(recursive)(even, main)(list), viaCata)
        const ignoring = zygo(recursive)<boolean, number>(even, listF => sum(ListFCovariant.map(listF, ([, n]) => n)))
        assert.strictEqual(ignoring(list), cata(recursive)(sum)(list))
      })
    ))
})

describe('recursion scheme laws', () => {
  test('List', () =>
    fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 12 }), fc.nat({ max: 12 }), (as, seed) =>
        checkRecursionLaws(ListRecursive<number>(), ListCorecursive<number>(), fromArray(as), seed, countdown, sum)
      )
    ))

  test('Tree', () => {
    const tree = (depth: number): Tree<number> =>
      depth === 0
        ? { type: 'Leaf' }
        : { type: 'Node', left: tree(depth - 1), value: depth, right: tree(Math.max(0, depth - 2)) }
    for (const depth of [0, 1, 4]) {
      checkRecursionLaws(
        TreeRecursive<number>(),
        TreeCorecursive<number>(),
        tree(depth),
        depth,
        (n: number): TreeF<number, number> =>
          n <= 0 ? { type: 'Leaf' } : { type: 'Node', left: n - 1, value: n, right: n - 2 },
        (treeF: TreeF<number, number>) => (treeF.type === 'Leaf' ? 0 : treeF.left + treeF.value + treeF.right)
      )
    }
  })
})

describe('apo', () => {
  test('inserting into a sorted list stops unfolding where the rest is kept as it is', () => {
    let steps = 0
    const insert = (n: number) =>
      apo(ListCorecursive<number>())(
        (list: List<number>): ListF<number, { seed: List<number> } | { done: List<number> }> => {
          steps++
          if (list.type === 'Nil') return { type: 'Cons', head: n, tail: { done: list } }
          return n <= list.head
            ? { type: 'Cons', head: n, tail: { done: list } }
            : { type: 'Cons', head: list.head, tail: { seed: list.tail } }
        }
      )
    assert.deepStrictEqual(toArray(insert(3)(fromArray([1, 2, 4, 5, 6]))), [1, 2, 3, 4, 5, 6])
    assert.strictEqual(steps, 3)
    assert.deepStrictEqual(toArray(insert(1)(fromArray([]))), [1])
    assert.deepStrictEqual(toArray(insert(9)(fromArray([1, 2]))), [1, 2, 9])
  })

  test('with seeds only, is ana', () => {
    const viaApo = apo(ListCorecursive<number>())((n: number) => ListFCovariant.map(countdown(n), seed => ({ seed })))
    assert.deepStrictEqual(viaApo(5), ana(ListCorecursive<number>())(countdown)(5))
  })
})

describe('futu', () => {
  type Layers = Free.Free<ListFTypeLambda, never, never, number, ReadonlyArray<number>>
  const pure = (a: ReadonlyArray<number>): Layers => ({ type: 'Pure', a })

  test('swapping neighbours: each step produces two layers at once', () => {
    const swap = futu(ListCorecursive<number>())((as: ReadonlyArray<number>): ListF<number, Layers> => {
      if (as.length === 0) return { type: 'Nil' }
      if (as.length === 1) return { type: 'Cons', head: as[0], tail: pure([]) }
      return {
        type: 'Cons',
        head: as[1],
        tail: { type: 'Free', fa: { type: 'Cons', head: as[0], tail: pure(as.slice(2)) } }
      }
    })
    assert.deepStrictEqual(toArray(swap([1, 2, 3, 4, 5])), [2, 1, 4, 3, 5])
    assert.deepStrictEqual(toArray(swap([])), [])
  })

  test('with seeds only, is ana', () => {
    const viaFutu = futu(ListCorecursive<number>())((n: number) =>
      ListFCovariant.map(
        countdown(n),
        (a): Free.Free<ListFTypeLambda, never, never, number, number> => ({ type: 'Pure', a })
      )
    )
    assert.deepStrictEqual(viaFutu(5), ana(ListCorecursive<number>())(countdown)(5))
  })
})

describe('combineMap', () => {
  const into = combineMap(ReadonlyArrayFoldable)
  const text = into({ empty: '', combine: (x: string, y: string) => x + y })

  test('combines in order, starting from the empty value', () => {
    assert.strictEqual(
      text([1, 2, 3], n => `<${n}>`),
      '<1><2><3>'
    )
    assert.strictEqual(
      into({ empty: 0, combine: (x: number, y: number) => x + y })(['a', 'bcd'], s => s.length),
      4
    )
    assert.strictEqual(
      into({ empty: true, combine: (x: boolean, y: boolean) => x && y })([], () => false),
      true
    )
  })

  test('has a data-last form', () => {
    assert.strictEqual(text((n: number) => `<${n}>`)([1, 2]), '<1><2>')
  })
})
