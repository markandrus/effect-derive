// What the two --recursion modes must have in common, what only trampoline mode can do, and what it cannot.

import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import type { Kind, TypeLambda } from 'effect/HKT'
import * as Option from 'effect/Option'

import { Box } from '../../example/Box.ts'
import type { Even, Odd } from '../../example/EvenOdd.ts'
import type { Expr } from '../../example/Expr.ts'
import type { Tree } from '../../example/Forest.ts'
import type { Json, Nested } from '../../example/Json.ts'
import type { Knot } from '../../example/Knot.ts'
import type { List } from '../../example/List.ts'
import type { NonEmptyList } from '../../example/NonEmptyList.ts'
import type { Parcel } from '../../example/Parcel.ts'
import type { Ping } from '../../example/Ping.ts'
import type { Pong } from '../../example/Pong.ts'
import type { Sparse } from '../../example/Sparse.ts'
import type { TermF, TermF_Stmt } from '../../example/Stmt.derived.ts'
import type { Term } from '../../example/Stmt.ts'
import type { LazyList } from '../../example/Stream.ts'
import type { Chain } from '../../example/Wrapped.ts'
import type { Cofree } from '../../src/data/Cofree.ts'
import { IdentityApplicative, IdentityMonad, type IdentityTypeLambda } from '../../src/instances/Identity.ts'
import { OptionApplicative, OptionMonad } from '../../src/instances/Option.ts'
import type { Applicative } from '../../src/typeclass/Applicative.ts'
import { type Corecursive, ana, anaM } from '../../src/typeclass/Corecursive.ts'
import { make as makeCovariant } from '../../src/typeclass/Covariant.ts'
import type { Foldable } from '../../src/typeclass/Foldable.ts'
import { type Monad, make as makeMonad } from '../../src/typeclass/Monad.ts'
import { type Recursive, cata, cataM, histo, para } from '../../src/typeclass/Recursive.ts'
import type { Traversable } from '../../src/typeclass/Traversable.ts'
import { type Instances, checkLaws } from '../laws.ts'
import { type Derived, modes } from './derived.ts'

const both = ['recursive', 'trampoline'] as const

// Inputs, built in loops. The holes are numbered in the order that reduce visits them. -------------------------------

function list(n: number): List<number> {
  let acc: List<number> = { type: 'Nil' }
  for (let i = n - 1; i >= 0; i--) acc = { type: 'Cons', head: i, tail: acc }
  return acc
}

function lazyList(n: number): LazyList<number> {
  const from = (i: number): LazyList<number> =>
    i === n ? { type: 'Nil' } : { type: 'Cons', head: i, tail: () => from(i + 1) }
  return from(0)
}

/** A chain of `depth` nodes of one kind above a leaf: single-child nodes, or each next node inside an array. */
function chain(kind: 'Neg' | 'Add' | 'Let', depth: number): Expr<number> {
  const perLevel = kind === 'Neg' ? 1 : 2
  let acc: Expr<number> = { type: 'Var', ann: depth * perLevel, name: 'x' }
  for (let level = depth - 1; level >= 0; level--) {
    const ann = level * perLevel
    const leaf: Expr<number> = { type: 'Lit', ann: ann + 1, value: level }
    if (kind === 'Neg') acc = { type: 'Neg', ann, arg: acc }
    else if (kind === 'Add') acc = { type: 'Add', ann, args: [leaf, acc] }
    else acc = { type: 'Let', ann, name: 'x', value: leaf, body: acc }
  }
  return acc
}

function evenOdd(pairs: number): Even<number> {
  let acc: Even<number> = { type: 'Zero' }
  for (let i = pairs - 1; i >= 0; i--) {
    const odd: Odd<number> = { type: 'SuccOdd', head: 2 * i + 1, tail: acc }
    acc = { type: 'SuccEven', head: 2 * i, tail: odd }
  }
  return acc
}

/** One layer of a Term: a block whose only statement is `depth` nested ifs. The recursion is all in TermF_Stmt. */
function ifs(depth: number): TermF<number> {
  let acc: TermF_Stmt<number> = { type: 'Let', name: 'x', value: depth }
  for (let level = depth - 1; level >= 0; level--) acc = { type: 'If', test: level, then: [acc] }
  return { type: 'Do', body: [acc], result: depth + 1 }
}

function nonEmptyList(n: number): NonEmptyList<number> {
  let acc: NonEmptyList<number> = { type: 'NonEmptyList', head: n - 1, tail: Option.none() }
  for (let i = n - 2; i >= 0; i--) acc = { type: 'NonEmptyList', head: i, tail: Option.some(acc) }
  return acc
}

/** The end of a Chain: nothing in any of its three recursive positions. */
const link = (value: number): Chain<number> => ({ value, next: { type: 'Empty' }, named: {}, other: Option.none() })

/** `depth` links above an end, each holding the next one in the same position. */
function chained(position: 'a generic type' | 'a Record' | 'an Option', depth: number): Chain<number> {
  let acc = link(depth)
  for (let level = depth - 1; level >= 0; level--) {
    if (position === 'a generic type') acc = { ...link(level), next: { type: 'Full', item: acc, note: 'next' } }
    else if (position === 'a Record') acc = { ...link(level), named: { child: acc } }
    else acc = { ...link(level), other: Option.some(acc) }
  }
  return acc
}

/** A Chain with something in all three positions, and a key that only a careful Record instance keeps. */
const chain3: Chain<number> = {
  value: 0,
  next: { type: 'Full', item: { ...link(1), other: Option.some(link(2)) }, note: 'first' },
  named: Object.fromEntries([
    ['b', link(3)],
    ['__proto__', { ...link(4), next: { type: 'Full', item: link(5), note: 'inner' } }],
    ['a', link(6)]
  ]),
  other: Option.some({ ...link(7), named: { only: link(8) } })
}

/** The end of a Parcel: nothing in any of its three recursive positions. */
const parcel = (label: number): Parcel<number> => ({ label, inside: null, padded: null, next: null })

/** `depth` parcels above an end, each holding the next one in the same position. Box is a class with an `@instance`. */
function parcels(position: 'a Box' | 'a generic type that holds a Box' | 'the type itself', depth: number): Parcel<number> {
  let acc = parcel(depth)
  for (let level = depth - 1; level >= 0; level--) {
    if (position === 'a Box') acc = { ...parcel(level), inside: new Box(acc) }
    else if (position === 'a generic type that holds a Box') acc = { ...parcel(level), padded: { layers: level, content: new Box(acc) } }
    else acc = { ...parcel(level), next: acc }
  }
  return acc
}

/** A Parcel with something in all three positions, and more inside each of those. */
const parcel3: Parcel<number> = {
  label: 0,
  inside: new Box({ ...parcel(1), inside: new Box(parcel(2)), next: parcel(3) }),
  padded: { layers: 2, content: new Box({ ...parcel(4), padded: { layers: 1, content: new Box(parcel(5)) }, next: parcel(6) }) },
  next: { ...parcel(7), inside: new Box(parcel(8)), padded: { layers: 1, content: new Box(parcel(9)) } }
}

function listOf<A>(items: ReadonlyArray<A>): List<A> {
  let acc: List<A> = { type: 'Nil' }
  for (let i = items.length - 1; i >= 0; i--) acc = { type: 'Cons', head: items[i], tail: acc }
  return acc
}

/** `depth` trees inside each other, each one the only child of the one above. */
function tree(depth: number): Tree<number> {
  let acc: Tree<number> = { label: depth, children: { type: 'Nil' } }
  for (let level = depth - 1; level >= 0; level--) acc = { label: level, children: listOf([acc]) }
  return acc
}

/** One tree with `width` leaves for children. */
function bush(width: number): Tree<number> {
  const leaves = Array.from({ length: width }, (_, i): Tree<number> => ({ label: i + 1, children: { type: 'Nil' } }))
  return { label: 0, children: listOf(leaves) }
}

/** `pairs` of a Ping and the Pong after it. */
function pingPong(pairs: number): Ping<number> {
  let acc: Ping<number> | null = null
  for (let i = pairs - 1; i >= 0; i--) {
    const pong: Pong<number> = { type: 'Pong', value: 2 * i + 1, next: acc }
    acc = { type: 'Ping', value: 2 * i, next: pong }
  }
  return acc!
}

/** `depth` objects inside each other. */
function json(depth: number): Json {
  let acc: Json = [1, 'leaf', null]
  for (let level = 0; level < depth; level++) acc = { child: acc }
  return acc
}

/** `depth` additions, each with a number on the left. */
function term(depth: number): Term {
  let acc: Term = { type: 'Var', name: 'x' }
  for (let level = 0; level < depth; level++) acc = { type: 'Add', left: { type: 'Num', value: level }, right: acc }
  return acc
}

/** `depth` levels, each with `gaps` nulls on either side of its one child. */
function sparse(depth: number, gaps: number): Sparse<number> {
  let acc: Sparse<number> = { value: depth, children: [] }
  const nulls: Array<null> = new Array(gaps).fill(null)
  for (let level = depth - 1; level >= 0; level--) acc = { value: level, children: [...nulls, acc, ...nulls] }
  return acc
}

function nested(depth: number): Nested<number> {
  let acc: Nested<number> = { leaf: depth }
  for (let level = depth - 1; level >= 0; level--) acc = [{ leaf: level }, acc, null]
  return acc
}

/** A Knot with nothing in its recursive positions, and 6 holes. */
function end(): Knot<number> {
  return {
    value: 0,
    nullable: null,
    tuple: [null, 0],
    nested: { deep: { deeper: null } },
    inline: { kind: 'leaf', value: 0 },
    structural: 'text',
    matrix: [],
    lazy: () => null,
    intersection: { tie: 0, back: null, extra: 0 },
    last: 0
  }
}

/** Each recursive position of a Knot: how to put a child there, and how many holes the level then has itself. */
const positions: Record<string, [put: (child: Knot<number>) => Knot<number>, holes: number]> = {
  'a nullable field': [child => ({ ...end(), nullable: child }), 6],
  'an optional field': [child => ({ ...end(), optional: child }), 6],
  'a tuple element': [child => ({ ...end(), tuple: [child, 0] }), 6],
  'the rest of a tuple': [child => ({ ...end(), tuple: [null, 0, child] }), 6],
  'a nested object': [child => ({ ...end(), nested: { deep: { deeper: child } } }), 6],
  'the first field of a union member': [
    child => ({ ...end(), inline: { kind: 'node', left: child, value: 0, right: end() } }),
    12
  ],
  'the last field of a union member': [
    child => ({ ...end(), inline: { kind: 'node', left: end(), value: 0, right: child } }),
    12
  ],
  'an array in a union without a tag': [child => ({ ...end(), structural: [child] }), 6],
  'an object in a union without a tag': [child => ({ ...end(), structural: { boxed: 0, inner: child } }), 7],
  'an array of arrays': [child => ({ ...end(), matrix: [[], [child]] }), 6],
  'a function without parameters': [child => ({ ...end(), lazy: () => child }), 6],
  'a type that is spread into an intersection': [
    child => ({ ...end(), intersection: { tie: 0, back: child, extra: 0 } }),
    6
  ]
}

/** A Knot with a smaller one in every recursive position at once, and distinct numbers in its holes. */
function knot(levels: number, counter = { next: 0 }): Knot<number> {
  const hole = (): number => counter.next++
  const child = (): Knot<number> => knot(levels - 1, counter)
  if (levels === 0) return { ...end(), value: hole(), last: hole() }
  const lazy = child()
  return {
    value: hole(),
    nullable: child(),
    optional: child(),
    tuple: [child(), hole(), child(), child()],
    nested: { deep: { deeper: child() } },
    inline: { kind: 'node', left: child(), value: hole(), right: child() },
    structural: levels % 2 === 0 ? [child(), child()] : { boxed: hole(), inner: child() },
    matrix: [[child()], [], [child(), child()]],
    lazy: () => lazy,
    intersection: { tie: hole(), back: child(), extra: hole() },
    last: hole()
  }
}

/** A copy in which every function is replaced by what it returns, so that structures with functions compare. */
function called(value: unknown): unknown {
  if (typeof value === 'function') return { returns: called(value()) }
  if (Array.isArray(value)) return value.map(called)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, called(inner)]))
}

/** Structural equality of plain objects, arrays and primitives. `assert.deepStrictEqual` recurses, so it overflows. */
function assertSame(actual: unknown, expected: unknown): void {
  const todo: Array<[unknown, unknown]> = [[actual, expected]]
  let compared = 0
  while (todo.length > 0) {
    const [x, y] = todo.pop()!
    compared++
    if (Object.is(x, y)) continue
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) {
      assert.fail(`values differ after ${compared} comparisons: ${String(x)} and ${String(y)}`)
    }
    assert.strictEqual(Array.isArray(x), Array.isArray(y), 'an array and an object')
    const keys = Object.keys(x)
    assert.deepStrictEqual(keys, Object.keys(y))
    for (const key of keys) todo.push([(x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key]])
  }
}

// The same calls in the same order -----------------------------------------------------------------------------------

/** The identity applicative, writing down every call. */
function logging(log: Array<unknown>): Applicative<IdentityTypeLambda> {
  return {
    ...makeCovariant<IdentityTypeLambda>((self, f) => {
      log.push('map')
      return f(self)
    }),
    of: a => {
      log.push('of')
      return a
    },
    product: (self, that) => {
      log.push('product')
      return [self, that]
    }
  }
}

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

/** Walk a lazy list to its end, which is when the mapped tails call `f`. */
function forced<A>(lazy: LazyList<A> | undefined): Array<A> {
  const as: Array<A> = []
  for (let cur = lazy; cur?.type === 'Cons'; cur = cur.tail()) as.push(cur.head)
  return as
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

/** The identity monad, writing down every call. */
function loggingMonad(log: Array<unknown>): Monad<IdentityTypeLambda> {
  return makeMonad<IdentityTypeLambda>(logging(log), (self, f) => {
    log.push('flatMap')
    return f(self)
  })
}

/**
 * The results of every scheme on a sample, and each layer that an algebra or coalgebra was handed, in order. The
 * algebras count the nodes; the coalgebra takes the sample apart again, so `ana` gives a copy of it.
 */
function schemes<T, F extends TypeLambda, R, O, E>(
  instances: { Recursive: Recursive<T, F, R, O, E>; Corecursive: Corecursive<T, F, R, O, E> },
  { Foldable, Traversable }: { Foldable?: Foldable<F>; Traversable?: Traversable<F> },
  sample: T
): { results: Array<unknown>; log: Array<unknown> } {
  assert.ok(Foldable != null && Traversable != null)
  const log: Array<unknown> = []
  const seen = <L>(scheme: string, layer: L): L => {
    log.push(`${scheme} ${JSON.stringify(layer)}`)
    return layer
  }
  const count = (layer: Kind<F, R, O, E, number>): number => Foldable.reduce(layer, 1, (n, m) => n + m)
  const results: Array<unknown> = [
    cata(instances.Recursive)<number>(layer => count(seen('cata', layer)))(sample),
    para(instances.Recursive)<number>(layer => Foldable.reduce(seen('para', layer), 1, (n, [, m]) => n + m))(sample),
    histo(instances.Recursive)<number>(layer =>
      Foldable.reduce(seen('histo', layer), 1, (n, earlier: Cofree<F, R, O, E, number>) => n + earlier[0])
    )(sample),
    cataM(
      instances.Recursive,
      Traversable,
      loggingMonad(log)
    )<number, never, never, never>(layer => count(seen('cataM', layer)))(sample),
    ana(instances.Corecursive)<T>(t => seen('ana', instances.Recursive.project(t)))(sample),
    anaM(
      instances.Corecursive,
      Traversable,
      loggingMonad(log)
    )<T, never, never, never>(t => seen('anaM', instances.Recursive.project(t)))(sample)
  ]
  return { results, log }
}

/** The Recursive and Corecursive instances of a type with a parameter, at number. */
const numbers = <R, C>(instances: { Recursive: <A>() => R; Corecursive: <A>() => C }) => ({
  Recursive: instances.Recursive<number>(),
  Corecursive: instances.Corecursive<number>()
})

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

  test('only the instances of trampoline mode carry the continuation-passing functions', () => {
    assert.deepStrictEqual(Object.keys(modes.recursive.ListInstances.Recursive()), ['F', 'project'])
    assert.deepStrictEqual(Object.keys(modes.trampoline.ListInstances.Recursive()), ['F', 'project', 'mapKK', 'traverseKK'])
    assert.deepStrictEqual(Object.keys(modes.trampoline.ListInstances.Corecursive()), ['F', 'embed', 'mapKK'])
  })
})

// Deep structures ----------------------------------------------------------------------------------------------------

type Boxed = { was: number }
const box = (was: number): Boxed => ({ was })
const unbox = (boxed: Boxed): number => boxed.was

/**
 * `map`, `reduce` and `traverse` on a structure whose holes are numbered from 0 in the order they are visited.
 * Nothing here recurses, so whatever overflows is the derived code.
 */
function checkDeep<F extends TypeLambda>(
  { Covariant, Foldable, Traversable }: Required<Instances<F>>,
  sample: Kind<F, never, never, never, number>,
  holes: number
): void {
  const boxed = Covariant.map(sample, box)
  assertSame(Covariant.map(boxed, unbox), sample)

  const inOrder = (next: number, a: number): number => {
    if (a !== next) assert.fail(`hole ${a} was visited when ${next} was due`)
    return next + 1
  }
  assert.strictEqual(Foldable.reduce(sample, 0, inOrder), holes)
  assert.strictEqual(Foldable.reduce(boxed, 0, (next, a) => inOrder(next, a.was)), holes)

  assertSame(Traversable.traverse(IdentityApplicative)(sample, box), boxed)
  const some = Traversable.traverse(OptionApplicative)(sample, a => Option.some(box(a)))
  assert.ok(Option.isSome(some))
  assertSame(some.value, boxed)
  const middle = Math.floor(holes / 2)
  const none = Traversable.traverse(OptionApplicative)(sample, a => (a === middle ? Option.none() : Option.some(a)))
  assert.ok(Option.isNone(none))
}

/** A deep structure, as a function from a mode's exports to the check of it. */
const deep: Record<string, (derived: Derived) => void> = {
  'List of 1,000,000': derived => checkDeep(derived.ListInstances, list(1_000_000), 1_000_000),
  'Expr, 200,000 deep through single-child nodes': derived =>
    checkDeep(derived.ExprInstances, chain('Neg', 200_000), 200_001),
  'Expr, 200,000 deep through its array field': derived =>
    checkDeep(derived.ExprInstances, chain('Add', 200_000), 400_001),
  'Expr, 200,000 deep through the second of two recursive fields': derived =>
    checkDeep(derived.ExprInstances, chain('Let', 200_000), 400_001),
  'Even and Odd, 400,000 deep through each other': derived =>
    checkDeep(derived.EvenInstances, evenOdd(200_000), 400_000),
  'TermF, 200,000 deep through its copy of Stmt': derived =>
    checkDeep(derived.TermFInstances, ifs(200_000), 200_002),
  'Nested, 200,000 arrays deep': derived => checkDeep(derived.NestedInstances, nested(200_000), 200_001),
  'Sparse, 200,000 deep': derived => checkDeep(derived.SparseInstances, sparse(200_000, 1), 200_001),
  'NonEmptyList of 200,000, which recurs through Option': derived =>
    checkDeep(derived.NonEmptyListInstances, nonEmptyList(200_000), 200_000),
  'Chain, 200,000 deep through an Option': derived =>
    checkDeep(derived.ChainInstances, chained('an Option', 200_000), 200_001),
  'Chain, 200,000 deep through the values of a Record': derived =>
    checkDeep(derived.ChainInstances, chained('a Record', 200_000), 200_001),
  'Chain, 200,000 deep through a generic type of its file': derived =>
    checkDeep(derived.ChainInstances, chained('a generic type', 200_000), 200_001),
  'Tree, 200,000 deep through the List of another file': derived =>
    checkDeep(derived.TreeInstances, tree(200_000), 200_001),
  'Tree, with a List of 1,000,000 children from another file': derived =>
    checkDeep(derived.TreeInstances, bush(1_000_000), 1_000_001),
  'Ping and Pong, 400,000 deep through each other across two files': derived =>
    checkDeep(derived.PingInstances, pingPong(200_000), 400_000)
}

describe('deep structures', () => {
  for (const [name, check] of Object.entries(deep)) {
    test(`${name}: trampoline`, () => check(modes.trampoline))
    test(`${name}: recursive overflows the call stack`, () => {
      assert.throws(() => check(modes.recursive), RangeError)
    })
  }

  for (const [position, [put, holes]] of Object.entries(positions)) {
    const depth = 20_000
    const build = (): Knot<number> => {
      let acc = end()
      for (let level = 0; level < depth; level++) acc = put(acc)
      return acc
    }
    const count = (n: number): number => n + 1

    test(`Knot, 20,000 deep through ${position}: trampoline`, () => {
      const { Covariant, Foldable, Traversable } = modes.trampoline.KnotInstances
      const sample = build()
      const expected = depth * holes + 6
      assert.strictEqual(Foldable.reduce(sample, 0, count), expected)
      // reduce calls the functions that map left alone, each of which then maps one level.
      assert.strictEqual(Foldable.reduce(Covariant.map(sample, box), 0, count), expected)
      assert.strictEqual(Foldable.reduce(Traversable.traverse(IdentityApplicative)(sample, box), 0, count), expected)
      const some = Traversable.traverse(OptionApplicative)(sample, a => Option.some(box(a)))
      assert.ok(Option.isSome(some))
      assert.strictEqual(Foldable.reduce(some.value, 0, count), expected)
    })
    test(`Knot, 20,000 deep through ${position}: recursive overflows the call stack`, () => {
      assert.throws(() => modes.recursive.KnotInstances.Foldable.reduce(build(), 0, count), RangeError)
    })
  }

  test('LazyList of 1,000,000, whose tails reduce and traverse call inside the run: trampoline', () => {
    const { Covariant, Foldable, Traversable } = modes.trampoline.LazyListInstances
    const n = 1_000_000
    assert.strictEqual(
      Foldable.reduce(lazyList(n), 0, (sum, a) => sum + a),
      (n * (n - 1)) / 2
    )
    const traversed = Traversable.traverse(IdentityApplicative)(lazyList(n), box)
    assert.strictEqual(forced(traversed).length, n)
    // map calls no tail. Each tail of the result is a run of its own when it is called, one level deep.
    const mapped = Covariant.map(lazyList(n), box)
    assert.deepStrictEqual(forced(mapped).at(-1), box(n - 1))
  })

  test('LazyList of 1,000,000: recursive overflows the call stack', () => {
    const { Foldable, Traversable } = modes.recursive.LazyListInstances
    assert.throws(() => Foldable.reduce(lazyList(1_000_000), 0, (sum, a) => sum + a), RangeError)
    assert.throws(() => Traversable.traverse(IdentityApplicative)(lazyList(1_000_000), box), RangeError)
  })

  for (const mode of both) {
    // Not deep, so the recursive mode manages too. An element that is passed over must not cost a level of nesting.
    test(`Sparse, one array of 1,000,000 gaps around a child: ${mode}`, () => {
      checkDeep(modes[mode].SparseInstances, sparse(1, 500_000), 2)
    })
  }
})

// How much of the call stack is in use ------------------------------------------------------------------------------

/** How many calls deep the caller is. */
function depthNow(): number {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = Number.POSITIVE_INFINITY
  const depth = new Error().stack!.split('\n').length
  Error.stackTraceLimit = limit
  return depth
}

/**
 * The deepest that `f` and the applicative are called from in `map`, `reduce` and `traverse` of a sample, counted
 * from here. The applicative is called by the code that puts results together, after the last `f`.
 */
function deepestCall<F extends TypeLambda>(
  { Covariant, Foldable, Traversable }: Required<Instances<F>>,
  sample: Kind<F, never, never, never, number>
): number {
  const base = depthNow()
  let deepest = 0
  const measure = (): void => {
    deepest = Math.max(deepest, depthNow() - base)
  }
  const measuring: Applicative<IdentityTypeLambda> = {
    ...makeCovariant<IdentityTypeLambda>((self, f) => {
      measure()
      return f(self)
    }),
    of: a => {
      measure()
      return a
    },
    product: (self, that) => {
      measure()
      return [self, that]
    }
  }
  const f = (a: number): number => {
    measure()
    return a
  }
  Foldable.reduce(Covariant.map(sample, f), 0, (b, a) => b + f(a))
  Traversable.traverse(measuring)(sample, f)
  return deepest
}

/** Structures `n` deep or long, one for every way that a derived function gets back to itself. */
const measured: Record<string, (derived: Derived, n: number) => number> = {
  List: (d, n) => deepestCall(d.ListInstances, list(n)),
  'Expr, through single-child nodes': (d, n) => deepestCall(d.ExprInstances, chain('Neg', n)),
  'Expr, through its array field': (d, n) => deepestCall(d.ExprInstances, chain('Add', n)),
  'Expr, through the second of two recursive fields': (d, n) => deepestCall(d.ExprInstances, chain('Let', n)),
  'Even and Odd': (d, n) => deepestCall(d.EvenInstances, evenOdd(n)),
  'TermF, through its copy of Stmt': (d, n) => deepestCall(d.TermFInstances, ifs(n)),
  Nested: (d, n) => deepestCall(d.NestedInstances, nested(n)),
  Sparse: (d, n) => deepestCall(d.SparseInstances, sparse(n, 1)),
  'Sparse, one long array of gaps': (d, n) => deepestCall(d.SparseInstances, sparse(1, n)),
  'NonEmptyList, through Option': (d, n) => deepestCall(d.NonEmptyListInstances, nonEmptyList(n)),
  'Chain, through an Option': (d, n) => deepestCall(d.ChainInstances, chained('an Option', n)),
  'Chain, through a Record': (d, n) => deepestCall(d.ChainInstances, chained('a Record', n)),
  'Chain, through a generic type': (d, n) => deepestCall(d.ChainInstances, chained('a generic type', n)),
  'Tree, through the List of another file': (d, n) => deepestCall(d.TreeInstances, tree(n)),
  'Tree, a long List of children': (d, n) => deepestCall(d.TreeInstances, bush(n)),
  'Ping and Pong, across two files': (d, n) => deepestCall(d.PingInstances, pingPong(n)),
  'LazyList, whose tails reduce and traverse call': (d, n) => deepestCall(d.LazyListInstances, lazyList(n)),
  ...Object.fromEntries(
    Object.entries(positions).map(([position, [put]]) => [
      `Knot, through ${position}`,
      (d: Derived, n: number): number => {
        let acc = end()
        for (let level = 0; level < n; level++) acc = put(acc)
        return deepestCall(d.KnotInstances, acc)
      }
    ])
  )
}

/** The same for the schemes: the deepest that an algebra or coalgebra is called from. */
function deepestStep<T, F extends TypeLambda, R, O, E>(
  instances: { Recursive: Recursive<T, F, R, O, E>; Corecursive: Corecursive<T, F, R, O, E> },
  { Foldable, Traversable }: { Foldable?: Foldable<F>; Traversable?: Traversable<F> },
  sample: T
): number {
  assert.ok(Foldable != null && Traversable != null)
  const base = depthNow()
  let deepest = 0
  const measure = <L>(layer: L): L => {
    deepest = Math.max(deepest, depthNow() - base)
    return layer
  }
  const count = (layer: Kind<F, R, O, E, number>): number => Foldable.reduce(layer, 1, (n, m) => n + m)
  cata(instances.Recursive)<number>(layer => count(measure(layer)))(sample)
  para(instances.Recursive)<number>(layer => Foldable.reduce(measure(layer), 1, (n, [, m]) => n + m))(sample)
  histo(instances.Recursive)<number>(layer =>
    Foldable.reduce(measure(layer), 1, (n, earlier: Cofree<F, R, O, E, number>) => n + earlier[0])
  )(sample)
  cataM(instances.Recursive, Traversable, IdentityMonad)<number, never, never, never>(layer => count(measure(layer)))(sample)
  ana(instances.Corecursive)<T>(t => measure(instances.Recursive.project(t)))(sample)
  return deepest
}

const measuredSchemes: Record<string, (derived: Derived, n: number) => number> = {
  List: (d, n) => deepestStep(numbers(d.ListInstances), d.ListFInstances, list(n)),
  'Expr, through its array field': (d, n) => deepestStep(numbers(d.ExprInstances), d.ExprFInstances, chain('Add', n)),
  'Even, through the copy of Odd': (d, n) => deepestStep(numbers(d.EvenInstances), d.EvenFInstances, evenOdd(n)),
  Term: (d, n) => deepestStep(d.TermInstances, d.TermFInstances, term(n)),
  'Json, through a Record': (d, n) => deepestStep(d.JsonInstances, d.JsonFInstances, json(n)),
  'Chain, through an Option': (d, n) =>
    deepestStep(numbers(d.ChainInstances), d.ChainFInstances, chained('an Option', n)),
  'Chain, through a Record': (d, n) => deepestStep(numbers(d.ChainInstances), d.ChainFInstances, chained('a Record', n)),
  'Chain, through a generic type': (d, n) =>
    deepestStep(numbers(d.ChainInstances), d.ChainFInstances, chained('a generic type', n)),
  'Tree, through the List of another file': (d, n) => deepestStep(numbers(d.TreeInstances), d.TreeFInstances, tree(n)),
  'Tree, a long List of children': (d, n) => deepestStep(numbers(d.TreeInstances), d.TreeFInstances, bush(n))
}

describe('the call stack is no deeper for a deeper structure in trampoline mode', () => {
  // Deep enough that one call more for each level would show, and small enough to measure at every call.
  const [small, large] = [20, 200]

  for (const [name, measure] of Object.entries(measured)) {
    test(`map, reduce and traverse: ${name}`, () => {
      const deepest = measure(modes.trampoline, large)
      assert.ok(deepest < 40, `f or the applicative was called ${deepest} calls deep`)
      assert.strictEqual(deepest, measure(modes.trampoline, small))
    })
  }
  for (const [name, measure] of Object.entries(measuredSchemes)) {
    test(`cata, para, histo, cataM in Identity and ana: ${name}`, () => {
      const deepest = measure(modes.trampoline, large)
      assert.ok(deepest < 40, `an algebra or coalgebra was called ${deepest} calls deep`)
      assert.strictEqual(deepest, measure(modes.trampoline, small))
    })
  }

  test('and it is in recursive mode, which shows that this measures it', () => {
    for (const name of ['List', 'Chain, through a Record', 'Tree, a long List of children']) {
      assert.ok(measured[name](modes.recursive, large) >= large, name)
      assert.ok(measuredSchemes[name](modes.recursive, large) >= large, name)
    }
  })
})

// Recursion schemes on deep structures --------------------------------------------------------------------------------

/** Walk a List to its end without recursion. */
function lengthOf(list: List<unknown>): number {
  let n = 0
  for (let cur = list; cur.type === 'Cons'; cur = cur.tail) n++
  return n
}

const million = 1_000_000
const countdown = (n: number): { type: 'Nil' } | { type: 'Cons'; head: number; tail: number } =>
  n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 }

/** A scheme on a deep structure, as a function from a mode's exports to the check of its result. */
const deepSchemes: Record<string, (derived: Derived) => void> = {
  'cata, a List of 1,000,000': ({ ListInstances }) => {
    const sum = cata(ListInstances.Recursive<number>())<number>(layer => (layer.type === 'Nil' ? 0 : layer.head + layer.tail))
    assert.strictEqual(sum(list(million)), (million * (million - 1)) / 2)
  },
  'para, a List of 1,000,000': ({ ListInstances }) => {
    // The length, and at every step a look at the list that is left.
    const length = para(ListInstances.Recursive<number>())<number>(layer => {
      if (layer.type === 'Nil') return 0
      const [rest, n] = layer.tail
      assert.strictEqual(rest.type === 'Cons' ? rest.head : million, layer.head + 1)
      return n + 1
    })
    assert.strictEqual(length(list(million)), million)
  },
  'histo, a List of 1,000,000': ({ ListInstances }) => {
    // Each step adds the result of two steps before, which is in the history.
    const everyOther = histo(ListInstances.Recursive<number>())<number>(layer => {
      if (layer.type === 'Nil') return 0
      const [, before] = layer.tail
      return 1 + (before.type === 'Cons' ? before.tail[0] : 0)
    })
    assert.strictEqual(everyOther(list(million)), million / 2)
  },
  'ana, a List of 1,000,000': ({ ListInstances }) => {
    const unfolded = ana(ListInstances.Corecursive<number>())(countdown)(million)
    assert.strictEqual(lengthOf(unfolded), million)
    assert.strictEqual(unfolded.type === 'Cons' ? unfolded.head : 0, million)
  },
  'cataM in Identity, a List of 1,000,000': ({ ListInstances, ListFInstances }) => {
    const length = cataM(
      ListInstances.Recursive<number>(),
      ListFInstances.Traversable,
      IdentityMonad
    )<number, never, never, never>(layer => (layer.type === 'Nil' ? 0 : layer.tail + 1))
    assert.strictEqual(length(list(million)), million)
  },
  'cataM in Option, a List of 1,000,000': ({ ListInstances, ListFInstances }) => {
    const sumBelow = (limit: number) =>
      cataM(
        ListInstances.Recursive<number>(),
        ListFInstances.Traversable,
        OptionMonad
      )<number, never, never, never>(layer =>
        layer.type === 'Nil' ? Option.some(0) : layer.head < limit ? Option.some(layer.head + layer.tail) : Option.none()
      )
    assert.deepStrictEqual(sumBelow(million)(list(million)), Option.some((million * (million - 1)) / 2))
    assert.deepStrictEqual(sumBelow(million / 2)(list(million)), Option.none())
  },
  'cata, an Expr 200,000 deep through its array field': ({ ExprInstances, ExprFInstances }) => {
    const size = cata(ExprInstances.Recursive<number>())<number>(layer =>
      ExprFInstances.Foldable.reduce(layer, 1, (n, m) => n + m)
    )
    assert.strictEqual(size(chain('Add', 200_000)), 400_001)
  },
  'cata and ana, Even and Odd 400,000 deep, through the copy of Odd in the base functor': ({ EvenInstances }) => {
    const length = cata(EvenInstances.Recursive<number>())<number>(layer => (layer.type === 'Zero' ? 0 : layer.tail.tail + 2))
    assert.strictEqual(length(evenOdd(200_000)), 400_000)
    const unfolded = ana(EvenInstances.Corecursive<number>())<number>(n =>
      n === 0 ? { type: 'Zero' } : { type: 'SuccEven', head: n, tail: { type: 'SuccOdd', head: n, tail: n - 1 } }
    )(200_000)
    assert.strictEqual(length(unfolded), 400_000)
  },
  'cata, a Term 200,000 deep': ({ TermInstances, TermFInstances }) => {
    const size = cata(TermInstances.Recursive)<number>(layer => TermFInstances.Foldable.reduce(layer, 1, (n, m) => n + m))
    assert.strictEqual(size(term(200_000)), 400_001)
  },
  'cata, Json 200,000 objects deep, through the Record in its base functor': ({ JsonInstances, JsonFInstances }) => {
    const size = cata(JsonInstances.Recursive)<number>(layer => JsonFInstances.Foldable.reduce(layer, 1, (n, m) => n + m))
    assert.strictEqual(size(json(200_000)), 200_004)
  },
  'cata, a Chain 200,000 deep through a generic type, then a Record, then an Option': ({ ChainInstances, ChainFInstances }) => {
    const size = cata(ChainInstances.Recursive<number>())<number>(layer =>
      ChainFInstances.Foldable.reduce(layer, 1, (n, m) => n + m)
    )
    for (const position of ['a generic type', 'a Record', 'an Option'] as const) {
      assert.strictEqual(size(chained(position, 200_000)), 200_001, position)
    }
  },
  'cata and para, a Tree 200,000 deep through the List of another file': ({ TreeInstances, TreeFInstances }) => {
    const size = cata(TreeInstances.Recursive<number>())<number>(layer =>
      TreeFInstances.Foldable.reduce(layer, 1, (n, m) => n + m)
    )
    assert.strictEqual(size(tree(200_000)), 200_001)
    assert.strictEqual(size(bush(million)), million + 1)
    const depth = para(TreeInstances.Recursive<number>())<number>(layer =>
      TreeFInstances.Foldable.reduce(layer, 0, (deepest, [, d]) => Math.max(deepest, d + 1))
    )
    assert.strictEqual(depth(tree(200_000)), 200_000)
  }
}

describe('recursion schemes on deep structures', () => {
  for (const [name, check] of Object.entries(deepSchemes)) {
    test(`${name}: trampoline`, () => check(modes.trampoline))
    test(`${name}: recursive overflows the call stack`, () => {
      assert.throws(() => check(modes.recursive), RangeError)
    })
  }

  test('a hand-written instance without mapKK is folded by plain recursion, with instances of either mode', () => {
    for (const mode of both) {
      const { F, project } = modes[mode].ListInstances.Recursive<number>()
      const length = cata({ F, project })<number>(layer => (layer.type === 'Nil' ? 0 : layer.tail + 1))
      assert.strictEqual(length(list(1000)), 1000)
      assert.throws(() => length(list(million)), RangeError)
    }
  })
})

// What trampoline mode leaves on the call stack ----------------------------------------------------------------------

/** A value for later: a function that computes it. Running a deep one recurses, as deep as it was put together. */
interface LaterTypeLambda extends TypeLambda {
  readonly type: () => this['Target']
}

const LaterMonad: Monad<LaterTypeLambda> = makeMonad<LaterTypeLambda>(
  {
    ...makeCovariant<LaterTypeLambda>((self, f) => () => f(self())),
    of: a => () => a,
    product: (self, that) => () => [self(), that()]
  },
  (self, f) => () => f(self())()
)

/** A value for later as data, which a loop runs: however deep it is, running it does not recurse. */
type Eval<A> = { now: A } | { first: Eval<unknown>; then: (a: unknown) => Eval<A> }

interface EvalTypeLambda extends TypeLambda {
  readonly type: Eval<this['Target']>
}

const now = <A>(value: A): Eval<A> => ({ now: value })
const andThen = <A, B>(first: Eval<A>, then: (a: A) => Eval<B>): Eval<B> => ({
  first,
  then: then as (a: unknown) => Eval<B>
})

function evaluate<A>(start: Eval<A>): A {
  const pending: Array<(a: unknown) => Eval<unknown>> = []
  let cur: Eval<unknown> = start
  for (;;) {
    if ('first' in cur) {
      pending.push(cur.then)
      cur = cur.first
      continue
    }
    const then = pending.pop()
    if (then == null) return cur.now as A
    cur = then(cur.now)
  }
}

const EvalMonad: Monad<EvalTypeLambda> = makeMonad<EvalTypeLambda>(
  {
    ...makeCovariant<EvalTypeLambda>((self, f) => andThen(self, a => now(f(a)))),
    of: now,
    product: (self, that) => andThen(self, a => andThen(that, b => now([a, b] as [typeof a, typeof b])))
  },
  andThen
)

describe('what trampoline mode does not take off the call stack', () => {
  const { ListInstances, ListFInstances, LazyListInstances } = modes.trampoline

  test('recursion through an @instance, which the generator warns about, is as deep as the structure is through it', () => {
    const { Covariant, Foldable, Traversable } = modes.trampoline.ParcelInstances
    const count = (n: number): number => n + 1
    for (const position of ['a Box', 'a generic type that holds a Box'] as const) {
      // Every level is a call of Box's method, and inside it a run of its own.
      const deep = parcels(position, 100_000)
      assert.throws(() => Covariant.map(deep, box), RangeError, position)
      assert.throws(() => Foldable.reduce(deep, 0, count), RangeError, position)
      assert.throws(() => Traversable.traverse(IdentityApplicative)(deep, box), RangeError, position)
      const shallow = parcels(position, 100)
      assert.strictEqual(Foldable.reduce(Covariant.map(shallow, box), 0, count), 101)
    }
    // The same type through its own field, which is in steps like any other: only the one place is on the call stack.
    checkDeep(modes.trampoline.ParcelInstances, parcels('the type itself', 200_000), 200_001)
    assert.throws(
      () => checkDeep(modes.recursive.ParcelInstances, parcels('the type itself', 200_000), 200_001),
      RangeError
    )
    // Wide through Box and deep through the type itself: each Box is one run, which ends before the next level.
    let mixed = parcel(200_000)
    for (let level = 199_999; level >= 0; level--) mixed = { ...parcel(level), inside: new Box(parcel(-1)), next: mixed }
    assert.strictEqual(Foldable.reduce(Covariant.map(mixed, box), 0, count), 400_001)
  })

  test('traverse puts a value of the applicative together in steps; running a lazy one is up to the applicative', () => {
    const traverse = ListInstances.Traversable.traverse
    // Later is a function that does the work when called, and one for a million elements is a million calls deep.
    const later = traverse(LaterMonad)(list(million), a => () => box(a))
    assert.throws(() => later(), RangeError)
    // Eval is run by a loop, so the same traversal can be run.
    const evaluated = evaluate(traverse(EvalMonad)(list(million), a => now(box(a))))
    assert.strictEqual(lengthOf(evaluated), million)
    // In recursive mode there is nothing to run: putting the value together overflows.
    assert.throws(() => modes.recursive.ListInstances.Traversable.traverse(EvalMonad)(list(million), now), RangeError)
  })

  test('cataM puts the value of the monad together in steps; running a lazy one is up to the monad', () => {
    const length = <M extends TypeLambda>(derived: Derived, M: Monad<M>) =>
      cataM(
        derived.ListInstances.Recursive<number>(),
        derived.ListFInstances.Traversable,
        M
      )<number, never, never, never>(layer => M.of(layer.type === 'Nil' ? 0 : layer.tail + 1))
    const later = length(modes.trampoline, LaterMonad)(list(million))
    assert.throws(() => later(), RangeError)
    assert.strictEqual(evaluate(length(modes.trampoline, EvalMonad)(list(million))), million)
    assert.throws(() => length(modes.recursive, EvalMonad)(list(million)), RangeError)
  })

  for (const mode of both) {
    test(`anaM in a monad that calls the function it is handed at once is as deep as what it unfolds: ${mode}`, () => {
      const { Corecursive } = modes[mode].ListInstances
      const strict = anaM(Corecursive<number>(), modes[mode].ListFInstances.Traversable, IdentityMonad)(countdown)
      assert.strictEqual(lengthOf(strict(1000)), 1000)
      assert.throws(() => strict(million), RangeError)
      const inOption = anaM(Corecursive<number>(), modes[mode].ListFInstances.Traversable, OptionMonad)(
        (n: number) => Option.some(countdown(n))
      )
      assert.throws(() => inOption(million), RangeError)
    })

    test(`anaM in a monad that keeps that function for later returns at every level: ${mode}`, () => {
      const { Corecursive } = modes[mode].ListInstances
      const lazy = anaM(Corecursive<number>(), modes[mode].ListFInstances.Traversable, EvalMonad)((n: number) => now(countdown(n)))
      assert.strictEqual(lengthOf(evaluate(lazy(million))), million)
    })

    test(`a function field that was mapped is a run of its own, and one mapped 100,000 times is that many deep: ${mode}`, () => {
      const { Covariant } = modes[mode].LazyListInstances
      let mapped: LazyList<number> = lazyList(2)
      for (let i = 0; i < 100_000; i++) mapped = Covariant.map(mapped, a => a + 1)
      assert.strictEqual(mapped.type === 'Cons' ? mapped.head : -1, 100_000)
      assert.throws(() => forced(mapped), RangeError)
    })
  }

  test('a function field mapped once costs one run for each call, whatever the length', () => {
    assert.strictEqual(forced(LazyListInstances.Covariant.map(lazyList(million), box)).length, million)
    assert.ok(ListFInstances != null)
  })
})
