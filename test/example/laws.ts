import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as Option from 'effect/Option'

import { CrateCovariant, CrateFoldable, CrateTraversable } from '../../example/Box.derived.ts'
import { Box, type Crate } from '../../example/Box.ts'
import { ComplexCovariant, ComplexFoldable, ComplexTraversable } from '../../example/Complex.derived.ts'
import {
  EitherCovariant,
  EitherFoldable,
  EitherOverLCovariant,
  EitherOverLFoldable,
  EitherOverLTraversable,
  EitherTraversable
} from '../../example/Either.derived.ts'
import type { Either } from '../../example/Either.ts'
import { EvenCovariant, EvenFoldable, EvenTraversable, OddFoldable } from '../../example/EvenOdd.derived.ts'
import type { Even } from '../../example/EvenOdd.ts'
import { ExpandedCovariant, ExpandedFoldable, ExpandedTraversable } from '../../example/Expanded.derived.ts'
import { MaybeCovariant, MaybeFoldable, MaybeTraversable } from '../../example/Maybe.derived.ts'
import {
  NonEmptyListCovariant,
  NonEmptyListFoldable,
  NonEmptyListTraversable
} from '../../example/NonEmptyList.derived.ts'
import { PerfectCovariant, PerfectFoldable, PerfectTraversable } from '../../example/Perfect.derived.ts'
import type { Perfect } from '../../example/Perfect.ts'
import { ProductCovariant, ProductFoldable, ProductTraversable } from '../../example/Product.derived.ts'
import { RoseTreeCovariant, RoseTreeFoldable, RoseTreeTraversable } from '../../example/RoseTree.derived.ts'
import {
  LabelledCovariant,
  LabelledFoldable,
  LabelledTraversable,
  ReaderCovariant,
  ShapesCovariant,
  ShapesFoldable,
  ShapesTraversable
} from '../../example/Shapes.derived.ts'
import type { Shapes } from '../../example/Shapes.ts'
import { SumCovariant, SumFoldable, SumTraversable } from '../../example/Sum.derived.ts'
import { OptionApplicative } from '../../src/instances/Option.ts'
import { toArray } from '../../src/typeclass/Foldable.ts'
import { checkLaws } from '../laws.ts'

const shapes: Shapes<number> = {
  plain: 1,
  untouched: 'same',
  pair: [2, 3],
  labelled: ['label', 4],
  nullable: 5,
  optional: 6,
  nested: { deep: { deeper: 7 } },
  list: [8, 9],
  matrix: [[10], [], [11, 12]],
  dictionary: { a: 13, b: 14 },
  index: { c: 15 },
  option: Option.some(16),
  inline: { kind: 'one', value: 17, fallback: 18 },
  maybeNested: { inner: 19 },
  'quoted-name': 20
}

const sparse: Shapes<number> = {
  ...shapes,
  nullable: null,
  option: Option.none(),
  inline: { kind: 'many', values: [17, 18] },
  maybeNested: undefined
}
// biome-ignore lint/performance/noDelete: the test is about a key that is absent, not one set to undefined
delete sparse.optional

describe('laws', () => {
  test('Maybe', () => {
    const instances = { Covariant: MaybeCovariant, Foldable: MaybeFoldable, Traversable: MaybeTraversable }
    checkLaws(instances, { type: 'Nothing' })
    checkLaws(instances, { type: 'Just', a: 1 })
  })

  test('Sum and Product', () => {
    checkLaws({ Covariant: SumCovariant, Foldable: SumFoldable, Traversable: SumTraversable }, { type: 'A', a: 'a' })
    checkLaws({ Covariant: SumCovariant, Foldable: SumFoldable, Traversable: SumTraversable }, { type: 'B', b: 1 })
    checkLaws(
      { Covariant: ProductCovariant, Foldable: ProductFoldable, Traversable: ProductTraversable },
      { a: 'a', b: 1 }
    )
  })

  test('Either, over each parameter', () => {
    const right = { Covariant: EitherCovariant, Foldable: EitherFoldable, Traversable: EitherTraversable }
    const left = { Covariant: EitherOverLCovariant, Foldable: EitherOverLFoldable, Traversable: EitherOverLTraversable }
    const l: Either<number, number> = { case: 'Left', value: 1 }
    const r: Either<number, number> = { case: 'Right', value: 2 }

    for (const sample of [l, r]) {
      checkLaws(right, sample)
      checkLaws(left, sample)
    }
    assert.deepStrictEqual(toArray(EitherFoldable)(l), [])
    assert.deepStrictEqual(toArray(EitherFoldable)(r), [2])
    assert.deepStrictEqual(toArray(EitherOverLFoldable)(l), [1])
    assert.deepStrictEqual(toArray(EitherOverLFoldable)(r), [])
  })

  test('NonEmptyList goes through a derived helper for Maybe', () => {
    checkLaws(
      { Covariant: NonEmptyListCovariant, Foldable: NonEmptyListFoldable, Traversable: NonEmptyListTraversable },
      {
        type: 'NonEmptyList',
        head: 1,
        tail: { type: 'Just', a: { type: 'NonEmptyList', head: 2, tail: { type: 'Nothing' } } }
      }
    )
  })

  test('RoseTree goes through the built-in array instance', () => {
    const instances = { Covariant: RoseTreeCovariant, Foldable: RoseTreeFoldable, Traversable: RoseTreeTraversable }
    const tree = {
      rootLabel: 1,
      subForest: [
        { rootLabel: 2, subForest: [{ rootLabel: 3, subForest: [] }] },
        { rootLabel: 4, subForest: [] }
      ]
    }
    checkLaws(instances, tree)
    assert.deepStrictEqual(toArray(RoseTreeFoldable)(tree), [1, 2, 3, 4])
  })

  test('Expanded spreads its cases over several declarations', () => {
    checkLaws(
      { Covariant: ExpandedCovariant, Foldable: ExpandedFoldable, Traversable: ExpandedTraversable },
      { case: 'roll', roll: { value: { case: 'pure', pure: { value: 1 } } } }
    )
  })

  test('Complex nests three functors deep', () => {
    checkLaws(
      { Covariant: ComplexCovariant, Foldable: ComplexFoldable, Traversable: ComplexTraversable },
      {
        type: 'Complex4',
        complex1: {
          type: 'B',
          b: { a: 'x', b: [{ type: 'Complex1', complex1: { type: 'A', a: 0 } }] }
        },
        complex2: { type: 'B', b: { a: 'y', b: 1 } },
        complex3: { type: 'B', b: 2 },
        complex4: 3
      }
    )
  })

  test('Even and Odd are mutually recursive', () => {
    const even: Even<number> = {
      type: 'SuccEven',
      head: 1,
      tail: { type: 'SuccOdd', head: 2, tail: { type: 'Zero' } }
    }
    checkLaws({ Covariant: EvenCovariant, Foldable: EvenFoldable, Traversable: EvenTraversable }, even)
    assert.deepStrictEqual(toArray(OddFoldable)({ type: 'SuccOdd', head: 2, tail: even }), [2, 1, 2])
  })

  test('Perfect recurses at a different type argument', () => {
    const perfect: Perfect<number> = {
      type: 'Succ',
      next: {
        type: 'Succ',
        next: {
          type: 'Leaf',
          value: [
            [1, 2],
            [3, 4]
          ]
        }
      }
    }
    checkLaws({ Covariant: PerfectCovariant, Foldable: PerfectFoldable, Traversable: PerfectTraversable }, perfect)
    assert.deepStrictEqual(toArray(PerfectFoldable)(perfect), [1, 2, 3, 4])
  })

  test('Shapes covers every kind of field', () => {
    const instances = { Covariant: ShapesCovariant, Foldable: ShapesFoldable, Traversable: ShapesTraversable }
    checkLaws(instances, shapes)
    checkLaws(instances, sparse)

    assert.deepStrictEqual(
      toArray(ShapesFoldable)(shapes),
      Array.from({ length: 20 }, (_, i) => i + 1)
    )
    assert.deepStrictEqual(toArray(ShapesFoldable)(sparse), [1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 18, 20])
    assert.ok(!('optional' in ShapesCovariant.map(sparse, n => n + 1)), 'an absent optional field stays absent')
  })

  test('an interface', () => {
    checkLaws(
      { Covariant: LabelledCovariant, Foldable: LabelledFoldable, Traversable: LabelledTraversable },
      { label: 'l', value: 1 }
    )
  })

  test('Reader maps over a function result', () => {
    const reader = ReaderCovariant.map({ run: (r: string) => r.length }, n => n * 2)
    assert.strictEqual(reader.run('abc'), 6)
  })

  test('Crate uses hand-written instances supplied with @instance', () => {
    const crate: Crate<number> = { boxes: [new Box(1), new Box(2)], spare: new Box(3) }
    checkLaws({ Covariant: CrateCovariant, Foldable: CrateFoldable, Traversable: CrateTraversable }, crate)
    checkLaws({ Covariant: CrateCovariant, Foldable: CrateFoldable, Traversable: CrateTraversable }, { ...crate, spare: null })
    assert.ok(CrateCovariant.map(crate, n => n + 1).spare instanceof Box)
  })

  test('traverse short-circuits in Option', () => {
    const halve = (n: number): Option.Option<number> => (n % 2 === 0 ? Option.some(n / 2) : Option.none())
    const traverse = RoseTreeTraversable.traverse(OptionApplicative)

    assert.deepStrictEqual(
      traverse({ rootLabel: 2, subForest: [{ rootLabel: 4, subForest: [] }] }, halve),
      Option.some({ rootLabel: 1, subForest: [{ rootLabel: 2, subForest: [] }] })
    )
    assert.deepStrictEqual(
      traverse({ rootLabel: 2, subForest: [{ rootLabel: 3, subForest: [] }] }, halve),
      Option.none()
    )
  })
})
