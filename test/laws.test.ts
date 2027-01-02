import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'
import { ana, apo, futu, mana, mapo, mfutu } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import {
  ana as anaFamily,
  apo as apoFamily,
  futu as futuFamily,
  mana as manaFamily,
  mapo as mapoFamily,
  mfutu as mfutuFamily
} from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import { make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { toArray } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import {
  cata,
  chrono,
  coelgot,
  elgot,
  histo,
  hylo,
  mcata,
  mhisto,
  mpara,
  mzygo,
  para,
  zygo
} from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import {
  cata as cataFamily,
  chrono as chronoFamily,
  coelgot as coelgotFamily,
  elgot as elgotFamily,
  histo as histoFamily,
  hylo as hyloFamily,
  mcata as mcataFamily,
  mhisto as mhistoFamily,
  mpara as mparaFamily,
  mzygo as mzygoFamily,
  para as paraFamily,
  type Zipped,
  zygo as zygoFamily
} from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'

import { CodecInstances, HandlerInstances, PredicateInstances } from '../example/Codec.derived.ts'
import type { Codec, Handler, Predicate } from '../example/Codec.ts'
import {
  anaExpr,
  cataExpr,
  type ExprCofree,
  type ExprF,
  ExprFInstances,
  type ExprFTypeLambda,
  ExprInstances,
  type ExprTypeLambda,
  histoExpr,
  reduceExprF
} from '../example/Expr.derived.ts'
import type { Expr } from '../example/Expr.ts'
import {
  anaPeano,
  apoPeano,
  cataPeano,
  chronoPeano,
  coelgotPeano,
  elgotPeano,
  futuPeano,
  histoPeano,
  hyloPeano,
  manaPeano,
  mapoPeano,
  mapPeanoF,
  mcataPeano,
  mfutuPeano,
  mhistoPeano,
  mparaPeano,
  mzygoPeano,
  type PeanoCofree,
  type PeanoF,
  PeanoFInstances,
  type PeanoFree,
  PeanoInstances,
  paraPeano,
  zygoPeano
} from '../example/Peano.derived.ts'
import type { Peano } from '../example/Peano.ts'
import { RuleInstances } from '../example/Rule.derived.ts'
import type { Rule } from '../example/Rule.ts'
import {
  anaSyntax,
  apoSyntax,
  cataSyntax,
  chronoSyntax,
  coelgotSyntax,
  elgotSyntax,
  futuSyntax,
  histoSyntax,
  hyloSyntax,
  manaSyntax,
  mapoSyntax,
  mapSyntaxExprF,
  mapSyntaxStmtF,
  mcataSyntax,
  mfutuSyntax,
  mhistoSyntax,
  mparaSyntax,
  mzygoSyntax,
  paraSyntax,
  reduceSyntaxExprF,
  type SyntaxCofree,
  type SyntaxExprF,
  SyntaxFInstances,
  type SyntaxFree,
  type SyntaxFTypeLambda,
  SyntaxInstances,
  type SyntaxLayer,
  type SyntaxSorts,
  type SyntaxStmtF,
  zygoSyntax
} from '../example/Syntax.derived.ts'
import type * as Syntax from '../example/Syntax.ts'
import { TheseInstances, TheseLeftInstances } from '../example/These.derived.ts'
import type { These } from '../example/These.ts'
import * as crossA from './fixtures/crossA.derived.ts'
import * as crossB from './fixtures/crossB.derived.ts'
import * as family from './fixtures/family.derived.ts'
import type { Col, Grove, Queries, Query } from './fixtures/family.ts'
import * as instance from './fixtures/instance.derived.ts'
import { Cell, Sink } from './fixtures/instance.ts'
import * as params from './fixtures/params.derived.ts'
import * as recursion from './fixtures/recursion.derived.ts'
import type { E } from './fixtures/recursion.ts'
import type { DeferredTypeLambda } from './fixtures/shapes.derived.ts'
import * as shapes from './fixtures/shapes.derived.ts'
import type { Nested, Sparse, Unlawful } from './fixtures/shapes.ts'
import * as variance from './fixtures/variance.derived.ts'
import {
  anaArbitrary,
  checkBaseFunctorLaws,
  checkBicovariantLaws,
  checkBitraversableLaws,
  checkContravariantLaws,
  checkFamilyLaws,
  checkInvariantLaws,
  checkLaws,
  checkLawsOn,
  checkProfunctorLaws,
  checkRecursionLaws,
  type Instances,
  OptionApplicative
} from './laws.ts'

/**
 * Generates objects from a record of generators, like `fc.record`. Every object has the prototype that an object
 * literal has. By default, fast-check also generates objects with no prototype.
 */
const record = <T>(model: { [K in keyof T]: fc.Arbitrary<T[K]> }): fc.Arbitrary<T> =>
  fc.record<T>(model, { noNullPrototype: true })

const these = <A, B>(a: fc.Arbitrary<A>, b: fc.Arbitrary<B>): fc.Arbitrary<These<A, B>> =>
  fc.oneof(
    record({ type: fc.constant('This' as const), a }),
    record({ type: fc.constant('That' as const), b }),
    record({ type: fc.constant('Both' as const), a, b })
  )

/**
 * Generates one layer of an `Expr` of at most the given height. Each child in the layer is a number: the height that
 * is left for that child. `anaArbitrary` unfolds those numbers into children.
 */
const exprLayer = (height: number): fc.Arbitrary<ExprF<number, number>> => {
  const ann = fc.integer()
  const leaves = [
    record({ type: fc.constant('Lit' as const), ann, value: fc.integer() }),
    record({ type: fc.constant('Var' as const), ann, name: fc.string() })
  ]
  const below = fc.constant(height - 1)
  return height <= 0
    ? fc.oneof(...leaves)
    : fc.oneof(
        ...leaves,
        record({ type: fc.constant('Neg' as const), ann, arg: below }),
        record({ type: fc.constant('Add' as const), ann, args: fc.array(below, { maxLength: 3 }) }),
        record({ type: fc.constant('Let' as const), ann, name: fc.string(), value: below, body: below })
      )
}

const exprs: fc.Arbitrary<Expr<number>> = anaArbitrary(
  ExprInstances.Corecursive<number>(),
  ExprFInstances.Traversable
)(exprLayer)(3)

/** An algebra that counts the nodes of an `Expr`. */
const sizeOfExpr = (layer: ExprF<unknown, number>): number =>
  layer.type === 'Neg'
    ? 1 + layer.arg
    : layer.type === 'Add'
      ? layer.args.reduce((sum, n) => sum + n, 1)
      : layer.type === 'Let'
        ? 1 + layer.value + layer.body
        : 1

const peano = (n: number): Peano => ana(PeanoInstances.Corecursive)(pred)(n)
const pred = (n: number): PeanoF<number> => (n <= 0 ? { type: 'Z' } : { type: 'S', succ: n - 1 })
const succ = (layer: PeanoF<number>): number => (layer.type === 'Z' ? 0 : 1 + layer.succ)

describe('Covariant, Foldable and Traversable', () => {
  test('These, over each of its type parameters', async () => {
    await checkLawsOn(TheseInstances, these(fc.string(), fc.integer()))
    await checkLawsOn(TheseLeftInstances, these(fc.integer(), fc.string()))
  })

  test('Expr, and the base functors of Expr and Peano', async () => {
    await checkLawsOn<ExprTypeLambda, never, never, never>(ExprInstances, exprs)
    await checkLawsOn<ExprFTypeLambda, never, never, number>(ExprFInstances, exprLayer(1))
    await checkLawsOn(PeanoFInstances, fc.integer().map(pred))
  })

  test('the base functor of a type and of a family, over a type parameter of the type', async () => {
    const layers: fc.Arbitrary<recursion.DiscriminatedF<number, string>> = fc.oneof(
      record({ type: fc.constant('Bar' as const), id: fc.constant(1 as const), value: fc.integer() }),
      record({ type: fc.constant('Baz' as const), id: fc.constant(2 as const), value: fc.integer(), next: fc.string() })
    )
    await checkLawsOn<recursion.DiscriminatedFOverATypeLambda, never, never, string>(
      recursion.DiscriminatedFOverAInstances,
      layers
    )
    // The instance of a family has the function of each sort under the name of the sort.
    const item: family.ListsItemF<'a', number, { Item: boolean; List: boolean }> = { a: 'a', b: 1, lists: [true] }
    assert.deepStrictEqual(
      family.ListsFOverBInstances.Covariant.map.Item(item, n => n + 1),
      { ...item, b: 2 }
    )
  })

  test('the elements are visited in the order of the declaration', () => {
    const expr: Expr<number> = {
      type: 'Let',
      ann: 1,
      name: 'x',
      value: { type: 'Add', ann: 2, args: [{ type: 'Lit', ann: 3, value: 0 }, { type: 'Var', ann: 4, name: 'y' }] }, // biome-ignore format: short
      body: { type: 'Neg', ann: 5, arg: { type: 'Var', ann: 6, name: 'x' } }
    }
    assert.deepStrictEqual(toArray(ExprInstances.Foldable)(expr), [1, 2, 3, 4, 5, 6])
    const visited: Array<number> = []
    ExprInstances.Covariant.map(expr, n => visited.push(n))
    assert.deepStrictEqual(visited, [1, 2, 3, 4, 5, 6])
  })

  test('a mapped structure is a plain object: the prototype of a class is not kept', () => {
    class Lit {
      readonly type = 'Lit'
      readonly ann = 1
      readonly value = 2
    }
    const mapped = ExprInstances.Covariant.map(new Lit(), n => n + 1)
    assert.deepStrictEqual(mapped, { type: 'Lit', ann: 2, value: 2 })
    assert.strictEqual(Object.getPrototypeOf(mapped), Object.prototype)
  })

  test('reduce over several sorts visits the values of all of them, in order, and skips a sort without a function', () => {
    const layer: SyntaxExprF<{ Expr: number; Stmt: string }> = { type: 'Block', body: ['a', 'b'], result: 1 }
    const push = (seen: ReadonlyArray<unknown>, a: unknown): ReadonlyArray<unknown> => [...seen, a]
    const none: ReadonlyArray<unknown> = []
    assert.deepStrictEqual(reduceSyntaxExprF(layer, none, { Expr: push, Stmt: push }), ['a', 'b', 1])
    assert.deepStrictEqual(reduceSyntaxExprF(layer, none, { Stmt: push }), ['a', 'b'])
  })

  test('map, reduce and traverse recurse as deep as the structure is', () => {
    let deep: Expr<number> = { type: 'Lit', ann: 0, value: 0 }
    for (let i = 0; i < 200_000; i++) deep = { type: 'Neg', ann: i, arg: deep }
    assert.throws(() => ExprInstances.Covariant.map(deep, n => n + 1), RangeError)
    assert.throws(() => ExprInstances.Foldable.reduce(deep, 0, (sum, n) => sum + n), RangeError)
    assert.throws(() => cataExpr(deep, sizeOfExpr), RangeError)
  })
})

describe('Bicovariant, Contravariant, Invariant and Profunctor', () => {
  test('These and the base functor of Expr', () =>
    fc.assert(
      fc.property(these(fc.integer(), fc.integer()), exprLayer(1), (sample, layer) => {
        checkBicovariantLaws(TheseInstances.Bicovariant, sample)
        checkBicovariantLaws(ExprFInstances.Bicovariant, layer)
      })
    ))

  test('Bifoldable and Bitraversable agree with Bicovariant, for These and the base functor of Expr', () =>
    fc.assert(
      fc.property(these(fc.integer(), fc.integer()), exprLayer(1), (sample, layer) => {
        checkBitraversableLaws(TheseInstances, sample)
        checkBitraversableLaws(ExprFInstances, layer)
      })
    ))

  test('Predicate, and Rule through it', () =>
    fc.assert(
      fc.property(fc.integer(), fc.integer(), (limit, n) => {
        const under: Predicate<number> = { test: a => a < limit }
        checkContravariantLaws(PredicateInstances.Contravariant, under, (p, a) => p.test(a), n)
        const rule: Rule<number> = { name: 'rule', when: under, unless: [{ test: a => a % 2 === 0 }, under] }
        checkContravariantLaws(
          RuleInstances.Contravariant,
          rule,
          (r, a) => [r.name, r.when.test(a), r.unless.map(p => p.test(a))],
          n
        )
      })
    ))

  test('Codec', () =>
    fc.assert(
      fc.property(fc.integer(), n => {
        const codec: Codec<number> = { decode: text => text.length, encode: value => `${value}` }
        checkInvariantLaws(CodecInstances.Invariant, codec, (c, a) => [c.decode('abc'), c.encode(a)], n)
      })
    ))

  test('Handler', () =>
    fc.assert(
      fc.property(fc.integer(), n => {
        const handler: Handler<number, number> = { name: 'double', run: input => input * 2 }
        checkProfunctorLaws(HandlerInstances.Profunctor, handler, (h, a) => [h.name, h.run(a)], n)
      })
    ))
})

describe('Recursive and Corecursive', () => {
  // para: `below` lists every number smaller than `n`. It uses both parts of each pair: the original child, which it
  // converts to a number, and the child's result.
  const below = (layer: PeanoF<[Peano, Array<number>]>): Array<number> =>
    layer.type === 'Z' ? [] : [cataPeano(layer.succ[0], succ), ...layer.succ[1]]
  // apo: `stop` counts down from `n`. At 4 it stops unfolding and returns a finished `peano(3)` as the child.
  const stop = (m: number): PeanoF<{ seed: number } | { done: Peano }> =>
    m <= 0 ? { type: 'Z' } : { type: 'S', succ: m === 4 ? { done: peano(3) } : { seed: m - 1 } }
  // zygo: `odds` counts the odd numbers below `n`. It needs to know whether each child is even, and the helper `even`
  // computes that.
  const even = (layer: PeanoF<boolean>): boolean => layer.type === 'Z' || !layer.succ
  const odds = (layer: PeanoF<readonly [boolean, number]>): number =>
    layer.type === 'Z' ? 0 : layer.succ[1] + (layer.succ[0] ? 0 : 1)
  // histo: `fib` computes a Fibonacci number. Each step reads the results of the two layers below it.
  const fib = (layer: PeanoF<PeanoCofree<number>>): number =>
    layer.type === 'Z' ? 0 : layer.succ.tail.type === 'Z' ? 1 : layer.succ.head + layer.succ.tail.succ.head
  // futu: `two` counts down two at a time, and returns both layers in one step.
  const two = (m: number): PeanoF<PeanoFree<number>> =>
    m <= 0
      ? { type: 'Z' }
      : {
          type: 'S',
          succ:
            m === 1
              ? { type: 'Pure', value: 0 }
              : { type: 'Free', layer: { type: 'S', succ: { type: 'Pure', value: m - 2 } } }
        }

  test("Peano, and its generated schemes agree with the runtime's schemes", () => {
    // A generated scheme has its own recursion, and the scheme of the runtime is generic in the instance. The two are
    // written apart, and they must agree.
    const { Recursive, Corecursive } = PeanoInstances
    return fc.assert(
      fc.property(fc.nat({ max: 50 }), n => {
        checkRecursionLaws(PeanoInstances.Recursive, PeanoInstances.Corecursive, peano(n), n, pred, succ)
        assert.deepStrictEqual(anaPeano(n, pred), peano(n))
        assert.strictEqual(cataPeano(peano(n), succ), n)
        assert.deepStrictEqual(paraPeano(peano(n), below), para(Recursive)(below)(peano(n)))
        assert.deepStrictEqual(apoPeano(n, stop), apo(Corecursive)(stop)(n))
        assert.deepStrictEqual(apoPeano(n, stop), peano(n))
        assert.strictEqual(zygoPeano(peano(n), even, odds), zygo(Recursive)(even, odds)(peano(n)))
        assert.strictEqual(zygoPeano(peano(n), even, odds), Math.floor(n / 2))
        assert.strictEqual(histoPeano(peano(n), fib), histo(Recursive)(fib)(peano(n)))
        assert.deepStrictEqual(futuPeano(n, two), futu(Corecursive)(two)(n))
        assert.deepStrictEqual(futuPeano(n, two), peano(n))
        const F = PeanoFInstances.Covariant
        const refold = hylo(F)<number, number, never, never, never>(succ, pred)
        assert.strictEqual(hyloPeano(n, succ, pred), refold(n))
        assert.strictEqual(hyloPeano(n, succ, pred), n)
        // elgot: with a coalgebra that always returns a layer, it is hylo. `early` returns the result 100 for the seed
        // 4, so the unfold stops there.
        const always = (seed: number) => ({ layer: pred(seed) })
        assert.strictEqual(elgotPeano(n, succ, always), n)
        assert.strictEqual(elgot(F)<number, number, never, never, never>(succ, always)(n), n)
        const early = (seed: number) => (seed === 4 ? { done: 100 } : always(seed))
        assert.strictEqual(elgotPeano(n, succ, early), n < 4 ? n : n + 96)
        assert.strictEqual(elgot(F)<number, number, never, never, never>(succ, early)(n), n < 4 ? n : n + 96)
        // coelgot: with an algebra that ignores the seed, it is hylo. `sum` adds the seed of each layer.
        const ignore = ([, layer]: [number, PeanoF<number>]): number => succ(layer)
        assert.strictEqual(coelgotPeano(n, ignore, pred), n)
        assert.strictEqual(coelgot(F)<number, number, never, never, never>(ignore, pred)(n), n)
        const sum = ([seed, layer]: [number, PeanoF<number>]): number => seed + (layer.type === 'Z' ? 0 : layer.succ)
        assert.strictEqual(coelgotPeano(n, sum, pred), (n * (n + 1)) / 2)
        assert.strictEqual(coelgot(F)<number, number, never, never, never>(sum, pred)(n), (n * (n + 1)) / 2)
        // chrono: it is futu and then histo.
        assert.strictEqual(chronoPeano(n, fib, two), histoPeano(futuPeano(n, two), fib))
        assert.strictEqual(chrono(F)<number, number, never, never, never>(fib, two)(n), histoPeano(peano(n), fib))
      })
    )
  })

  test('a Mendler-style scheme of Peano is the ordinary scheme when its algebra maps the layer first', () => {
    const { Recursive, Corecursive } = PeanoInstances
    return fc.assert(
      fc.property(fc.nat({ max: 30 }), n => {
        const p = peano(n)
        /** Checks a generated fold and the fold of the runtime against the result of the ordinary scheme. */
        const same = <A>(expected: A, ...actual: ReadonlyArray<A>): void => {
          for (const result of actual) assert.deepStrictEqual(result, expected)
        }

        const viaMap =
          <Y>(recur: (child: Y) => number) =>
          (layer: PeanoF<Y>): number =>
            succ(mapPeanoF(layer, recur))
        same(cataPeano(p, succ), mcataPeano(p, viaMap), mcata(Recursive)(viaMap)(p))

        const paired =
          <Y>(recur: (child: Y) => Array<number>, original: (child: Y) => Peano) =>
          (layer: PeanoF<Y>) =>
            below(mapPeanoF(layer, (child): [Peano, Array<number>] => [original(child), recur(child)]))
        same(paraPeano(p, below), mparaPeano(p, paired), mpara(Recursive)(paired)(p))

        const cofrees =
          <Y>(recur: (child: Y) => number, project: (child: Y) => PeanoF<Y>) =>
          (layer: PeanoF<Y>) => {
            const cofree = (child: Y): PeanoCofree<number> => ({
              head: recur(child),
              tail: mapPeanoF(project(child), cofree)
            })
            return fib(mapPeanoF(layer, cofree))
          }
        // `mhisto` keeps no result, and this algebra asks for the result of every node below it. The number of calls
        // doubles with each layer, so the check is on a small number.
        const small = peano(n % 12)
        same(histoPeano(small, fib), mhistoPeano(small, cofrees), mhisto(Recursive)(cofrees)(small))

        const evens =
          <Y>(recur: (child: Y) => boolean) =>
          (layer: PeanoF<Y>): boolean =>
            even(mapPeanoF(layer, recur))
        const both =
          <Y>(recur: (child: Y) => number, helper: (child: Y) => boolean) =>
          (layer: PeanoF<Y>): number =>
            odds(mapPeanoF(layer, child => [helper(child), recur(child)] as const))
        same(zygoPeano(p, even, odds), mzygoPeano(p, evens, both), mzygo(Recursive)(evens, both)(p))

        const grown =
          <Y>(recur: (seed: number) => Y) =>
          (seed: number): PeanoF<Y> =>
            mapPeanoF(pred(seed), recur)
        same(anaPeano(n, pred), manaPeano(n, grown), mana(Corecursive)(grown)(n))

        const stopped =
          <Y>(done: (value: Peano) => Y, recur: (seed: number) => Y) =>
          (seed: number): PeanoF<Y> =>
            mapPeanoF(stop(seed), step => ('seed' in step ? recur(step.seed) : done(step.done)))
        same(apoPeano(n, stop), mapoPeano(n, stopped), mapo(Corecursive)(stopped)(n))

        const ahead =
          <Y>(embed: (layer: PeanoF<Y>) => Y, recur: (seed: number) => Y) =>
          (seed: number): PeanoF<Y> => {
            const build = (free: PeanoFree<number>): Y =>
              free.type === 'Pure' ? recur(free.value) : embed(mapPeanoF(free.layer, build))
            return mapPeanoF(two(seed), build)
          }
        same(futuPeano(n, two), mfutuPeano(n, ahead), mfutu(Corecursive)(ahead)(n))
      })
    )
  })

  test('a Mendler-style scheme calls its algebra once for a fold, and the algebra cannot call recur before it returns', () => {
    const p = peano(5)
    let staged = 0
    const counted =
      <Y>(recur: (child: Y) => number) =>
      (layer: PeanoF<Y>): number =>
        layer.type === 'Z' ? 0 : 1 + recur(layer.succ)
    const once = <Y>(recur: (child: Y) => number) => {
      staged++
      return counted(recur)
    }
    assert.strictEqual(mcataPeano(p, once), 5)
    assert.strictEqual(mcata(PeanoInstances.Recursive)(once)(p), 5)
    assert.strictEqual(
      mcataSyntax<{ Expr: number; Stmt: number }>(recur => {
        staged++
        return { Expr: () => 1, Stmt: layer => (layer.type === 'Print' ? 1 + recur.Expr(layer.expr) : 1) }
      }).Stmt({ type: 'Print', expr: { type: 'Lit', value: 1 } }),
      2
    )
    assert.strictEqual(staged, 3)
    // `recur` calls the function that the algebra returns, which does not exist before the algebra has returned.
    const early = <Y>(recur: (child: Y) => number) => {
      recur(p as Y)
      return counted(recur)
    }
    assert.throws(() => mcataPeano(p, early), ReferenceError)
    assert.throws(() => mcata(PeanoInstances.Recursive)(early), ReferenceError)
  })

  test('histo, zygo and chrono call an algebra once for each node, futu calls its coalgebra once for each seed, and mhisto and mzygo keep no result', () => {
    const calls = {
      histo: 0,
      mhisto: 0,
      generic: 0,
      zygo: 0,
      mzygo: 0,
      futu: 0,
      mfutu: 0,
      chronoAlg: 0,
      chronoCoalg: 0
    }
    const n = 20
    const p = peano(n)

    // histo: Fibonacci reads the results of the two layers below. Each result is computed once.
    const counting = <Args extends ReadonlyArray<unknown>, A>(name: keyof typeof calls, f: (...args: Args) => A) => {
      return (...args: Args): A => {
        calls[name]++
        return f(...args)
      }
    }
    assert.strictEqual(histoPeano(p, counting('histo', fib)), 6765)
    const fibonacci =
      (name: 'mhisto' | 'generic') =>
      <Y>(recur: (child: Y) => number, project: (child: Y) => PeanoF<Y>) =>
      (layer: PeanoF<Y>): number => {
        calls[name]++
        if (layer.type === 'Z') return 0
        const below = project(layer.succ)
        return below.type === 'Z' ? 1 : recur(layer.succ) + recur(below.succ)
      }
    // mhisto: `recur` folds a node again each time, as in recursion-schemes, so the algebra runs 1 + F(n-1) + F(n-2)
    // times for the number n, where F counts the calls and F(0) = F(1) = 1.
    assert.strictEqual(mhistoPeano(p, fibonacci('mhisto')), 6765)
    assert.strictEqual(mhisto(PeanoInstances.Recursive)(fibonacci('generic'))(p), 6765)
    const refolds = (k: number): number => (k < 2 ? 1 : 1 + refolds(k - 1) + refolds(k - 2))

    // zygo: the helper runs once for each node. mzygo: `helper(child)` is a whole fold of the child, which calls the
    // helper algebra once for each node of the child. `main` asks for it at every node but the last.
    assert.strictEqual(zygoPeano(p, counting('zygo', even), odds), n / 2)
    const help =
      <Y>(recur: (child: Y) => boolean) =>
      (layer: PeanoF<Y>): boolean => {
        calls.mzygo++
        return layer.type === 'Z' || !recur(layer.succ)
      }
    const main =
      <Y>(recur: (child: Y) => number, helper: (child: Y) => boolean) =>
      (layer: PeanoF<Y>): number =>
        layer.type === 'Z' ? 0 : recur(layer.succ) + (helper(layer.succ) ? 0 : 1)
    assert.strictEqual(mzygoPeano(p, help, main), n / 2)

    // futu and mfutu: the coalgebra makes two layers from one seed, so it never sees half of the numbers.
    assert.deepStrictEqual(futuPeano(n, counting('futu', two)), p)
    const skip =
      <Y>(embed: (layer: PeanoF<Y>) => Y, recur: (seed: number) => Y) =>
      (seed: number): PeanoF<Y> => {
        calls.mfutu++
        if (seed <= 0) return { type: 'Z' }
        return { type: 'S', succ: seed === 1 ? recur(0) : embed({ type: 'S', succ: recur(seed - 2) }) }
      }
    assert.deepStrictEqual(mfutuPeano(n, skip), p)

    // chrono: the algebra of histo and the coalgebra of futu, in one pass.
    assert.strictEqual(chronoPeano(n, counting('chronoAlg', fib), counting('chronoCoalg', two)), 6765)

    const nodes = n + 1
    const seeds = n / 2 + 1
    assert.deepStrictEqual(calls, {
      histo: nodes,
      mhisto: refolds(n),
      generic: refolds(n),
      zygo: nodes,
      mzygo: (n * (n + 1)) / 2,
      futu: seeds,
      mfutu: seeds,
      chronoAlg: nodes,
      chronoCoalg: seeds
    })
  })

  test('histo of a type with several children calls the algebra once for each node', () =>
    fc.assert(
      fc.property(exprs, expr => {
        let calls = 0
        // The algebra reads the result of every child, and of every child of a child.
        histoExpr(expr, (layer: ExprF<number, ExprCofree<number, number>>): number => {
          calls++
          return reduceExprF(layer, 0, (sum, child) => reduceExprF(child.tail, sum + child.head, (s, c) => s + c.head))
        })
        const nodes = cataExpr(expr, sizeOfExpr)
        assert.strictEqual(calls, nodes)
      })
    ))

  test('Expr, and the laws that relate the bimap of its base functor to its map', () =>
    fc.assert(
      fc.property(exprs, fc.nat({ max: 3 }), fc.func(fc.string()), (expr, height, f) => {
        const grow = (h: number): ExprF<number, number> =>
          h <= 0 ? { type: 'Lit', ann: h, value: h } : { type: 'Add', ann: h, args: [h - 1, h - 2] }
        const [Recursive, Corecursive] = [ExprInstances.Recursive<number>(), ExprInstances.Corecursive<number>()]
        checkRecursionLaws(Recursive, Corecursive, expr, height, grow, sizeOfExpr)
        checkBaseFunctorLaws<ExprTypeLambda, ExprFTypeLambda, string, number>(
          { ...ExprInstances, Covariant: ExprInstances.Covariant },
          ExprFInstances,
          expr,
          f,
          sizeOfExpr
        )
        assert.strictEqual(cataExpr(expr, sizeOfExpr), cata(Recursive)(sizeOfExpr)(expr))
        assert.deepStrictEqual(anaExpr(height, grow), ana(Corecursive)(grow)(height))
      })
    ))
})

describe('the classes of the base functors of a family', () => {
  type Named = { Column: string }
  type Sizes = { Col: number; Query: number; Limit: number }
  const { Covariant, Foldable, Traversable, Bicovariant, Bifoldable, Bitraversable } = family.QueriesFInstances
  // The properties of `P` are strings and the children are numbers, so that a test can tell them apart.
  const layer: family.QueriesQueryF<Named, Sizes> = {
    exprs: [1, 2],
    from: 'a',
    order: [{ expr: 3, desc: false }],
    limit: 4
  }
  const inOrder = [1, 2, 'a', 3, 4]

  test('every function visits the properties of P and the children in the order of the properties of the type', () => {
    const seen: Array<unknown> = []
    const see = <A>(a: A): A => {
      seen.push(a)
      return a
    }
    const seeAll = { Col: see<number>, Query: see<number>, Limit: see<number> }
    const visits = (run: () => unknown): Array<unknown> => {
      seen.length = 0
      run()
      return [...seen]
    }
    const push = (all: ReadonlyArray<unknown>, a: unknown): ReadonlyArray<unknown> => [...all, a]
    const pushAll = { Col: push, Query: push, Limit: push }
    const none: ReadonlyArray<unknown> = []
    const children = inOrder.filter(a => typeof a === 'number')

    assert.deepStrictEqual(visits(() => Covariant.map.Query<never, never, Named, Sizes, Sizes>(layer, seeAll)), children) // biome-ignore format: one line
    assert.deepStrictEqual(Foldable.reduce.Query(layer, none, pushAll), children)
    const traverse = Traversable.traverse.Query(IdentityApplicative)<Named, Sizes, Sizes, never, never, never>
    assert.deepStrictEqual(
      visits(() => traverse(layer, seeAll)),
      children
    )
    assert.deepStrictEqual(
      visits(() => Bicovariant.bimap.Query(layer, { Column: see<string> }, seeAll)),
      inOrder
    )
    assert.deepStrictEqual(Bifoldable.bireduce.Query(layer, none, { Column: push }, pushAll), inOrder)
    assert.deepStrictEqual(
      visits(() => Bitraversable.bitraverse.Query(IdentityApplicative)(layer, { Column: see<string> }, seeAll)),
      inOrder
    )
  })

  test('bireduce skips what it has no function for, and bitraverse rebuilds the layer', () => {
    const push = (all: ReadonlyArray<unknown>, a: unknown): ReadonlyArray<unknown> => [...all, a]
    const none: ReadonlyArray<unknown> = []
    assert.strictEqual(Bifoldable.bireduce.Query(layer, none, {}, {}), none)
    assert.deepStrictEqual(Bifoldable.bireduce.Query(layer, none, { Column: push }, {}), ['a'])
    assert.deepStrictEqual(Bifoldable.bireduce.Query(layer, none, {}, { Col: push }), [1, 2, 3])
    const upper = Bitraversable.bitraverse.Query(OptionApplicative)<Named, Sizes, Named, Sizes, never, never, never>(
      layer,
      { Column: name => Option.some(name.toUpperCase()) },
      { Col: n => Option.some(n + 1), Query: Option.some, Limit: n => (n > 9 ? Option.none() : Option.some(n)) }
    )
    assert.deepStrictEqual(
      upper,
      Option.some({ ...layer, exprs: [2, 3], from: 'A', order: [{ expr: 4, desc: false }] })
    )
  })

  test('one function of the sort and the layer folds every sort, and the identity records change nothing', () => {
    const col = (ref: string): Col<Named> => ({ type: 'Col', ref })
    const query: Query<Named> = {
      exprs: [col('a'), { type: 'Sub', query: { exprs: [col('b')], from: 't', order: [], limit: { rows: 'c' } } }],
      from: 'u',
      order: [{ expr: col('d'), desc: true }],
      limit: { rows: 'e' }
    }
    const add = (n: number, m: number): number => n + m
    const count = <K extends keyof family.QueriesSorts>(sort: K, sorted: family.QueriesLayer<Named, Sizes, K>): number =>
      Bifoldable.bireduce[sort]<Named, Sizes, number>(sorted, 0, { Column: n => n + 1 }, { Col: add, Query: add, Limit: add }) // biome-ignore format: one line
    const columns = family.cataQueries<Named, Sizes>({
      Col: sorted => count('Col', sorted),
      Query: sorted => count('Query', sorted),
      Limit: sorted => count('Limit', sorted)
    })
    assert.strictEqual(columns.Query(query), 7)

    type Trees = Queries<Named>
    const same = Bicovariant.bimap.Query<Named, Trees, Named, Trees>(query, family.identityQueriesFOverP<Named>(), family.identityQueriesF<Trees>()) // biome-ignore format: one line
    assert.deepStrictEqual(same, query)
    assert.strictEqual(same.limit, query.limit)
  })
})

describe('the Recursive and Corecursive of a family', () => {
  type Sizes = { Expr: number; Stmt: number }
  /** Algebras that count the nodes of an expression and of a statement. */
  const size = {
    Expr: (layer: SyntaxExprF<Sizes>): number =>
      layer.type === 'Add'
        ? 1 + layer.left + layer.right
        : layer.type === 'Block'
          ? layer.body.reduce((sum, n) => sum + n, 1 + layer.result)
          : 1,
    Stmt: (layer: SyntaxStmtF<Sizes>): number =>
      layer.type === 'Let'
        ? 1 + layer.value
        : layer.type === 'Print'
          ? 1 + layer.expr
          : layer.body.reduce((sum, n) => sum + n, 1 + layer.cond)
  }
  /** Coalgebras that grow an expression and a statement of the given height. */
  const grow = {
    Expr: (h: number): SyntaxExprF<Sizes> =>
      h <= 0
        ? { type: 'Var', name: 'x' }
        : h % 2 === 0
          ? { type: 'Add', left: h - 1, right: 0 }
          : { type: 'Block', body: [h - 1, h - 2], result: h - 1 },
    Stmt: (h: number): SyntaxStmtF<Sizes> =>
      h <= 0
        ? { type: 'Print', expr: 0 }
        : h % 2 === 0
          ? { type: 'Let', name: 'x', value: h - 1 }
          : { type: 'While', cond: h - 1, body: [h - 1] }
  }

  const { Recursive, Corecursive } = SyntaxInstances
  const unfold = anaFamily(Corecursive)<Sizes>(grow)
  // para: each child in a layer is a pair of the original child and its result. `show` prints the layer.
  const show = (layer: unknown): string => JSON.stringify(layer)
  const shown = { Expr: show, Stmt: show }
  type Shown = { Expr: string; Stmt: string }
  // apo: for an even seed, the coalgebra returns `{ done }` with the structure that the seed would unfold to. For an
  // odd seed, it returns `{ seed }` and the unfold continues.
  type Steps = { Expr: { seed: number } | { done: Syntax.Expr }; Stmt: { seed: number } | { done: Syntax.Stmt } }
  const step = {
    Expr: (h: number): Steps['Expr'] => (h % 2 === 0 ? { done: unfold.Expr(h) } : { seed: h }),
    Stmt: (h: number): Steps['Stmt'] => (h % 2 === 0 ? { done: unfold.Stmt(h) } : { seed: h })
  }
  const stop = {
    Expr: (h: number) => mapSyntaxExprF<Sizes, Steps>(grow.Expr(h), step),
    Stmt: (h: number) => mapSyntaxStmtF<Sizes, Steps>(grow.Stmt(h), step)
  }
  // histo: `measure` returns the length of a layer as JSON. The layer has each child's result and the layer that the
  // result was computed from.
  const measure = (layer: unknown): number => JSON.stringify(layer).length
  const measured = { Expr: measure, Stmt: measure }
  // futu: for an even seed, the coalgebra also returns the layer of the child (`Free`), so that step makes two layers.
  // For an odd seed, it returns the seed (`Pure`).
  type Frees = SyntaxFree<Sizes>
  const pure = {
    Expr: (h: number): Frees['Expr'] => ({ type: 'Pure', value: h }),
    Stmt: (h: number): Frees['Stmt'] => ({ type: 'Pure', value: h })
  }
  const ahead = {
    Expr: (h: number): Frees['Expr'] =>
      h % 2 === 0 ? { type: 'Free', layer: mapSyntaxExprF<Sizes, Frees>(grow.Expr(h), pure) } : pure.Expr(h),
    Stmt: (h: number): Frees['Stmt'] =>
      h % 2 === 0 ? { type: 'Free', layer: mapSyntaxStmtF<Sizes, Frees>(grow.Stmt(h), pure) } : pure.Stmt(h)
  }
  const two = {
    Expr: (h: number) => mapSyntaxExprF<Sizes, Frees>(grow.Expr(h), ahead),
    Stmt: (h: number) => mapSyntaxStmtF<Sizes, Frees>(grow.Stmt(h), ahead)
  }

  test("Syntax, and its generated schemes agree with the runtime's schemes", () =>
    fc.assert(
      fc.property(fc.nat({ max: 5 }), height => {
        const [expr, stmt] = [unfold.Expr(height), unfold.Stmt(height)]
        checkFamilyLaws<Syntax.Syntax, SyntaxFTypeLambda, never, never, never, Sizes, Sizes>(
          Recursive,
          Corecursive,
          { Expr: [expr], Stmt: [stmt] },
          { Expr: [height], Stmt: [height] },
          grow,
          size
        )
        assert.deepStrictEqual(anaSyntax<Sizes>(grow).Stmt(height), stmt)
        assert.strictEqual(cataSyntax<Sizes>(size).Expr(expr), cataFamily(Recursive)<Sizes>(size).Expr(expr))
        assert.strictEqual(paraSyntax<Shown>(shown).Stmt(stmt), paraFamily(Recursive)<Shown>(shown).Stmt(stmt))
        assert.deepStrictEqual(apoSyntax<Sizes>(stop).Stmt(height), stmt)
        assert.deepStrictEqual(apoFamily(Corecursive)<Sizes>(stop).Stmt(height), stmt)
        // zygo: each child in a layer is a pair of its size, which the helper `size` computes, and its result.
        assert.strictEqual(
          zygoSyntax<Sizes, Shown>(size, shown).Stmt(stmt),
          zygoFamily(Recursive)<Sizes, Shown>(size, shown).Stmt(stmt)
        )
        assert.strictEqual(histoSyntax<Sizes>(measured).Stmt(stmt), histoFamily(Recursive)<Sizes>(measured).Stmt(stmt))
        assert.deepStrictEqual(futuSyntax<Sizes>(two).Stmt(height), stmt)
        assert.deepStrictEqual(futuFamily(Corecursive)<Sizes>(two).Stmt(height), stmt)
        const F = SyntaxFInstances.Covariant
        const nodes = cataSyntax<Sizes>(size).Expr(expr)
        assert.strictEqual(
          hyloSyntax<Sizes, Sizes>(size, grow).Expr(height),
          hyloFamily(F)<Sizes, Sizes>(size, grow).Expr(height)
        )
        assert.strictEqual(hyloSyntax<Sizes, Sizes>(size, grow).Expr(height), nodes)
        // elgot: with coalgebras that always return a layer, it is hylo. `early` returns the result 100 for the seed 0
        // of an expression, which is a leaf that `size` counts as 1.
        const always = {
          Expr: (h: number) => ({ layer: grow.Expr(h) }),
          Stmt: (h: number) => ({ layer: grow.Stmt(h) })
        }
        assert.strictEqual(elgotSyntax<Sizes, Sizes>(size, always).Expr(height), nodes)
        assert.strictEqual(elgotFamily(F)<Sizes, Sizes>(size, always).Expr(height), nodes)
        const early = { ...always, Expr: (h: number) => (h === 0 ? { done: 100 } : always.Expr(h)) }
        const leaves = hyloSyntax<Sizes, Sizes>(
          { ...size, Expr: layer => (layer.type === 'Var' ? 100 : size.Expr(layer)) },
          grow
        ).Expr(height)
        assert.strictEqual(elgotSyntax<Sizes, Sizes>(size, early).Expr(height), leaves)
        assert.strictEqual(elgotFamily(F)<Sizes, Sizes>(size, early).Expr(height), leaves)
        // coelgot: with algebras that ignore the seed, it is hylo. `seeds` returns the seed of the root, which an
        // algebra of hylo never sees.
        const ignore = {
          Expr: ([, layer]: [number, SyntaxExprF<Sizes>]) => size.Expr(layer),
          Stmt: ([, layer]: [number, SyntaxStmtF<Sizes>]) => size.Stmt(layer)
        }
        assert.strictEqual(coelgotSyntax<Sizes, Sizes>(ignore, grow).Expr(height), nodes)
        assert.strictEqual(coelgotFamily(F)<Sizes, Sizes>(ignore, grow).Expr(height), nodes)
        const seeds = { Expr: ([seed]: [number, unknown]) => seed, Stmt: ([seed]: [number, unknown]) => seed }
        assert.strictEqual(coelgotSyntax<Sizes, Sizes>(seeds, grow).Stmt(height), height)
        assert.strictEqual(coelgotFamily(F)<Sizes, Sizes>(seeds, grow).Stmt(height), height)
        // chrono: it is futu and then histo.
        const measuredStmt = histoSyntax<Sizes>(measured).Stmt(stmt)
        assert.strictEqual(chronoSyntax<Sizes, Sizes>(measured, two).Stmt(height), measuredStmt)
        assert.strictEqual(chronoFamily(F)<Sizes, Sizes>(measured, two).Stmt(height), measuredStmt)
      })
    ))

  test('a Mendler-style scheme of Syntax is the ordinary scheme when its algebras map the layer first', () => {
    type Sorts = SyntaxSorts
    /** The record of functions that a Mendler-style scheme passes to an algebra, from `A` to `B`. */
    type Fns<A extends Sorts, B extends Sorts> = { [K in keyof Sorts]: (a: A[K]) => B[K] }
    const { map } = SyntaxFInstances.Covariant
    /** Checks the folds and the unfolds of a generated scheme and of the scheme of the runtime. */
    const same = <A, B>(x: A, expected: (x: A) => B, ...actual: ReadonlyArray<(x: A) => B>): void => {
      for (const f of actual) assert.deepStrictEqual(f(x), expected(x))
    }

    const viaMap = <Y extends Sorts>(recur: Fns<Y, Sizes>) => ({
      Expr: (layer: SyntaxExprF<Y>) => size.Expr(map.Expr(layer, recur)),
      Stmt: (layer: SyntaxStmtF<Y>) => size.Stmt(map.Stmt(layer, recur))
    })
    type Pairs = { Expr: [Syntax.Expr, string]; Stmt: [Syntax.Stmt, string] }
    const pairs = <Y extends Sorts>(recur: Fns<Y, Shown>, original: Fns<Y, Syntax.Syntax>): Fns<Y, Pairs> => ({
      Expr: child => [original.Expr(child), recur.Expr(child)],
      Stmt: child => [original.Stmt(child), recur.Stmt(child)]
    })
    // What an algebra makes from the functions that it is passed is made once for a fold, as `to` is here.
    const paired = <Y extends Sorts>(recur: Fns<Y, Shown>, original: Fns<Y, Syntax.Syntax>) => {
      const to = pairs(recur, original)
      return {
        Expr: (layer: SyntaxExprF<Y>) => shown.Expr(map.Expr(layer, to)),
        Stmt: (layer: SyntaxStmtF<Y>) => shown.Stmt(map.Stmt(layer, to))
      }
    }
    type Cofrees = SyntaxCofree<Sizes>
    type Project<Y extends Sorts> = { [K in keyof Sorts]: (child: Y[K]) => SyntaxLayer<Y, K> }
    const cofrees = <Y extends Sorts>(recur: Fns<Y, Sizes>, project: Project<Y>): Fns<Y, Cofrees> => {
      const to: Fns<Y, Cofrees> = {
        Expr: child => ({ head: recur.Expr(child), tail: map.Expr(project.Expr(child), to) }),
        Stmt: child => ({ head: recur.Stmt(child), tail: map.Stmt(project.Stmt(child), to) })
      }
      return to
    }
    const looking = <Y extends Sorts>(recur: Fns<Y, Sizes>, project: Project<Y>) => {
      const to = cofrees(recur, project)
      return {
        Expr: (layer: SyntaxExprF<Y>) => measured.Expr(map.Expr(layer, to)),
        Stmt: (layer: SyntaxStmtF<Y>) => measured.Stmt(map.Stmt(layer, to))
      }
    }
    type Both = Zipped<keyof Sorts, Sizes, Shown>
    const zipped = <Y extends Sorts>(recur: Fns<Y, Shown>, helper: Fns<Y, Sizes>): Fns<Y, Both> => ({
      Expr: child => [helper.Expr(child), recur.Expr(child)],
      Stmt: child => [helper.Stmt(child), recur.Stmt(child)]
    })
    const both = <Y extends Sorts>(recur: Fns<Y, Shown>, helper: Fns<Y, Sizes>) => {
      const to = zipped(recur, helper)
      return {
        Expr: (layer: SyntaxExprF<Y>) => shown.Expr(map.Expr(layer, to)),
        Stmt: (layer: SyntaxStmtF<Y>) => shown.Stmt(map.Stmt(layer, to))
      }
    }
    const grown = <Y extends Sorts>(recur: Fns<Sizes, Y>) => ({
      Expr: (seed: number) => map.Expr(grow.Expr(seed), recur),
      Stmt: (seed: number) => map.Stmt(grow.Stmt(seed), recur)
    })
    const steps = <Y extends Sorts>(done: Fns<Syntax.Syntax, Y>, recur: Fns<Sizes, Y>): Fns<Steps, Y> => ({
      Expr: step => ('seed' in step ? recur.Expr(step.seed) : done.Expr(step.done)),
      Stmt: step => ('seed' in step ? recur.Stmt(step.seed) : done.Stmt(step.done))
    })
    const stopped = <Y extends Sorts>(done: Fns<Syntax.Syntax, Y>, recur: Fns<Sizes, Y>) => {
      const to = steps(done, recur)
      return {
        Expr: (seed: number) => map.Expr(stop.Expr(seed), to),
        Stmt: (seed: number) => map.Stmt(stop.Stmt(seed), to)
      }
    }
    type Embed<Y extends Sorts> = { [K in keyof Sorts]: (layer: SyntaxLayer<Y, K>) => Y[K] }
    const built = <Y extends Sorts>(embed: Embed<Y>, recur: Fns<Sizes, Y>): Fns<Frees, Y> => {
      const build: Fns<Frees, Y> = {
        Expr: free => (free.type === 'Pure' ? recur.Expr(free.value) : embed.Expr(map.Expr(free.layer, build))),
        Stmt: free => (free.type === 'Pure' ? recur.Stmt(free.value) : embed.Stmt(map.Stmt(free.layer, build)))
      }
      return build
    }
    const skipping = <Y extends Sorts>(embed: Embed<Y>, recur: Fns<Sizes, Y>) => {
      const to = built(embed, recur)
      return {
        Expr: (seed: number) => map.Expr(two.Expr(seed), to),
        Stmt: (seed: number) => map.Stmt(two.Stmt(seed), to)
      }
    }

    for (let height = 0; height <= 5; height++) {
      const stmt = unfold.Stmt(height)
      same(
        stmt,
        cataSyntax<Sizes>(size).Stmt,
        mcataSyntax<Sizes>(viaMap).Stmt,
        mcataFamily(Recursive)<Sizes>(viaMap).Stmt
      )
      same(
        stmt,
        paraSyntax<Shown>(shown).Stmt,
        mparaSyntax<Shown>(paired).Stmt,
        mparaFamily(Recursive)<Shown>(paired).Stmt
      )
      same(
        stmt,
        histoSyntax<Sizes>(measured).Stmt,
        mhistoSyntax<Sizes>(looking).Stmt,
        mhistoFamily(Recursive)<Sizes>(looking).Stmt
      )
      same(
        stmt,
        zygoSyntax<Sizes, Shown>(size, shown).Stmt,
        mzygoSyntax<Sizes, Shown>(viaMap, both).Stmt,
        mzygoFamily(Recursive)<Sizes, Shown>(viaMap, both).Stmt
      )
      same(height, unfold.Stmt, manaSyntax<Sizes>(grown).Stmt, manaFamily(Corecursive)<Sizes>(grown).Stmt)
      same(height, unfold.Stmt, mapoSyntax<Sizes>(stopped).Stmt, mapoFamily(Corecursive)<Sizes>(stopped).Stmt)
      same(height, unfold.Stmt, mfutuSyntax<Sizes>(skipping).Stmt, mfutuFamily(Corecursive)<Sizes>(skipping).Stmt)
    }
  })

  test('histo and chrono of a family call an algebra once for each node, and mhisto keeps no result', () => {
    const expr = unfold.Expr(5)
    const nodes = cataSyntax<Sizes>(size).Expr(expr)
    let calls = 0
    const count = (): number => calls++
    histoSyntax<Sizes>({ Expr: count, Stmt: count }).Expr(expr)
    assert.strictEqual(calls, nodes)
    // chrono: the coalgebras of `two` are called once for each seed, as in futu.
    const seeds = { futu: 0, chrono: 0 }
    const counting = (name: keyof typeof seeds) => ({
      Expr: (h: number) => {
        seeds[name]++
        return two.Expr(h)
      },
      Stmt: (h: number) => {
        seeds[name]++
        return two.Stmt(h)
      }
    })
    assert.deepStrictEqual(futuSyntax<Sizes>(counting('futu')).Expr(5), expr)
    calls = 0
    chronoSyntax<Sizes, Sizes>({ Expr: count, Stmt: count }, counting('chrono')).Expr(5)
    assert.strictEqual(calls, nodes)
    assert.strictEqual(seeds.chrono, seeds.futu)
    assert.ok(seeds.futu < nodes)
    // mhisto: each algebra asks for the result of every child, and of every child of a child. `recur` folds a node
    // again each time, so the number of calls for a node is one more than the sum of the numbers for those nodes.
    type Fns<Y extends SyntaxSorts> = { [K in keyof SyntaxSorts]: (child: Y[K]) => number }
    type Project<Y extends SyntaxSorts> = { [K in keyof SyntaxSorts]: (child: Y[K]) => SyntaxLayer<Y, K> }
    const { reduce } = SyntaxFInstances.Foldable
    const twice = <Y extends SyntaxSorts>(recur: Fns<Y>, project: Project<Y>) => ({
      Expr: (sum: number, child: Y['Expr']): number =>
        reduce.Expr(project.Expr(child), sum + recur.Expr(child), {
          Expr: (s: number, c: Y['Expr']) => s + recur.Expr(c),
          Stmt: (s: number, c: Y['Stmt']) => s + recur.Stmt(c)
        }),
      Stmt: (sum: number, child: Y['Stmt']): number =>
        reduce.Stmt(project.Stmt(child), sum + recur.Stmt(child), {
          Expr: (s: number, c: Y['Expr']) => s + recur.Expr(c),
          Stmt: (s: number, c: Y['Stmt']) => s + recur.Stmt(c)
        })
    })
    calls = 0
    const one = (): number => {
      calls++
      return 1
    }
    const refolds = mhistoSyntax<Sizes>((recur, project) => {
      const add = twice(recur, project)
      return {
        Expr: layer => reduce.Expr(layer, one(), add),
        Stmt: layer => reduce.Stmt(layer, one(), add)
      }
    }).Expr(expr)
    assert.strictEqual(calls, refolds)
    assert.ok(refolds > nodes)
  })
})

/**
 * Checks each row: a sample, and the elements that the instances must visit in it, in order. It also checks the laws
 * on each sample. When a type has a Traversable instance and no Covariant instance, the sample is mapped with a
 * traversal in the identity applicative.
 */
function checkSamples<F extends TypeLambda, E = never>(
  { Covariant, Foldable, Traversable }: Partial<Instances<F>>,
  ...rows: ReadonlyArray<[sample: Kind<F, never, never, E, number>, elements: ReadonlyArray<number>]>
): void {
  const mappable =
    Covariant ?? (Traversable && makeCovariant<F>((self, f) => Traversable.traverse(IdentityApplicative)(self, f)))
  for (const [sample, elements] of rows) {
    if (mappable != null) {
      checkLaws({ Covariant: mappable, Foldable, Traversable }, sample)
      const visited: Array<number> = []
      mappable.map(sample, n => visited.push(n))
      assert.deepStrictEqual(visited, elements)
    }
    if (Foldable != null) assert.deepStrictEqual(toArray(Foldable)(sample), elements)
  }
}

// The fixtures have a type for each shape that the generator handles in its own way. All of their generated files
// are type-checked. The tests below run the generated code of the fixtures in which it makes a decision at runtime,
// or in which the order of the elements matters.
describe('the fixtures', () => {
  test('properties, tuples and intersections', () => {
    checkSamples(
      shapes.FieldsInstances,
      [
        {
          untouched: 'u',
          'quoted-name': 1,
          '$&': { $1: 2 },
          variadic: ['first', 3, 4, 5],
          inline: { kind: 'one', value: 6, fallback: [7] },
          intersection: { id: 0, value: 8, extra: 9 }
        },
        [1, 2, 3, 4, 5, 6, 7, 8, 9]
      ],
      [
        {
          untouched: 'u',
          'quoted-name': 1,
          variadic: ['first', 2],
          inline: { kind: 'many', values: [3, 4] },
          intersection: { id: 0, value: 5, extra: 6 }
        },
        [1, 2, 3, 4, 5, 6]
      ]
    )
    checkSamples(shapes.ProtoInstances, [JSON.parse('{ "__proto__": 1, "b": 2 }'), [1, 2]])
    checkSamples(shapes.MiddleInstances, [[1, 2, 3, 'last'], [1, 2, 3]], [[1, 'last'], [1]]) // biome-ignore format: short
    checkSamples(shapes.TrailingInstances, [['label', { a: 1 }], [1]], [[null], []])
    checkSamples(params.DefaultsInstances, [{ three: { x: 1, y: [2], z: { y: [3] } } }, [1, 2, 3]])
    checkSamples(params.InheritingInstances, [{ first: [[1], [2]], label: 'l', name: 'n', own: 3 }, [1, 2, 3]])
    checkSamples(params.SelfInstances, [{ head: 1, tail: { head: 2, tail: null } }, [1, 2]])
  })

  test('a struct with an optional property is copied and assigned to: the properties keep their order, and a missing property stays missing', () => {
    const leaf: Sparse<number> = { kind: 'leaf', value: 3 }
    // The properties are in another order than in the type.
    const fork: Sparse<number> = { rest: [leaf], note: 'n', value: 2, kind: 'fork' }
    const both: Sparse<number> = { 'left-hand': { ...fork, value: 1, rest: [] }, ...fork }
    checkSamples(shapes.SparseInstances, [both, [1, 2, 3]])
    const mapped = shapes.mapSparse(fork, n => n + 1)
    assert.deepStrictEqual(mapped, { rest: [{ kind: 'leaf', value: 4 }], note: 'n', value: 3, kind: 'fork' })
    assert.deepStrictEqual(Object.keys(mapped), ['rest', 'note', 'value', 'kind'])
    assert.deepStrictEqual(Object.keys(shapes.mapSparse(both, n => n + 1)), [
      'left-hand',
      'rest',
      'note',
      'value',
      'kind'
    ])

    // A struct inside another value is written in the same way, by `map` and by `traverse`. The properties of each
    // struct are in another order than in the type, and `pair` lacks the optional property.
    const nested: Nested<number> = {
      both: { o: [8, 9], value: 7 },
      pair: [5, { a: 6 }],
      rows: [null, { a: 4, o: [3] }],
      maybe: { a: 2, o: [1] }
    }
    checkSamples(shapes.NestedInstances, [nested, [1, 2, 3, 4, 5, 6, 7, 8, 9]])
    const keys = (n: Nested<number>): unknown => [
      Object.keys(n),
      Object.keys(n.maybe ?? {}),
      n.rows.map(row => row && Object.keys(row)),
      Object.keys(n.pair[1]),
      Object.keys(n.both)
    ]
    const plusOne = {
      both: { o: [9, 10], value: 8 },
      pair: [6, { a: 7 }],
      rows: [null, { a: 5, o: [4] }],
      maybe: { a: 3, o: [2] }
    }
    for (const rebuilt of [
      shapes.mapNested(nested, n => n + 1),
      shapes.traverseNested(IdentityApplicative)(nested, n => n + 1)
    ]) {
      assert.deepStrictEqual(rebuilt, plusOne)
      assert.deepStrictEqual(keys(rebuilt), keys(nested))
    }
  })

  test('a property named __proto__ of a struct that is assigned to is defined, and the prototype is kept', () => {
    const sample = JSON.parse('{ "b": [2], "__proto__": 1 }')
    checkSamples(shapes.ProtoAssignedInstances, [sample, [1, 2]])
    const traversed = shapes.traverseProtoAssigned(IdentityApplicative)(sample, (n: number) => n + 1)
    assert.deepStrictEqual(Object.entries(traversed), [
      ['b', [3]],
      ['__proto__', 2]
    ])
    assert.strictEqual(Object.getPrototypeOf(traversed), Object.prototype)
  })

  test('unions whose members are told apart by a tag', () => {
    checkSamples(shapes.ManyValuedInstances, [{ type: 'none' }, []], [{ type: 'some', value: 1 }, [1]])
    checkSamples(shapes.LookedInstances, [{ type: 'none' }, []], [{ type: 'some', value: 1 }, [1]])
    checkSamples(shapes.IntersectedInstances, [{ id: 0, type: 'a', a: 1 }, [1]], [{ id: 0, type: 'b' }, []])
    checkSamples(shapes.EndedInstances, [
      { typ: 'Cons', head: 1, tail: { typ: 'Cons', head: 2, tail: { typ: 'End' } } },
      [1, 2]
    ])
    checkSamples(recursion.TreeInstances, [
      { kind: 'node', value: 1, children: [{ kind: 'leaf' }, { kind: 'node', value: 2, children: [] }] },
      [1, 2]
    ])
    checkSamples(
      shapes.TagInFieldInstances,
      [{ all: { kind: 'one', value: 1 }, byError: { error: 'e', data: 2 } }, [1, 2]],
      [{ all: { kind: 'many', values: [1, 2] }, byError: { error: undefined, data: null } }, [1, 2]],
      [{ all: { kind: 'one', value: 1 }, byError: { error: null, data: [2, 3] } }, [1, 2, 3]]
    )
  })

  test('unions whose members are told apart by the presence or the value of a property', () => {
    checkSamples(shapes.FetchedInstances, [{ data: 1 }, [1]], [{ error: 'e' }, []])
    checkSamples(
      shapes.ByNullInstances,
      [{ error: 'e', data: null }, []],
      [{ error: undefined, data: 1 }, [1]],
      [{ error: null, data: [2, 3] }, [2, 3]]
    )
    checkSamples(shapes.ByAbsenceInstances, [{ error: null, data: [1] }, [1]], [{ data: null }, []])
    checkSamples(shapes.XorInstances, [{ r: { a: [1] } }, [1]], [{ r: { b: 'b' } }, []], [{ r: { c: [2] } }, [2]])
    checkSamples(shapes.XorKeptInstances, [{ r: { a: [1] } }, [1]], [{ r: { c: [2] } }, [2]], [{ r: { b: 'b' } }, []])
    checkSamples(shapes.XorOnceInstances, [{ a: [1] }, [1]], [{ b: 'b' }, []], [{ c: 2 }, []])
    checkSamples(shapes.XorSameInstances, [{ o: { a: 1 } }, [1]], [{ o: { a: 2 }, b: 'b' }, [2]], [{ c: 3 }, []])
    checkSamples(shapes.UnlawfulKeptInstances, [{ v: { x1: 1 } }, [1]], [{ v: {} }, []])
    checkSamples(shapes.UnlawfulEmptyInstances, [{ x1: 1 }, [1]], [{}, []])
    checkSamples(shapes.InheritedInstances, [{ id: 'i', value: [1, 2] }, [1, 2]], [{ id: 'i', error: new Error() }, []])
  })

  test('unions whose members are told apart by the kind of value at runtime', () => {
    checkSamples(
      shapes.AliasedInstances,
      ['s', []],
      [null, []],
      [{ value: 1 }, [1]],
      [
        [2, 3],
        [2, 3]
      ]
    )
    checkSamples(shapes.LiteralsInstances, ['none', []], [1, []], [true, []], [{ fixed: 'f' }, []], [[2], [2]])
    checkSamples(shapes.MixedInstances, ['s', []], [{ type: 'a', a: 1 }, [1]], [{ type: 'b' }, []], [null, []])
    checkSamples(
      recursion.JsonFInstances,
      [null, []],
      [true, []],
      [1, []],
      ['s', []],
      [
        [1, 2],
        [1, 2]
      ],
      [{ a: 1 }, [1]]
    )
  })

  test('types that refer to themselves, to each other, and to types of another file', () => {
    const leaf = { slot: null, next: null }
    checkSamples(shapes.NonregularInstances, [
      { slot: { value: { ...leaf, value: 1 } }, next: { ...leaf, value: [2, 3] }, value: 4 },
      [1, 2, 3, 4]
    ])
    checkSamples(shapes.KnotInstances, [
      { tuple: [null, 1], sparse: [null], intersection: { tie: 2, back: null, extra: 3 } },
      [1, 2, 3]
    ])
    checkSamples(recursion.EvenInstances, [
      { type: 'SuccEven', head: 1, tail: { type: 'SuccOdd', head: 2, tail: { type: 'Zero' } } },
      [1, 2]
    ])
    checkSamples(recursion.OddInstances, [{ type: 'SuccOdd', head: 1, tail: { type: 'Zero' } }, [1]])
    // The functions of `EvenF_Odd`, the copy of `Odd` inside the base functor of `Even`, are exported.
    const odd: recursion.EvenF_Odd<string, number> = { type: 'SuccOdd', head: 'a', tail: 1 }
    assert.deepEqual(
      recursion.mapEvenF_Odd(odd, n => n + 1),
      { type: 'SuccOdd', head: 'a', tail: 2 }
    )
    checkSamples(crossA.PingInstances, [
      { type: 'Ping', value: 1, next: { type: 'Pong', value: 2, next: null } },
      [1, 2]
    ])
    checkSamples(crossB.PongInstances, [
      { type: 'Pong', value: 1, next: { type: 'Ping', value: 2, next: null } },
      [1, 2]
    ])
    checkSamples<crossA.HolderTypeLambda, string>(crossA.HolderInstances, [
      { maybe: { type: 'Just', value: 1 }, again: { maybe: { type: 'Nothing', why: 'w' }, again: null } },
      [1]
    ])
    checkSamples<crossA.HolderLeftTypeLambda, string>(crossA.HolderLeftInstances, [
      { maybe: { type: 'Nothing', why: 1 }, again: { maybe: { type: 'Just', value: 's' }, again: null } },
      [1]
    ])
  })

  test('a type and a family with `// @derive BaseFunctor` alone have the Mendler-style schemes', () => {
    // `E` has no Recursive instance, and the generated schemes need none.
    const product: E = { type: 'Mul', args: [{ type: 'Neg', arg: { type: 'Mul', args: [] } }] }
    const size =
      <Y>(recur: (child: Y) => number) =>
      (layer: recursion.EF<Y>): number =>
        layer.type === 'Neg'
          ? 1 + recur(layer.arg)
          : layer.type === 'Add'
            ? 1 + recur(layer.right)
            : layer.args.reduce((sum: number, arg) => sum + recur(arg), 1)
    assert.strictEqual(recursion.mcataE(product, size), 3)
    const nest =
      <Y>(recur: (seed: number) => Y) =>
      (seed: number): recursion.EF<Y> =>
        seed === 0 ? { type: 'Mul', args: [] } : { type: 'Neg', arg: recur(seed - 1) }
    assert.deepStrictEqual(recursion.manaE(2, nest), {
      type: 'Neg',
      arg: { type: 'Neg', arg: { type: 'Mul', args: [] } }
    })
    assert.strictEqual(recursion.mcataE(recursion.manaE(2, nest), size), 3)

    // The same for the family `Grove`, whose base functors have no `map`.
    type Count = { Forest: number }
    const forest: Grove['Forest'] = {
      type: 'Cons',
      head: { label: 1 },
      tail: { type: 'Cons', head: { label: 2 }, tail: { type: 'Nil' } }
    }
    assert.strictEqual(
      family
        .mcataGrove<Count>(recur => ({
          Forest: layer => (layer.type === 'Nil' ? 0 : layer.head.label + recur.Forest(layer.tail))
        }))
        .Forest(forest),
      3
    )
    assert.deepStrictEqual(
      family
        .manaGrove<Count>(recur => ({
          Forest: n => (n === 0 ? { type: 'Nil' } : { type: 'Cons', head: { label: n }, tail: recur.Forest(n - 1) })
        }))
        .Forest(2),
      { type: 'Cons', head: { label: 2 }, tail: { type: 'Cons', head: { label: 1 }, tail: { type: 'Nil' } } }
    )
  })

  test('a function without parameters is called by a fold', () => {
    const rose = { head: 1, tail: () => [{ head: 2, tail: () => null }, { head: 3, tail: () => [] }] } // biome-ignore format: short
    checkSamples(variance.LazyRoseInstances, [rose, [1, 2, 3]])
  })

  test('types that hold an Option or an Effect of the effect package, which are built in', () => {
    checkSamples(
      shapes.MaybeInstances,
      [{ one: Option.some(1), many: Option.some([2, 3]), last: ['s', Option.some(4)] }, [1, 2, 3, 4]],
      [{ one: Option.none(), many: Option.none(), last: [Option.none()] }, []]
    )
    // Two effects can only be compared by their results, so the view runs them.
    checkLaws<DeferredTypeLambda, never, never, never>(
      shapes.DeferredInstances,
      { run: Effect.succeed(1), all: Effect.succeed([2, 3]) },
      deferred => [Effect.runSync(deferred.run), Effect.runSync(deferred.all)]
    )
  })

  test('types that hold a type with an instance from `// @instance`', () => {
    const { NonEmptyListInstances, NonEmptyListFInstances, SinksInstances, CellsInstances, PairsInstances } = instance
    checkSamples(NonEmptyListInstances, [{ head: 1, tail: Option.some({ head: 2, tail: Option.none() }) }, [1, 2]])
    checkSamples<instance.NonEmptyListFTypeLambda, string>(
      NonEmptyListFInstances,
      [{ head: 'a', tail: Option.some(1) }, [1]],
      [{ head: 'a', tail: Option.none() }, []]
    )
    checkBicovariantLaws(PairsInstances.Bicovariant, { pair: { x: 1, y: [2, 3] } })

    const put: Array<number> = []
    const sink = new Sink<number>(n => put.push(n))
    const sinks = SinksInstances.Contravariant.contramap({ sink, sinks: [sink] }, (s: string) => s.length)
    for (const each of [sinks.sink, ...sinks.sinks]) each.put('abc')
    assert.deepStrictEqual(put, [3, 3])
    assert.deepStrictEqual(CellsInstances.Invariant.imap({ cell: new Cell(1) }, n => `${n}`, Number), { cell: new Cell('1') }) // biome-ignore format: short
  })

  test('a type with `// @allow-unlawful` breaks the composition law when a function returns undefined', () => {
    const map = <A, B>(self: Unlawful<A>, f: (a: A) => B): Unlawful<B> =>
      shapes.UnlawfulInstances.Traversable.traverse(IdentityApplicative)(self, f)
    const sample: Unlawful<number> = { value: 1, draft: 2 }
    const f = (_: number): undefined => undefined
    const g = (u: undefined | string): string => `${u}`
    // The first `map` puts `undefined` in `value`. The second `map` cannot tell that `undefined` from a missing
    // value, so it leaves it alone.
    assert.deepStrictEqual(map(map(sample, f), g), { value: undefined, draft: 'undefined' })
    assert.deepStrictEqual(map(sample, n => g(f(n))), { value: 'undefined', draft: 'undefined' }) // biome-ignore format: short
  })
})
