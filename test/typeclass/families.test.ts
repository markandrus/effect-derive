import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import type { Cofree, CofreeFamily } from '@markandrus/effect-derive-runtime/data/Cofree'
import type { Free, FreeFamily } from '@markandrus/effect-derive-runtime/data/Free'
import { IdentityMonad } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import * as Corecursive from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { ana, anaM, apo, apoM, futu, futuM } from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import { forEachSort, make as makeCovariantFamily } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import * as Recursive from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import {
  cata,
  cataM,
  histo,
  histoM,
  hylo,
  hyloM,
  para,
  paraM,
  type RecursiveFamily
} from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import type { TypeLambda } from 'effect/HKT'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'
import { checkFamilyLaws } from '../laws.ts'
import {
  type Forest,
  type ForestF,
  forest,
  ListsCorecursive,
  ListsFCovariant,
  ListsFTraversable,
  type ListsFTypeLambda,
  ListsRecursive,
  RoseCorecursive,
  RoseFCovariant,
  RoseFTraversable,
  type RoseFTypeLambda,
  RoseRecursive,
  type Tree,
  type TreeF,
  tree
} from './family.ts'
import {
  fromArray,
  type List,
  ListCorecursive,
  type ListF,
  ListFCovariant,
  ListFTraversable,
  type ListFTypeLambda,
  ListRecursive
} from './samples.ts'
import { LoggedMonad, logged } from './writer.ts'

/** The results of a fold that gives each sort a type of its own: a tree its size, a forest the sizes of its trees. */
type Sizes = { Tree: number; Forest: ReadonlyArray<number> }

const sizeOfTree = (layer: TreeF<Sizes>): number => 1 + layer.children.reduce((sum, n) => sum + n, 0)
const sizesOfForest = (layer: ForestF<Sizes>): ReadonlyArray<number> =>
  layer.type === 'Nil' ? [] : [layer.head, ...layer.tail]

const sizes = cata(RoseRecursive)<Sizes>({ Tree: sizeOfTree, Forest: sizesOfForest })

/** The seeds of an unfold: a tree is grown from its height, and a forest from that of its first tree. */
type Heights = { Tree: number; Forest: number }

const grow = {
  Tree: (height: number): TreeF<Heights> => ({ label: height, children: height - 1 }),
  Forest: (height: number): ForestF<Heights> =>
    height <= 0 ? { type: 'Nil' } : { type: 'Cons', head: height, tail: height - 1 }
}

// The map of a layer does not infer the two records of carriers from its arguments, so they are written out.
const { map } = RoseFCovariant

const sample = tree(1, tree(2, tree(3)), tree(4), tree(5, tree(6), tree(7)))

const trees: fc.Arbitrary<Tree> = fc.letrec<{ tree: Tree }>(tie => ({
  tree: fc
    .tuple(fc.integer(), fc.array(tie('tree'), { maxLength: 3 }))
    .map(([label, children]) => tree(label, ...children))
})).tree

describe('cata of a family', () => {
  test('each sort has its own algebra and its own result type', () => {
    assert.strictEqual(sizes.Tree(sample), 7)
    assert.deepStrictEqual(sizes.Forest(sample.children), [2, 1, 3])
    assert.deepStrictEqual(sizes.Forest(forest([])), [])
  })

  test('laws, at every sort', () =>
    fc.assert(
      fc.property(fc.array(trees, { maxLength: 3 }), fc.nat({ max: 5 }), (samples, height) =>
        checkFamilyLaws<{ Tree: Tree; Forest: Forest }, RoseFTypeLambda, never, never, never, Heights, Sizes>(
          RoseRecursive,
          RoseCorecursive,
          { Tree: samples, Forest: [forest(samples)] },
          { Tree: [height], Forest: [height] },
          grow,
          { Tree: sizeOfTree, Forest: sizesOfForest }
        )
      )
    ))
})

describe('ana and hylo of a family', () => {
  const unfold = ana(RoseCorecursive)<Heights>(grow)

  test('ana unfolds each sort from its own seed', () => {
    assert.deepStrictEqual(unfold.Tree(1), tree(1))
    assert.deepStrictEqual(unfold.Tree(3), tree(3, tree(2, tree(1)), tree(1)))
    assert.deepStrictEqual(unfold.Forest(2), forest([tree(2, tree(1)), tree(1)]))
  })

  test('hylo folds what the coalgebras make, with no tree in between', () => {
    const size = hylo(RoseFCovariant)<Heights, Sizes>({ Tree: sizeOfTree, Forest: sizesOfForest }, grow)
    assert.deepStrictEqual([1, 2, 3, 4].map(size.Tree), [1, 2, 4, 8])
    assert.deepStrictEqual(size.Forest(3), [4, 2, 1])
  })
})

describe('para of a family', () => {
  test('a step sees each child as it was, next to its result', () => {
    // The labels of the trees that have a first child with a larger label than their own.
    type Found = { Tree: ReadonlyArray<number>; Forest: ReadonlyArray<number> }
    const found = para(RoseRecursive)<Found>({
      Tree: layer => {
        const [children, below] = layer.children
        return children.type === 'Cons' && children.head.label > layer.label ? [layer.label, ...below] : below
      },
      Forest: layer => (layer.type === 'Nil' ? [] : [...layer.head[1], ...layer.tail[1]])
    })
    assert.deepStrictEqual(found.Tree(sample), [1, 2, 5])
    assert.deepStrictEqual(found.Forest(sample.children), [2, 5])
  })

  test('with the results only, is cata', () =>
    fc.assert(
      fc.property(trees, t => {
        type Both = { Tree: [Tree, number]; Forest: [Forest, ReadonlyArray<number>] }
        const results = { Tree: ([, n]: Both['Tree']) => n, Forest: ([, ns]: Both['Forest']) => ns }
        const viaPara = para(RoseRecursive)<Sizes>({
          Tree: layer => sizeOfTree(map.Tree<never, never, never, Both, Sizes>(layer, results)),
          Forest: layer => sizesOfForest(map.Forest<never, never, never, Both, Sizes>(layer, results))
        })
        assert.strictEqual(viaPara.Tree(t), sizes.Tree(t))
        assert.deepStrictEqual(viaPara.Forest(t.children), sizes.Forest(t.children))
      })
    ))
})

describe('histo of a family', () => {
  type History = CofreeFamily<RoseFTypeLambda, never, never, never, keyof Sizes, Sizes>

  test('a step sees the results below it, any number of layers down', () => {
    // The number of grandchildren: the forest under a tree is a result with its own layer, whose head is a tree's.
    type Counts = { Tree: number; Forest: number }
    const grandchildren = histo(RoseRecursive)<Counts>({
      Tree: layer => {
        let count = 0
        for (let [, children] = layer.children; children.type === 'Cons'; [, children] = children.tail) {
          const [, child] = children.head
          count += child.children[0]
        }
        return count
      },
      Forest: layer => (layer.type === 'Nil' ? 0 : 1 + layer.tail[0])
    })
    assert.strictEqual(grandchildren.Tree(sample), 3)
    assert.strictEqual(grandchildren.Tree(tree(0)), 0)
    assert.strictEqual(grandchildren.Forest(sample.children), 3)
  })

  test('with the results only, is cata', () =>
    fc.assert(
      fc.property(trees, t => {
        const results = { Tree: ([n]: History['Tree']) => n, Forest: ([ns]: History['Forest']) => ns }
        const viaHisto = histo(RoseRecursive)<Sizes>({
          Tree: layer => sizeOfTree(map.Tree<never, never, never, History, Sizes>(layer, results)),
          Forest: layer => sizesOfForest(map.Forest<never, never, never, History, Sizes>(layer, results))
        })
        assert.strictEqual(viaHisto.Tree(t), sizes.Tree(t))
        assert.deepStrictEqual(viaHisto.Forest(t.children), sizes.Forest(t.children))
      })
    ))
})

describe('cataM of a family', () => {
  test('in Identity, is cata', () =>
    fc.assert(
      fc.property(trees, t => {
        const viaCataM = cataM(
          RoseRecursive,
          RoseFTraversable,
          IdentityMonad
        )<Sizes, never, never, never>({ Tree: sizeOfTree, Forest: sizesOfForest })
        assert.strictEqual(viaCataM.Tree(t), sizes.Tree(t))
        assert.deepStrictEqual(viaCataM.Forest(t.children), sizes.Forest(t.children))
      })
    ))

  test('in Option, fails when the algebra of either sort fails', () => {
    // No negative label, and no forest of more than two trees.
    const checked = cataM(
      RoseRecursive,
      RoseFTraversable,
      OptionMonad
    )<Sizes, never, never, never>({
      Tree: layer => (layer.label < 0 ? Option.none() : Option.some(sizeOfTree(layer))),
      Forest: layer => {
        const all = sizesOfForest(layer)
        return all.length > 2 ? Option.none() : Option.some(all)
      }
    })
    assert.deepStrictEqual(checked.Tree(tree(1, tree(2), tree(3, tree(4)))), Option.some(4))
    assert.deepStrictEqual(checked.Tree(tree(1, tree(2), tree(-3))), Option.none())
    assert.deepStrictEqual(checked.Tree(sample), Option.none())
    assert.deepStrictEqual(checked.Forest(forest([tree(1), tree(2)])), Option.some([1, 1]))
  })
})

describe('apo of a family', () => {
  type Steps<A extends { Tree: unknown; Forest: unknown }> = {
    Tree: { seed: A['Tree'] } | { done: Tree }
    Forest: { seed: A['Forest'] } | { done: Forest }
  }

  test('a position is a seed to go on from, or a finished structure of its sort', () => {
    let steps = 0
    // Relabel the first tree of every forest on the way down the leftmost path, and keep the rest as it is.
    const leftmost = apo(RoseCorecursive)<{ Tree: Tree; Forest: Forest }>({
      Tree: (t): TreeF<Steps<{ Tree: Tree; Forest: Forest }>> => {
        steps++
        return { label: -t.label, children: { seed: t.children } }
      },
      Forest: f => {
        steps++
        return f.type === 'Nil' ? f : { type: 'Cons', head: { seed: f.head }, tail: { done: f.tail } }
      }
    })
    assert.deepStrictEqual(leftmost.Tree(sample), tree(-1, tree(-2, tree(-3)), tree(4), tree(5, tree(6), tree(7))))
    assert.strictEqual(steps, 6)
  })

  test('with seeds only, is ana', () => {
    const seeds = { Tree: (seed: number) => ({ seed }), Forest: (seed: number) => ({ seed }) }
    const viaApo = apo(RoseCorecursive)<Heights>({
      Tree: height => map.Tree<never, never, never, Heights, Steps<Heights>>(grow.Tree(height), seeds),
      Forest: height => map.Forest<never, never, never, Heights, Steps<Heights>>(grow.Forest(height), seeds)
    })
    assert.deepStrictEqual(viaApo.Tree(4), ana(RoseCorecursive)<Heights>(grow).Tree(4))
  })
})

describe('futu of a family', () => {
  type Layers = FreeFamily<RoseFTypeLambda, never, never, never, keyof Heights, Heights>

  test('a step may produce several layers at once, each of its own sort', () => {
    // A tree of the given height whose every level has one tree: the tree's layer and its forest's come together.
    const chain = futu(RoseCorecursive)<Heights>({
      Tree: (height): TreeF<Layers> => ({
        label: height,
        children:
          height <= 1
            ? { type: 'Free', fa: { type: 'Nil' } }
            : {
                type: 'Free',
                fa: { type: 'Cons', head: { type: 'Pure', a: height - 1 }, tail: { type: 'Free', fa: { type: 'Nil' } } }
              }
      }),
      Forest: (): ForestF<Layers> => assert.fail('no forest is left as a seed')
    })
    assert.deepStrictEqual(chain.Tree(3), tree(3, tree(2, tree(1))))
  })

  test('with seeds only, is ana', () => {
    const seeds = {
      Tree: (a: number): Layers['Tree'] => ({ type: 'Pure', a }),
      Forest: (a: number): Layers['Forest'] => ({ type: 'Pure', a })
    }
    const viaFutu = futu(RoseCorecursive)<Heights>({
      Tree: height => map.Tree<never, never, never, Heights, Layers>(grow.Tree(height), seeds),
      Forest: height => map.Forest<never, never, never, Heights, Layers>(grow.Forest(height), seeds)
    })
    assert.deepStrictEqual(viaFutu.Tree(4), ana(RoseCorecursive)<Heights>(grow).Tree(4))
    assert.deepStrictEqual(viaFutu.Forest(3), ana(RoseCorecursive)<Heights>(grow).Forest(3))
  })
})

describe('anaM of a family', () => {
  test('in Identity, is ana', () => {
    const viaAnaM = anaM(RoseCorecursive, RoseFTraversable, IdentityMonad)<Heights, never, never, never>(grow)
    assert.deepStrictEqual(viaAnaM.Tree(4), ana(RoseCorecursive)<Heights>(grow).Tree(4))
  })

  test('in Option, fails when the coalgebra of either sort fails', () => {
    const limited = (limit: number) =>
      anaM(
        RoseCorecursive,
        RoseFTraversable,
        OptionMonad
      )<Heights, never, never, never>({
        Tree: height => Option.some(grow.Tree(height)),
        Forest: height => (height > limit ? Option.none() : Option.some(grow.Forest(height)))
      })
    assert.deepStrictEqual(limited(2).Tree(3), Option.some(ana(RoseCorecursive)<Heights>(grow).Tree(3)))
    assert.deepStrictEqual(limited(1).Tree(3), Option.none())
  })
})

// The schemes with effects: each is its pure counterpart in Identity, and fails as a whole in Option.
describe('the schemes of a family with effects', () => {
  type Both = { Tree: [Tree, number]; Forest: [Forest, ReadonlyArray<number>] }
  type History = CofreeFamily<RoseFTypeLambda, never, never, never, keyof Sizes, Sizes>
  type Steps = { Tree: { seed: number } | { done: Tree }; Forest: { seed: number } | { done: Forest } }
  type Layers = FreeFamily<RoseFTypeLambda, never, never, never, keyof Heights, Heights>

  // The size of a tree, but a first child counts for nothing when its label is that of its parent.
  const distinct = {
    Tree: (layer: TreeF<Both>): number => {
      const [children, counts] = layer.children
      const same = children.type === 'Cons' && children.head.label === layer.label
      return 1 + counts.reduce((sum, n) => sum + n, 0) - (same ? (counts[0] ?? 0) : 0)
    },
    Forest: (layer: ForestF<Both>): ReadonlyArray<number> =>
      layer.type === 'Nil' ? [] : [layer.head[1], ...layer.tail[1]]
  }

  // The number of grandchildren, which the results two layers down have.
  const grandchildren = {
    Tree: (layer: TreeF<History>): number => layer.children[0].reduce((sum, n) => sum + n, 0),
    Forest: (layer: ForestF<History>): ReadonlyArray<number> =>
      layer.type === 'Nil' ? [] : [layer.head[1].children[0].length, ...layer.tail[0]]
  }

  // Grow a tree, but only the first tree of each forest: the others are leaves that are given as they are.
  const first = {
    Tree: (height: number): TreeF<Steps> => ({ label: height, children: { seed: height - 1 } }),
    Forest: (height: number): ForestF<Steps> =>
      height <= 0 ? { type: 'Nil' } : { type: 'Cons', head: { seed: height }, tail: { done: forest([tree(-height)]) } }
  }

  // A tree and its only child at once.
  const pairs = {
    Tree: (height: number): TreeF<Layers> => ({
      label: height,
      children:
        height <= 0
          ? { type: 'Free', fa: { type: 'Nil' } }
          : {
              type: 'Free',
              fa: { type: 'Cons', head: { type: 'Pure', a: height - 1 }, tail: { type: 'Pure', a: 0 } }
            }
    }),
    Forest: (height: number): ForestF<Layers> =>
      height <= 0
        ? { type: 'Nil' }
        : { type: 'Cons', head: { type: 'Pure', a: height }, tail: { type: 'Pure', a: height - 1 } }
  }

  const algebras = { Tree: sizeOfTree, Forest: sizesOfForest }

  test('in Identity, each is the scheme without effects', () =>
    fc.assert(
      fc.property(trees, fc.nat({ max: 5 }), (t, height) => {
        const M = IdentityMonad
        assert.strictEqual(
          paraM(RoseRecursive, RoseFTraversable, M)<Sizes, never, never, never>(distinct).Tree(t),
          para(RoseRecursive)<Sizes>(distinct).Tree(t)
        )
        assert.strictEqual(
          histoM(RoseRecursive, RoseFTraversable, M)<Sizes, never, never, never>(grandchildren).Tree(t),
          histo(RoseRecursive)<Sizes>(grandchildren).Tree(t)
        )
        assert.deepStrictEqual(
          hyloM(RoseFTraversable, M)<Heights, Sizes, never, never, never>(algebras, grow).Forest(height),
          hylo(RoseFCovariant)<Heights, Sizes>(algebras, grow).Forest(height)
        )
        assert.deepStrictEqual(
          apoM(RoseCorecursive, RoseFTraversable, M)<Heights, never, never, never>(first).Tree(height),
          apo(RoseCorecursive)<Heights>(first).Tree(height)
        )
        assert.deepStrictEqual(
          futuM(RoseCorecursive, RoseFTraversable, M)<Heights, never, never, never>(pairs).Tree(height),
          futu(RoseCorecursive)<Heights>(pairs).Tree(height)
        )
      })
    ))

  test('in Option, each fails when a step of either sort does', () => {
    const M = OptionMonad
    const some = Option.some
    // No negative label, in a fold; no height above three, in an unfold.
    const checkedPara = paraM(
      RoseRecursive,
      RoseFTraversable,
      M
    )<Sizes, never, never, never>({
      Tree: layer => (layer.label < 0 ? Option.none() : some(distinct.Tree(layer))),
      Forest: layer => some(distinct.Forest(layer))
    })
    assert.deepStrictEqual(checkedPara.Tree(tree(1, tree(1, tree(2)), tree(3))), some(2))
    assert.deepStrictEqual(checkedPara.Tree(tree(1, tree(1, tree(-2)), tree(3))), Option.none())

    const checkedHisto = histoM(
      RoseRecursive,
      RoseFTraversable,
      M
    )<Sizes, never, never, never>({
      Tree: layer => some(grandchildren.Tree(layer)),
      Forest: layer =>
        layer.type === 'Cons' && layer.tail[0].length > 1 ? Option.none() : some(grandchildren.Forest(layer))
    })
    assert.deepStrictEqual(checkedHisto.Tree(tree(1, tree(2, tree(3), tree(4)), tree(5, tree(6)))), some(3))
    assert.deepStrictEqual(checkedHisto.Tree(tree(1, tree(2), tree(3), tree(4))), Option.none())

    const checkedHylo = hyloM(RoseFTraversable, M)<Heights, Sizes, never, never, never>(
      {
        Tree: layer => (sizeOfTree(layer) > 4 ? Option.none() : some(sizeOfTree(layer))),
        Forest: layer => some(sizesOfForest(layer))
      },
      {
        Tree: height => some(grow.Tree(height)),
        Forest: height => (height < 0 ? Option.none() : some(grow.Forest(height)))
      }
    )
    assert.deepStrictEqual(checkedHylo.Tree(3), some(4))
    assert.deepStrictEqual(checkedHylo.Tree(4), Option.none())
    assert.deepStrictEqual(checkedHylo.Tree(0), Option.none())

    const checkedApo = apoM(
      RoseCorecursive,
      RoseFTraversable,
      M
    )<Heights, never, never, never>({
      Tree: height => (height > 3 ? Option.none() : some(first.Tree(height))),
      Forest: height => some(first.Forest(height))
    })
    assert.deepStrictEqual(checkedApo.Tree(1), some(tree(1)))
    assert.deepStrictEqual(checkedApo.Tree(2), some(tree(2, tree(1), tree(-1))))
    assert.deepStrictEqual(checkedApo.Forest(4), Option.none())

    const checkedFutu = futuM(
      RoseCorecursive,
      RoseFTraversable,
      M
    )<Heights, never, never, never>({
      Tree: height => (height > 3 ? Option.none() : some(pairs.Tree(height))),
      Forest: height => some(pairs.Forest(height))
    })
    assert.deepStrictEqual(checkedFutu.Tree(2), some(tree(2, tree(1, tree(0)))))
    assert.deepStrictEqual(checkedFutu.Forest(4), Option.none())
  })

  test('hyloM runs the coalgebra of a seed, then every child to its end, then the algebra', () => {
    const [log, size] = hyloM(RoseFTraversable, LoggedMonad)<Heights, Sizes, never, never, never>(
      {
        Tree: layer => logged(`up tree ${layer.label}`, sizeOfTree(layer)),
        Forest: layer => logged(`up forest of ${sizesOfForest(layer).length}`, sizesOfForest(layer))
      },
      {
        Tree: height => logged(`down tree ${height}`, grow.Tree(height)),
        Forest: height => logged(`down forest ${height}`, grow.Forest(height))
      }
    ).Tree(2)
    assert.strictEqual(size, 2)
    assert.deepStrictEqual(log, [
      'down tree 2',
      'down forest 1',
      'down tree 1',
      'down forest 0',
      'up forest of 0',
      'up tree 1',
      'down forest 0',
      'up forest of 0',
      'up forest of 1',
      'up tree 2'
    ])
  })
})

// A family with one sort has the schemes of the one type: each of them agrees with its counterpart.
describe('a family with one sort', () => {
  type N = { List: number }
  const lists = fc.array(fc.integer(), { maxLength: 12 }).map(fromArray)
  const sum = (layer: ListF<number, number>): number => (layer.type === 'Nil' ? 0 : layer.head + layer.tail)
  const countdown = (n: number): ListF<number, number> =>
    n <= 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }

  test('laws', () =>
    fc.assert(
      fc.property(lists, fc.nat({ max: 12 }), (list, seed) =>
        checkFamilyLaws<{ List: List<number> }, ListsFTypeLambda, never, never, never, N, N>(
          ListsRecursive,
          ListsCorecursive,
          { List: [list] },
          { List: [seed] },
          { List: countdown },
          { List: sum }
        )
      )
    ))

  test('cata, para, histo and cataM', () =>
    fc.assert(
      fc.property(lists, list => {
        assert.strictEqual(
          cata(ListsRecursive)<N>({ List: sum }).List(list),
          Recursive.cata(ListRecursive<number>())(sum)(list)
        )

        // The sum of the elements that are larger than the one after them.
        const drops = (layer: ListF<number, [List<number>, number]>): number =>
          layer.type === 'Nil'
            ? 0
            : layer.tail[1] + (layer.tail[0].type === 'Cons' && layer.head > layer.tail[0].head ? layer.head : 0)
        assert.strictEqual(
          para(ListsRecursive)<N>({ List: drops }).List(list),
          Recursive.para(ListRecursive<number>())(drops)(list)
        )

        // Every other element, which the result two layers down has.
        const alternate = (
          layer: ListF<
            number,
            readonly [ReadonlyArray<number>, ListF<number, readonly [ReadonlyArray<number>, unknown]>]
          >
        ): ReadonlyArray<number> =>
          layer.type === 'Nil' ? [] : [layer.head, ...(layer.tail[1].type === 'Nil' ? [] : layer.tail[1].tail[0])]
        assert.deepStrictEqual(
          histo(ListsRecursive)<{ List: ReadonlyArray<number> }>({
            List: (
              layer: ListF<
                number,
                CofreeFamily<ListsFTypeLambda, never, never, never, 'List', { List: ReadonlyArray<number> }>['List']
              >
            ) => alternate(layer)
          }).List(list),
          Recursive.histo(ListRecursive<number>())(
            (layer: ListF<number, Cofree<ListFTypeLambda, never, never, number, ReadonlyArray<number>>>) =>
              alternate(layer)
          )(list)
        )

        const small = (layer: ListF<number, number>): Option.Option<number> =>
          layer.type === 'Cons' && layer.head > 1000 ? Option.none() : Option.some(sum(layer))
        assert.deepStrictEqual(
          cataM(ListsRecursive, ListsFTraversable, OptionMonad)<N, never, never, never>({ List: small }).List(list),
          Recursive.cataM(ListRecursive<number>(), ListFTraversable, OptionMonad)(small)(list)
        )
      })
    ))

  test('ana, apo, futu, anaM and hylo', () =>
    fc.assert(
      fc.property(fc.nat({ max: 12 }), fc.array(fc.integer(), { maxLength: 6 }), (n, as) => {
        assert.deepStrictEqual(
          ana(ListsCorecursive)<N>({ List: countdown }).List(n),
          Corecursive.ana(ListCorecursive<number>())(countdown)(n)
        )

        // Append: go through the first list, then give the second as it is.
        const append = (list: List<number>): ListF<number, { seed: List<number> } | { done: List<number> }> =>
          list.type === 'Nil'
            ? { type: 'Cons', head: n, tail: { done: fromArray(as) } }
            : { type: 'Cons', head: list.head, tail: { seed: list.tail } }
        assert.deepStrictEqual(
          apo(ListsCorecursive)<{ List: List<number> }>({ List: append }).List(fromArray(as)),
          Corecursive.apo(ListCorecursive<number>())(append)(fromArray(as))
        )

        // Each number twice: two layers from one seed.
        const twice =
          <Rest>(pure: (a: number) => Rest, free: (fa: ListF<number, Rest>) => Rest) =>
          (k: number): ListF<number, Rest> =>
            k <= 0
              ? { type: 'Nil' }
              : { type: 'Cons', head: k, tail: free({ type: 'Cons', head: k, tail: pure(k - 1) }) }
        type Layers = FreeFamily<ListsFTypeLambda, never, never, never, 'List', N>['List']
        assert.deepStrictEqual(
          futu(ListsCorecursive)<N>({
            List: twice<Layers>(
              a => ({ type: 'Pure', a }),
              fa => ({ type: 'Free', fa })
            )
          }).List(n),
          Corecursive.futu(ListCorecursive<number>())(
            twice<Free<ListFTypeLambda, never, never, number, number>>(
              a => ({ type: 'Pure', a }),
              fa => ({ type: 'Free', fa })
            )
          )(n)
        )

        const even = (k: number): Option.Option<ListF<number, number>> =>
          k % 2 === 1 ? Option.none() : Option.some(k <= 0 ? { type: 'Nil' } : { type: 'Cons', head: k, tail: k - 2 })
        assert.deepStrictEqual(
          anaM(ListsCorecursive, ListsFTraversable, OptionMonad)<N, never, never, never>({ List: even }).List(n),
          Corecursive.anaM(ListCorecursive<number>(), ListFTraversable, OptionMonad)(even)(n)
        )

        assert.strictEqual(
          hylo(ListsFCovariant)<N, N>({ List: sum }, { List: countdown }).List(n),
          Recursive.hylo(ListFCovariant)(sum, countdown)(n)
        )
      })
    ))
})

/** Natural numbers as two sorts, one of them named by a symbol and one by a number. */
const odd = Symbol('Odd')
type Even = { type: 'Zero' } | { type: 'Succ'; pred: Odd }
type Odd = { pred: Even }
type Parity = { 0: Even; [odd]: Odd }
type ParitySorts = { 0: unknown; [odd]: unknown }
type EvenF<R extends ParitySorts> = { type: 'Zero' } | { type: 'Succ'; pred: R[typeof odd] }
type OddF<R extends ParitySorts> = { pred: R[0] }
interface ParityF<R extends ParitySorts> {
  0: EvenF<R>
  [odd]: OddF<R>
}
interface ParityFTypeLambda extends TypeLambda {
  readonly type: ParityF<this['Target'] & ParitySorts>
}
type ParityFunctions<A extends ParitySorts, B extends ParitySorts> = {
  [K in keyof B & keyof ParitySorts]: (a: A[K]) => B[K]
}

const ParityRecursive: RecursiveFamily<Parity, ParityFTypeLambda> = {
  F: makeCovariantFamily<ParityFTypeLambda, keyof ParitySorts>({
    0: <A extends ParitySorts, B extends ParitySorts>(self: EvenF<A>, f: ParityFunctions<A, B>): EvenF<B> =>
      self.type === 'Zero' ? self : { type: 'Succ', pred: f[odd](self.pred) },
    [odd]: <A extends ParitySorts, B extends ParitySorts>(self: OddF<A>, f: ParityFunctions<A, B>): OddF<B> => ({
      pred: f[0](self.pred)
    })
  }),
  project: { 0: t => t, [odd]: t => t }
}

describe('the names of the sorts', () => {
  test('forEachSort makes something for a sort named by a symbol, and for one named by a number', () => {
    const seen: Array<PropertyKey> = []
    const out = forEachSort<keyof ParitySorts, { 0: string; [odd]: string }>({ 0: null, [odd]: null }, sort => {
      seen.push(sort)
      return String(sort)
    })
    // A number is the string that it is stored as.
    assert.deepStrictEqual(seen, ['0', odd])
    assert.deepStrictEqual(out, { 0: '0', [odd]: 'Symbol(Odd)' })
  })

  test('cata folds a family with such sorts', () => {
    const four: Even = { type: 'Succ', pred: { pred: { type: 'Succ', pred: { pred: { type: 'Zero' } } } } }
    const value = cata(ParityRecursive)<{ 0: number; [odd]: number }>({
      0: layer => (layer.type === 'Zero' ? 0 : layer.pred + 1),
      [odd]: layer => layer.pred + 1
    })
    assert.strictEqual(value[0](four), 4)
    assert.strictEqual(value[odd]({ pred: four }), 5)
  })
})
