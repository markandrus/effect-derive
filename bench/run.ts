// Benchmark runner. Run with: node bench/run.ts            (every group, each in its own child process)
//                             node bench/run.ts --list     (print group ids)
//                             node bench/run.ts --filter=expr-map   (only groups whose id contains the text)
//                             node bench/run.ts --in-process        (no child processes, no forced GC)
//                             node bench/run.ts --no-gc             (child processes, but no forced GC between samples)
//                             node bench/run.ts --samples=31
//
//                             node bench/run.ts --filter=gen-       (only the generated code of the two modes)
//
// A "group" is one operation on one input; its variants are timed in the same process, round-robin, so that drift
// (thermal, GC state, background load) lands on all of them alike. Groups are isolated from each other in separate
// processes so that the type feedback V8 collects in one group does not change the code it generates for the next.

import { spawnSync } from 'node:child_process'
import os from 'node:os'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'

import * as recursiveExpr from '../example/Expr.derived.ts'
import * as recursiveList from '../example/List.derived.ts'
import * as trampolineExpr from '../example/trampoline/Expr.derived.ts'
import * as trampolineList from '../example/trampoline/List.derived.ts'
import type { Applicative as DerivedApplicative } from '../src/typeclass/Applicative.ts'
import { cata } from '../src/typeclass/Recursive.ts'
import { assertDeepEqualIterative, buildBalancedExpr, buildDeepExpr, buildList, measureExpr } from './data.ts'
import {
  IdentityApplicative,
  type IdentityTypeLambda,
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

// ---------------------------------------------------------------------------------------------------------------------
// Groups

type Variant = readonly [name: string, fn: () => unknown]

interface Group {
  readonly id: string
  readonly title: string
  /** Thread stack size in MB to run under (in a worker thread); undefined means the default main-thread stack. */
  readonly stackMb?: number
  /** Builds the input and returns the unit count plus the variants; called only in the process that runs the group. */
  readonly setup: () => { readonly units: number; readonly note?: string; readonly variants: ReadonlyArray<Variant> }
}

const inc = (a: number): number => a + 1
const add = (b: number, a: number): number => b + a
const incSome = (a: number) => some(a + 1)

const A = '(a) recursive'
const A2 = '(a2) recursive, array inlined'
const B = '(b) explicit stack'
const B2 = '(b2) single-pass loop'
const C = '(c) trampoline'

function listGroups(n: number, stackMb?: number): Array<Group> {
  const suffix = stackMb === undefined ? '' : `-stack${stackMb}`
  const size = n.toLocaleString('en-US')
  const where = stackMb === undefined ? '' : ` [${stackMb} MB stack]`
  const mk = (op: string, label: string, variants: (xs: ReturnType<typeof buildList>) => ReadonlyArray<Variant>) => ({
    id: `list-${op}-${n}${suffix}`,
    title: `List ${label}, n=${size}${where}`,
    stackMb,
    setup: () => {
      const xs = buildList(n)
      return { units: n, variants: variants(xs) }
    }
  })
  const travRecId = traverseListRec(IdentityApplicative)
  const travStackId = traverseListStack(IdentityApplicative)
  const travTrampId = traverseListTramp(IdentityApplicative)
  const travRecOpt = traverseListRec(OptionApplicative)
  const travStackOpt = traverseListStack(OptionApplicative)
  const travTrampOpt = traverseListTramp(OptionApplicative)
  return [
    mk('map', 'map', xs => [
      [A, () => mapListRec(xs, inc)],
      [B, () => mapListStack(xs, inc)],
      [B2, () => mapListLoop(xs, inc)],
      [C, () => mapListTramp(xs, inc)]
    ]),
    mk('reduce', 'reduce', xs => [
      [A, () => reduceListRec(xs, 0, add)],
      [B, () => reduceListStack(xs, 0, add)],
      [C, () => reduceListTramp(xs, 0, add)]
    ]),
    mk('traverse-identity', 'traverse (Identity)', xs => [
      [A, () => travRecId(xs, inc)],
      [B, () => travStackId(xs, inc)],
      [C, () => travTrampId(xs, inc)]
    ]),
    mk('traverse-option', 'traverse (Option)', xs => [
      [A, () => travRecOpt(xs, incSome)],
      [B, () => travStackOpt(xs, incSome)],
      [C, () => travTrampOpt(xs, incSome)]
    ])
  ]
}

function exprGroups(
  shape: string,
  label: string,
  build: () => ReturnType<typeof buildDeepExpr>,
  stackMb?: number
): Array<Group> {
  const suffix = stackMb === undefined ? '' : `-stack${stackMb}`
  const where = stackMb === undefined ? '' : ` [${stackMb} MB stack]`
  const mk = (
    op: string,
    opLabel: string,
    variants: (e: ReturnType<typeof buildDeepExpr>) => ReadonlyArray<Variant>
  ) => ({
    id: `expr-${op}-${shape}${suffix}`,
    title: `Expr ${opLabel}, ${label}${where}`,
    stackMb,
    setup: () => {
      const e = build()
      const { nodes, depth, kinds } = measureExpr(e)
      const mix = Object.entries(kinds)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')
      return { units: nodes, note: `${nodes} nodes, depth ${depth} (${mix})`, variants: variants(e) }
    }
  })
  const travRecId = traverseExprRec(IdentityApplicative)
  const travStackId = traverseExprStack(IdentityApplicative)
  const travTrampId = traverseExprTramp(IdentityApplicative)
  const travRecOpt = traverseExprRec(OptionApplicative)
  const travStackOpt = traverseExprStack(OptionApplicative)
  const travTrampOpt = traverseExprTramp(OptionApplicative)
  return [
    mk('map', 'map', e => [
      [A, () => mapExprRec(e, inc)],
      [A2, () => mapExprRecInline(e, inc)],
      [B, () => mapExprStack(e, inc)],
      [C, () => mapExprTramp(e, inc)]
    ]),
    mk('reduce', 'reduce', e => [
      [A, () => reduceExprRec(e, 0, add)],
      [A2, () => reduceExprRecInline(e, 0, add)],
      [B, () => reduceExprStack(e, 0, add)],
      [C, () => reduceExprTramp(e, 0, add)]
    ]),
    mk('traverse-identity', 'traverse (Identity)', e => [
      [A, () => travRecId(e, inc)],
      [B, () => travStackId(e, inc)],
      [C, () => travTrampId(e, inc)]
    ]),
    mk('traverse-option', 'traverse (Option)', e => [
      [A, () => travRecOpt(e, incSome)],
      [B, () => travStackOpt(e, incSome)],
      [C, () => travTrampOpt(e, incSome)]
    ])
  ]
}

// The generated code of the two --recursion modes, as checked in under example/, called through the instance objects
// as a user calls it. The hand-written (b) and (c) are timed in the same group, to see what generating costs. Every
// variant gets this file's applicatives, whose `map` is a plain function; the generated code only calls it data-first.
const identity = IdentityApplicative as unknown as DerivedApplicative<IdentityTypeLambda>
const option = OptionApplicative as unknown as DerivedApplicative<OptionTypeLambda>

const GR = 'generated, recursive'
const GT = 'generated, trampoline'
const HB = 'hand-written (b) explicit stack'
const HC = 'hand-written (c) trampoline'

function generatedListGroups(n: number, stackMb?: number): Array<Group> {
  const [rec, tramp] = [recursiveList, trampolineList].map(m => m.ListInstances)
  const hand = listGroups(n, stackMb)
  const variants = (xs: ReturnType<typeof buildList>): Array<ReadonlyArray<Variant>> => [
    [
      [GR, () => rec.Covariant.map(xs, inc)],
      [GT, () => tramp.Covariant.map(xs, inc)],
      [HB, () => mapListStack(xs, inc)],
      [HC, () => mapListTramp(xs, inc)]
    ],
    [
      [GR, () => rec.Foldable.reduce(xs, 0, add)],
      [GT, () => tramp.Foldable.reduce(xs, 0, add)],
      [HB, () => reduceListStack(xs, 0, add)],
      [HC, () => reduceListTramp(xs, 0, add)]
    ],
    [
      [GR, () => rec.Traversable.traverse(identity)(xs, inc)],
      [GT, () => tramp.Traversable.traverse(identity)(xs, inc)],
      [HB, () => traverseListStack(IdentityApplicative)(xs, inc)],
      [HC, () => traverseListTramp(IdentityApplicative)(xs, inc)]
    ],
    [
      [GR, () => rec.Traversable.traverse(option)(xs, incSome)],
      [GT, () => tramp.Traversable.traverse(option)(xs, incSome)],
      [HB, () => traverseListStack(OptionApplicative)(xs, incSome)],
      [HC, () => traverseListTramp(OptionApplicative)(xs, incSome)]
    ]
  ]
  return hand.map((group, op) => ({
    ...group,
    id: `gen-${group.id}`,
    title: `Generated: ${group.title}`,
    setup: () => ({ units: n, variants: variants(buildList(n))[op] })
  }))
}

/** `cata` over a List, summing it: the scheme recurses in recursive mode and runs on the trampoline in the other. */
function generatedCataGroup(n: number, stackMb?: number): Group {
  const sum = (layer: recursiveList.ListF<number, number>): number =>
    layer.type === 'Nil' ? 0 : layer.head + layer.tail
  const recursive = cata(recursiveList.ListInstances.Recursive<number>())(sum)
  const trampoline = cata(trampolineList.ListInstances.Recursive<number>())(sum)
  return {
    id: `gen-list-cata-${n}${stackMb === undefined ? '' : `-stack${stackMb}`}`,
    title: `Generated: List cata (sum), n=${n.toLocaleString('en-US')}${stackMb === undefined ? '' : ` [${stackMb} MB stack]`}`,
    stackMb,
    setup: () => {
      const xs = buildList(n)
      return {
        units: n,
        variants: [
          [GR, () => recursive(xs)],
          [GT, () => trampoline(xs)],
          ['generated, trampoline: reduce, for scale', () => trampolineList.ListInstances.Foldable.reduce(xs, 0, add)]
        ]
      }
    }
  }
}

function generatedExprGroups(
  shape: string,
  label: string,
  build: () => ReturnType<typeof buildDeepExpr>,
  stackMb?: number
): Array<Group> {
  const [rec, tramp] = [recursiveExpr, trampolineExpr].map(m => m.ExprInstances)
  const hand = exprGroups(shape, label, build, stackMb)
  const variants = (e: ReturnType<typeof buildDeepExpr>): Array<ReadonlyArray<Variant>> => [
    [
      [GR, () => rec.Covariant.map(e, inc)],
      [GT, () => tramp.Covariant.map(e, inc)],
      [HB, () => mapExprStack(e, inc)],
      [HC, () => mapExprTramp(e, inc)]
    ],
    [
      [GR, () => rec.Foldable.reduce(e, 0, add)],
      [GT, () => tramp.Foldable.reduce(e, 0, add)],
      [HB, () => reduceExprStack(e, 0, add)],
      [HC, () => reduceExprTramp(e, 0, add)]
    ],
    [
      [GR, () => rec.Traversable.traverse(identity)(e, inc)],
      [GT, () => tramp.Traversable.traverse(identity)(e, inc)],
      [HB, () => traverseExprStack(IdentityApplicative)(e, inc)],
      [HC, () => traverseExprTramp(IdentityApplicative)(e, inc)]
    ],
    [
      [GR, () => rec.Traversable.traverse(option)(e, incSome)],
      [GT, () => tramp.Traversable.traverse(option)(e, incSome)],
      [HB, () => traverseExprStack(OptionApplicative)(e, incSome)],
      [HC, () => traverseExprTramp(OptionApplicative)(e, incSome)]
    ]
  ]
  return hand.map((group, op) => ({
    ...group,
    id: `gen-${group.id}`,
    title: `Generated: ${group.title}`,
    setup: () => {
      const e = build()
      return { ...group.setup(), variants: variants(e)[op] }
    }
  }))
}

function arrayGroup(arrays: number, length: number): Group {
  return {
    id: `array-map-${arrays}x${length}`,
    title: `Array map alone, ${arrays.toLocaleString('en-US')} array(s) of ${length.toLocaleString('en-US')} numbers`,
    setup: () => {
      const inputs = Array.from({ length: arrays }, (_, i) => Array.from({ length }, (_, j) => i + j))
      const over = (map: (xs: ReadonlyArray<number>, f: (a: number) => number) => ReadonlyArray<number>) => () => {
        let last: ReadonlyArray<number> = inputs[0]
        let total = 0
        for (let i = 0; i < inputs.length; i++) {
          last = map(inputs[i], inc)
          total += last[last.length - 1]
        }
        return total + last.length
      }
      return {
        units: arrays * length,
        variants: [
          ['instance: dual(self.map(a => f(a)))', over(arrayMapInstance)],
          ['self.map(a => f(a))', over(arrayMapNative)],
          ['for-loop, push', over(arrayMapLoopPush)],
          ['for-loop, preallocated', over(arrayMapLoopPrealloc)]
        ]
      }
    }
  }
}

const BIG_STACK_MB = 900

const groups: ReadonlyArray<Group> = [
  ...listGroups(10),
  ...listGroups(1_000),
  ...listGroups(100_000),
  ...listGroups(1_000_000),
  // (a) cannot run the two large sizes on the default stack; these repeat them in a worker thread with a big stack so
  // that there is a recursive baseline to compare against.
  ...listGroups(100_000, BIG_STACK_MB),
  ...listGroups(1_000_000, BIG_STACK_MB),
  ...exprGroups('balanced-1k', 'balanced, ~1,000 nodes', () => buildBalancedExpr(1_000, 11)),
  ...exprGroups('balanced-100k', 'balanced, ~100,000 nodes', () => buildBalancedExpr(100_000, 12)),
  ...exprGroups('deep-2k', 'deep and narrow, spine depth 2,000', () => buildDeepExpr(2_000)),
  ...exprGroups('deep-200k', 'deep and narrow, spine depth 200,000', () => buildDeepExpr(200_000)),
  ...exprGroups('deep-200k', 'deep and narrow, spine depth 200,000', () => buildDeepExpr(200_000), BIG_STACK_MB),
  arrayGroup(25_000, 4),
  arrayGroup(100, 1_000),
  arrayGroup(1, 100_000),
  ...generatedListGroups(10),
  ...generatedListGroups(1_000),
  ...generatedListGroups(100_000),
  ...generatedListGroups(1_000_000),
  ...generatedListGroups(100_000, BIG_STACK_MB),
  ...generatedListGroups(1_000_000, BIG_STACK_MB),
  generatedCataGroup(10),
  generatedCataGroup(1_000),
  generatedCataGroup(100_000),
  generatedCataGroup(1_000_000),
  generatedCataGroup(1_000_000, BIG_STACK_MB),
  ...generatedExprGroups('balanced-1k', 'balanced, ~1,000 nodes', () => buildBalancedExpr(1_000, 11)),
  ...generatedExprGroups('balanced-100k', 'balanced, ~100,000 nodes', () => buildBalancedExpr(100_000, 12)),
  ...generatedExprGroups('deep-2k', 'deep and narrow, spine depth 2,000', () => buildDeepExpr(2_000)),
  ...generatedExprGroups('deep-200k', 'deep and narrow, spine depth 200,000', () => buildDeepExpr(200_000)),
  ...generatedExprGroups(
    'deep-200k',
    'deep and narrow, spine depth 200,000',
    () => buildDeepExpr(200_000),
    BIG_STACK_MB
  )
]

// ---------------------------------------------------------------------------------------------------------------------
// Measuring

interface Row {
  readonly variant: string
  /** ns per unit for each timed sample, or null if the variant overflowed the stack. */
  readonly samples: ReadonlyArray<number> | null
  readonly reps: number
}

interface GroupResult {
  readonly id: string
  readonly title: string
  readonly units: number
  readonly note?: string
  readonly rows: ReadonlyArray<Row>
}

interface Options {
  readonly samples: number
  readonly forceGc: boolean
}

// Results are written here so that the optimiser cannot discard the work that produced them.
let sink: unknown
let sinkChecks = 0

function consume(value: unknown): void {
  sink = value
  if (value !== null && typeof value === 'object') sinkChecks += Object.keys(value).length
  else if (typeof value === 'number') sinkChecks += value & 1
}

const now = (): number => Number(process.hrtime.bigint())

const WARMUP_NS = 300e6
const WARMUP_MIN_CALLS = 10
const SAMPLE_TARGET_NS = 8e6

function runGroup(group: Group, options: Options): GroupResult {
  const { units, note, variants } = group.setup()
  const gc = options.forceGc ? (globalThis as { gc?: () => void }).gc : undefined

  const live: Array<{ name: string; fn: () => unknown; reps: number; samples: Array<number> }> = []
  const rows: Array<Row> = []

  let reference: { name: string; value: unknown } | undefined

  for (const [name, fn] of variants) {
    // A variant that cannot run this input at all is reported as such instead of being timed.
    let value: unknown
    try {
      value = fn()
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      rows.push({ variant: name, samples: null, reps: 0 })
      continue
    }
    // Refuse to time variants that disagree: every variant in a group must compute the same value.
    if (reference === undefined) reference = { name, value }
    else assertDeepEqualIterative(value, reference.value, `${group.id}: ${name} versus ${reference.name}`)
    value = undefined
    // Warm up: let V8 collect feedback and optimise.
    const start = now()
    let calls = 0
    while (calls < WARMUP_MIN_CALLS || now() - start < WARMUP_NS) {
      consume(fn())
      calls++
    }
    // Calibrate: enough repetitions per sample that the timer resolution and call overhead do not matter.
    const probe: Array<number> = []
    for (let i = 0; i < 5; i++) {
      const t0 = now()
      consume(fn())
      probe.push(now() - t0)
    }
    probe.sort((x, y) => x - y)
    const reps = Math.max(1, Math.ceil(SAMPLE_TARGET_NS / Math.max(1, probe[2])))
    const entry = { name, fn, reps, samples: [] }
    live.push(entry)
    rows.push({ variant: name, samples: entry.samples, reps })
  }

  // Warm up once more with every variant in play, so that no variant is measured with feedback the others then change.
  for (let round = 0; round < 3; round++) {
    for (const v of live) for (let i = 0; i < v.reps; i++) consume(v.fn())
  }

  reference = undefined
  for (let s = 0; s < options.samples; s++) {
    for (const v of live) {
      sink = undefined
      gc?.()
      const { fn, reps } = v
      const t0 = now()
      for (let i = 0; i < reps; i++) consume(fn())
      const elapsed = now() - t0
      v.samples.push(elapsed / reps / units)
    }
  }
  if (sink === undefined && sinkChecks < 0) throw new Error('unreachable: results were not consumed')
  return { id: group.id, title: group.title, units, note, rows }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reporting

function quantile(sorted: ReadonlyArray<number>, q: number): number {
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

function fmt(ns: number): string {
  if (ns >= 100) return ns.toFixed(0)
  if (ns >= 10) return ns.toFixed(1)
  return ns.toFixed(2)
}

const COLUMNS = ['variant', 'median', 'min', 'q1', 'q3', 'max', 'IQR/med', 'time vs first', 'reps'] as const

function report(result: GroupResult, samples: number): string {
  const lines: Array<Array<string>> = [[...COLUMNS]]
  let baseline: number | undefined
  let first = true
  for (const row of result.rows) {
    if (row.samples === null) {
      lines.push([row.variant, 'stack overflow', '', '', '', '', '', '', ''])
      first = false
      continue
    }
    const sorted = [...row.samples].sort((x, y) => x - y)
    const median = quantile(sorted, 0.5)
    const q1 = quantile(sorted, 0.25)
    const q3 = quantile(sorted, 0.75)
    if (first) baseline = median
    first = false
    lines.push([
      row.variant,
      fmt(median),
      fmt(sorted[0]),
      fmt(q1),
      fmt(q3),
      fmt(sorted[sorted.length - 1]),
      (((q3 - q1) / median) * 100).toFixed(1) + '%',
      baseline === undefined ? 'n/a' : (median / baseline).toFixed(2) + 'x',
      String(row.reps)
    ])
  }
  const widths = COLUMNS.map((_, c) => Math.max(...lines.map(line => line[c].length)))
  const body = lines
    .map(line => line.map((cell, c) => (c === 0 ? cell.padEnd(widths[c]) : cell.padStart(widths[c]))).join('  '))
    .map(line => '  ' + line.trimEnd())
  const unit = /^(gen-)?(list|array)/.test(result.id) ? 'element' : 'node'
  const header = `${result.title}   (ns per ${unit}, ${samples} samples${result.note ? '; ' + result.note : ''})`
  return [header, ...body].join('\n')
}

// ---------------------------------------------------------------------------------------------------------------------
// Entry points

function parseArgs(argv: ReadonlyArray<string>) {
  const get = (name: string): string | undefined => {
    const hit = argv.find(arg => arg.startsWith(`--${name}=`))
    return hit?.slice(name.length + 3)
  }
  return {
    list: argv.includes('--list'),
    inProcess: argv.includes('--in-process'),
    noGc: argv.includes('--no-gc'),
    filter: get('filter'),
    group: get('group'),
    samples: Number(get('samples') ?? 21)
  }
}

function findGroup(id: string): Group {
  const group = groups.find(g => g.id === id)
  if (group === undefined) throw new Error(`no such group: ${id}`)
  return group
}

/** Runs one group in this process, moving to a worker thread first if the group asks for a bigger stack. */
function runGroupHere(group: Group, options: Options): Promise<GroupResult> {
  if (group.stackMb === undefined) return Promise.resolve(runGroup(group, options))
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { id: group.id, options },
      resourceLimits: { stackSizeMb: group.stackMb, maxOldGenerationSizeMb: 8192 }
    })
    worker.once('message', resolve)
    worker.once('error', reject)
  })
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))

  if (args.list) {
    for (const g of groups) console.log(g.id)
    return
  }

  // Child process: run one group, print JSON.
  if (args.group !== undefined) {
    const forceGc = !args.noGc && typeof (globalThis as { gc?: unknown }).gc === 'function'
    const result = await runGroupHere(findGroup(args.group), { samples: args.samples, forceGc })
    process.stdout.write(JSON.stringify({ result }) + '\n')
    return
  }

  const selected = groups.filter(g => args.filter === undefined || g.id.includes(args.filter))
  const gcMode = args.inProcess ? 'none forced' : args.noGc ? 'none forced' : 'forced before every sample'
  console.log(`node ${process.version}, ${os.cpus()[0].model}, ${os.cpus().length} cores, ${process.platform}`)
  console.log(
    `${args.samples} timed samples per variant after warm-up; ` +
      `${args.inProcess ? 'all groups in one process' : 'one child process per group'}; GC: ${gcMode}`
  )
  console.log('Columns are ns per element/node. "time vs first" is median time relative to the first timed row,')
  console.log('so 2.00x means twice as slow as that row and 0.50x twice as fast.\n')

  for (const group of selected) {
    let result: GroupResult
    if (args.inProcess) {
      result = await runGroupHere(group, { samples: args.samples, forceGc: false })
    } else {
      const childArgs = [
        '--disable-warning=ExperimentalWarning',
        '--expose-gc',
        '--max-old-space-size=8192',
        import.meta.filename,
        `--group=${group.id}`,
        `--samples=${args.samples}`,
        ...(args.noGc ? ['--no-gc'] : [])
      ]
      const child = spawnSync(process.execPath, childArgs, { encoding: 'utf8', maxBuffer: 1 << 26 })
      if (child.status !== 0) {
        console.log(`${group.title}\n  FAILED (exit ${child.status}, signal ${child.signal})\n${child.stderr}\n`)
        continue
      }
      result = JSON.parse(child.stdout.trim().split('\n').pop() as string).result
    }
    console.log(report(result, args.samples) + '\n')
  }
}

if (isMainThread) {
  await main()
} else {
  const { id, options } = workerData as { id: string; options: Options }
  parentPort?.postMessage(runGroup(findGroup(id), options))
}
