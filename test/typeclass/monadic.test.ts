import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import type { Cofree } from '@markandrus/effect-derive-runtime/data/Cofree'
import type { Free } from '@markandrus/effect-derive-runtime/data/Free'
import { IdentityMonad } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import { apo, apoM, futu, futuM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { histo, histoM, hylo, hyloM, para, paraM } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'
import {
  fromArray,
  type List,
  ListCorecursive,
  type ListF,
  ListFCovariant,
  ListFTraversable,
  type ListFTypeLambda,
  ListRecursive,
  type Tree,
  TreeCorecursive,
  type TreeF,
  TreeFTraversable,
  type TreeFTypeLambda,
  TreeRecursive
} from './samples.ts'
import { type Logged, LoggedMonad, logged } from './writer.ts'

// Each scheme with effects is its pure counterpart in Identity, fails as a whole in Option when a step does, and
// runs the effects of its steps in the order that its documentation gives.

const leaf: Tree<string> = { type: 'Leaf' }
const node = (left: Tree<string>, value: string, right: Tree<string>): Tree<string> => ({
  type: 'Node',
  left,
  value,
  right
})
const tree = node(node(leaf, 'a', leaf), 'b', node(node(leaf, 'c', leaf), 'd', leaf))

const lists = fc.array(fc.integer({ min: -5, max: 50 }), { maxLength: 10 }).map(fromArray)

describe('paraM', () => {
  // The sum of the elements that are larger than the one after them.
  const drops = (layer: ListF<number, [List<number>, number]>): number =>
    layer.type === 'Nil'
      ? 0
      : layer.tail[1] + (layer.tail[0].type === 'Cons' && layer.head > layer.tail[0].head ? layer.head : 0)

  test('is para in Identity', () =>
    fc.assert(
      fc.property(lists, list => {
        assert.strictEqual(
          paraM(ListRecursive<number>(), ListFTraversable, IdentityMonad)(drops)(list),
          para(ListRecursive<number>())(drops)(list)
        )
      })
    ))

  test('fails in Option when a step does', () => {
    const checked = paraM(
      ListRecursive<number>(),
      ListFTraversable,
      OptionMonad
    )((layer: ListF<number, [List<number>, number]>) =>
      layer.type === 'Cons' && layer.head < 0 ? Option.none() : Option.some(drops(layer))
    )
    assert.deepStrictEqual(checked(fromArray([3, 1, 2])), Option.some(3))
    assert.deepStrictEqual(checked(fromArray([3, -1, 2])), Option.none())
  })

  test('runs the children left to right, then the step, which sees each child as it was', () => {
    const [log, size] = paraM(
      TreeRecursive<string>(),
      TreeFTraversable,
      LoggedMonad
    )((layer: TreeF<string, [Tree<string>, number]>): Logged<number> => {
      if (layer.type === 'Leaf') return [[], 0]
      const below = layer.left[0].type === 'Node' ? layer.left[0].value : '-'
      return logged(`${layer.value} over ${below}`, layer.left[1] + 1 + layer.right[1])
    })(tree)
    assert.strictEqual(size, 4)
    assert.deepStrictEqual(log, ['a over -', 'c over -', 'd over c', 'b over a'])
  })
})

describe('histoM', () => {
  type History<A> = Cofree<ListFTypeLambda, never, never, number, A>

  // Every other element, which the result two layers down has.
  const alternate = (layer: ListF<number, History<ReadonlyArray<number>>>): ReadonlyArray<number> =>
    layer.type === 'Nil' ? [] : [layer.head, ...(layer.tail[1].type === 'Nil' ? [] : layer.tail[1].tail[0])]

  test('is histo in Identity', () =>
    fc.assert(
      fc.property(lists, list => {
        assert.deepStrictEqual(
          histoM(ListRecursive<number>(), ListFTraversable, IdentityMonad)(alternate)(list),
          histo(ListRecursive<number>())(alternate)(list)
        )
      })
    ))

  test('fails in Option when a step does', () => {
    const checked = histoM(
      ListRecursive<number>(),
      ListFTraversable,
      OptionMonad
    )((layer: ListF<number, History<ReadonlyArray<number>>>) =>
      layer.type === 'Cons' && layer.head < 0 ? Option.none() : Option.some(alternate(layer))
    )
    assert.deepStrictEqual(checked(fromArray([1, 2, 3, 4, 5])), Option.some([1, 3, 5]))
    assert.deepStrictEqual(checked(fromArray([1, 2, 3, -4, 5])), Option.none())
  })

  test('runs the step once for every node, children first and left to right', () => {
    type Sizes = Cofree<TreeFTypeLambda, never, never, string, number>
    const [log, size] = histoM(
      TreeRecursive<string>(),
      TreeFTraversable,
      LoggedMonad
    )(
      (layer: TreeF<string, Sizes>): Logged<number> =>
        layer.type === 'Leaf' ? [[], 0] : logged(layer.value, layer.left[0] + 1 + layer.right[0])
    )(tree)
    assert.strictEqual(size, 4)
    assert.deepStrictEqual(log, ['a', 'c', 'd', 'b'])
  })
})

describe('hyloM', () => {
  const countdown = (n: number): ListF<number, number> =>
    n <= 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }
  const product = (layer: ListF<number, number>): number => (layer.type === 'Nil' ? 1 : layer.head * layer.tail)

  test('is hylo in Identity', () => {
    const viaM = hyloM(ListFTraversable, IdentityMonad)(product, countdown)
    assert.deepStrictEqual([0, 1, 5, 10].map(viaM), [0, 1, 5, 10].map(hylo(ListFCovariant)(product, countdown)))
  })

  test('fails in Option when the algebra or the coalgebra does', () => {
    const factorial = hyloM(ListFTraversable, OptionMonad)(
      (layer: ListF<number, number>) => (product(layer) > 1000 ? Option.none() : Option.some(product(layer))),
      (n: number) => (n < 0 ? Option.none() : Option.some(countdown(n)))
    )
    assert.deepStrictEqual(factorial(5), Option.some(120))
    assert.deepStrictEqual(factorial(-1), Option.none())
    assert.deepStrictEqual(factorial(7), Option.none())
  })

  test('at each seed runs the coalgebra, then every child to its end, then the algebra', () => {
    const [log, size] = hyloM(TreeFTraversable, LoggedMonad)(
      (layer: TreeF<number, number>): Logged<number> =>
        layer.type === 'Leaf' ? [[], 0] : logged(`up ${layer.value}`, layer.left + 1 + layer.right),
      (n: number): Logged<TreeF<number, number>> =>
        n <= 0 ? [[], { type: 'Leaf' }] : logged(`down ${n}`, { type: 'Node', left: n - 1, value: n, right: n - 2 })
    )(3)
    assert.strictEqual(size, 4)
    assert.deepStrictEqual(log, ['down 3', 'down 2', 'down 1', 'up 1', 'up 2', 'down 1', 'up 1', 'up 3'])
  })
})

describe('apoM', () => {
  type Step = { seed: List<number> } | { done: List<number> }
  const insert =
    (n: number) =>
    (list: List<number>): ListF<number, Step> =>
      list.type === 'Nil' || n <= list.head
        ? { type: 'Cons', head: n, tail: { done: list } }
        : { type: 'Cons', head: list.head, tail: { seed: list.tail } }

  test('is apo in Identity', () =>
    fc.assert(
      fc.property(lists, fc.integer({ min: -5, max: 50 }), (list, n) => {
        assert.deepStrictEqual(
          apoM(ListCorecursive<number>(), ListFTraversable, IdentityMonad)(insert(n))(list),
          apo(ListCorecursive<number>())(insert(n))(list)
        )
      })
    ))

  test('fails in Option when a step does', () => {
    const checked = apoM(
      ListCorecursive<number>(),
      ListFTraversable,
      OptionMonad
    )((list: List<number>) => (list.type === 'Cons' && list.head < 0 ? Option.none() : Option.some(insert(3)(list))))
    assert.deepStrictEqual(checked(fromArray([1, 2, 4])), Option.some(fromArray([1, 2, 3, 4])))
    assert.deepStrictEqual(checked(fromArray([1, -2, 4])), Option.none())
    // What is kept as it is has no step, and so no effect.
    assert.deepStrictEqual(checked(fromArray([1, 4, -2])), Option.some(fromArray([1, 3, 4, -2])))
  })

  test('runs a step for each seed in turn, and none for what is finished', () => {
    const [log, list] = apoM(
      ListCorecursive<number>(),
      ListFTraversable,
      LoggedMonad
    )(
      (rest: List<number>): Logged<ListF<number, Step>> =>
        logged(rest.type === 'Nil' ? 'end' : `at ${rest.head}`, insert(3)(rest))
    )(fromArray([1, 2, 4, 5, 6]))
    assert.deepStrictEqual(list, fromArray([1, 2, 3, 4, 5, 6]))
    assert.deepStrictEqual(log, ['at 1', 'at 2', 'at 4'])
  })
})

describe('futuM', () => {
  type Layers = Free<ListFTypeLambda, never, never, number, ReadonlyArray<number>>
  const pure = (a: ReadonlyArray<number>): Layers => ({ type: 'Pure', a })
  // Swap neighbours: two layers from one seed.
  const swap = (as: ReadonlyArray<number>): ListF<number, Layers> => {
    if (as.length === 0) return { type: 'Nil' }
    if (as.length === 1) return { type: 'Cons', head: as[0], tail: pure([]) }
    return {
      type: 'Cons',
      head: as[1],
      tail: { type: 'Free', fa: { type: 'Cons', head: as[0], tail: pure(as.slice(2)) } }
    }
  }

  test('is futu in Identity', () =>
    fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 9 }), as => {
        assert.deepStrictEqual(
          futuM(ListCorecursive<number>(), ListFTraversable, IdentityMonad)(swap)(as),
          futu(ListCorecursive<number>())(swap)(as)
        )
      })
    ))

  test('fails in Option when a step does', () => {
    const checked = futuM(
      ListCorecursive<number>(),
      ListFTraversable,
      OptionMonad
    )((as: ReadonlyArray<number>) => (as[0] !== undefined && as[0] < 0 ? Option.none() : Option.some(swap(as))))
    assert.deepStrictEqual(checked([1, 2, 3]), Option.some(fromArray([2, 1, 3])))
    assert.deepStrictEqual(checked([1, 2, -3]), Option.none())
    // The second of a pair is part of the layers of the first, and is not a seed.
    assert.deepStrictEqual(checked([1, -2, 3]), Option.some(fromArray([-2, 1, 3])))
  })

  test('runs a step for each seed in turn, and none for the further layers of a step', () => {
    const [log, list] = futuM(
      ListCorecursive<number>(),
      ListFTraversable,
      LoggedMonad
    )((as: ReadonlyArray<number>): Logged<ListF<number, Layers>> => logged(`from ${as.join()}`, swap(as)))([
      1, 2, 3, 4, 5
    ])
    assert.deepStrictEqual(list, fromArray([2, 1, 4, 3, 5]))
    assert.deepStrictEqual(log, ['from 1,2,3,4,5', 'from 3,4,5', 'from 5', 'from '])
  })

  test('unfolds the seeds of a step left to right', () => {
    type Branches = Free<TreeFTypeLambda, never, never, string, string>
    const seed = (a: string): Branches => ({ type: 'Pure', a })
    const [log] = futuM(
      TreeCorecursive<string>(),
      TreeFTraversable,
      LoggedMonad
    )(
      (path: string): Logged<TreeF<string, Branches>> =>
        logged(
          path,
          path.length >= 2
            ? { type: 'Leaf' }
            : {
                type: 'Node',
                left: {
                  type: 'Free',
                  fa: { type: 'Node', left: seed(`${path}ll`), value: path, right: seed(`${path}lr`) }
                },
                value: path,
                right: seed(`${path}r`)
              }
        )
    )('')
    assert.deepStrictEqual(log, ['', 'll', 'lr', 'r', 'rll', 'rlr', 'rr'])
  })
})
