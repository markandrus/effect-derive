import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as Option from 'effect/Option'

import { Crate } from '../../example/Box.derived.ts'
import { Box } from '../../example/Box.ts'
import { Complex } from '../../example/Complex.derived.ts'
import { Either, EitherOverL } from '../../example/Either.derived.ts'
import { Even, Odd } from '../../example/EvenOdd.derived.ts'
import { Expanded } from '../../example/Expanded.derived.ts'
import { Maybe } from '../../example/Maybe.derived.ts'
import { NonEmptyList } from '../../example/NonEmptyList.derived.ts'
import { Perfect } from '../../example/Perfect.derived.ts'
import { Product } from '../../example/Product.derived.ts'
import { RoseTree } from '../../example/RoseTree.derived.ts'
import { Labelled, Reader, Shapes } from '../../example/Shapes.derived.ts'
import { Sum } from '../../example/Sum.derived.ts'
import { ReadonlyArrayCovariant, ReadonlyArrayFoldable, ReadonlyArrayTraversable } from '../../src/instances/Array.ts'
import { OptionApplicative } from '../../src/instances/Option.ts'
import { RecordCovariant, RecordFoldable, RecordTraversable } from '../../src/instances/Record.ts'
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
  axes: { x: 21, y: 22 },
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
  test('built-in Record, at a fixed key type', () => {
    type K = 'x' | 'y'
    const instances = { Covariant: RecordCovariant<K>(), Foldable: RecordFoldable<K>(), Traversable: RecordTraversable<K>() }
    checkLaws(instances, { x: 1, y: 2 })
    const doubled: Record<K, number> = RecordCovariant<K>().map((n: number) => n * 2)({ x: 1, y: 2 })
    assert.deepStrictEqual(doubled, { x: 2, y: 4 })
  })

  test('built-in ReadonlyArray, on the TypeLambda from effect/Array', () => {
    const instances = {
      Covariant: ReadonlyArrayCovariant,
      Foldable: ReadonlyArrayFoldable,
      Traversable: ReadonlyArrayTraversable
    }
    checkLaws(instances, [])
    checkLaws(instances, [1, 2, 3])
  })

  test('Maybe', () => {
    const instances = { Covariant: Maybe.Covariant, Foldable: Maybe.Foldable, Traversable: Maybe.Traversable }
    checkLaws(instances, { type: 'Nothing' })
    checkLaws(instances, { type: 'Just', a: 1 })
  })

  test('Sum and Product', () => {
    checkLaws({ Covariant: Sum.Covariant, Foldable: Sum.Foldable, Traversable: Sum.Traversable }, { type: 'A', a: 'a' })
    checkLaws({ Covariant: Sum.Covariant, Foldable: Sum.Foldable, Traversable: Sum.Traversable }, { type: 'B', b: 1 })
    checkLaws(
      { Covariant: Product.Covariant, Foldable: Product.Foldable, Traversable: Product.Traversable },
      { a: 'a', b: 1 }
    )
  })

  test('Either, over each parameter', () => {
    const right = { Covariant: Either.Covariant, Foldable: Either.Foldable, Traversable: Either.Traversable }
    const left = { Covariant: EitherOverL.Covariant, Foldable: EitherOverL.Foldable, Traversable: EitherOverL.Traversable }
    const l: Either<number, number> = { case: 'Left', value: 1 }
    const r: Either<number, number> = { case: 'Right', value: 2 }

    for (const sample of [l, r]) {
      checkLaws(right, sample)
      checkLaws(left, sample)
    }
    assert.deepStrictEqual(toArray(Either.Foldable)(l), [])
    assert.deepStrictEqual(toArray(Either.Foldable)(r), [2])
    assert.deepStrictEqual(toArray(EitherOverL.Foldable)(l), [1])
    assert.deepStrictEqual(toArray(EitherOverL.Foldable)(r), [])
  })

  test('NonEmptyList goes through a derived helper for Maybe', () => {
    checkLaws(
      { Covariant: NonEmptyList.Covariant, Foldable: NonEmptyList.Foldable, Traversable: NonEmptyList.Traversable },
      {
        type: 'NonEmptyList',
        head: 1,
        tail: { type: 'Just', a: { type: 'NonEmptyList', head: 2, tail: { type: 'Nothing' } } }
      }
    )
  })

  test('RoseTree goes through the built-in array instance', () => {
    const instances = { Covariant: RoseTree.Covariant, Foldable: RoseTree.Foldable, Traversable: RoseTree.Traversable }
    const tree = {
      rootLabel: 1,
      subForest: [
        { rootLabel: 2, subForest: [{ rootLabel: 3, subForest: [] }] },
        { rootLabel: 4, subForest: [] }
      ]
    }
    checkLaws(instances, tree)
    assert.deepStrictEqual(toArray(RoseTree.Foldable)(tree), [1, 2, 3, 4])
  })

  test('Expanded spreads its cases over several declarations', () => {
    checkLaws(
      { Covariant: Expanded.Covariant, Foldable: Expanded.Foldable, Traversable: Expanded.Traversable },
      { case: 'roll', roll: { value: { case: 'pure', pure: { value: 1 } } } }
    )
  })

  test('Complex nests three functors deep', () => {
    checkLaws(
      { Covariant: Complex.Covariant, Foldable: Complex.Foldable, Traversable: Complex.Traversable },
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
    checkLaws({ Covariant: Even.Covariant, Foldable: Even.Foldable, Traversable: Even.Traversable }, even)
    assert.deepStrictEqual(toArray(Odd.Foldable)({ type: 'SuccOdd', head: 2, tail: even }), [2, 1, 2])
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
    checkLaws({ Covariant: Perfect.Covariant, Foldable: Perfect.Foldable, Traversable: Perfect.Traversable }, perfect)
    assert.deepStrictEqual(toArray(Perfect.Foldable)(perfect), [1, 2, 3, 4])
  })

  test('Shapes covers every kind of field', () => {
    const instances = { Covariant: Shapes.Covariant, Foldable: Shapes.Foldable, Traversable: Shapes.Traversable }
    checkLaws(instances, shapes)
    checkLaws(instances, sparse)

    assert.deepStrictEqual(
      toArray(Shapes.Foldable)(shapes),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 21, 22, 15, 16, 17, 18, 19, 20]
    )
    assert.deepStrictEqual(toArray(Shapes.Foldable)(sparse), [1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 21, 22, 15, 17, 18, 20])
    assert.ok(!('optional' in Shapes.Covariant.map(sparse, n => n + 1)), 'an absent optional field stays absent')
  })

  test('an interface', () => {
    checkLaws(
      { Covariant: Labelled.Covariant, Foldable: Labelled.Foldable, Traversable: Labelled.Traversable },
      { label: 'l', value: 1 }
    )
  })

  test('Reader maps over a function result', () => {
    const reader = Reader.Covariant.map({ run: (r: string) => r.length }, n => n * 2)
    assert.strictEqual(reader.run('abc'), 6)
  })

  test('Crate uses hand-written instances supplied with @instance', () => {
    const crate: Crate<number> = { boxes: [new Box(1), new Box(2)], spare: new Box(3) }
    checkLaws({ Covariant: Crate.Covariant, Foldable: Crate.Foldable, Traversable: Crate.Traversable }, crate)
    checkLaws({ Covariant: Crate.Covariant, Foldable: Crate.Foldable, Traversable: Crate.Traversable }, { ...crate, spare: null })
    assert.ok(Crate.Covariant.map(crate, n => n + 1).spare instanceof Box)
  })

  test('traverse short-circuits in Option', () => {
    const halve = (n: number): Option.Option<number> => (n % 2 === 0 ? Option.some(n / 2) : Option.none())
    const traverse = RoseTree.Traversable.traverse(OptionApplicative)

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
