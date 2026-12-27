import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import { IdentityMonad } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import { anaM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { cataM, hylo, hyloM } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import * as Option from 'effect/Option'
import {
  type ListF,
  ListFCovariant,
  ListFTraversable,
  type Tree,
  TreeCorecursive,
  type TreeF,
  TreeFTraversable,
  TreeRecursive
} from './samples.ts'
import { type Logged, LoggedMonad, logged } from './writer.ts'

// The order in which the schemes with effects run the effects of their steps, which docs/recursion-schemes.md
// states, in a writer monad; and `hyloM` in Identity and in Option. `cataM` and `anaM` have those two tests in
// recursion.test.ts.

const leaf: Tree<string> = { type: 'Leaf' }
const node = (left: Tree<string>, value: string, right: Tree<string>): Tree<string> => ({
  type: 'Node',
  left,
  value,
  right
})
const tree = node(node(leaf, 'a', leaf), 'b', node(node(leaf, 'c', leaf), 'd', leaf))

describe('cataM', () => {
  test('runs the children left to right, then the algebra', () => {
    const [log, size] = cataM(
      TreeRecursive<string>(),
      TreeFTraversable,
      LoggedMonad
    )(
      (layer: TreeF<string, number>): Logged<number> =>
        layer.type === 'Leaf' ? [[], 0] : logged(layer.value, layer.left + 1 + layer.right)
    )(tree)
    assert.strictEqual(size, 4)
    assert.deepStrictEqual(log, ['a', 'c', 'd', 'b'])
  })
})

describe('anaM', () => {
  test('runs the coalgebra at a seed, then unfolds its children left to right', () => {
    const [log, grown] = anaM(
      TreeCorecursive<string>(),
      TreeFTraversable,
      LoggedMonad
    )((t: Tree<string>): Logged<TreeF<string, Tree<string>>> => (t.type === 'Leaf' ? [[], t] : logged(t.value, t)))(
      tree
    )
    assert.deepStrictEqual(grown, tree)
    assert.deepStrictEqual(log, ['b', 'a', 'd', 'c'])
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
