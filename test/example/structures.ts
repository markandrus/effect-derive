// The inputs of deep.ts and deep.slow.ts, and what both use to compare and to write down calls.

import * as assert from 'node:assert'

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
import type { IdentityTypeLambda } from '../../src/instances/Identity.ts'
import type { Applicative } from '../../src/typeclass/Applicative.ts'
import { type Corecursive, ana, anaM } from '../../src/typeclass/Corecursive.ts'
import { make as makeCovariant } from '../../src/typeclass/Covariant.ts'
import type { Foldable } from '../../src/typeclass/Foldable.ts'
import { type Monad, make as makeMonad } from '../../src/typeclass/Monad.ts'
import { type Recursive, cata, cataM, histo, para } from '../../src/typeclass/Recursive.ts'
import type { Traversable } from '../../src/typeclass/Traversable.ts'

export const both = ['recursive', 'trampoline'] as const

// Inputs, built in loops. The holes are numbered in the order that reduce visits them. -------------------------------

export function list(n: number): List<number> {
  let acc: List<number> = { type: 'Nil' }
  for (let i = n - 1; i >= 0; i--) acc = { type: 'Cons', head: i, tail: acc }
  return acc
}

export function lazyList(n: number): LazyList<number> {
  const from = (i: number): LazyList<number> =>
    i === n ? { type: 'Nil' } : { type: 'Cons', head: i, tail: () => from(i + 1) }
  return from(0)
}

/** A chain of `depth` nodes of one kind above a leaf: single-child nodes, or each next node inside an array. */
export function chain(kind: 'Neg' | 'Add' | 'Let', depth: number): Expr<number> {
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

export function evenOdd(pairs: number): Even<number> {
  let acc: Even<number> = { type: 'Zero' }
  for (let i = pairs - 1; i >= 0; i--) {
    const odd: Odd<number> = { type: 'SuccOdd', head: 2 * i + 1, tail: acc }
    acc = { type: 'SuccEven', head: 2 * i, tail: odd }
  }
  return acc
}

/** One layer of a Term: a block whose only statement is `depth` nested ifs. The recursion is all in TermF_Stmt. */
export function ifs(depth: number): TermF<number> {
  let acc: TermF_Stmt<number> = { type: 'Let', name: 'x', value: depth }
  for (let level = depth - 1; level >= 0; level--) acc = { type: 'If', test: level, then: [acc] }
  return { type: 'Do', body: [acc], result: depth + 1 }
}

export function nonEmptyList(n: number): NonEmptyList<number> {
  let acc: NonEmptyList<number> = { type: 'NonEmptyList', head: n - 1, tail: Option.none() }
  for (let i = n - 2; i >= 0; i--) acc = { type: 'NonEmptyList', head: i, tail: Option.some(acc) }
  return acc
}

/** The end of a Chain: nothing in any of its three recursive positions. */
export const link = (value: number): Chain<number> => ({ value, next: { type: 'Empty' }, named: {}, other: Option.none() })

/** `depth` links above an end, each holding the next one in the same position. */
export function chained(position: 'a generic type' | 'a Record' | 'an Option', depth: number): Chain<number> {
  let acc = link(depth)
  for (let level = depth - 1; level >= 0; level--) {
    if (position === 'a generic type') acc = { ...link(level), next: { type: 'Full', item: acc, note: 'next' } }
    else if (position === 'a Record') acc = { ...link(level), named: { child: acc } }
    else acc = { ...link(level), other: Option.some(acc) }
  }
  return acc
}

/** A Chain with something in all three positions, and a key that only a careful Record instance keeps. */
export const chain3: Chain<number> = {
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
export const parcel = (label: number): Parcel<number> => ({ label, inside: null, padded: null, next: null })

/** `depth` parcels above an end, each holding the next one in the same position. Box is a class with an `@instance`. */
export function parcels(position: 'a Box' | 'a generic type that holds a Box' | 'the type itself', depth: number): Parcel<number> {
  let acc = parcel(depth)
  for (let level = depth - 1; level >= 0; level--) {
    if (position === 'a Box') acc = { ...parcel(level), inside: new Box(acc) }
    else if (position === 'a generic type that holds a Box') acc = { ...parcel(level), padded: { layers: level, content: new Box(acc) } }
    else acc = { ...parcel(level), next: acc }
  }
  return acc
}

/** A Parcel with something in all three positions, and more inside each of those. */
export const parcel3: Parcel<number> = {
  label: 0,
  inside: new Box({ ...parcel(1), inside: new Box(parcel(2)), next: parcel(3) }),
  padded: { layers: 2, content: new Box({ ...parcel(4), padded: { layers: 1, content: new Box(parcel(5)) }, next: parcel(6) }) },
  next: { ...parcel(7), inside: new Box(parcel(8)), padded: { layers: 1, content: new Box(parcel(9)) } }
}

export function listOf<A>(items: ReadonlyArray<A>): List<A> {
  let acc: List<A> = { type: 'Nil' }
  for (let i = items.length - 1; i >= 0; i--) acc = { type: 'Cons', head: items[i], tail: acc }
  return acc
}

/** `depth` trees inside each other, each one the only child of the one above. */
export function tree(depth: number): Tree<number> {
  let acc: Tree<number> = { label: depth, children: { type: 'Nil' } }
  for (let level = depth - 1; level >= 0; level--) acc = { label: level, children: listOf([acc]) }
  return acc
}

/** One tree with `width` leaves for children. */
export function bush(width: number): Tree<number> {
  const leaves = Array.from({ length: width }, (_, i): Tree<number> => ({ label: i + 1, children: { type: 'Nil' } }))
  return { label: 0, children: listOf(leaves) }
}

/** `pairs` of a Ping and the Pong after it. */
export function pingPong(pairs: number): Ping<number> {
  let acc: Ping<number> | null = null
  for (let i = pairs - 1; i >= 0; i--) {
    const pong: Pong<number> = { type: 'Pong', value: 2 * i + 1, next: acc }
    acc = { type: 'Ping', value: 2 * i, next: pong }
  }
  return acc!
}

/** `depth` objects inside each other. */
export function json(depth: number): Json {
  let acc: Json = [1, 'leaf', null]
  for (let level = 0; level < depth; level++) acc = { child: acc }
  return acc
}

/** `depth` additions, each with a number on the left. */
export function term(depth: number): Term {
  let acc: Term = { type: 'Var', name: 'x' }
  for (let level = 0; level < depth; level++) acc = { type: 'Add', left: { type: 'Num', value: level }, right: acc }
  return acc
}

/** `depth` levels, each with `gaps` nulls on either side of its one child. */
export function sparse(depth: number, gaps: number): Sparse<number> {
  let acc: Sparse<number> = { value: depth, children: [] }
  const nulls: Array<null> = new Array(gaps).fill(null)
  for (let level = depth - 1; level >= 0; level--) acc = { value: level, children: [...nulls, acc, ...nulls] }
  return acc
}

export function nested(depth: number): Nested<number> {
  let acc: Nested<number> = { leaf: depth }
  for (let level = depth - 1; level >= 0; level--) acc = [{ leaf: level }, acc, null]
  return acc
}

/** A Knot with nothing in its recursive positions, and 6 holes. */
export function end(): Knot<number> {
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
export const positions: Record<string, [put: (child: Knot<number>) => Knot<number>, holes: number]> = {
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
export function knot(levels: number, counter = { next: 0 }): Knot<number> {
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

// Comparing results and writing down calls -------------------------------------------------------------------------

/** A copy in which every function is replaced by what it returns, so that structures with functions compare. */
export function called(value: unknown): unknown {
  if (typeof value === 'function') return { returns: called(value()) }
  if (Array.isArray(value)) return value.map(called)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, called(inner)]))
}

/** Structural equality of plain objects, arrays and primitives. `assert.deepStrictEqual` recurses, so it overflows. */
export function assertSame(actual: unknown, expected: unknown): void {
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

/** The identity applicative, writing down every call. */
export function logging(log: Array<unknown>): Applicative<IdentityTypeLambda> {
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

/** Walk a lazy list to its end, which is when the mapped tails call `f`. */
export function forced<A>(lazy: LazyList<A> | undefined): Array<A> {
  const as: Array<A> = []
  for (let cur = lazy; cur?.type === 'Cons'; cur = cur.tail()) as.push(cur.head)
  return as
}

/** The identity monad, writing down every call. */
export function loggingMonad(log: Array<unknown>): Monad<IdentityTypeLambda> {
  return makeMonad<IdentityTypeLambda>(logging(log), (self, f) => {
    log.push('flatMap')
    return f(self)
  })
}

/**
 * The results of every scheme on a sample, and each layer that an algebra or coalgebra was handed, in order. The
 * algebras count the nodes; the coalgebra takes the sample apart again, so `ana` gives a copy of it.
 */
export function schemes<T, F extends TypeLambda, R, O, E>(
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
export const numbers = <R, C>(instances: { Recursive: <A>() => R; Corecursive: <A>() => C }) => ({
  Recursive: instances.Recursive<number>(),
  Corecursive: instances.Corecursive<number>()
})
