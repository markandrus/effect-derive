// What the two --recursion modes must have in common. deep.slow.ts has what only trampoline mode can do.

import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import type { Kind, TypeLambda } from 'effect/HKT'
import * as Option from 'effect/Option'

import type { Expr } from '../../example/Expr.ts'
import type { List } from '../../example/List.ts'
import { OptionApplicative } from '../../src/instances/Option.ts'
import { cata } from '../../src/typeclass/Recursive.ts'
import { type Instances, checkLaws } from '../laws.ts'
import { type Derived, modes } from './derived.ts'
import {
  assertSame, both, bush, called, chain, chain3, chained, end, evenOdd, forced, ifs, json, knot, lazyList, link,
  list, listOf, logging, nested, nonEmptyList, numbers, parcel, parcel3, parcels, pingPong, schemes, sparse, term,
  tree
} from './structures.ts'

// The same calls in the same order -----------------------------------------------------------------------------------

/** Results of `map`, `reduce` and `traverse`, and every call of `f` and of the applicative that led to them. */
function trace<F extends TypeLambda, R, O, E>(
  { Covariant, Foldable, Traversable }: Instances<F>,
  sample: Kind<F, R, O, E, number>,
  view: <A>(structure: Kind<F, R, O, E, A>) => unknown = structure => structure
): { results: Array<unknown>; log: Array<unknown> } {
  const log: Array<unknown> = []
  const f = (a: number): string => {
    log.push(a)
    return `<${a}>`
  }
  const results: Array<unknown> = [view(Covariant.map(sample, f))]
  log.push('reduce')
  results.push(Foldable?.reduce(sample, '', (b, a) => `${b}${f(a)}`))
  log.push('traverse')
  results.push(view(Traversable?.traverse(logging(log))(sample, f) as Kind<F, R, O, E, string>))
  return { results, log }
}

const leaf = (ann: number): Expr<number> => ({ type: 'Lit', ann, value: ann })
const expr: Expr<number> = {
  type: 'Let',
  ann: 0,
  name: 'x',
  value: { type: 'Add', ann: 1, args: [leaf(2), { type: 'Neg', ann: 3, arg: leaf(4) }, { type: 'Add', ann: 5, args: [] }] },
  body: { type: 'Add', ann: 6, args: [{ type: 'Var', ann: 7, name: 'x' }] }
}

/** For each sample, a function from a mode's exports to its trace. */
const traces: Record<string, (derived: Derived) => unknown> = {
  'List, empty': derived => trace(derived.ListInstances, list(0)),
  List: derived => trace(derived.ListInstances, list(5)),
  'Expr, with array fields': derived => trace(derived.ExprInstances, expr),
  'Expr, a chain through arrays': derived => trace(derived.ExprInstances, chain('Add', 50)),
  'Even and Odd, a mutually recursive pair': derived => trace(derived.EvenInstances, evenOdd(3)),
  'Odd, entered from the other side': derived =>
    trace(derived.OddInstances, { type: 'SuccOdd', head: 0, tail: evenOdd(2) }),
  'TermF, a base functor with a copy of Stmt': derived => trace(derived.TermFInstances, ifs(4)),
  'ExprF, a base functor that does not recurse': derived => trace(derived.ExprFInstances, { type: 'Let', ann: 'a', name: 'x', value: 1, body: 2 }),
  'LazyList, with a function for a tail': derived => trace(derived.LazyListInstances, lazyList(4), forced),
  'Nested, arrays told apart at runtime': derived => trace(derived.NestedInstances, nested(3)),
  'RoseTree': derived => trace(derived.RoseTreeInstances, { rootLabel: 1, subForest: [{ rootLabel: 2, subForest: [] }, { rootLabel: 3, subForest: [{ rootLabel: 4, subForest: [] }] }] }),
  'PerfectTree, recursion at another type argument': derived => trace(derived.PerfectTreeInstances, { type: 'Succ', next: { type: 'Succ', next: { type: 'Leaf', value: [[1, 2], [3, 4]] } } }),
  'Located, an intersection': derived => trace(derived.LocatedInstances, { from: 0, to: 9, value: 1, children: [{ from: 1, to: 2, value: 2, children: [] }] }),
  'Knot, the type in every kind of position': derived => trace(derived.KnotInstances, knot(2), called),
  'Knot, with a different member of each union': derived => trace(derived.KnotInstances, knot(1), called),
  'Sparse, an array with elements that are passed over': derived => trace(derived.SparseInstances, sparse(3, 2)),
  'NonEmptyList, recursion through Option': derived => trace(derived.NonEmptyListInstances, nonEmptyList(3)),
  'Zipper, which uses the instances of List': derived => trace(derived.ZipperInstances, { before: list(2), focus: 9, after: list(3) }),
  'Chain, recursion through a generic type, a Record and an Option at once': derived => trace(derived.ChainInstances, chain3),
  'Chain, through the generic type alone': derived => trace(derived.ChainInstances, chained('a generic type', 4)),
  'Chain, through the Record alone': derived => trace(derived.ChainInstances, chained('a Record', 4)),
  'Chain, through the Option alone': derived => trace(derived.ChainInstances, chained('an Option', 4)),
  'ChainF, its base functor': derived => trace(derived.ChainFInstances, { value: 'a', next: { type: 'Full', item: 1, note: 'n' }, named: { x: 2, y: 3 }, other: Option.some(4) }),
  'Tree, recursion through the List of another file': derived => trace(derived.TreeInstances, { label: 0, children: listOf([tree(2), bush(3), tree(0)]) }),
  'TreeF, its base functor': derived => trace(derived.TreeFInstances, { label: 'a', children: list(3) }),
  'Ping and Pong, which recur through each other from two files': derived => trace(derived.PingInstances, pingPong(3)),
  'Pong, entered from the other side': derived => trace(derived.PongInstances, { type: 'Pong', value: 0, next: pingPong(2) }),
  // Where trampoline mode calls an instance it was given on the call stack, with a function that starts a run.
  'Parcel, recursion through an @instance, a generic type that holds one, and the type itself at once': derived => trace(derived.ParcelInstances, parcel3),
  'Parcel, through the @instance alone': derived => trace(derived.ParcelInstances, parcels('a Box', 4)),
  'Parcel, through the generic type that holds one alone': derived => trace(derived.ParcelInstances, parcels('a generic type that holds a Box', 4))
}

describe('the two modes make the same calls in the same order, with the same results', () => {
  for (const [name, run] of Object.entries(traces)) {
    test(name, () => {
      assert.deepStrictEqual(run(modes.trampoline), run(modes.recursive))
    })
  }
})

describe('laws, for the type in every kind of position', () => {
  for (const mode of both) {
    test(`Knot: ${mode}`, () => {
      checkLaws(modes[mode].KnotInstances, knot(2), called)
      checkLaws(modes[mode].KnotInstances, knot(1), called)
      checkLaws(modes[mode].KnotInstances, end(), called)
    })
    test(`Chain, Tree, Ping and Pong: ${mode}`, () => {
      checkLaws(modes[mode].ChainInstances, chain3)
      checkLaws(modes[mode].ChainInstances, link(0))
      checkLaws(modes[mode].TreeInstances, { label: 0, children: listOf([tree(2), bush(3), tree(0)]) })
      checkLaws(modes[mode].PingInstances, pingPong(3))
      checkLaws(modes[mode].PongInstances, { type: 'Pong', value: 0, next: pingPong(2) })
    })
    test(`Parcel, which recurs through an @instance: ${mode}`, () => {
      checkLaws(modes[mode].ParcelInstances, parcel3)
      checkLaws(modes[mode].ParcelInstances, parcel(0))
    })
  }

  test('a Record with a key named __proto__ keeps it, in both modes', () => {
    for (const mode of both) {
      const mapped = modes[mode].ChainInstances.Covariant.map(chain3, a => a + 1)
      assert.deepStrictEqual(Object.keys(mapped.named), ['b', '__proto__', 'a'])
      assert.strictEqual(Object.getPrototypeOf(mapped.named), Object.prototype)
    }
  })
})

// The recursion schemes ----------------------------------------------------------------------------------------------

const schemeTraces: Record<string, (derived: Derived) => { results: Array<unknown> }> = {
  'List, empty': derived => schemes(numbers(derived.ListInstances), derived.ListFInstances, list(0)),
  List: derived => schemes(numbers(derived.ListInstances), derived.ListFInstances, list(4)),
  'Expr, with array fields': derived => schemes(numbers(derived.ExprInstances), derived.ExprFInstances, expr),
  'Even, whose base functor has a copy of Odd': derived => schemes(numbers(derived.EvenInstances), derived.EvenFInstances, evenOdd(3)),
  'Term, whose base functor has a copy of Stmt': derived =>
    schemes(derived.TermInstances, derived.TermFInstances, {
      type: 'Do',
      body: [
        { type: 'Let', name: 'y', value: term(2) },
        { type: 'If', test: term(0), then: [{ type: 'Let', name: 'z', value: term(1) }, { type: 'If', test: term(0), then: [] }] }
      ],
      result: term(1)
    }),
  'Json, with arrays and a Record told apart at runtime': derived =>
    schemes(derived.JsonInstances, derived.JsonFInstances, { b: [1, { c: null, a: ['x', json(2)] }], __proto__: json(1), a: true }),
  'Chain, with a generic type, a Record and an Option': derived => schemes(numbers(derived.ChainInstances), derived.ChainFInstances, chain3),
  'Tree, with the List of another file': derived =>
    schemes(numbers(derived.TreeInstances), derived.TreeFInstances, { label: 0, children: listOf([tree(2), bush(3), tree(0)]) }),
  'RoseTree': derived =>
    schemes(numbers(derived.RoseTreeInstances), derived.RoseTreeFInstances, { rootLabel: 1, subForest: [{ rootLabel: 2, subForest: [] }, { rootLabel: 3, subForest: [{ rootLabel: 4, subForest: [] }] }] }),
  Peano: derived => schemes(derived.PeanoInstances, derived.PeanoFInstances, { type: 'S', succ: { type: 'S', succ: { type: 'Z' } } })
}

describe('the recursion schemes make the same calls in the same order in both modes, with the same results', () => {
  for (const [name, run] of Object.entries(schemeTraces)) {
    test(name, () => {
      const expected = run(modes.recursive)
      // The last two results are the sample again, unfolded by ana and by anaM.
      assert.deepStrictEqual(expected.results[5], expected.results[4])
      assert.deepStrictEqual(run(modes.trampoline), expected)
    })
  }

  test('only the base functors of trampoline mode carry the continuation-passing functions', () => {
    const members = ({ ListFInstances, ListInstances }: Derived): Array<Array<string>> =>
      [ListFInstances.Covariant, ListFInstances.Foldable, ListFInstances.Traversable, ListInstances.Covariant].map(Object.keys)
    assert.deepStrictEqual(members(modes.recursive), [['map'], ['reduce'], ['traverse'], ['map']])
    assert.deepStrictEqual(members(modes.trampoline), [['map', 'mapKK'], ['reduce'], ['traverse', 'traverseKK'], ['map']])
    for (const mode of both) {
      assert.deepStrictEqual(Object.keys(modes[mode].ListInstances.Recursive()), ['F', 'project'])
      assert.deepStrictEqual(Object.keys(modes[mode].ListInstances.Corecursive()), ['F', 'embed'])
    }
  })
})

// Depth --------------------------------------------------------------------------------------------------------------

// One structure, to notice at once when trampoline mode stops being stack-safe. deep.slow.ts has one for every way a
// type gets back to itself, on larger structures.
describe('a List of 100,000', () => {
  const n = 100_000
  const total = (n * (n - 1)) / 2
  const add = (b: number, a: number): number => b + a
  const sum = (derived: Derived): ((xs: List<number>) => number) =>
    cata(derived.ListInstances.Recursive<number>())<number>(layer => (layer.type === 'Nil' ? 0 : layer.head + layer.tail))

  test('trampoline: map, reduce, traverse and cata', () => {
    const { Covariant, Foldable, Traversable } = modes.trampoline.ListInstances
    assert.strictEqual(Foldable.reduce(Covariant.map(list(n), a => a + 1), 0, add), total + n)
    const some = Traversable.traverse(OptionApplicative)(list(n), a => Option.some(a))
    assert.ok(Option.isSome(some))
    assertSame(some.value, list(n))
    assert.strictEqual(sum(modes.trampoline)(list(n)), total)
  })

  test('recursive: each of them overflows the call stack', () => {
    const { Covariant, Foldable, Traversable } = modes.recursive.ListInstances
    assert.throws(() => Covariant.map(list(n), a => a + 1), RangeError)
    assert.throws(() => Foldable.reduce(list(n), 0, add), RangeError)
    assert.throws(() => Traversable.traverse(OptionApplicative)(list(n), a => Option.some(a)), RangeError)
    assert.throws(() => sum(modes.recursive)(list(n)), RangeError)
  })
})
