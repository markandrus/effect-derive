import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'
import * as url from 'node:url'
import type { Cofree, CofreeFamily } from '@markandrus/effect-derive-runtime/data/Cofree'
import type { Free, FreeFamily } from '@markandrus/effect-derive-runtime/data/Free'
import type { TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import {
  ArrayCovariant,
  ArrayFoldable,
  ArrayTraversable,
  type ArrayTypeLambda,
  isArray,
  ReadonlyArrayCovariant,
  ReadonlyArrayFoldable,
  ReadonlyArrayTraversable
} from '@markandrus/effect-derive-runtime/instances/Array'
import { EffectApplicative } from '@markandrus/effect-derive-runtime/instances/Effect'
import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'
import {
  MapCovariant,
  MapFoldable,
  MapTraversable,
  ReadonlyMapCovariant,
  ReadonlyMapFoldable,
  ReadonlyMapTraversable
} from '@markandrus/effect-derive-runtime/instances/Map'
import {
  OptionApplicative,
  OptionCovariant,
  OptionFoldable,
  OptionInstance,
  OptionTraversable
} from '@markandrus/effect-derive-runtime/instances/Option'
import { PromiseApplicative } from '@markandrus/effect-derive-runtime/instances/Promise'
import { RecordCovariant, RecordFoldable, RecordTraversable } from '@markandrus/effect-derive-runtime/instances/Record'
import { ReadonlySetFoldable, SetFoldable } from '@markandrus/effect-derive-runtime/instances/Set'
import { type Task, TaskApplicative } from '@markandrus/effect-derive-runtime/instances/Task'
import { make as makeContravariant } from '@markandrus/effect-derive-runtime/typeclass/Contravariant'
import { ana, apo, type Corecursive, futu } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import * as CorecursiveFamily from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { make as makeCovariantFamily } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import {
  combineMap,
  every,
  find,
  head,
  make as makeFoldable,
  some,
  toArray,
  toIterable
} from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { fromContravariant, fromCovariant } from '@markandrus/effect-derive-runtime/typeclass/Invariant'
import {
  cata,
  histo,
  hoist,
  hylo,
  para,
  type Recursive,
  zip,
  zygo
} from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import * as RecursiveFamily from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'

import { dual } from '../packages/effect-derive-runtime/src/dual.ts'
import { checkLawsOn } from './laws.ts'

// These tests do not use the generator. The two types below have instances that are written by hand: `List`, for
// the schemes of one type, and the family `Rose`, for the schemes of a family.

type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }

type ListF<A, X> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: X }

interface ListFTypeLambda extends TypeLambda {
  readonly type: ListF<this['Out1'], this['Target']>
}

const ListFCovariant: Covariant<ListFTypeLambda> = makeCovariant<ListFTypeLambda>((self, f) =>
  self.type === 'Nil' ? self : { type: 'Cons', head: self.head, tail: f(self.tail) }
)

const ListRecursive = <A>(): Recursive<List<A>, ListFTypeLambda, never, never, A> => ({
  F: ListFCovariant,
  project: list => list
})

const ListCorecursive = <A>(): Corecursive<List<A>, ListFTypeLambda, never, never, A> => ({
  F: ListFCovariant,
  embed: listF => listF
})

const fromArray = <A>(as: ReadonlyArray<A>): List<A> =>
  as.reduceRight<List<A>>((tail, head) => ({ type: 'Cons', head, tail }), { type: 'Nil' })

/**
 * A tree with any number of children. The children are a `Forest`, which is a list of trees, so the two types refer
 * to each other.
 */
type Tree = { label: number; children: Forest }
type Forest = { type: 'Nil' } | { type: 'Cons'; head: Tree; tail: Forest }

type Rose = { Tree: Tree; Forest: Forest }

type RoseSorts = { Tree: unknown; Forest: unknown }

type TreeF<R extends RoseSorts> = { label: number; children: R['Forest'] }
type ForestF<R extends RoseSorts> = { type: 'Nil' } | { type: 'Cons'; head: R['Tree']; tail: R['Forest'] }

interface RoseF<R extends RoseSorts> {
  Tree: TreeF<R>
  Forest: ForestF<R>
}

interface RoseFTypeLambda extends TypeLambda {
  readonly type: RoseF<this['Target'] & RoseSorts>
}

type Functions<A extends RoseSorts, B extends RoseSorts> = { [K in keyof B & keyof RoseSorts]: (a: A[K]) => B[K] }

const RoseFCovariant = makeCovariantFamily<RoseFTypeLambda, keyof RoseSorts>({
  Tree: <A extends RoseSorts, B extends RoseSorts>(self: TreeF<A>, f: Functions<A, B>): TreeF<B> => ({
    label: self.label,
    children: f.Forest(self.children)
  }),
  Forest: <A extends RoseSorts, B extends RoseSorts>(self: ForestF<A>, f: Functions<A, B>): ForestF<B> =>
    self.type === 'Nil' ? self : { type: 'Cons', head: f.Tree(self.head), tail: f.Forest(self.tail) }
})

const RoseRecursive: RecursiveFamily.RecursiveFamily<Rose, RoseFTypeLambda> = {
  F: RoseFCovariant,
  project: { Tree: t => t, Forest: t => t }
}

const RoseCorecursive: CorecursiveFamily.CorecursiveFamily<Rose, RoseFTypeLambda> = {
  F: RoseFCovariant,
  embed: { Tree: t => t, Forest: t => t }
}

const tree = (label: number, ...children: ReadonlyArray<Tree>): Tree => ({ label, children: forest(children) })

const forest = (trees: ReadonlyArray<Tree>): Forest =>
  trees.reduceRight<Forest>((tail, head) => ({ type: 'Cons', head, tail }), { type: 'Nil' })

const root = path.join(import.meta.dirname, '..')

describe('the schemes of one type', () => {
  const recursive = ListRecursive<number>()
  const corecursive = ListCorecursive<number>()
  const sum = (layer: ListF<number, number>): number => (layer.type === 'Nil' ? 0 : layer.head + layer.tail)
  const text = (layer: ListF<number, string>): string => (layer.type === 'Nil' ? '.' : layer.head + layer.tail)
  const countdown = (n: number): ListF<number, number> =>
    n <= 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }
  const list = fromArray([1, 2, 3, 4, 5])

  test('cata folds a layer once the layers under it are folded', () => {
    assert.strictEqual(cata(recursive)(sum)(list), 15)
  })

  test('para: a step sees each child as it was, next to its result', () => {
    // `drops` returns the elements that are larger than the element after them.
    const drops = para(recursive)<Array<number>>(layer =>
      layer.type === 'Nil'
        ? []
        : layer.tail[0].type === 'Cons' && layer.head > layer.tail[0].head
          ? [layer.head, ...layer.tail[1]]
          : layer.tail[1]
    )
    assert.deepStrictEqual(drops(fromArray([3, 1, 2, 5, 4])), [3, 5])
  })

  test('zip is two algebras in one walk', () => {
    assert.deepStrictEqual(cata(recursive)(zip(recursive)(sum, text))(list), [15, '12345.'])
  })

  test('zygo: a step sees the result of the helper at each child', () => {
    const even = (layer: ListF<number, boolean>): boolean => layer.type === 'Nil' || !layer.tail
    // `kept` returns the elements that have an even number of elements after them.
    const kept = zygo(recursive)(even, (layer: ListF<number, readonly [boolean, ReadonlyArray<number>]>) =>
      layer.type === 'Nil' ? [] : layer.tail[0] ? [layer.head, ...layer.tail[1]] : layer.tail[1]
    )
    assert.deepStrictEqual(kept(list), [1, 3, 5])
  })

  test('histo: a step sees the results any number of layers down', () => {
    // `alternate` returns every other element. It adds the current element to the result from two layers down.
    const alternate = histo(recursive)(
      (layer: ListF<number, Cofree<ListFTypeLambda, never, never, number, ReadonlyArray<number>>>) =>
        layer.type === 'Nil' ? [] : [layer.head, ...(layer.tail[1].type === 'Nil' ? [] : layer.tail[1].tail[0])]
    )
    assert.deepStrictEqual(alternate(list), [1, 3, 5])
  })

  test('hoist changes every layer', () => {
    const twice = hoist(
      recursive,
      corecursive
    )(layer => (layer.type === 'Nil' ? layer : { ...layer, head: layer.head * 2 }))
    assert.deepStrictEqual(twice(list), fromArray([2, 4, 6, 8, 10]))
  })

  test('ana unfolds a seed, layer by layer', () => {
    assert.deepStrictEqual(ana(corecursive)(countdown)(3), fromArray([3, 2, 1]))
  })

  test('apo stops unfolding where a step gives the rest as it is', () => {
    let steps = 0
    const insert = (n: number) =>
      apo(corecursive)((rest: List<number>): ListF<number, { seed: List<number> } | { done: List<number> }> => {
        steps++
        return rest.type === 'Cons' && n > rest.head
          ? { type: 'Cons', head: rest.head, tail: { seed: rest.tail } }
          : { type: 'Cons', head: n, tail: { done: rest } }
      })
    assert.deepStrictEqual(insert(3)(fromArray([1, 2, 4, 5, 6])), fromArray([1, 2, 3, 4, 5, 6]))
    assert.strictEqual(steps, 3)
  })

  test('futu: a step may give several layers at once', () => {
    type Layers = Free<ListFTypeLambda, never, never, number, ReadonlyArray<number>>
    const pure = (a: ReadonlyArray<number>): Layers => ({ type: 'Pure', a })
    const swap = futu(corecursive)((as: ReadonlyArray<number>): ListF<number, Layers> => {
      if (as.length === 0) return { type: 'Nil' }
      if (as.length === 1) return { type: 'Cons', head: as[0], tail: pure([]) }
      return {
        type: 'Cons',
        head: as[1],
        tail: { type: 'Free', fa: { type: 'Cons', head: as[0], tail: pure(as.slice(2)) } }
      }
    })
    assert.deepStrictEqual(swap([1, 2, 3, 4, 5]), fromArray([2, 1, 4, 3, 5]))
  })

  test('hylo folds what it unfolds, with no structure in between', () => {
    const factorial = hylo(ListFCovariant)(
      (layer: ListF<number, number>) => (layer.type === 'Nil' ? 1 : layer.head * layer.tail),
      countdown
    )
    assert.deepStrictEqual([0, 1, 5].map(factorial), [1, 1, 120])
  })
})

describe('the schemes of a family', () => {
  const { ana, apo, futu } = CorecursiveFamily
  const { cata, histo, hoist, hylo, para, zip, zygo } = RecursiveFamily
  type Sorts = 'Tree' | 'Forest'
  /** The carriers of `size`: a tree folds to its size, and a forest folds to the sizes of its trees. */
  type Sizes = { Tree: number; Forest: ReadonlyArray<number> }
  const size = {
    Tree: (layer: TreeF<Sizes>): number => 1 + layer.children.reduce((sum, n) => sum + n, 0),
    Forest: (layer: ForestF<Sizes>): ReadonlyArray<number> => (layer.type === 'Nil' ? [] : [layer.head, ...layer.tail])
  }
  /** Algebras that find the largest label in a tree, and the largest label in each tree of a forest. */
  const largest = {
    Tree: (layer: TreeF<Sizes>): number => Math.max(layer.label, ...layer.children),
    Forest: size.Forest
  }
  /** The seeds of `grow`: a tree is grown from its height, and a forest from the height of its first tree. */
  type Heights = { Tree: number; Forest: number }
  const grow = {
    Tree: (height: number): TreeF<Heights> => ({ label: height, children: height - 1 }),
    Forest: (height: number): ForestF<Heights> =>
      height <= 0 ? { type: 'Nil' } : { type: 'Cons', head: height, tail: height - 1 }
  }
  const sample = tree(1, tree(2, tree(3)), tree(4), tree(5, tree(6), tree(7)))

  test('cata: each sort has an algebra and a result type of its own', () => {
    const sizes = cata(RoseRecursive)<Sizes>(size)
    assert.strictEqual(sizes.Tree(sample), 7)
    assert.deepStrictEqual(sizes.Forest(sample.children), [2, 1, 3])
  })

  test('para: a step sees each child as it was, next to its result', () => {
    // `found` returns the labels of the trees whose first child has a larger label than the tree itself.
    type Found = { Tree: ReadonlyArray<number>; Forest: ReadonlyArray<number> }
    const found = para(RoseRecursive)<Found>({
      Tree: layer => {
        const [children, below] = layer.children
        return children.type === 'Cons' && children.head.label > layer.label ? [layer.label, ...below] : below
      },
      Forest: layer => (layer.type === 'Nil' ? [] : [...layer.head[1], ...layer.tail[1]])
    })
    assert.deepStrictEqual(found.Tree(sample), [1, 2, 5])
  })

  test('zip is two algebras for each sort in one walk', () => {
    const both = cata(RoseRecursive)<RecursiveFamily.Zipped<Sorts, Sizes, Sizes>>(
      zip(RoseRecursive)<Sizes, Sizes>(size, largest)
    )
    assert.deepStrictEqual(both.Tree(sample), [7, 7])
    assert.deepStrictEqual(both.Forest(sample.children), [
      [2, 1, 3],
      [3, 4, 7]
    ])
  })

  test('zygo: a step sees what the helper gives for each child, at the sort of the child', () => {
    // `branches` returns the labels of the trees that have at least one child. The helper `size` gives the sizes
    // of the children.
    type Labels = { Tree: ReadonlyArray<number>; Forest: ReadonlyArray<number> }
    const branches = zygo(RoseRecursive)<Sizes, Labels>(size, {
      Tree: layer => {
        const [below, labels] = layer.children
        return below.length > 0 ? [layer.label, ...labels] : labels
      },
      Forest: layer => (layer.type === 'Nil' ? [] : [...layer.head[1], ...layer.tail[1]])
    })
    assert.deepStrictEqual(branches.Tree(sample), [1, 2, 5])
  })

  test('histo: a step sees the results any number of layers down', () => {
    // `grandchildren` counts the grandchildren of a tree, which takes looking two layers down. The result of a
    // forest is the number of its trees. For each child of the tree, the algebra adds the result of that child's
    // forest.
    type Counts = { Tree: number; Forest: number }
    type History = CofreeFamily<RoseFTypeLambda, never, never, never, Sorts, Counts>
    const grandchildren = histo(RoseRecursive)<Counts>({
      Tree: (layer: TreeF<History>) => {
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
  })

  test('hoist changes every layer of each sort', () => {
    const doubled = hoist(
      RoseRecursive,
      RoseCorecursive
    )({ Tree: layer => ({ ...layer, label: layer.label * 2 }), Forest: layer => layer })
    assert.deepStrictEqual(doubled.Tree(tree(1, tree(2), tree(3, tree(4)))), tree(2, tree(4), tree(6, tree(8))))
  })

  test('ana unfolds each sort from a seed of its own', () => {
    const unfold = ana(RoseCorecursive)<Heights>(grow)
    assert.deepStrictEqual(unfold.Tree(3), tree(3, tree(2, tree(1)), tree(1)))
    assert.deepStrictEqual(unfold.Forest(1), forest([tree(1)]))
  })

  test('apo: a position is a seed to go on from, or a finished structure of its sort', () => {
    type Whole = { Tree: Tree; Forest: Forest }
    type Steps = { Tree: { seed: Tree } | { done: Tree }; Forest: { seed: Forest } | { done: Forest } }
    let steps = 0
    // `leftmost` negates the labels along the leftmost path. In each forest it continues into the first tree
    // (`seed`) and keeps the rest of the forest as it is (`done`).
    const leftmost = apo(RoseCorecursive)<Whole>({
      Tree: (t): TreeF<Steps> => {
        steps++
        return { label: -t.label, children: { seed: t.children } }
      },
      Forest: (f): ForestF<Steps> => {
        steps++
        return f.type === 'Nil' ? f : { type: 'Cons', head: { seed: f.head }, tail: { done: f.tail } }
      }
    })
    assert.deepStrictEqual(leftmost.Tree(sample), tree(-1, tree(-2, tree(-3)), tree(4), tree(5, tree(6), tree(7))))
    assert.strictEqual(steps, 6)
  })

  test('futu: a step may give several layers at once, each of its own sort', () => {
    type Layers = FreeFamily<RoseFTypeLambda, never, never, never, Sorts, Heights>
    const none: Layers['Forest'] = { type: 'Free', fa: { type: 'Nil' } }
    // `chain` builds a tree with one child at every level. The coalgebra of a tree returns the layer of the tree
    // together with the layer of its forest (`Free`), so the coalgebra of a forest is never called.
    const chain = futu(RoseCorecursive)<Heights>({
      Tree: (height): TreeF<Layers> => ({
        label: height,
        children:
          height <= 1 ? none : { type: 'Free', fa: { type: 'Cons', head: { type: 'Pure', a: height - 1 }, tail: none } }
      }),
      Forest: (): ForestF<Layers> => assert.fail('no forest is left as a seed')
    })
    assert.deepStrictEqual(chain.Tree(3), tree(3, tree(2, tree(1))))
  })

  test('hylo folds what the coalgebras make, with no tree in between', () => {
    const sizes = hylo(RoseFCovariant)<Heights, Sizes>(size, grow)
    assert.deepStrictEqual([1, 2, 3, 4].map(sizes.Tree), [1, 2, 4, 8])
    assert.deepStrictEqual(sizes.Forest(3), [4, 2, 1])
  })
})

describe('the built-in instances', () => {
  const later = <A>(a: A, ms: number): Promise<A> => new Promise(resolve => setTimeout(() => resolve(a), ms))
  const numbers = fc.array(fc.integer(), { maxLength: 5 })
  const entries = fc.array(fc.tuple(fc.string({ maxLength: 2 }), fc.integer()), { maxLength: 5 })

  test('Array and ReadonlyArray', async () => {
    await checkLawsOn({ Covariant: ArrayCovariant, Foldable: ArrayFoldable, Traversable: ArrayTraversable }, numbers)
    await checkLawsOn(
      { Covariant: ReadonlyArrayCovariant, Foldable: ReadonlyArrayFoldable, Traversable: ReadonlyArrayTraversable },
      numbers
    )
    assert.ok(isArray([]) && !isArray({ length: 0 }))
  })

  test('Record, and a key named __proto__', async () => {
    await checkLawsOn(
      { Covariant: RecordCovariant(), Foldable: RecordFoldable(), Traversable: RecordTraversable() },
      entries.map(Object.fromEntries)
    )
    const sample: Record<string, number> = JSON.parse('{ "__proto__": 1, "a": 2 }')
    const mapped = RecordCovariant().map(sample, n => n + 1)
    assert.deepStrictEqual(Object.entries(mapped), [['__proto__', 2], ['a', 3]]) // biome-ignore format: short
    assert.strictEqual(Object.getPrototypeOf(mapped), Object.prototype)
    assert.deepStrictEqual(Object.keys(RecordTraversable().traverse(IdentityApplicative)(sample, n => n)), [
      '__proto__',
      'a'
    ])
  })

  test('Map and ReadonlyMap keep their keys, in order', async () => {
    const maps = entries.map(pairs => new Map(pairs))
    await checkLawsOn({ Covariant: MapCovariant(), Foldable: MapFoldable(), Traversable: MapTraversable() }, maps)
    await checkLawsOn(
      { Covariant: ReadonlyMapCovariant(), Foldable: ReadonlyMapFoldable(), Traversable: ReadonlyMapTraversable() },
      maps
    )
  })

  test('Set and ReadonlySet fold in the order of insertion', () => {
    assert.deepStrictEqual(toArray(SetFoldable)(new Set(['b', 'a', 'b'])), ['b', 'a'])
    assert.deepStrictEqual([...toIterable(ReadonlySetFoldable)(new Set([2, 1]))], [2, 1])
  })

  test('reduceRightLazy of a Set and of a Map takes no more elements than f asks for', () => {
    // `taken` counts the elements that a fold takes from the iterator of the Set or the Map below.
    let taken = 0
    const counted = <I extends Iterator<number, unknown, undefined>>(iterator: I): I => {
      const next = iterator.next.bind(iterator)
      iterator.next = () => {
        const result = next()
        if (!result.done) taken++
        return result
      }
      return iterator
    }
    class CountedSet extends Set<number> {
      override [Symbol.iterator]() {
        return counted(super[Symbol.iterator]())
      }
    }
    class CountedMap extends Map<string, number> {
      override values() {
        return counted(super.values())
      }
    }
    const set = new CountedSet([1, 2, 3, 4, 5])
    const map = new CountedMap(Array.from(set, n => [`key ${n}`, n]))
    taken = 0

    // The fold stops at 3, and calls `rest` twice at 1 and at 2. Both calls give the same result.
    const firstOverTwo = (rest: () => ReadonlyArray<number>, n: number): ReadonlyArray<number> => {
      if (n > 2) return [n]
      assert.deepStrictEqual(rest(), rest())
      return [n, ...rest()]
    }
    assert.deepStrictEqual(
      SetFoldable.reduceRightLazy(set, () => [], firstOverTwo),
      [1, 2, 3]
    )
    assert.strictEqual(taken, 3)
    taken = 0
    assert.deepStrictEqual(
      MapFoldable<string>().reduceRightLazy(map, () => [], firstOverTwo),
      [1, 2, 3]
    )
    assert.strictEqual(taken, 3)
    // A fold that never calls `rest` takes one element, and a fold to the end reaches the initial value.
    taken = 0
    assert.strictEqual(SetFoldable.reduceRightLazy(set, () => 0, (_, n) => n), 1) // biome-ignore format: short
    assert.strictEqual(taken, 1)
    assert.strictEqual(SetFoldable.reduceRightLazy(set, () => 0, (rest, n) => n + rest()), 15) // biome-ignore format: short
  })

  test('Promise: a traversal starts every call before any has finished, and the first rejection rejects it', async () => {
    const events: Array<string> = []
    const result = ArrayTraversable.traverse(PromiseApplicative)([1, 2, 3], async n => {
      events.push(`start ${n}`)
      await later(null, 4 - n)
      events.push(`end ${n}`)
      return String(n)
    })
    assert.deepStrictEqual(events, ['start 1', 'start 2', 'start 3'])
    assert.deepStrictEqual(await result, ['1', '2', '3'])
    await assert.rejects(
      ArrayTraversable.traverse(PromiseApplicative)([1, 2], n =>
        n === 2 ? Promise.reject(new Error('two')) : later(n, 1)
      ),
      /two/
    )
  })

  test('Task: a traversal runs nothing until it is called, then one at a time, and a rejection stops the rest', async () => {
    const events: Array<string> = []
    const visit =
      (n: number): Task<string> =>
      async () => {
        events.push(`start ${n}`)
        if (n === 0) throw new Error('zero')
        await later(null, 4 - n)
        events.push(`end ${n}`)
        return String(n)
      }
    const task = ArrayTraversable.traverse(TaskApplicative)([1, 2], visit)
    assert.deepStrictEqual(events, [])
    assert.deepStrictEqual(await task(), ['1', '2'])
    assert.deepStrictEqual(events, ['start 1', 'end 1', 'start 2', 'end 2'])
    await assert.rejects(ArrayTraversable.traverse(TaskApplicative)([0, 3], visit)(), /zero/)
    assert.strictEqual(events.at(-1), 'start 0')
  })

  test('Option: a traversal is none where any call gives none', async () => {
    const options = fc.option(fc.integer().map(Option.some), { nil: Option.none<number>() })
    await checkLawsOn({ Covariant: OptionCovariant, Foldable: OptionFoldable, Traversable: OptionTraversable }, options)
    await checkLawsOn({ Covariant: OptionInstance, Foldable: OptionInstance, Traversable: OptionInstance }, options)
    const halve = (n: number): Option.Option<number> => (n % 2 === 0 ? Option.some(n / 2) : Option.none())
    const traverse = ArrayTraversable.traverse(OptionApplicative)
    assert.deepStrictEqual(traverse([2, 4], halve), Option.some([1, 2]))
    assert.deepStrictEqual(traverse([2, 3], halve), Option.none())
  })

  test('Effect: a traversal runs in order, and can fail with what any of its effects can', async () => {
    const events: Array<number> = []
    const visit = (n: number): Effect.Effect<string, 'big'> =>
      Effect.suspend(() => {
        events.push(n)
        return n > 2 ? Effect.fail('big' as const) : Effect.succeed(String(n))
      })
    const traverse = ArrayTraversable.traverse(EffectApplicative)
    const failing: Effect.Effect<Array<string>, 'big'> = traverse([1, 2, 3], visit)
    assert.deepStrictEqual(events, [])
    await assert.rejects(Effect.runPromise(failing))
    assert.deepStrictEqual(events, [1, 2, 3])
    assert.deepStrictEqual(await Effect.runPromise(traverse([1, 2], visit)), ['1', '2'])
  })

  test('Identity: a traversal is a map', () => {
    assert.deepStrictEqual(ArrayTraversable.traverse(IdentityApplicative)([1, 2], n => n + 1), [2, 3]) // biome-ignore format: short
    assert.deepStrictEqual(IdentityApplicative.product(IdentityApplicative.of(1), 'a'), [1, 'a'])
  })
})

describe('Foldable', () => {
  /**
   * A step function for `reduceRightLazy` that records each element in `seen`. It stops at the first element over
   * `limit`, and calls `rest` twice at every element before that one.
   */
  const firstOver =
    (limit: number, seen: Array<number>) =>
    (rest: () => number | undefined, a: number): number | undefined => {
      seen.push(a)
      if (a > limit) return a
      rest()
      return rest()
    }

  test('reduceRightLazy stops where f does not call rest, and folds the rest again each time it does', () => {
    const seen: Array<number> = []
    assert.strictEqual(
      ArrayFoldable.reduceRightLazy([1, 2, 3, 4], () => undefined, firstOver(2, seen)),
      3
    )
    assert.deepStrictEqual(seen, [1, 2, 3, 3, 2, 3, 3])
  })

  test('an instance made from reduce alone has a reduceRightLazy that folds an array of the elements', () => {
    const viaReduce = makeFoldable<ArrayTypeLambda>((self, b, f) => self.reduce((acc, a) => f(acc, a), b))
    const seen: Array<number> = []
    assert.strictEqual(
      viaReduce.reduceRightLazy([1, 2, 3, 4], () => undefined, firstOver(2, seen)),
      3
    )
    assert.deepStrictEqual(seen, [1, 2, 3, 3, 2, 3, 3])
  })

  test('toIterable can be walked more than once, and is stack-safe on a long structure', () => {
    const xs = toIterable(ArrayFoldable)([0, 1, 2])
    assert.deepStrictEqual([[...xs], [...xs]], [[0, 1, 2], [0, 1, 2]]) // biome-ignore format: short
    let count = 0
    for (const _ of toIterable(ArrayFoldable)(Array.from({ length: 200_000 }, (_, i) => i))) count++
    assert.strictEqual(count, 200_000)
  })

  test('find, some, every and head look no further than they have to', () => {
    const visited: Array<number> = []
    const visit =
      (predicate: (n: number) => boolean) =>
      (n: number): boolean => {
        visited.push(n)
        return predicate(n)
      }
    const F = ArrayFoldable
    assert.strictEqual(find(F)([0, 1, 2, 3], visit(n => n === 1)), 1) // biome-ignore format: short
    assert.strictEqual(find(F)([0, 1], visit(n => n === 9)), undefined) // biome-ignore format: short
    assert.strictEqual(some(F)([0, 1, 2, 3], visit(n => n === 1)), true) // biome-ignore format: short
    assert.strictEqual(some(F)([0, 1], visit(n => n === 9)), false) // biome-ignore format: short
    assert.strictEqual(every(F)([0, 1, 2, 3], visit(n => n < 1)), false) // biome-ignore format: short
    assert.strictEqual(every(F)([0, 1], visit(n => n < 9)), true) // biome-ignore format: short
    assert.deepStrictEqual(visited, [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1])
    assert.strictEqual(head(F)([5, 6]), 5)
    assert.strictEqual(head(F)([]), undefined)
  })

  test('combineMap combines in order, from the empty value', () => {
    const text = combineMap(ArrayFoldable)({ empty: '', combine: (x: string, y: string) => x + y })
    assert.strictEqual(text([1, 2, 3], n => `<${n}>`), '<1><2><3>') // biome-ignore format: short
    assert.strictEqual(text((n: number) => `<${n}>`)([]), '')
  })
})

describe('Invariant', () => {
  test('fromCovariant maps with `to`, and fromContravariant with `from`', () => {
    assert.deepStrictEqual(fromCovariant(ArrayCovariant).imap([1, 2], n => `${n}`, s => s.length), ['1', '2']) // biome-ignore format: short
    interface PredicateTypeLambda extends TypeLambda {
      readonly type: (a: this['Target']) => boolean
    }
    const Predicate = makeContravariant<PredicateTypeLambda>((self, f) => b => self(f(b)))
    const long = fromContravariant(Predicate).imap((n: number) => n > 2, n => `${n}`, s => s.length) // biome-ignore format: short
    assert.deepStrictEqual([long('ab'), long('abc')], [false, true])
  })
})

describe('dual', () => {
  const minus = dual<(b: number) => (a: number) => number, (a: number, b: number) => number>(2, (a, b) => a - b)
  const clamp = dual<(lo: number, hi: number) => (n: number) => number, (n: number, lo: number, hi: number) => number>(
    3,
    (n, lo, hi) => Math.min(hi, Math.max(lo, n))
  )

  test('data-first and data-last agree', () => {
    assert.strictEqual(minus(5, 2), 3)
    assert.strictEqual(minus(2)(5), 3)
    assert.strictEqual(clamp(7, 0, 5), 5)
    assert.strictEqual(clamp(0, 5)(7), 5)
  })

  test('goes by the number of arguments, not by whether they are defined', () => {
    const second = dual<(b: unknown) => (a: unknown) => unknown, (a: unknown, b: unknown) => unknown>(2, (_, b) => b)
    assert.strictEqual(second(1, undefined), undefined)
  })
})

describe('the packages', () => {
  const runtime = 'packages/effect-derive-runtime/src'
  // These two modules have the instances for Effect's `Option` and `Effect` types. They need the `effect` package,
  // because they have to construct its values.
  const allowed = [`${runtime}/instances/Effect.ts`, `${runtime}/instances/Option.ts`]
  const anyImport = /\bfrom\s*['"]effect(?:\/[^'"]*)?['"]/

  // The runtime declares the encoding of higher-kinded types in its own `HKT` module, so no other module needs the
  // `effect` package, not even for types. A generated file imports `effect` only when its source names one of
  // Effect's types.
  test('import effect in the two instance modules only, and generated code where the source names its types', () => {
    const files = [
      ...fs.globSync('packages/*/src/**/*.ts', { cwd: root }),
      ...fs.globSync('{example,test/fixtures}/*.derived.ts', { cwd: root })
    ].filter(file => anyImport.test(fs.readFileSync(path.join(root, file), 'utf8')))
    assert.deepStrictEqual(files.sort(), [...allowed, 'test/fixtures/instance.derived.ts'])
    assert.match(
      fs.readFileSync(path.join(root, 'test/fixtures/instance.derived.ts'), 'utf8'),
      /^import type \* as O from "effect\/Option"$/m
    )
  })

  test('the runtime has no dependencies, and exports every module but the internal ones', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, runtime, '../package.json'), 'utf8'))
    assert.strictEqual(manifest.dependencies, undefined)
    // `effect` is an optional peer dependency. Only `instances/Option` and `instances/Effect` need it, so a project
    // that uses neither does not have to install it.
    assert.deepStrictEqual(manifest.peerDependencies, { effect: '>=3.0.0 <5' })
    assert.deepStrictEqual(manifest.peerDependenciesMeta, { effect: { optional: true } })
    // One pattern covers every module. It has three conditions: the TypeScript source, which this repository uses,
    // then the ES module build and the CommonJS build, each with its own type declarations. `dual` and `internal/*`
    // are not exported.
    const built = (kind: string) => ({ types: `./lib/${kind}/*.d.ts`, default: `./lib/${kind}/*.js` })
    assert.deepStrictEqual(manifest.exports, {
      './package.json': './package.json',
      './dual': null,
      './internal/*': null,
      './*': { 'effect-derive-source': './src/*.ts', import: built('esm'), require: built('cjs') }
    })
    // `typesVersions` is for projects that use `moduleResolution: node`, which does not read `exports`.
    const patterns = fs
      .globSync('{HKT,{typeclass,instances,data}/*}.ts', { cwd: path.join(root, runtime) })
      .map(file => file.replace(/\.ts$/, '').replace(/\/.*$/, '/*'))
    assert.deepStrictEqual(manifest.typesVersions, {
      '*': Object.fromEntries([...new Set(patterns)].sort().map(pattern => [pattern, [`./lib/cjs/${pattern}.d.ts`]]))
    })
  })

  // `pnpm test:effect3` tests Effect 3 only if its loader hook also runs in the process that `node --test` starts
  // for each test file. This test checks that it does.
  test('effect is Effect 3 under scripts/use-effect3.js and Effect 4 otherwise', () => {
    const expected = process.execArgv.some(arg => arg.endsWith('use-effect3.js')) ? '3' : '4'
    // Effect 3 has a one-line package.json in `dist/esm` that has no name. Walk up to the first package.json that
    // has one.
    let dir = path.dirname(url.fileURLToPath(import.meta.resolve('effect/Option')))
    const manifest = (): { name?: string; version: string } | undefined =>
      fs.existsSync(path.join(dir, 'package.json'))
        ? JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
        : undefined
    while (manifest()?.name === undefined) dir = path.dirname(dir)
    assert.deepStrictEqual([manifest()?.name, manifest()?.version.split('.')[0]], ['effect', expected])
  })
})
