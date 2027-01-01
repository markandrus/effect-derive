import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'
import { ana, apo, futu } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import {
  ana as anaFamily,
  apo as apoFamily,
  futu as futuFamily
} from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import { make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import { bySort, make as makeCovariantFamily } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import { toArray } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { cata, histo, hylo, para, zygo } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import {
  cata as cataFamily,
  histo as histoFamily,
  hylo as hyloFamily,
  para as paraFamily,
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
  type ExprF,
  ExprFInstances,
  type ExprFTypeLambda,
  ExprInstances,
  type ExprTypeLambda
} from '../example/Expr.derived.ts'
import type { Expr } from '../example/Expr.ts'
import {
  anaPeano,
  apoPeano,
  cataPeano,
  futuPeano,
  histoPeano,
  hyloPeano,
  mapPeanoF,
  type PeanoCofree,
  type PeanoF,
  PeanoFInstances,
  type PeanoFree,
  type PeanoFTypeLambda,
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
  futuSyntax,
  histoSyntax,
  hyloSyntax,
  mapSyntaxExprF,
  mapSyntaxStmtF,
  paraSyntax,
  reduceSyntaxExprF,
  type SyntaxExprF,
  SyntaxFInstances,
  type SyntaxFree,
  type SyntaxFTypeLambda,
  SyntaxInstances,
  type SyntaxStmtF,
  zygoSyntax
} from '../example/Syntax.derived.ts'
import type * as Syntax from '../example/Syntax.ts'
import { TheseInstances, TheseLeftInstances } from '../example/These.derived.ts'
import type { These } from '../example/These.ts'
import * as crossA from './fixtures/crossA.derived.ts'
import * as crossB from './fixtures/crossB.derived.ts'
import * as family from './fixtures/family.derived.ts'
import type { Col, Queries, Query } from './fixtures/family.ts'
import * as instance from './fixtures/instance.derived.ts'
import { Cell, Sink } from './fixtures/instance.ts'
import * as params from './fixtures/params.derived.ts'
import * as recursion from './fixtures/recursion.derived.ts'
import type { DeferredTypeLambda } from './fixtures/shapes.derived.ts'
import * as shapes from './fixtures/shapes.derived.ts'
import type { Unlawful } from './fixtures/shapes.ts'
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
  test("Peano, and its generated schemes agree with the runtime's generic hylo", () => {
    // The generated schemes use the `hylo` of the generated Covariant instance. The instance `F` has no `hylo`, so
    // the runtime's schemes use the generic definition with it. The two must agree.
    const F = makeCovariant<PeanoFTypeLambda>(mapPeanoF)
    const Recursive: typeof PeanoInstances.Recursive = { ...PeanoInstances.Recursive, F }
    const Corecursive: typeof PeanoInstances.Corecursive = { ...PeanoInstances.Corecursive, F }
    return fc.assert(
      fc.property(fc.nat({ max: 50 }), n => {
        checkRecursionLaws(PeanoInstances.Recursive, PeanoInstances.Corecursive, peano(n), n, pred, succ)
        assert.deepStrictEqual(anaPeano(n, pred), peano(n))
        assert.strictEqual(cataPeano(peano(n), succ), n)
        // para: `below` lists every number smaller than `n`. It uses both parts of each pair: the original child,
        // which it converts to a number, and the child's result.
        const below = (layer: PeanoF<[Peano, Array<number>]>): Array<number> =>
          layer.type === 'Z' ? [] : [cataPeano(layer.succ[0], succ), ...layer.succ[1]]
        assert.deepStrictEqual(paraPeano(peano(n), below), para(Recursive)(below)(peano(n)))
        // apo: `stop` counts down from `n`. At 4 it stops unfolding and returns a finished `peano(3)` as the child.
        const stop = (m: number): PeanoF<{ seed: number } | { done: Peano }> =>
          m <= 0 ? { type: 'Z' } : { type: 'S', succ: m === 4 ? { done: peano(3) } : { seed: m - 1 } }
        assert.deepStrictEqual(apoPeano(n, stop), apo(Corecursive)(stop)(n))
        assert.deepStrictEqual(apoPeano(n, stop), peano(n))
        // zygo: `odds` counts the odd numbers below `n`. It needs to know whether each child is even, and the helper
        // `even` computes that.
        const even = (layer: PeanoF<boolean>): boolean => layer.type === 'Z' || !layer.succ
        const odds = (layer: PeanoF<readonly [boolean, number]>): number =>
          layer.type === 'Z' ? 0 : layer.succ[1] + (layer.succ[0] ? 0 : 1)
        assert.strictEqual(zygoPeano(peano(n), even, odds), zygo(Recursive)(even, odds)(peano(n)))
        assert.strictEqual(zygoPeano(peano(n), even, odds), Math.floor(n / 2))
        // histo: `fib` computes a Fibonacci number. Each step reads the results of the two layers below it.
        const fib = (layer: PeanoF<PeanoCofree<number>>): number =>
          layer.type === 'Z' ? 0 : layer.succ.tail.type === 'Z' ? 1 : layer.succ.head + layer.succ.tail.succ.head
        assert.strictEqual(histoPeano(peano(n), fib), histo(Recursive)(fib)(peano(n)))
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
        assert.deepStrictEqual(futuPeano(n, two), futu(Corecursive)(two)(n))
        assert.deepStrictEqual(futuPeano(n, two), peano(n))
        const refold = hylo(F)<number, number, never, never, never>(succ, pred)
        assert.strictEqual(hyloPeano(n, succ, pred), refold(n))
        assert.strictEqual(hyloPeano(n, succ, pred), n)
      })
    )
  })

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
    const columns = family.cataQueries<Named, Sizes>(
      bySort(Covariant.map)<family.QueriesF<Named, Sizes>, Sizes>(
        (sort, sorted) =>
        Bifoldable.bireduce[sort]<Named, Sizes, number>(sorted, 0, { Column: n => n + 1 }, { Col: add, Query: add, Limit: add }) // biome-ignore format: one line
      )
    )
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

  test("Syntax, and its generated schemes agree with the runtime's generic hylo", () => {
    // The generated schemes use the `hylo` and the `zipWith` of the generated Covariant instance. The instance `F`
    // has neither, so the runtime's schemes use the generic definitions with it. The two must agree.
    const F = makeCovariantFamily<SyntaxFTypeLambda, keyof Syntax.Syntax>(SyntaxFInstances.Covariant.map)
    const Recursive: typeof SyntaxInstances.Recursive = { ...SyntaxInstances.Recursive, F }
    const Corecursive: typeof SyntaxInstances.Corecursive = { ...SyntaxInstances.Corecursive, F }
    return fc.assert(
      fc.property(fc.nat({ max: 5 }), height => {
        const unfold = anaFamily(Corecursive)<Sizes>(grow)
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
        // para: each child in a layer is a pair of the original child and its result. `show` prints the layer.
        const show = (layer: unknown): string => JSON.stringify(layer)
        const shown = { Expr: show, Stmt: show }
        type Shown = { Expr: string; Stmt: string }
        assert.strictEqual(paraSyntax<Shown>(shown).Stmt(stmt), paraFamily(Recursive)<Shown>(shown).Stmt(stmt))
        // apo: for an even seed, the coalgebra returns `{ done }` with the structure that the seed would unfold to.
        // For an odd seed, it returns `{ seed }` and the unfold continues.
        type Steps = { Expr: { seed: number } | { done: Syntax.Expr }; Stmt: { seed: number } | { done: Syntax.Stmt } }
        const step = {
          Expr: (h: number): Steps['Expr'] => (h % 2 === 0 ? { done: unfold.Expr(h) } : { seed: h }),
          Stmt: (h: number): Steps['Stmt'] => (h % 2 === 0 ? { done: unfold.Stmt(h) } : { seed: h })
        }
        const stop = {
          Expr: (h: number) => mapSyntaxExprF<Sizes, Steps>(grow.Expr(h), step),
          Stmt: (h: number) => mapSyntaxStmtF<Sizes, Steps>(grow.Stmt(h), step)
        }
        assert.deepStrictEqual(apoSyntax<Sizes>(stop).Stmt(height), stmt)
        assert.deepStrictEqual(apoFamily(Corecursive)<Sizes>(stop).Stmt(height), stmt)
        // zygo: each child in a layer is a pair of its size, which the helper `size` computes, and its result.
        assert.strictEqual(
          zygoSyntax<Sizes, Shown>(size, shown).Stmt(stmt),
          zygoFamily(Recursive)<Sizes, Shown>(size, shown).Stmt(stmt)
        )
        // histo: `measure` returns the length of a layer as JSON. The layer has each child's result and the layer
        // that the result was computed from.
        const measure = (layer: unknown): number => JSON.stringify(layer).length
        const measured = { Expr: measure, Stmt: measure }
        assert.strictEqual(histoSyntax<Sizes>(measured).Stmt(stmt), histoFamily(Recursive)<Sizes>(measured).Stmt(stmt))
        // futu: for an even seed, the coalgebra also returns the layer of the child (`Free`), so that step makes two
        // layers. For an odd seed, it returns the seed (`Pure`).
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
        assert.deepStrictEqual(futuSyntax<Sizes>(two).Stmt(height), stmt)
        assert.deepStrictEqual(futuFamily(Corecursive)<Sizes>(two).Stmt(height), stmt)
        const refold = hyloFamily<SyntaxFTypeLambda, keyof Sizes>(F)<Sizes, Sizes>(size, grow)
        assert.strictEqual(hyloSyntax<Sizes, Sizes>(size, grow).Expr(height), refold.Expr(height))
        assert.strictEqual(hyloSyntax<Sizes, Sizes>(size, grow).Expr(height), cataSyntax<Sizes>(size).Expr(expr))
      })
    )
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
