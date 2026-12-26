// node bench/explicit/run.ts [--filter=text] [--runs=3] [--samples=15] [--list]
//
// Times the generated recursive code (example/), the generated trampoline code (example/trampoline/) and the
// hand-written explicit-stack code of this directory on the same inputs. Every group (one operation on one input)
// runs in a child process of its own, `--runs` times, each a fresh process. See README.md for the method.

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { ExprFInstances, ExprInstances } from '../../example/Expr.derived.ts'
import type { ExprF, ExprTypeLambda } from '../../example/Expr.derived.ts'
import type { Expr } from '../../example/Expr.ts'
import { ListFInstances, ListInstances } from '../../example/List.derived.ts'
import type { ListF, ListTypeLambda } from '../../example/List.derived.ts'
import type { List } from '../../example/List.ts'
import { PingInstances } from '../../example/Ping.derived.ts'
import type { PingTypeLambda } from '../../example/Ping.derived.ts'
import { ChainInstances } from '../../example/Wrapped.derived.ts'
import type { ChainTypeLambda } from '../../example/Wrapped.derived.ts'
import { ExprInstances as ExprTramp } from '../../example/trampoline/Expr.derived.ts'
import { ListInstances as ListTramp } from '../../example/trampoline/List.derived.ts'
import { PingInstances as PingTramp } from '../../example/trampoline/Ping.derived.ts'
import { ChainInstances as ChainTramp } from '../../example/trampoline/Wrapped.derived.ts'
import { IdentityApplicative } from '../../src/instances/Identity.ts'
import { make as makeCovariant } from '../../src/typeclass/Covariant.ts'
import { make as makeFoldable } from '../../src/typeclass/Foldable.ts'
import { cata as cataSrc } from '../../src/typeclass/Recursive.ts'
import { make as makeTraversable } from '../../src/typeclass/Traversable.ts'
import { assertDeepEqualIterative, buildBalancedExpr, buildDeepExpr, buildList } from '../data.ts'
import { mapChain, reduceChain } from './Chain.ts'
import { mapExpr, reduceExpr, traverseExpr } from './Expr.ts'
import { mapList, reduceList, traverseList } from './List.ts'
import { mapPing, reducePing, traversePing } from './PingPong.ts'
import { buildChain, buildPing } from './data.ts'
import { cata as cataExplicit } from './schemes.ts'

// The explicit-stack functions wrapped the way generated code wraps its own, so that all three pay for `dual`.
const ListExplicit = {
  Covariant: makeCovariant<ListTypeLambda>(mapList),
  Foldable: makeFoldable<ListTypeLambda>(reduceList),
  Traversable: makeTraversable<ListTypeLambda>(traverseList)
}
const ExprExplicit = {
  Covariant: makeCovariant<ExprTypeLambda>(mapExpr),
  Foldable: makeFoldable<ExprTypeLambda>(reduceExpr),
  Traversable: makeTraversable<ExprTypeLambda>(traverseExpr)
}
const PingExplicit = {
  Covariant: makeCovariant<PingTypeLambda>(mapPing),
  Foldable: makeFoldable<PingTypeLambda>(reducePing),
  Traversable: makeTraversable<PingTypeLambda>(traversePing)
}
const ChainExplicit = {
  Covariant: makeCovariant<ChainTypeLambda>(mapChain),
  Foldable: makeFoldable<ChainTypeLambda>(reduceChain)
}

const inc = (a: number): number => a + 1
const add = (b: number, a: number): number => b + a

type Variant = { name: 'recursive' | 'trampoline' | 'explicit'; run: () => unknown }
type Group = { id: string; title: string; units: number; variants: () => Array<Variant> }

/** Recursion deeper than this overflows the default stack somewhere, so the recursive variant is left out. */
const RECURSIVE_LIMIT = 2_000

function three<T>(
  id: string,
  title: string,
  units: number,
  depth: number,
  input: () => T,
  run: (impl: 'recursive' | 'trampoline' | 'explicit', input: T) => unknown
): Group {
  return {
    id,
    title,
    units,
    variants: () => {
      const value = input()
      const names = ['recursive', 'trampoline', 'explicit'] as const
      return names
        .filter(name => name !== 'recursive' || depth <= RECURSIVE_LIMIT)
        .map(name => ({ name, run: () => run(name, value) }))
    }
  }
}

const pick = <I>(impl: 'recursive' | 'trampoline' | 'explicit', recursive: I, trampoline: I, explicit: I): I =>
  impl === 'recursive' ? recursive : impl === 'trampoline' ? trampoline : explicit

const fmt = (n: number): string => n.toLocaleString('en-US')

const groups: Array<Group> = []

for (const n of [10, 100, 1_000, 100_000, 1_000_000]) {
  const input = (): List<number> => buildList(n)
  groups.push(
    three(`list-map-${n}`, `List map, n=${fmt(n)}`, n, n, input, (impl, list) =>
      pick(impl, ListInstances, ListTramp, ListExplicit).Covariant.map(list, inc)
    ),
    three(`list-reduce-${n}`, `List reduce, n=${fmt(n)}`, n, n, input, (impl, list) =>
      pick(impl, ListInstances, ListTramp, ListExplicit).Foldable.reduce(list, 0, add)
    ),
    three(`list-traverse-${n}`, `List traverse (Identity), n=${fmt(n)}`, n, n, input, (impl, list) =>
      pick(impl, ListInstances, ListTramp, ListExplicit).Traversable.traverse(IdentityApplicative)(list, inc)
    )
  )
}

function exprGroups(id: string, title: string, nodes: number, depth: number, input: () => Expr<number>): void {
  groups.push(
    three(`${id}-map`, `${title}: map`, nodes, depth, input, (impl, expr) =>
      pick(impl, ExprInstances, ExprTramp, ExprExplicit).Covariant.map(expr, inc)
    ),
    three(`${id}-reduce`, `${title}: reduce`, nodes, depth, input, (impl, expr) =>
      pick(impl, ExprInstances, ExprTramp, ExprExplicit).Foldable.reduce(expr, 0, add)
    ),
    three(`${id}-traverse`, `${title}: traverse (Identity)`, nodes, depth, input, (impl, expr) =>
      pick(impl, ExprInstances, ExprTramp, ExprExplicit).Traversable.traverse(IdentityApplicative)(expr, inc)
    )
  )
}
for (const n of [10, 100, 1_000, 100_000]) {
  exprGroups(`expr-balanced-${n}`, `Expr, balanced, ${fmt(n)} nodes`, n, 50, () => buildBalancedExpr(n))
}
for (const depth of [1_000, 100_000]) {
  // buildDeepExpr: two nodes for every level but the last, on average, plus the leaf.
  const input = (): Expr<number> => buildDeepExpr(depth)
  let nodes = 1
  for (let i = 0; i < depth; i++) nodes += i % 3 === 0 ? 1 : i % 3 === 1 ? 3 : 2
  exprGroups(`expr-deep-${depth}`, `Expr, a spine ${fmt(depth)} deep (${fmt(nodes)} nodes)`, nodes, depth, input)
}

for (const n of [10, 1_000, 100_000]) {
  const input = () => buildPing(n)
  groups.push(
    three(`ping-map-${n}`, `Ping/Pong map, n=${fmt(n)}`, n, n, input, (impl, ping) =>
      pick(impl, PingInstances, PingTramp, PingExplicit).Covariant.map(ping, inc)
    ),
    three(`ping-reduce-${n}`, `Ping/Pong reduce, n=${fmt(n)}`, n, n, input, (impl, ping) =>
      pick(impl, PingInstances, PingTramp, PingExplicit).Foldable.reduce(ping, 0, add)
    ),
    three(`ping-traverse-${n}`, `Ping/Pong traverse (Identity), n=${fmt(n)}`, n, n, input, (impl, ping) =>
      pick(impl, PingInstances, PingTramp, PingExplicit).Traversable.traverse(IdentityApplicative)(ping, inc)
    )
  )
}

for (const n of [10, 1_000, 100_000]) {
  // 'mixed' goes through Slot, Record and Option in turn; a third of the nodes have an extra leaf.
  const input = () => buildChain(n, 'mixed')
  const nodes = n + Math.floor((n + 3) / 6)
  groups.push(
    three(`chain-map-${n}`, `Chain (through Slot, Record, Option) map, ${fmt(n)} deep`, nodes, n, input, (impl, c) =>
      pick(impl, ChainInstances, ChainTramp, ChainExplicit).Covariant.map(c, inc)
    ),
    three(`chain-reduce-${n}`, `Chain reduce, ${fmt(n)} deep`, nodes, n, input, (impl, c) =>
      pick(impl, ChainInstances, ChainTramp, ChainExplicit).Foldable.reduce(c, 0, add)
    )
  )
}

// cata: src/typeclass's with the recursive instance (plain recursion), the same with the trampoline instance
// (mapKK), and ./schemes.ts with the recursive instance and its Foldable.
const sumLayer = (layer: ListF<number, number>): number => (layer.type === 'Nil' ? 0 : layer.head + layer.tail)
const cataList = {
  recursive: cataSrc(ListInstances.Recursive<number>())(sumLayer),
  trampoline: cataSrc(ListTramp.Recursive<number>())(sumLayer),
  explicit: cataExplicit(ListInstances.Recursive<number>(), ListFInstances.Foldable)(sumLayer)
}
for (const n of [10, 1_000, 100_000]) {
  groups.push(
    three(
      `cata-list-${n}`,
      `cata (sum) over List, n=${fmt(n)}`,
      n,
      n,
      () => buildList(n) as List<number>,
      (impl, l) => cataList[impl](l)
    )
  )
}
const sizeLayer = (layer: ExprF<number, number>): number => {
  switch (layer.type) {
    case 'Neg':
      return 1 + layer.arg
    case 'Add': {
      let total = 1
      for (const arg of layer.args) total += arg
      return total
    }
    case 'Let':
      return 1 + layer.value + layer.body
    default:
      return 1
  }
}
const cataExpr = {
  recursive: cataSrc(ExprInstances.Recursive<number>())(sizeLayer),
  trampoline: cataSrc(ExprTramp.Recursive<number>())(sizeLayer),
  explicit: cataExplicit(ExprInstances.Recursive<number>(), ExprFInstances.Foldable)(sizeLayer)
}
for (const n of [10, 1_000, 100_000]) {
  groups.push(
    three(
      `cata-expr-${n}`,
      `cata (size) over a balanced Expr, ${fmt(n)} nodes`,
      n,
      50,
      () => buildBalancedExpr(n) as Expr<number>,
      (impl, e) => cataExpr[impl](e)
    )
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Child: time one group

type Timing = { name: string; samples: Array<number> }

let sink: unknown

function timeGroup(group: Group, sampleCount: number): Array<Timing> {
  const variants = group.variants()
  const gc: (() => void) | undefined = (globalThis as { gc?: () => void }).gc

  // Agreement first: a variant that returns something else is not worth timing.
  const expected = variants[0].run()
  for (const variant of variants.slice(1))
    assertDeepEqualIterative(variant.run(), expected, `${group.id} ${variant.name}`)

  const reps = variants.map(variant => {
    // Warm up: at least 10 calls and 300 ms.
    const start = performance.now()
    for (let calls = 0; calls < 10 || performance.now() - start < 300; calls++) sink = variant.run()
    // Calibrate: one sample is about 8 ms, or one call.
    const t0 = performance.now()
    let calls = 0
    while (performance.now() - t0 < 40) {
      sink = variant.run()
      calls++
    }
    const perCall = (performance.now() - t0) / calls
    return Math.max(1, Math.round(8 / perCall))
  })

  const timings: Array<Timing> = variants.map(variant => ({ name: variant.name, samples: [] }))
  for (let s = 0; s < sampleCount; s++) {
    for (let v = 0; v < variants.length; v++) {
      const { run } = variants[v]
      const n = reps[v]
      gc?.()
      const t0 = performance.now()
      for (let i = 0; i < n; i++) sink = run()
      const elapsed = performance.now() - t0
      timings[v].samples.push((elapsed * 1e6) / n / group.units)
    }
  }
  if (sink === undefined) throw new Error('nothing was computed')
  return timings
}

// ---------------------------------------------------------------------------------------------------------------------
// Parent: run every group in fresh processes and print one table

const args = new Map(
  process.argv.slice(2).map((arg): [string, string] => {
    const [key, value = ''] = arg.replace(/^--/, '').split('=')
    return [key, value]
  })
)
const sampleCount = Number(args.get('samples') ?? 15)
const runs = Number(args.get('runs') ?? 3)

const median = (xs: ReadonlyArray<number>): number => {
  const sorted = [...xs].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const quartile = (xs: ReadonlyArray<number>, q: number): number => {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}
const sig = (x: number): string => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2))

const childGroup = args.get('group')
if (childGroup !== undefined) {
  const group = groups.find(g => g.id === childGroup)
  if (group === undefined) throw new Error(`no group ${childGroup}`)
  process.stdout.write(JSON.stringify(timeGroup(group, sampleCount)))
} else if (args.has('list')) {
  for (const group of groups) console.log(group.id)
} else {
  const filter = args.get('filter') ?? ''
  const selected = groups.filter(group => group.id.includes(filter))
  console.log(`node ${process.version}, ${process.arch}; ${runs} runs of ${sampleCount} samples per variant, each run`)
  console.log('a fresh process; GC forced before every sample. ns are per element or node: the median of the')
  console.log('runs, each the median of its samples. "x rec" and "x tramp" are the time relative to the recursive')
  console.log('and the trampoline variant, lowest and highest of the runs. IQR is the widest (q3 - q1) / median.')
  console.log('')
  const self = fileURLToPath(import.meta.url)
  for (const group of selected) {
    const perRun: Array<Array<Timing>> = []
    for (let r = 0; r < runs; r++) {
      const child = spawnSync(
        process.execPath,
        [
          '--expose-gc',
          '--disable-warning=ExperimentalWarning',
          self,
          `--group=${group.id}`,
          `--samples=${sampleCount}`
        ],
        { encoding: 'utf8', maxBuffer: 1 << 26 }
      )
      if (child.status !== 0) throw new Error(`${group.id} failed:\n${child.stderr}`)
      perRun.push(JSON.parse(child.stdout))
    }
    console.log(group.title)
    console.log('  variant          ns   x rec          x tramp        IQR')
    const medians = (name: string): Array<number> | undefined => {
      if (!perRun[0].some(t => t.name === name)) return undefined
      return perRun.map(timings => median(timings.find(t => t.name === name)?.samples ?? []))
    }
    const range = (mine: Array<number>, base: Array<number> | undefined): string => {
      if (base === undefined) return '-'.padEnd(13)
      const ratios = mine.map((m, r) => m / base[r])
      return `${Math.min(...ratios).toFixed(2)}-${Math.max(...ratios).toFixed(2)}x`.padEnd(13)
    }
    const rec = medians('recursive')
    const tramp = medians('trampoline')
    for (const { name } of perRun[0]) {
      const mine = medians(name) ?? []
      const iqr = Math.max(
        ...perRun.map(timings => {
          const samples = timings.find(t => t.name === name)?.samples ?? []
          return (quartile(samples, 0.75) - quartile(samples, 0.25)) / median(samples)
        })
      )
      console.log(
        `  ${name.padEnd(11)} ${sig(median(mine)).padStart(7)}   ${range(mine, rec)}  ${range(mine, tramp)}  ${(iqr * 100).toFixed(0)}%`
      )
    }
    console.log('')
  }
}
