import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import * as Cofree from '@markandrus/effect-derive-runtime/data/Cofree'
import * as Free from '@markandrus/effect-derive-runtime/data/Free'
import { ReadonlyArrayFoldable } from '@markandrus/effect-derive-runtime/instances/Array'
import { ana, apo, futu } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { combineMap } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { cata, hoist, hylo } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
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

describe('Free', () => {
  type Program = Free.Free<ListFTypeLambda, never, never, string, number>
  const program: Program = {
    type: 'Free',
    fa: {
      type: 'Cons',
      head: 'a',
      tail: { type: 'Free', fa: { type: 'Cons', head: 'b', tail: { type: 'Pure', a: 1 } } }
    }
  }
  const stopped: Program = { type: 'Free', fa: { type: 'Nil' } }
  const map = Free.mapComposition(ListFCovariant)

  test('map reaches the leaves through every layer, and keeps the layers', () => {
    assert.deepStrictEqual(
      map(program, n => n + 1),
      {
        type: 'Free',
        fa: {
          type: 'Cons',
          head: 'a',
          tail: { type: 'Free', fa: { type: 'Cons', head: 'b', tail: { type: 'Pure', a: 2 } } }
        }
      }
    )
    assert.deepStrictEqual(
      map(stopped, n => n + 1),
      stopped
    )
  })

  test('map keeps the functor laws', () => {
    for (const sample of [program, stopped, { type: 'Pure', a: 0 } satisfies Program]) {
      assert.deepStrictEqual(
        map(sample, n => n),
        sample
      )
      assert.deepStrictEqual(
        map(
          map(sample, n => `${n}`),
          s => s.length
        ),
        map(sample, n => `${n}`.length)
      )
    }
  })
})

describe('Cofree', () => {
  type Annotated<A> = Cofree.Cofree<ListFTypeLambda, never, never, string, A>
  const nil: ListF<string, never> = { type: 'Nil' }
  const annotated: Annotated<number> = [
    1,
    { type: 'Cons', head: 'a', tail: [2, { type: 'Cons', head: 'b', tail: [3, nil] }] }
  ]
  const labels = <A>(wa: Annotated<A>): Array<A> => {
    const rest = Cofree.unwrap(wa)
    return [Cofree.extract(wa), ...(rest.type === 'Nil' ? [] : labels(rest.tail))]
  }
  const map = Cofree.mapComposition(ListFCovariant)
  const extend = Cofree.extend(ListFCovariant)
  const duplicate = Cofree.duplicate(ListFCovariant)

  test('extract and unwrap take the two halves', () => {
    assert.strictEqual(Cofree.extract(annotated), 1)
    assert.strictEqual(Cofree.unwrap(annotated), annotated[1])
  })

  test('map changes every label and keeps the shape', () => {
    assert.deepStrictEqual(labels(map(annotated, n => n * 10)), [10, 20, 30])
  })

  test('extend labels each position with a function of everything from there on', () => {
    assert.deepStrictEqual(labels(extend(annotated, wa => labels(wa).reduce((x, y) => x + y, 0))), [6, 5, 3])
  })

  test('the comonad laws', () => {
    assert.deepStrictEqual(extend(annotated, Cofree.extract), annotated, 'extend(extract) is the identity')
    const total = (wa: Annotated<number>): number => labels(wa).length
    assert.strictEqual(Cofree.extract(extend(annotated, total)), total(annotated), 'extract after extend(f) is f')
    const show = (wa: Annotated<number>): string => labels(wa).join()
    assert.deepStrictEqual(
      extend(extend(annotated, total), show),
      extend(annotated, wa => show(extend(wa, total))),
      'extend is associative'
    )
    assert.deepStrictEqual(
      duplicate(annotated),
      extend(annotated, wa => wa),
      'duplicate is extend with the identity'
    )
    assert.deepStrictEqual(map(duplicate(annotated), Cofree.extract), annotated)
  })

  test('distHisto turns a layer of annotated structures into an annotated structure of layers', () => {
    const layer: ListF<string, Annotated<number>> = { type: 'Cons', head: 'z', tail: annotated }
    const distributed = Cofree.distHisto(ListFCovariant)(layer)
    assert.deepStrictEqual(Cofree.extract(distributed), { type: 'Cons', head: 'z', tail: 1 })
    const next = Cofree.unwrap(distributed)
    assert.ok(next.type === 'Cons')
    assert.deepStrictEqual(Cofree.extract(next.tail), { type: 'Cons', head: 'a', tail: 2 })
    assert.deepStrictEqual(Cofree.unwrap(Cofree.distHisto(ListFCovariant)(nil)), nil)
  })
})
