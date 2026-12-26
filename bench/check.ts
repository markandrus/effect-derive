// Correctness check for the benchmark variants. Run with: node bench/check.ts

import assert from 'node:assert/strict'

import { assertDeepEqualIterative, buildBalancedExpr, buildDeepExpr, buildList, measureExpr } from './data.ts'
import {
  type Applicative,
  type Expr,
  IdentityApplicative,
  type List,
  OptionApplicative,
  type OptionTypeLambda,
  arrayMapInstance,
  arrayMapLoopPrealloc,
  arrayMapLoopPush,
  arrayMapNative,
  mapExprRec,
  mapExprRecInline,
  mapExprStack,
  mapExprTramp,
  mapListLoop,
  mapListRec,
  mapListStack,
  mapListTramp,
  none,
  reduceExprRec,
  reduceExprRecInline,
  reduceExprStack,
  reduceExprTramp,
  reduceListRec,
  reduceListStack,
  reduceListTramp,
  some,
  traverseExprRec,
  traverseExprStack,
  traverseExprTramp,
  traverseListRec,
  traverseListStack,
  traverseListTramp
} from './impl.ts'

// biome-ignore lint/suspicious/noExplicitAny: the table of variants is deliberately untyped
type Any = any

type Variants = ReadonlyArray<readonly [name: string, fn: Any]>

const listMap: Variants = [
  ['a recursive', mapListRec],
  ['b stack', mapListStack],
  ['b2 loop', mapListLoop],
  ['c trampoline', mapListTramp]
]
const listReduce: Variants = [
  ['a recursive', reduceListRec],
  ['b stack', reduceListStack],
  ['c trampoline', reduceListTramp]
]
const listTraverse: Variants = [
  ['a recursive', traverseListRec],
  ['b stack', traverseListStack],
  ['c trampoline', traverseListTramp]
]
const exprMap: Variants = [
  ['a recursive', mapExprRec],
  ['a2 recursive inline', mapExprRecInline],
  ['b stack', mapExprStack],
  ['c trampoline', mapExprTramp]
]
const exprReduce: Variants = [
  ['a recursive', reduceExprRec],
  ['a2 recursive inline', reduceExprRecInline],
  ['b stack', reduceExprStack],
  ['c trampoline', reduceExprTramp]
]
const exprTraverse: Variants = [
  ['a recursive', traverseExprRec],
  ['b stack', traverseExprStack],
  ['c trampoline', traverseExprTramp]
]

// An order-sensitive fold, so that a variant visiting elements in a different order is caught.
const mix = (b: number, a: number): number => (Math.imul(b, 31) + a) | 0

let comparisons = 0
let nodeDeepEqualUsed = 0

/** Every variant must equal the first one, both in its result and in the order it calls `f`. */
function sameAsFirst(label: string, variants: Variants, call: (fn: Any, log: Array<unknown>) => unknown): void {
  const firstLog: Array<unknown> = []
  const expected = call(variants[0][1], firstLog)
  for (const [name, fn] of variants.slice(1)) {
    const log: Array<unknown> = []
    const actual = call(fn, log)
    const message = `${label}: ${name} result differs from ${variants[0][0]}`
    assertDeepEqualIterative(actual, expected, message)
    // node's own deep equality is recursive and overflows on long lists, so it is an extra check where it fits.
    try {
      assert.deepStrictEqual(actual, expected, message)
      nodeDeepEqualUsed++
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
    assert.deepStrictEqual(log, firstLog, `${label}: ${name} calls f in a different order`)
    comparisons++
  }
}

function checkSmall<T>(
  label: string,
  input: T,
  map: Variants,
  reduce: Variants,
  traverse: Variants,
  noneAt: number
): void {
  sameAsFirst(`${label} map`, map, (fn, log) =>
    fn(input, (a: number) => {
      log.push(a)
      return { boxed: a + 1 }
    })
  )
  sameAsFirst(`${label} reduce`, reduce, (fn, log) =>
    fn(input, 7, (b: number, a: number) => {
      log.push(a)
      return mix(b, a)
    })
  )
  sameAsFirst(`${label} traverse Identity`, traverse, (fn, log) =>
    fn(IdentityApplicative)(input, (a: number) => {
      log.push(a)
      return a + 1
    })
  )
  sameAsFirst(`${label} traverse Option (all Some)`, traverse, (fn, log) =>
    fn(OptionApplicative)(input, (a: number) => {
      log.push(a)
      return some(a + 1)
    })
  )
  sameAsFirst(`${label} traverse Option (one None)`, traverse, (fn, log) =>
    fn(OptionApplicative)(input, (a: number) => {
      log.push(a)
      return a === noneAt ? none : some(a + 1)
    })
  )
  // An applicative that counts how often it combines, to confirm the variants build the same F expression.
  sameAsFirst(`${label} traverse counting applicative`, traverse, (fn, log) => {
    const counting: Applicative<OptionTypeLambda> = {
      of: a => {
        log.push('of')
        return OptionApplicative.of(a)
      },
      map: (self, f) => {
        log.push('map')
        return OptionApplicative.map(self, f)
      },
      product: (self, that) => {
        log.push('product')
        return OptionApplicative.product(self, that)
      }
    }
    return fn(counting)(input, (a: number) => some(a + 1))
  })
}

console.log(`node ${process.version}, ${process.platform} ${process.arch}`)

// ---------------------------------------------------------------------------------------------------------------------
console.log('\n1. Small and medium inputs: every variant deep-equals (a), with the same order of calls to f')

for (const n of [0, 1, 2, 3, 10, 100, 1_000, 3_000]) {
  checkSmall(`List n=${n}`, buildList(n), listMap, listReduce, listTraverse, Math.floor(n / 2))
}
for (const [n, seed] of [
  [1, 1],
  [2, 1],
  [3, 2],
  [4, 3],
  [10, 4],
  [50, 5],
  [1_000, 6],
  [20_000, 7]
]) {
  checkSmall(
    `balanced Expr nodes=${n}`,
    buildBalancedExpr(n, seed),
    exprMap,
    exprReduce,
    exprTraverse,
    Math.floor(n / 2)
  )
}
for (const depth of [1, 2, 3, 4, 300, 1_000]) {
  checkSmall(`deep Expr depth=${depth}`, buildDeepExpr(depth), exprMap, exprReduce, exprTraverse, depth)
}
{
  const emptyAdd: Expr<number> = { type: 'Add', ann: 0, args: [] }
  const nested: Expr<number> = { type: 'Add', ann: 1, args: [emptyAdd, { type: 'Neg', ann: 2, arg: emptyAdd }] }
  checkSmall('Expr with empty Add', emptyAdd, exprMap, exprReduce, exprTraverse, 0)
  checkSmall('Expr with nested empty Add', nested, exprMap, exprReduce, exprTraverse, 2)
}
{
  const xs = Array.from({ length: 1000 }, (_, i) => i)
  const expected = xs.map(x => x + 1)
  for (const fn of [arrayMapInstance, arrayMapNative, arrayMapLoopPush, arrayMapLoopPrealloc]) {
    assert.deepStrictEqual(
      fn(xs, x => x + 1),
      expected
    )
    assert.deepStrictEqual(
      fn([], x => x),
      []
    )
    comparisons += 2
  }
}
console.log(
  `   ok (${comparisons} variant-versus-(a) comparisons; node's deepStrictEqual also ran on ${nodeDeepEqualUsed} of them)`
)

// ---------------------------------------------------------------------------------------------------------------------
console.log('\n2. Large inputs: (a) throws RangeError, the stack-safe variants agree with each other')

function expectOverflow(label: string, thunk: () => unknown): void {
  assert.throws(thunk, RangeError, `${label}: expected a stack overflow`)
}

function checkLarge<T>(
  label: string,
  input: T,
  count: number,
  map: Variants,
  reduce: Variants,
  traverse: Variants
): void {
  const inc = (a: number): number => a + 1
  expectOverflow(`${label} map (a)`, () => map[0][1](input, inc))
  expectOverflow(`${label} reduce (a)`, () => reduce[0][1](input, 0, mix))
  expectOverflow(`${label} traverse Identity (a)`, () => traverse[0][1](IdentityApplicative)(input, inc))
  expectOverflow(`${label} traverse Option (a)`, () => traverse[0][1](OptionApplicative)(input, some))

  // Annotations/heads are 0 .. count-1 in visiting order for the List and unique ids for the Expr.
  let expectedSum = 0
  for (let i = 0; i < count; i++) expectedSum += i

  const safeMap = map.filter(([name]) => !name.startsWith('a'))
  const mapped = safeMap.map(([, fn]) => fn(input, inc))
  for (let i = 1; i < mapped.length; i++) {
    assertDeepEqualIterative(mapped[i], mapped[0], `${label} map: ${safeMap[i][0]} versus ${safeMap[0][0]}`)
  }

  const safeReduce = reduce.filter(([name]) => !name.startsWith('a'))
  const sums = safeReduce.map(([, fn]) => fn(input, 0, (b: number, a: number) => b + a))
  const mixes = safeReduce.map(([, fn]) => fn(input, 7, mix))
  for (const sum of sums) assert.equal(sum, expectedSum, `${label} reduce: wrong sum`)
  for (const m of mixes) assert.equal(m, mixes[0], `${label} reduce: order differs`)
  // The mapped structure must hold every element plus one.
  for (const [, fn] of safeReduce) {
    assert.equal(
      fn(mapped[0], 0, (b: number, a: number) => b + a),
      expectedSum + count
    )
  }

  const safeTraverse = traverse.filter(([name]) => !name.startsWith('a'))
  const viaIdentity = safeTraverse.map(([, fn]) => fn(IdentityApplicative)(input, inc))
  const viaOption = safeTraverse.map(([, fn]) => fn(OptionApplicative)(input, (a: number) => some(a + 1)))
  const viaNone = safeTraverse.map(([, fn]) =>
    fn(OptionApplicative)(input, (a: number) => (a === count - 1 ? none : some(a + 1)))
  )
  for (let i = 0; i < safeTraverse.length; i++) {
    const name = safeTraverse[i][0]
    assertDeepEqualIterative(viaIdentity[i], mapped[0], `${label} traverse Identity (${name}) versus map`)
    assert.equal(viaOption[i]._tag, 'Some', `${label} traverse Option (${name})`)
    assertDeepEqualIterative(viaOption[i].value, mapped[0], `${label} traverse Option (${name}) versus map`)
    assert.deepStrictEqual(viaNone[i], none, `${label} traverse Option with a None (${name})`)
  }
  console.log(`   ok ${label}`)
}

{
  const n = 1_000_000
  checkLarge(`List n=${n.toLocaleString('en-US')}`, buildList(n), n, listMap, listReduce, listTraverse)
}
{
  const depth = 200_000
  const expr = buildDeepExpr(depth)
  const { nodes, depth: measured } = measureExpr(expr)
  checkLarge(
    `deep Expr depth=${measured.toLocaleString('en-US')} nodes=${nodes.toLocaleString('en-US')}`,
    expr,
    nodes,
    exprMap,
    exprReduce,
    exprTraverse
  )
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('\n3. Where (a) overflows with the default stack size (largest input that still succeeds)')

function survives(thunk: () => unknown): boolean {
  try {
    thunk()
    return true
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

/** Largest n in [1, limit] for which `attempt(n)` does not overflow, assuming that is monotonic in n. */
function largestSurviving(attempt: (n: number) => unknown, limit = 4_000_000): number {
  let lo = 1
  let hi = 2
  while (hi < limit && survives(() => attempt(hi))) {
    lo = hi
    hi *= 2
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (survives(() => attempt(mid))) lo = mid
    else hi = mid
  }
  return lo
}

const inc = (a: number): number => a + 1
const probes: ReadonlyArray<readonly [string, (n: number) => unknown]> = [
  ['List map', n => mapListRec(buildList(n), inc)],
  ['List reduce', n => reduceListRec(buildList(n), 0, (b, a) => b + a)],
  ['List traverse Identity', n => traverseListRec(IdentityApplicative)(buildList(n), inc)],
  ['List traverse Option', n => traverseListRec(OptionApplicative)(buildList(n), a => some(a + 1))],
  ['deep Expr map', n => mapExprRec(buildDeepExpr(n), inc)],
  ['deep Expr map (a2, array inlined)', n => mapExprRecInline(buildDeepExpr(n), inc)],
  ['deep Expr reduce', n => reduceExprRec(buildDeepExpr(n), 0, (b, a) => b + a)],
  ['deep Expr traverse Identity', n => traverseExprRec(IdentityApplicative)(buildDeepExpr(n), inc)],
  ['deep Expr traverse Option', n => traverseExprRec(OptionApplicative)(buildDeepExpr(n), a => some(a + 1))]
]

// The limit depends on the size of each stack frame, which changes as V8 moves a function between its interpreter and
// its optimising compilers, so the search is repeated and the range reported.
const ROUNDS = 5
console.log(`   ${ROUNDS} searches each, in order; List: number of elements, Expr: depth of the spine`)
for (const [label, attempt] of probes) {
  const found: Array<number> = []
  for (let round = 0; round < ROUNDS; round++) found.push(largestSurviving(attempt))
  const list = found.map(n => n.toLocaleString('en-US')).join(', ')
  console.log(`   ${label.padEnd(36)} ${list}`)
}

// Keep the type import used and document the shape the probes rely on.
const _typeCheck: List<number> = buildList(0)
void _typeCheck

console.log('\nall checks passed')
