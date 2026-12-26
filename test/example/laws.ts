import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import * as Option from 'effect/Option'

import { CrateInstances } from '../../example/Box.derived.ts'
import { Box, type Crate } from '../../example/Box.ts'
import { ComplexInstances, LabelledInstances, ReaderInstances } from '../../example/Complex.derived.ts'
import type { Complex } from '../../example/Complex.ts'
import { EvenInstances, OddInstances } from '../../example/EvenOdd.derived.ts'
import type { Even } from '../../example/EvenOdd.ts'
import { NestedInstances } from '../../example/Json.derived.ts'
import type { Nested } from '../../example/Json.ts'
import { LocatedInstances } from '../../example/Located.derived.ts'
import type { Located } from '../../example/Located.ts'
import { NonEmptyArrayInstances } from '../../example/NonEmptyArray.derived.ts'
import { NonEmptyListInstances } from '../../example/NonEmptyList.derived.ts'
import type { NonEmptyList } from '../../example/NonEmptyList.ts'
import { PerfectTreeInstances } from '../../example/PerfectTree.derived.ts'
import type { PerfectTree } from '../../example/PerfectTree.ts'
import { RoseTreeInstances } from '../../example/RoseTree.derived.ts'
import { LazyListInstances, StreamInstances } from '../../example/Stream.derived.ts'
import type { LazyList, Stream } from '../../example/Stream.ts'
import { TheseInstances, TheseLeftInstances } from '../../example/These.derived.ts'
import type { These } from '../../example/These.ts'
import { FieldInstances } from '../../example/lax/Field.derived.ts'
import type { Field } from '../../example/lax/Field.ts'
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
  nonEmpty: [23, 24, 25],
  variadic: ['first', 26, 27, 28],
  nullable: [5],
  optional: [6],
  nested: { deep: { deeper: 7 } },
  list: [8, 9],
  matrix: [[10], [], [11, 12]],
  dictionary: { a: 13, b: 14 },
  axes: { x: 21, y: 22 },
  index: { c: 15 },
  option: Option.some(16),
  inline: { kind: 'one', value: 17, fallback: [18] },
  maybeNested: { inner: 19 },
  structural: [29, 30],
  intersection: { id: 1, label: 'both', value: 31, extra: 32 },
  'quoted-name': 20
}

const sparse: Complex<number> = {
  ...complex,
  nonEmpty: [23],
  variadic: ['first', 28],
  nullable: null,
  option: Option.none(),
  inline: { kind: 'many', values: [17, 18] },
  maybeNested: undefined,
  structural: { boxed: 29 }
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

  test('built-in Record keeps a key named __proto__, as JSON.parse produces', () => {
    const record: Record<string, number> = JSON.parse('{ "__proto__": 1, "a": 2 }')
    checkLaws({ Covariant: RecordCovariant(), Foldable: RecordFoldable(), Traversable: RecordTraversable() }, record)
    assert.deepStrictEqual(Object.keys(RecordCovariant().map(record, n => n + 1)), ['__proto__', 'a'])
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

  test('NonEmptyArray is a tuple with a rest element', () => {
    checkLaws(NonEmptyArrayInstances, [1])
    checkLaws(NonEmptyArrayInstances, [1, 2, 3])
    assert.deepStrictEqual(toArray(NonEmptyArrayInstances.Foldable)([1, 2, 3]), [1, 2, 3])
    assert.deepStrictEqual(
      NonEmptyArrayInstances.Covariant.map([1, 2, 3], n => n * 2),
      [2, 4, 6]
    )
  })

  test('Located is an intersection: the fields of the member without the hole are kept', () => {
    const tree: Located<number> = {
      from: 0,
      to: 9,
      value: 1,
      children: [
        { from: 0, to: 4, value: 2, children: [] },
        { from: 5, to: 9, value: 3, children: [{ from: 6, to: 8, value: 4, children: [] }] }
      ]
    }
    checkLaws(LocatedInstances, tree)
    assert.deepStrictEqual(toArray(LocatedInstances.Foldable)(tree), [1, 2, 3, 4])
    assert.deepStrictEqual(LocatedInstances.Covariant.map(tree.children[0], n => `${n}`), {
      from: 0,
      to: 4,
      value: '2',
      children: []
    })
  })

  test('Field, derived with --lax, with functions that return neither undefined nor a string', () => {
    const filled: Field<number> = { label: 'age', value: 1, initial: 2, draft: 3 }
    const empty: Field<number> = { label: 'age', value: undefined, draft: '4' }
    const f = (n: number): Array<number> => [n]
    const g = (ns: Array<number>): number => ns.length
    checkLaws(FieldInstances, filled, undefined, f, g)
    checkLaws(FieldInstances, empty, undefined, f, g)
    assert.deepStrictEqual(toArray(FieldInstances.Foldable)(filled), [1, 2, 3])
    assert.deepStrictEqual(toArray(FieldInstances.Foldable)(empty), [])
    assert.deepStrictEqual(FieldInstances.Covariant.map(empty, f), empty)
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
    checkLaws(OddInstances, { type: 'SuccOdd', head: 2, tail: even })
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
    checkLaws(ComplexInstances, { ...complex, structural: 'neither an array nor a box' })

    assert.deepStrictEqual(
      toArray(ComplexInstances.Foldable)(complex),
      [1, 2, 3, 4, 23, 24, 25, 26, 27, 28, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 21, 22, 15, 16, 17, 18, 19, 29, 30, 31, 32, 20]
    )
    assert.deepStrictEqual(
      toArray(ComplexInstances.Foldable)(sparse),
      [1, 2, 3, 4, 23, 28, 7, 8, 9, 10, 11, 12, 13, 14, 21, 22, 15, 17, 18, 29, 31, 32, 20]
    )
    assert.ok(!('optional' in ComplexInstances.Covariant.map(sparse, n => n + 1)), 'an absent optional field stays absent')

    const mapped = ComplexInstances.Covariant.map(complex, n => n * 2)
    assert.deepStrictEqual(mapped.variadic, ['first', 52, 54, 56])
    assert.deepStrictEqual(mapped.intersection, { id: 1, label: 'both', value: 62, extra: 64 })
  })

  test('Nested is a union without a tag, told apart by what its members are at runtime', () => {
    const nested: Nested<number> = [{ leaf: 1 }, [], null, [[{ leaf: 2 }], { leaf: 3 }]]
    for (const sample of [nested, { leaf: 1 }, null, []]) checkLaws(NestedInstances, sample)
    assert.deepStrictEqual(toArray(NestedInstances.Foldable)(nested), [1, 2, 3])
    assert.deepStrictEqual(
      NestedInstances.Covariant.map(nested, n => [n]),
      [{ leaf: [1] }, [], null, [[{ leaf: [2] }], { leaf: [3] }]]
    )
  })

  describe('functions without parameters', () => {
    const fromArray = <A>(as: ReadonlyArray<A>, calls = { n: 0 }, i = 0): LazyList<A> =>
      i === as.length ? { type: 'Nil' } : { type: 'Cons', head: as[i], tail: () => (calls.n++, fromArray(as, calls, i + 1)) }
    const force = toArray(LazyListInstances.Foldable)

    test('LazyList: reduce and traverse call them, map does not', () => {
      checkLaws(LazyListInstances, fromArray<number>([]), force)
      checkLaws(LazyListInstances, fromArray([1, 2, 3]), force)

      const calls = { n: 0 }
      const mapped = LazyListInstances.Covariant.map(fromArray([1, 2, 3], calls), n => n * 2)
      assert.strictEqual(calls.n, 0)
      assert.deepStrictEqual(force(mapped), [2, 4, 6])
      assert.strictEqual(calls.n, 3)

      const traversed = LazyListInstances.Traversable.traverse(OptionApplicative)(fromArray([1, 2, 3], calls), n =>
        Option.some(n + 1)
      )
      assert.strictEqual(calls.n, 6, 'traverse calls every tail once')
      assert.deepStrictEqual(Option.map(traversed, force), Option.some([2, 3, 4]))
      assert.strictEqual(calls.n, 6, 'and the functions it hands back only return what it found')
    })

    test('Stream: map is lazy on an infinite structure, and walking it does not grow the stack', () => {
      const from = (n: number): Stream<number> => ({ head: n, tail: () => from(n + 1) })
      let stream = StreamInstances.Covariant.map(from(0), n => n * 2)
      assert.strictEqual(stream.head, 0)
      assert.strictEqual(stream.tail().tail().head, 4)
      for (let i = 0; i < 100_000; i++) stream = stream.tail()
      assert.strictEqual(stream.head, 200_000)
    })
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
