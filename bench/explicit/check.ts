// node bench/explicit/check.ts
//
// 1. On small inputs every explicit-stack function returns what the generated recursive one returns, and makes the
//    same calls in the same order: to `f`, and for `traverse` to the applicative's `of`, `map` and `product` too.
// 2. On deep inputs, where the generated code overflows, it does not. List and Expr are compared with the
//    hand-written trampoline of ../impl.ts; the other types have no second stack-safe implementation, so their
//    results are checked against what the input builders make them (sums, counts, a list built by a loop).
//
// Until commit 1fede36 part 2 compared against the generated code of the trampoline backend, and a part 3 showed
// both overflowing on recursion through an @instance type (Parcel). Both went with that backend.

import assert from 'node:assert/strict'

import type { TypeLambda } from 'effect/HKT'
import * as O from 'effect/Option'

import type { IdentityTypeLambda } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import { ana as anaRec } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { cataM as cataMRec, cata as cataRec } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import { ExprFInstances, ExprInstances } from '../../example/Expr.derived.ts'
import type { Expr } from '../../example/Expr.ts'
import { ListFInstances, ListInstances } from '../../example/List.derived.ts'
import type { List } from '../../example/List.ts'
import { PingInstances } from '../../example/Ping.derived.ts'
import { PongInstances } from '../../example/Pong.derived.ts'
import { LazyListInstances } from '../../example/Stream.derived.ts'
import { type ChainF, ChainFInstances, ChainInstances } from '../../example/Wrapped.derived.ts'
import { assertDeepEqualIterative, buildBalancedExpr, buildDeepExpr, buildList, measureExpr } from '../data.ts'
import {
  IdentityApplicative as identityOfImpl,
  mapExprTramp,
  mapListTramp,
  reduceExprTramp,
  reduceListTramp,
  traverseExprTramp,
  traverseListTramp
} from '../impl.ts'
import { mapChain, reduceChain } from './Chain.ts'
import { mapExpr, reduceExpr, traverseExpr } from './Expr.ts'
import { mapLazyList, reduceLazyList, traverseLazyList } from './LazyList.ts'
import { mapList, reduceList, traverseList } from './List.ts'
import { mapPing, mapPong, reducePing, reducePong, traversePing, traversePong } from './PingPong.ts'
import { buildChain, buildLazyList, buildPing, lazyListToArray } from './data.ts'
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

// The schemes, against the recursive ones of the runtime with the same instances.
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

console.log('2. Deep inputs: no overflow, and the expected result')

function deep(label: string, explicit: () => unknown, expected: () => unknown): void {
  const actual = explicit()
  assertDeepEqualIterative(actual, expected(), label)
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
const count = (b: number): number => b + 1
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
  () => mapListTramp(million, plus1)
)
deep(
  'List n=1,000,000 reduce',
  () => reduceList(million, 0, plus),
  () => reduceListTramp(million, 0, plus)
)
deep(
  'List n=1,000,000 traverse',
  () => traverseList(identity)(million, plus1),
  () => traverseListTramp(identityOfImpl)(million, plus1)
)

const deepExpr: Expr<number> = buildDeepExpr(200_000)
assert.ok(
  overflows(() => ExprInstances.Covariant.map(deepExpr, plus1)),
  'recursive Expr map should overflow'
)
deep(
  'Expr depth=200,000 map',
  () => mapExpr(deepExpr, plus1),
  () => mapExprTramp(deepExpr, plus1)
)
deep(
  'Expr depth=200,000 reduce',
  () => reduceExpr(deepExpr, 0, plus),
  () => reduceExprTramp(deepExpr, 0, plus)
)
deep(
  'Expr depth=200,000 traverse',
  () => traverseExpr(identity)(deepExpr, plus1),
  () => traverseExprTramp(identityOfImpl)(deepExpr, plus1)
)

// buildPing(n) holds the numbers below n.
const pings = 1_000_000
const deepPing = buildPing(pings)
const sumBelow = (n: number): number => (n * (n - 1)) / 2
assert.ok(
  overflows(() => PingInstances.Covariant.map(deepPing, plus1)),
  'recursive Ping map should overflow'
)
deep(
  'Ping n=1,000,000 reduce',
  () => reducePing(deepPing, 0, plus),
  () => sumBelow(pings)
)
deep(
  'Ping n=1,000,000 map (summed)',
  () => reducePing(mapPing(deepPing, plus1), 0, plus),
  () => sumBelow(pings) + pings
)
deep(
  'Ping n=1,000,000 traverse (against map)',
  () => traversePing(identity)(deepPing, plus1),
  () => mapPing(deepPing, plus1)
)

// A chain of n nodes holds the numbers below n and, through `named`, the leaves -i for every even i below n - 1.
const links = 300_000
for (const through of ['next', 'named', 'other', 'mixed'] as const) {
  const chain = buildChain(links, through)
  let leaves = 0
  let leafSum = 0
  for (let i = links - 2; i >= 0; i--) {
    const where = through === 'mixed' ? (['next', 'named', 'other'] as const)[i % 3] : through
    if (where === 'named' && i % 2 === 0) {
      leaves++
      leafSum -= i
    }
  }
  deep(
    `Chain n=300,000 through ${through}, reduce`,
    () => [reduceChain(chain, 0, plus), reduceChain(chain, 0, count)],
    () => [sumBelow(links) + leafSum, links + leaves]
  )
  deep(
    `Chain n=300,000 through ${through}, map (summed)`,
    () => reduceChain(mapChain(chain, plus1), 0, plus),
    () => sumBelow(links) + leafSum + links + leaves
  )
}

const lazies = 1_000_000
const longLazy = buildLazyList(lazies)
deep(
  'LazyList n=1,000,000 reduce',
  () => reduceLazyList(longLazy, 0, plus),
  () => sumBelow(lazies)
)
deep(
  'LazyList n=1,000,000 traverse (walked)',
  () => lazyListToArray(traverseLazyList(identity)(longLazy, plus1)),
  () => Array.from({ length: lazies }, (_, i) => i + 1)
)

// The schemes. The runtime's recurse, so they overflow here too.
type ListLayer = { type: 'Nil' } | { type: 'Cons'; head: number; tail: number }
const sumLayer = (layer: ListLayer): number => (layer.type === 'Nil' ? 0 : layer.head + layer.tail)
assert.ok(
  overflows(() => cataRec(listR)(sumLayer)(million)),
  'recursive List cata should overflow'
)
deep(
  'List n=1,000,000 cata',
  () => cata(listR, ListFInstances.Foldable)(sumLayer)(million),
  () => reduceList(million, 0, plus)
)
const countdown = (seed: number): ListLayer =>
  seed === 0 ? { type: 'Nil' } : { type: 'Cons', head: seed, tail: seed - 1 }
deep(
  'List n=1,000,000 ana',
  () => ana(listC, ListFInstances.Foldable)(countdown)(1_000_000),
  () => {
    let expected: List<number> = { type: 'Nil' }
    for (let i = 1; i <= 1_000_000; i++) expected = { type: 'Cons', head: i, tail: expected }
    return expected
  }
)
deep(
  'List n=1,000,000 cataM (Option)',
  () =>
    cataM(
      listR,
      { ...ListFInstances.Traversable, ...ListFInstances.Foldable },
      OptionMonad
    )((layer: ListLayer) => O.some(sumLayer(layer)))(million),
  () => O.some(reduceList(million, 0, plus))
)
deep(
  'Expr depth=200,000 cata',
  () => cata(exprR, ExprFInstances.Foldable)(size([]))(deepExpr),
  () => measureExpr(deepExpr).nodes
)

console.log('\nall checks passed')
