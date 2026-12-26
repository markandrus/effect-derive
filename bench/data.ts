// Input builders and an iterative structural equality. All builders are iterative or bounded-depth, and deterministic.

import type { Expr, List } from './impl.ts'

export function buildList(n: number): List<number> {
  let acc: List<number> = { type: 'Nil' }
  for (let i = n - 1; i >= 0; i--) acc = { type: 'Cons', head: i, tail: acc }
  return acc
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A balanced tree with exactly `budget` nodes. Inner nodes are Add (about 60%, fan-out 3 to 5), Let (25%) and
 * Neg (15%); leaves alternate between Lit and Var. Recursion depth is logarithmic in `budget`.
 */
export function buildBalancedExpr(budget: number, seed = 1): Expr<number> {
  const rand = mulberry32(seed)
  let id = 0
  const leaf = (): Expr<number> => {
    const ann = id++
    return ann % 2 === 0 ? { type: 'Lit', ann, value: ann } : { type: 'Var', ann, name: 'x' + (ann % 7) }
  }
  const gen = (n: number): Expr<number> => {
    if (n <= 1) return leaf()
    const ann = id++
    const rest = n - 1
    const r = rand()
    if (r < 0.15 || rest === 1) return { type: 'Neg', ann, arg: gen(rest) }
    if (r < 0.4 || rest === 2) {
      const left = Math.floor(rest / 2)
      return { type: 'Let', ann, name: 'x' + (ann % 7), value: gen(left), body: gen(rest - left) }
    }
    const fanOut = Math.min(rest, 3 + Math.floor(rand() * 3))
    const args: Array<Expr<number>> = []
    let remaining = rest
    for (let i = 0; i < fanOut; i++) {
      const share = Math.floor(remaining / (fanOut - i))
      args.push(gen(share))
      remaining -= share
    }
    return { type: 'Add', ann, args }
  }
  return gen(budget)
}

/**
 * A deep, narrow tree built bottom-up in a loop. The spine has `depth` inner nodes cycling through Neg, Add (the spine
 * child sits between two leaves) and Let (leaf value, spine body), so it exercises every recursive position.
 */
export function buildDeepExpr(depth: number): Expr<number> {
  let id = 0
  const leaf = (): Expr<number> => {
    const ann = id++
    return ann % 2 === 0 ? { type: 'Lit', ann, value: ann } : { type: 'Var', ann, name: 'x' + (ann % 7) }
  }
  let acc = leaf()
  for (let i = 0; i < depth; i++) {
    const ann = id++
    switch (i % 3) {
      case 0:
        acc = { type: 'Neg', ann, arg: acc }
        break
      case 1:
        acc = { type: 'Add', ann, args: [leaf(), acc, leaf()] }
        break
      default:
        acc = { type: 'Let', ann, name: 'x' + (ann % 7), value: leaf(), body: acc }
        break
    }
  }
  return acc
}

/** Node count and maximum depth, computed without recursion. */
export function measureExpr(root: Expr<unknown>): { nodes: number; depth: number; kinds: Record<string, number> } {
  const stack: Array<[Expr<unknown>, number]> = [[root, 1]]
  const kinds: Record<string, number> = { Lit: 0, Var: 0, Neg: 0, Add: 0, Let: 0 }
  let nodes = 0
  let depth = 0
  while (stack.length > 0) {
    const [node, d] = stack.pop() as [Expr<unknown>, number]
    nodes++
    kinds[node.type]++
    if (d > depth) depth = d
    switch (node.type) {
      case 'Neg':
        stack.push([node.arg, d + 1])
        break
      case 'Add':
        for (const arg of node.args) stack.push([arg, d + 1])
        break
      case 'Let':
        stack.push([node.value, d + 1], [node.body, d + 1])
        break
    }
  }
  return { nodes, depth, kinds }
}

/** Structural equality over plain objects, arrays and primitives, without recursion. Throws on the first difference. */
export function assertDeepEqualIterative(actual: unknown, expected: unknown, label: string): void {
  const stack: Array<[unknown, unknown]> = [[actual, expected]]
  let visited = 0
  while (stack.length > 0) {
    const [x, y] = stack.pop() as [unknown, unknown]
    visited++
    if (Object.is(x, y)) continue
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) {
      throw new Error(`${label}: values differ after ${visited} comparisons: ${String(x)} vs ${String(y)}`)
    }
    if (Array.isArray(x) !== Array.isArray(y)) throw new Error(`${label}: array versus object`)
    const xs = Object.keys(x)
    const ys = Object.keys(y)
    if (xs.length !== ys.length) throw new Error(`${label}: key counts differ (${xs.join()} vs ${ys.join()})`)
    for (const key of xs) {
      if (!Object.hasOwn(y, key)) throw new Error(`${label}: missing key ${key}`)
      stack.push([(x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key]])
    }
  }
}
