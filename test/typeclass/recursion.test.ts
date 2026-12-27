import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as Option from 'effect/Option'
import * as fc from 'fast-check'

import { IdentityMonad } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import { ana, anaM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { cata, cataM } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import { ArbitraryMonad } from './arbitrary.ts'
import {
  type List,
  ListCorecursive,
  type ListF,
  ListFTraversable,
  ListRecursive,
  type Tree,
  TreeCorecursive,
  type TreeF,
  TreeFTraversable,
  TreeRecursive,
  fromArray
} from './samples.ts'

const countdownStep = (n: number): ListF<number, number> =>
  n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }

const sumStep = (listF: ListF<number, number>): number => (listF.type === 'Nil' ? 0 : listF.head + listF.tail)

describe('anaM', () => {
  // Counts down to zero, and fails if it ever sees a negative seed.
  const countdown = anaM(
    ListCorecursive<number>(),
    ListFTraversable,
    OptionMonad
  )((n: number) => (n < 0 ? Option.none() : Option.some(countdownStep(n))))

  test('unfolds in Option', () => {
    assert.deepStrictEqual(countdown(3), Option.some(fromArray([3, 2, 1])))
    assert.deepStrictEqual(countdown(0), Option.some(fromArray([])))
  })

  test('fails when the coalgebra fails', () => {
    assert.deepStrictEqual(countdown(-1), Option.none())
  })

  test('fails when a deeper layer fails', () => {
    // Steps by two, so an odd seed skips past zero.
    const byTwo = anaM(
      ListCorecursive<number>(),
      ListFTraversable,
      OptionMonad
    )((n: number) =>
      n < 0
        ? Option.none()
        : Option.some<ListF<number, number>>(n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 2 })
    )
    assert.deepStrictEqual(byTwo(4), Option.some(fromArray([4, 2])))
    assert.deepStrictEqual(byTwo(5), Option.none())
  })

  test('is ana in Identity', () => {
    const viaM = anaM(ListCorecursive<number>(), ListFTraversable, IdentityMonad)(countdownStep)
    assert.deepStrictEqual(viaM(5), ana(ListCorecursive<number>())(countdownStep)(5))
  })
})

describe('cataM', () => {
  // Sums a list, and fails on a negative element.
  const sumNonNegative = cataM(
    ListRecursive<number>(),
    ListFTraversable,
    OptionMonad
  )((listF: ListF<number, number>) =>
    listF.type === 'Cons' && listF.head < 0 ? Option.none() : Option.some(sumStep(listF))
  )

  test('folds in Option', () => {
    assert.deepStrictEqual(sumNonNegative(fromArray([1, 2, 3])), Option.some(6))
    assert.deepStrictEqual(sumNonNegative(fromArray([])), Option.some(0))
  })

  test('fails when the algebra fails on some element', () => {
    assert.deepStrictEqual(sumNonNegative(fromArray([1, -2, 3])), Option.none())
  })

  test('is cata in Identity', () => {
    const list = fromArray([1, 2, 3, 4])
    const viaM = cataM(ListRecursive<number>(), ListFTraversable, IdentityMonad)(sumStep)
    assert.strictEqual(viaM(list), cata(ListRecursive<number>())(sumStep)(list))
  })

  test('runs effects for a tree left to right, children before parent', () => {
    const tree: Tree<string> = {
      type: 'Node',
      left: { type: 'Node', left: { type: 'Leaf' }, value: 'a', right: { type: 'Leaf' } },
      value: 'b',
      right: { type: 'Node', left: { type: 'Leaf' }, value: 'c', right: { type: 'Leaf' } }
    }
    const visited: Array<string> = []
    const size = cataM(
      TreeRecursive<string>(),
      TreeFTraversable,
      OptionMonad
    )((treeF: TreeF<string, number>) => {
      if (treeF.type === 'Leaf') return Option.some(0)
      visited.push(treeF.value)
      return Option.some(treeF.left + 1 + treeF.right)
    })
    assert.deepStrictEqual(size(tree), Option.some(3))
    assert.deepStrictEqual(visited, ['a', 'c', 'b'])
  })
})

describe('anaM in Arbitrary', () => {
  /** Lists of at most `size` elements; the seed is the remaining size. */
  const arbitraryList = <A>(element: fc.Arbitrary<A>): ((size: number) => fc.Arbitrary<List<A>>) =>
    anaM(
      ListCorecursive<A>(),
      ListFTraversable,
      ArbitraryMonad
    )((size: number) =>
      size <= 0
        ? fc.constant<ListF<A, number>>({ type: 'Nil' })
        : fc.oneof(
            fc.constant<ListF<A, number>>({ type: 'Nil' }),
            element.map((head): ListF<A, number> => ({ type: 'Cons', head, tail: size - 1 }))
          )
    )

  /** Trees of at most `size` nodes; a node splits what is left of the size between its children. */
  const arbitraryTree = <A>(element: fc.Arbitrary<A>): ((size: number) => fc.Arbitrary<Tree<A>>) =>
    anaM(
      TreeCorecursive<A>(),
      TreeFTraversable,
      ArbitraryMonad
    )((size: number) =>
      size <= 0
        ? fc.constant<TreeF<A, number>>({ type: 'Leaf' })
        : fc.oneof(
            fc.constant<TreeF<A, number>>({ type: 'Leaf' }),
            fc
              .tuple(element, fc.nat({ max: size - 1 }))
              .map(([value, left]): TreeF<A, number> => ({ type: 'Node', left, value, right: size - 1 - left }))
          )
    )

  const length = cata(ListRecursive<number>())<number>(listF => (listF.type === 'Nil' ? 0 : 1 + listF.tail))
  const nodes = cata(TreeRecursive<number>())<number>(treeF =>
    treeF.type === 'Leaf' ? 0 : treeF.left + 1 + treeF.right
  )

  const sized = <T>(gen: (size: number) => fc.Arbitrary<T>): fc.Arbitrary<[number, T]> =>
    fc.nat({ max: 30 }).chain(size => gen(size).map((t): [number, T] => [size, t]))

  test('generated lists respect the size bound', async () => {
    let longest = 0
    await fc.assert(
      fc.property(sized(arbitraryList(fc.integer())), ([size, list]) => {
        longest = Math.max(longest, length(list))
        return length(list) <= size
      })
    )
    assert.ok(longest > 0, 'some non-empty list was generated')
  })

  test('generated trees respect the size bound', async () => {
    let largest = 0
    await fc.assert(
      fc.property(sized(arbitraryTree(fc.integer())), ([size, tree]) => {
        largest = Math.max(largest, nodes(tree))
        return nodes(tree) <= size
      })
    )
    assert.ok(largest > 1, 'some tree with more than one node was generated')
  })
})
