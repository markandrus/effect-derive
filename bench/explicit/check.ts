// node bench/explicit/check.ts
//
// 1. On small inputs every explicit-stack function returns what the generated recursive one returns, and makes the
//    same calls in the same order: to `f`, and for `traverse` to the applicative's `of`, `map` and `product` too.
// 2. On deep inputs it does not overflow, and agrees with the generated trampoline code.
// 3. The places where it is not stack-safe, each shown to overflow, next to the trampoline code doing the same.

import assert from 'node:assert/strict'

import type { TypeLambda } from 'effect/HKT'
import * as O from 'effect/Option'

import { ExprFInstances, ExprInstances } from '../../example/Expr.derived.ts'
import type { Expr } from '../../example/Expr.ts'
import { ListFInstances, ListInstances } from '../../example/List.derived.ts'
import type { List } from '../../example/List.ts'
import { ParcelInstances } from '../../example/Parcel.derived.ts'
import { PingInstances } from '../../example/Ping.derived.ts'
import { PongInstances } from '../../example/Pong.derived.ts'
import { LazyListInstances } from '../../example/Stream.derived.ts'
import { type ChainF, ChainFInstances, ChainInstances } from '../../example/Wrapped.derived.ts'
import { ExprInstances as ExprTramp } from '../../example/trampoline/Expr.derived.ts'
import { ListInstances as ListTramp } from '../../example/trampoline/List.derived.ts'
import { ParcelInstances as ParcelTramp } from '../../example/trampoline/Parcel.derived.ts'
import { PingInstances as PingTramp } from '../../example/trampoline/Ping.derived.ts'
import { LazyListInstances as LazyListTramp } from '../../example/trampoline/Stream.derived.ts'
import { ChainInstances as ChainTramp } from '../../example/trampoline/Wrapped.derived.ts'
import type { IdentityTypeLambda } from '../../src/instances/Identity.ts'
import { OptionMonad } from '../../src/instances/Option.ts'
import type { Applicative } from '../../src/typeclass/Applicative.ts'
import { ana as anaRec } from '../../src/typeclass/Corecursive.ts'
import { make as makeCovariant } from '../../src/typeclass/Covariant.ts'
import { cataM as cataMRec, cata as cataRec } from '../../src/typeclass/Recursive.ts'
import { assertDeepEqualIterative, buildBalancedExpr, buildDeepExpr, buildList } from '../data.ts'
import { mapChain, reduceChain } from './Chain.ts'
import { mapExpr, reduceExpr, traverseExpr } from './Expr.ts'
import { mapLazyList, reduceLazyList, traverseLazyList } from './LazyList.ts'
import { mapList, reduceList, traverseList } from './List.ts'
import { mapParcel, reduceParcel } from './Parcel.ts'
import { mapPing, mapPong, reducePing, reducePong, traversePing, traversePong } from './PingPong.ts'
import { buildChain, buildLazyList, buildParcel, buildPing, lazyListToArray } from './data.ts'
import { ana, cata, cataM } from './schemes.ts'

type Log = Array<string>

/** Identity, writing down every call. */
function logging(log: Log): Applicative<IdentityTypeLambda> {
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

let comparisons = 0

/** `run` is called once for each implementation, with a fresh log; results and logs must be equal. */
function same<T>(label: string, run: (impl: 0 | 1, log: Log) => T, view: (t: T) => unknown = t => t): void {
  const logs: [Log, Log] = [[], []]
  const expected = view(run(0, logs[0]))
  const actual = view(run(1, logs[1]))
  assert.deepStrictEqual(actual, expected, label)
  assert.deepStrictEqual(logs[1], logs[0], `${label}: order of calls`)
  assert.ok(logs[0].length > 0 || label.includes('n=0'), `${label}: nothing was logged`)
  comparisons++
}

const inc =
  (log: Log) =>
  (a: number): number => {
    log.push(`f ${a}`)
    return a + 1
  }
const add =
  (log: Log) =>
  (b: number, a: number): number => {
    log.push(`f ${b} ${a}`)
    return b + a
  }

function checkThree<T, U>(
  label: string,
  input: T,
  gen: {
    map: (self: T, f: (a: number) => number) => U
    reduce: (self: T, b: number, f: (b: number, a: number) => number) => number
    traverse?: (F: Applicative<IdentityTypeLambda>) => (self: T, f: (a: number) => number) => U
  },
  explicit: typeof gen,
  view?: (u: U) => unknown
): void {
  same(`${label} map`, (impl, log) => (impl === 0 ? gen : explicit).map(input, inc(log)), view)
  same(`${label} reduce`, (impl, log) => (impl === 0 ? gen : explicit).reduce(input, 0, add(log)))
  const traverses = [gen.traverse, explicit.traverse]
  if (traverses[0] !== undefined && traverses[1] !== undefined) {
    same(
      `${label} traverse`,
      (impl, log) => {
        const traverse = traverses[impl]
        if (traverse === undefined) throw new Error('unreachable')
        return traverse(logging(log))(input, inc(log))
      },
      view
    )
  }
}

/** The members of a generated instances object, data-first. */
function generated<F extends TypeLambda, T, U>(instances: {
  Covariant: { map: (self: T, f: (a: number) => number) => U }
  Foldable: { reduce: (self: T, b: number, f: (b: number, a: number) => number) => number }
  Traversable: { traverse: (F: Applicative<IdentityTypeLambda>) => (self: T, f: (a: number) => number) => U }
}) {
  return {
    map: (self: T, f: (a: number) => number) => instances.Covariant.map(self, f),
    reduce: (self: T, b: number, f: (b: number, a: number) => number) => instances.Foldable.reduce(self, b, f),
    traverse: (F: Applicative<IdentityTypeLambda>) => instances.Traversable.traverse(F)
  }
}

console.log(`node ${process.version}\n`)
console.log('1. Small inputs: same result and same order of calls as the generated recursive code')

for (let n = 0; n <= 12; n++) {
  const list: List<number> = buildList(n)
  checkThree(`List n=${n}`, list, generated(ListInstances), {
    map: mapList,
    reduce: reduceList,
    traverse: traverseList
  })
}

const exprs: Array<Expr<number>> = [{ type: 'Add', ann: 7, args: [] }]
for (let n = 1; n <= 80; n++) exprs.push(buildBalancedExpr(n, n))
for (let d = 0; d <= 12; d++) exprs.push(buildDeepExpr(d))
exprs.push({ type: 'Let', ann: 1, name: 'x', value: { type: 'Add', ann: 2, args: [] }, body: buildDeepExpr(4) })
exprs.forEach((expr, i) =>
  checkThree(`Expr #${i}`, expr, generated(ExprInstances), {
    map: mapExpr,
    reduce: reduceExpr,
    traverse: traverseExpr
  })
)

for (let n = 1; n <= 9; n++) {
  const ping = buildPing(n)
  checkThree(`Ping n=${n}`, ping, generated(PingInstances), {
    map: mapPing,
    reduce: reducePing,
    traverse: traversePing
  })
  if (ping.next !== null) {
    checkThree(`Pong n=${n}`, ping.next, generated(PongInstances), {
      map: mapPong,
      reduce: reducePong,
      traverse: traversePong
    })
  }
}

for (const through of ['next', 'named', 'other', 'mixed'] as const) {
  for (let n = 1; n <= 9; n++) {
    const { map, reduce } = generated(ChainInstances)
    checkThree(
      `Chain through ${through} n=${n}`,
      buildChain(n, through),
      { map, reduce },
      {
        map: mapChain,
        reduce: reduceChain
      }
    )
  }
}

for (const through of ['next', 'inside', 'padded', 'mixed'] as const) {
  for (let n = 1; n <= 9; n++) {
    const { map, reduce } = generated(ParcelInstances)
    checkThree(
      `Parcel through ${through} n=${n}`,
      buildParcel(n, through),
      { map, reduce },
      {
        map: mapParcel,
        reduce: reduceParcel
      }
    )
  }
}

for (let n = 0; n <= 6; n++) {
  // A mapped LazyList calls `f` when its tails are called, so the view walks it, which the log then covers too.
  checkThree(
    `LazyList n=${n}`,
    buildLazyList(n),
    generated(LazyListInstances),
    { map: mapLazyList, reduce: reduceLazyList, traverse: traverseLazyList },
    lazyListToArray
  )
}

// The schemes, against the recursive ones of src/typeclass with the same instances.
const listR = ListInstances.Recursive<number>()
const listC = ListInstances.Corecursive<number>()
const exprR = ExprInstances.Recursive<number>()
const exprC = ExprInstances.Corecursive<number>()
const chainR = ChainInstances.Recursive<number>()

for (let n = 0; n <= 8; n++) {
  const list: List<number> = buildList(n)
  const sum = (log: Log) => (layer: { type: 'Nil' } | { type: 'Cons'; head: number; tail: number }) => {
    log.push(layer.type === 'Nil' ? 'Nil' : `Cons ${layer.head} ${layer.tail}`)
    return layer.type === 'Nil' ? 0 : layer.head + layer.tail
  }
  same(`List cata n=${n}`, (impl, log) =>
    (impl === 0 ? cataRec(listR) : cata(listR, ListFInstances.Foldable))(sum(log))(list)
  )
  same(`List cataM n=${n}`, (impl, log) =>
    (impl === 0
      ? cataMRec(listR, ListFInstances.Traversable, OptionMonad)
      : cataM(listR, { ...ListFInstances.Traversable, ...ListFInstances.Foldable }, OptionMonad))(
      (layer: { type: 'Nil' } | { type: 'Cons'; head: number; tail: number }) =>
        sum(log)(layer) === 5 ? O.none() : O.some(sum([])(layer))
    )(list)
  )
  const countdown = (log: Log) => (seed: number) => {
    log.push(`seed ${seed}`)
    return seed === 0 ? { type: 'Nil' as const } : { type: 'Cons' as const, head: seed, tail: seed - 1 }
  }
  same(`List ana n=${n}`, (impl, log) =>
    (impl === 0 ? anaRec(listC) : ana(listC, ListFInstances.Foldable))(countdown(log))(n)
  )
}

type ExprLayer<X> = ReturnType<ReturnType<typeof ExprInstances.Recursive<number>>['project']> extends infer L
  ? L extends { type: 'Neg'; arg: unknown }
    ? Omit<L, 'arg'> & { arg: X }
    : L extends { type: 'Add' }
      ? Omit<L, 'args'> & { args: ReadonlyArray<X> }
      : L extends { type: 'Let' }
        ? Omit<L, 'value' | 'body'> & { value: X; body: X }
        : L
  : never

const size =
  (log: Log) =>
  (layer: ExprLayer<number>): number => {
    log.push(`${layer.type} ${layer.ann}`)
    switch (layer.type) {
      case 'Neg':
        return 1 + layer.arg
      case 'Add':
        return layer.args.reduce((x, y) => x + y, 1)
      case 'Let':
        return 1 + layer.value + layer.body
      default:
        return 1
    }
  }

exprs.forEach((expr, i) => {
  same(`Expr cata #${i}`, (impl, log) =>
    (impl === 0 ? cataRec(exprR) : cata(exprR, ExprFInstances.Foldable))(size(log))(expr)
  )
  same(`Expr cataM #${i}`, (impl, log) =>
    (impl === 0
      ? cataMRec(exprR, ExprFInstances.Traversable, OptionMonad)
      : cataM(exprR, { ...ExprFInstances.Traversable, ...ExprFInstances.Foldable }, OptionMonad))(
      (layer: ExprLayer<number>) => O.some(size(log)(layer))
    )(expr)
  )
})

const grow =
  (log: Log) =>
  (seed: number): ExprLayer<number> => {
    log.push(`seed ${seed}`)
    if (seed <= 1) return { type: 'Lit', ann: seed, value: seed }
    if (seed % 3 === 0) return { type: 'Neg', ann: seed, arg: seed - 1 }
    if (seed % 3 === 1) return { type: 'Add', ann: seed, args: [seed - 2, 0, seed - 3] }
    return { type: 'Let', ann: seed, name: 'x', value: seed - 2, body: seed - 1 }
  }
for (let seed = 0; seed <= 14; seed++) {
  same(`Expr ana seed=${seed}`, (impl, log) =>
    (impl === 0 ? anaRec(exprC) : ana(exprC, ExprFInstances.Foldable))(grow(log))(seed)
  )
}

for (const through of ['next', 'named', 'other', 'mixed'] as const) {
  const chain = buildChain(9, through)
  same(`Chain cata through ${through}`, (impl, log) =>
    (impl === 0 ? cataRec(chainR) : cata(chainR, ChainFInstances.Foldable))((layer: ChainF<number, number>) => {
      log.push(`layer ${layer.value}`)
      return ChainFInstances.Foldable.reduce(layer, 1, (b: number, a: number) => b + a)
    })(chain)
  )
}

console.log(`   ok (${comparisons} comparisons)\n`)

console.log('2. Deep inputs: no overflow, and the same result as the generated trampoline code')

function deep(label: string, explicit: () => unknown, trampoline: () => unknown): void {
  const actual = explicit()
  assertDeepEqualIterative(actual, trampoline(), label)
  console.log(`   ok ${label}`)
}

function overflows(run: () => unknown): boolean {
  try {
    run()
    return false
  } catch (error) {
    if (error instanceof RangeError) return true
    throw error
  }
}

const plus1 = (a: number): number => a + 1
const plus = (b: number, a: number): number => b + a
const identity: Applicative<IdentityTypeLambda> = {
  ...makeCovariant<IdentityTypeLambda>((self, f) => f(self)),
  of: a => a,
  product: (self, that) => [self, that]
}

const million: List<number> = buildList(1_000_000)
assert.ok(
  overflows(() => ListInstances.Covariant.map(million, plus1)),
  'recursive List map should overflow'
)
deep(
  'List n=1,000,000 map',
  () => mapList(million, plus1),
  () => ListTramp.Covariant.map(million, plus1)
)
deep(
  'List n=1,000,000 reduce',
  () => reduceList(million, 0, plus),
  () => ListTramp.Foldable.reduce(million, 0, plus)
)
deep(
  'List n=1,000,000 traverse',
  () => traverseList(identity)(million, plus1),
  () => ListTramp.Traversable.traverse(identity)(million, plus1)
)

const deepExpr: Expr<number> = buildDeepExpr(200_000)
assert.ok(
  overflows(() => ExprInstances.Covariant.map(deepExpr, plus1)),
  'recursive Expr map should overflow'
)
deep(
  'Expr depth=200,000 map',
  () => mapExpr(deepExpr, plus1),
  () => ExprTramp.Covariant.map(deepExpr, plus1)
)
deep(
  'Expr depth=200,000 reduce',
  () => reduceExpr(deepExpr, 0, plus),
  () => ExprTramp.Foldable.reduce(deepExpr, 0, plus)
)
deep(
  'Expr depth=200,000 traverse',
  () => traverseExpr(identity)(deepExpr, plus1),
  () => ExprTramp.Traversable.traverse(identity)(deepExpr, plus1)
)

const deepPing = buildPing(1_000_000)
deep(
  'Ping n=1,000,000 map',
  () => mapPing(deepPing, plus1),
  () => PingTramp.Covariant.map(deepPing, plus1)
)
deep(
  'Ping n=1,000,000 reduce',
  () => reducePing(deepPing, 0, plus),
  () => PingTramp.Foldable.reduce(deepPing, 0, plus)
)
deep(
  'Ping n=1,000,000 traverse',
  () => traversePing(identity)(deepPing, plus1),
  () => PingTramp.Traversable.traverse(identity)(deepPing, plus1)
)

for (const through of ['next', 'named', 'other', 'mixed'] as const) {
  const chain = buildChain(300_000, through)
  deep(
    `Chain n=300,000 through ${through}, map`,
    () => mapChain(chain, plus1),
    () => ChainTramp.Covariant.map(chain, plus1)
  )
  deep(
    `Chain n=300,000 through ${through}, reduce`,
    () => reduceChain(chain, 0, plus),
    () => ChainTramp.Foldable.reduce(chain, 0, plus)
  )
}

const longParcel = buildParcel(1_000_000, 'next')
deep(
  'Parcel n=1,000,000 through next, map',
  () => mapParcel(longParcel, plus1),
  () => ParcelTramp.Covariant.map(longParcel, plus1)
)
deep(
  'Parcel n=1,000,000 through next, reduce',
  () => reduceParcel(longParcel, 0, plus),
  () => ParcelTramp.Foldable.reduce(longParcel, 0, plus)
)

const longLazy = buildLazyList(1_000_000)
deep(
  'LazyList n=1,000,000 reduce',
  () => reduceLazyList(longLazy, 0, plus),
  () => LazyListTramp.Foldable.reduce(longLazy, 0, plus)
)
deep(
  'LazyList n=1,000,000 traverse (walked)',
  () => lazyListToArray(traverseLazyList(identity)(longLazy, plus1)),
  () => lazyListToArray(LazyListTramp.Traversable.traverse(identity)(longLazy, plus1))
)

// The schemes, against src/typeclass's with the trampoline instances (which carry mapKK and traverseKK).
type ListLayer = { type: 'Nil' } | { type: 'Cons'; head: number; tail: number }
const sumLayer = (layer: ListLayer): number => (layer.type === 'Nil' ? 0 : layer.head + layer.tail)
const listTR = ListTramp.Recursive<number>()
const listTC = ListTramp.Corecursive<number>()
deep(
  'List n=1,000,000 cata',
  () => cata(listR, ListFInstances.Foldable)(sumLayer)(million),
  () => cataRec(listTR)(sumLayer)(million)
)
const countdown = (seed: number): ListLayer =>
  seed === 0 ? { type: 'Nil' } : { type: 'Cons', head: seed, tail: seed - 1 }
deep(
  'List n=1,000,000 ana',
  () => ana(listC, ListFInstances.Foldable)(countdown)(1_000_000),
  () => anaRec(listTC)(countdown)(1_000_000)
)
deep(
  'List n=1,000,000 cataM (Option)',
  () =>
    cataM(
      listR,
      { ...ListFInstances.Traversable, ...ListFInstances.Foldable },
      OptionMonad
    )((layer: ListLayer) => O.some(sumLayer(layer)))(million),
  () =>
    cataMRec(listTR, ListFInstances.Traversable, OptionMonad)((layer: ListLayer) => O.some(sumLayer(layer)))(million)
)
const exprTR = ExprTramp.Recursive<number>()
deep(
  'Expr depth=200,000 cata',
  () => cata(exprR, ExprFInstances.Foldable)(size([]))(deepExpr),
  () => cataRec(exprTR)(size([]))(deepExpr)
)

console.log('\n3. Not stack-safe in either mode: recursion through an @instance type (Box)')
for (const through of ['inside', 'padded'] as const) {
  const parcel = buildParcel(100_000, through)
  const explicit = overflows(() => mapParcel(parcel, plus1))
  const trampoline = overflows(() => ParcelTramp.Covariant.map(parcel, plus1))
  assert.ok(explicit && trampoline, `Parcel through ${through} was expected to overflow in both`)
  console.log(`   Parcel n=100,000 through ${through}: explicit stack overflows, trampoline overflows`)
}

console.log('\nall checks passed')
