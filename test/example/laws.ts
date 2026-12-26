import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as Option from 'effect/Option'

import { CrateInstances } from '../../example/Box.derived.ts'
import { Box, type Crate } from '../../example/Box.ts'
import { ComplexInstances, LabelledInstances, ReaderInstances } from '../../example/Complex.derived.ts'
import type { Complex } from '../../example/Complex.ts'
import { EvenInstances, OddInstances } from '../../example/EvenOdd.derived.ts'
import type { Even } from '../../example/EvenOdd.ts'
import { NonEmptyListInstances } from '../../example/NonEmptyList.derived.ts'
import type { NonEmptyList } from '../../example/NonEmptyList.ts'
import { PerfectTreeInstances } from '../../example/PerfectTree.derived.ts'
import type { PerfectTree } from '../../example/PerfectTree.ts'
import { RoseTreeInstances } from '../../example/RoseTree.derived.ts'
import { TheseInstances, TheseLeftInstances } from '../../example/These.derived.ts'
import type { These } from '../../example/These.ts'
import { ReadonlyArrayCovariant, ReadonlyArrayFoldable, ReadonlyArrayTraversable } from '../../src/instances/Array.ts'
import { OptionApplicative } from '../../src/instances/Option.ts'
import { RecordCovariant, RecordFoldable, RecordTraversable } from '../../src/instances/Record.ts'
import { toArray } from '../../src/typeclass/Foldable.ts'
import { checkLaws } from '../laws.ts'

const complex: Complex<number> = {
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

const sparse: Complex<number> = {
  ...complex,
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

  test('These, over each parameter, with its cases declared separately', () => {
    const samples: Array<These<number, number>> = [
      { type: 'This', a: 1 },
      { type: 'That', b: 2 },
      { type: 'Both', a: 1, b: 2 }
    ]
    for (const sample of samples) {
      checkLaws(TheseInstances, sample)
      checkLaws(TheseLeftInstances, sample)
    }
    assert.deepStrictEqual(samples.map(toArray(TheseInstances.Foldable)), [[], [2], [2]])
    assert.deepStrictEqual(samples.map(toArray(TheseLeftInstances.Foldable)), [[1], [], [1]])
  })

  test('NonEmptyList goes through the built-in Option instance', () => {
    const list: NonEmptyList<number> = {
      type: 'NonEmptyList',
      head: 1,
      tail: Option.some({ type: 'NonEmptyList', head: 2, tail: Option.none() })
    }
    checkLaws(NonEmptyListInstances, list)
    assert.deepStrictEqual(toArray(NonEmptyListInstances.Foldable)(list), [1, 2])
  })

  test('RoseTree goes through the built-in array instance', () => {
    const tree = {
      rootLabel: 1,
      subForest: [
        { rootLabel: 2, subForest: [{ rootLabel: 3, subForest: [] }] },
        { rootLabel: 4, subForest: [] }
      ]
    }
    checkLaws(RoseTreeInstances, tree)
    assert.deepStrictEqual(toArray(RoseTreeInstances.Foldable)(tree), [1, 2, 3, 4])
  })

  test('Even and Odd are mutually recursive', () => {
    const even: Even<number> = {
      type: 'SuccEven',
      head: 1,
      tail: { type: 'SuccOdd', head: 2, tail: { type: 'Zero' } }
    }
    checkLaws(EvenInstances, even)
    assert.deepStrictEqual(toArray(OddInstances.Foldable)({ type: 'SuccOdd', head: 2, tail: even }), [2, 1, 2])
  })

  test('PerfectTree recurses at a different type argument', () => {
    const perfect: PerfectTree<number> = {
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
    checkLaws(PerfectTreeInstances, perfect)
    assert.deepStrictEqual(toArray(PerfectTreeInstances.Foldable)(perfect), [1, 2, 3, 4])
  })

  test('Complex covers every kind of field', () => {
    checkLaws(ComplexInstances, complex)
    checkLaws(ComplexInstances, sparse)

    assert.deepStrictEqual(
      toArray(ComplexInstances.Foldable)(complex),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 21, 22, 15, 16, 17, 18, 19, 20]
    )
    assert.deepStrictEqual(
      toArray(ComplexInstances.Foldable)(sparse),
      [1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 21, 22, 15, 17, 18, 20]
    )
    assert.ok(!('optional' in ComplexInstances.Covariant.map(sparse, n => n + 1)), 'an absent optional field stays absent')
  })

  test('an interface', () => {
    checkLaws(LabelledInstances, { label: 'l', value: 1 })
  })

  test('Reader maps over a function result', () => {
    const reader = ReaderInstances.Covariant.map({ run: (r: string) => r.length }, n => n * 2)
    assert.strictEqual(reader.run('abc'), 6)
  })

  test('Crate uses hand-written instances supplied with @instance', () => {
    const crate: Crate<number> = { boxes: [new Box(1), new Box(2)], spare: new Box(3) }
    checkLaws(CrateInstances, crate)
    checkLaws(CrateInstances, { ...crate, spare: null })
    assert.ok(CrateInstances.Covariant.map(crate, n => n + 1).spare instanceof Box)
  })

  test('traverse short-circuits in Option', () => {
    const halve = (n: number): Option.Option<number> => (n % 2 === 0 ? Option.some(n / 2) : Option.none())
    const traverse = RoseTreeInstances.Traversable.traverse(OptionApplicative)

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
