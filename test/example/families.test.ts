import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import {
  type Algebras,
  cata,
  cataM,
  hoist,
  para,
  type Zipped,
  zip,
  zygo
} from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'
import type { Even, Odd } from '../../example/EvenOdd.ts'
import type { Parity } from '../../example/Parity.ts'
import type { ColumnExpr, Parsed, Resolved, Select, Table } from '../../example/Phase.ts'
import type { Sql } from '../../example/Sql.ts'
import type { Expr, Stmt, Syntax } from '../../example/Syntax.ts'
import { checkFamilyLaws } from '../laws.ts'
import type {
  ParityEvenF,
  ParityFTypeLambda,
  ParityOddF,
  SqlExprF,
  SqlFTypeLambda,
  SqlSelectF,
  SqlTableF,
  SyntaxExprF,
  SyntaxFTypeLambda,
  SyntaxStmtF
} from './derived.ts'
import * as derived from './derived.ts'

const {
  ParityInstances,
  SqlInstances,
  SyntaxFInstances,
  SyntaxInstances,
  anaParity,
  anaSyntax,
  bimapParityEvenF,
  bimapParityOddF,
  bimapSqlExprF,
  mapSqlExprFOverP,
  bimapSqlSelectF,
  bimapSqlTableF,
  mapParityEvenF,
  mapParityEvenFOverA,
  mapParityOddF,
  mapParityOddFOverA,
  mapSqlSelectFOverP,
  mapSqlTableFOverP,
  cataEven,
  cataParity,
  cataSql,
  cataSyntax,
  mapColumnExpr,
  mapSelect,
  mapSqlExprF,
  mapSqlSelectF,
  mapSqlTableF,
  mapSyntaxExprF,
  mapSyntaxStmtF,
  reduceRightLazySyntaxExprF,
  reduceSyntaxExprF,
  reduceSyntaxStmtF
} = derived

const lit = (value: number): Expr => ({ type: 'Lit', value })
const name = (of: string): Expr => ({ type: 'Var', name: of })
const add = (left: Expr, right: Expr): Expr => ({ type: 'Add', left, right })

// { let x = 1 + y; while (x) { print(x) } } then x + 2
const loop: Stmt = { type: 'While', cond: name('x'), body: [{ type: 'Print', expr: name('x') }] }
const block: Expr = {
  type: 'Block',
  body: [{ type: 'Let', name: 'x', value: add(lit(1), name('y')) }, loop],
  result: add(name('x'), lit(2))
}

describe('Syntax, a family of expressions and statements', () => {
  /** An expression is printed on one line, and a statement on one or more. */
  type Printed = { Expr: string; Stmt: ReadonlyArray<string> }

  const print = cataSyntax<Printed>({
    Expr: layer => {
      switch (layer.type) {
        case 'Lit':
          return String(layer.value)
        case 'Var':
          return layer.name
        case 'Add':
          return `${layer.left} + ${layer.right}`
        case 'Block':
          return `{ ${[...layer.body.flat(), layer.result].join('; ')} }`
      }
    },
    Stmt: layer => {
      switch (layer.type) {
        case 'Let':
          return [`let ${layer.name} = ${layer.value}`]
        case 'Print':
          return [`print(${layer.expr})`]
        case 'While':
          return [`while (${layer.cond}) {`, ...layer.body.flat().map(line => `  ${line}`), '}']
      }
    }
  })

  test('a fold has an algebra for each sort, and a result type for each', () => {
    assert.strictEqual(print.Expr(add(lit(1), name('y'))), '1 + y')
    assert.deepStrictEqual(print.Stmt(loop), ['while (x) {', '  print(x)', '}'])
    assert.strictEqual(print.Expr(block), '{ let x = 1 + y; while (x) {;   print(x); }; x + 2 }')
  })

  test('the record of result types is inferred when the parameters of the algebras are annotated', () => {
    type Counts = { Expr: number; Stmt: { statements: number } }
    const statements = cataSyntax({
      Expr: (layer: SyntaxExprF<Counts>) =>
        layer.type === 'Block' ? layer.body.reduce((sum, stmt) => sum + stmt.statements, 0) + layer.result : 0,
      Stmt: (layer: SyntaxStmtF<Counts>) => ({
        statements:
          layer.type === 'While'
            ? 1 + layer.cond + layer.body.reduce((sum, stmt) => sum + stmt.statements, 0)
            : 1 + (layer.type === 'Let' ? layer.value : layer.expr)
      })
    })
    const count: number = statements.Expr(block)
    assert.strictEqual(count, 3)
    assert.deepStrictEqual(statements.Stmt(loop), { statements: 2 })
  })

  test('an unfold has a coalgebra for each sort, and a seed type for each', () => {
    // An expression is grown from a depth, and a statement from the name that it binds.
    const grow = anaSyntax<{ Expr: number; Stmt: string }>({
      Expr: depth =>
        depth === 0 ? { type: 'Lit', value: 0 } : { type: 'Block', body: [`x${depth}`], result: depth - 1 },
      Stmt: of => ({ type: 'Let', name: of, value: 0 })
    })
    assert.deepStrictEqual(grow.Expr(2), {
      type: 'Block',
      body: [{ type: 'Let', name: 'x2', value: lit(0) }],
      result: { type: 'Block', body: [{ type: 'Let', name: 'x1', value: lit(0) }], result: lit(0) }
    })
    assert.deepStrictEqual(grow.Stmt('y'), { type: 'Let', name: 'y', value: lit(0) })
  })

  test('a sort is its base functor at the family, and the other way around', () => {
    const layer: SyntaxExprF<Syntax> = block
    const back: Expr = layer
    const stmtLayer: SyntaxStmtF<Syntax> = loop
    const stmt: Stmt = stmtLayer
    assert.strictEqual(back, block)
    assert.strictEqual(stmt, loop)
  })

  test('the functions of a base functor are those of a type with a record parameter, with a function for each sort', () => {
    const lengths = mapSyntaxStmtF<Printed, { Expr: number; Stmt: number }>(
      { type: 'While', cond: 'x', body: [['a', 'b'], []] },
      { Expr: text => text.length, Stmt: lines => lines.length }
    )
    assert.deepStrictEqual(lengths, { type: 'While', cond: 1, body: [2, 0] })

    // The type arguments are given because the compiler narrows the constant to the member it is assigned, and
    // does not infer the record from a member.
    type Mixed = { Expr: number; Stmt: string }
    const layer: SyntaxExprF<Mixed> = { type: 'Block', body: ['a', 'b'], result: 1 }
    assert.strictEqual(reduceSyntaxExprF<Mixed, string>(layer, '', { Stmt: (all, stmt) => all + stmt }), 'ab')
    assert.strictEqual(reduceSyntaxExprF<Mixed, number>(layer, 0, { Expr: (sum, n) => sum + n }), 1)
    assert.deepStrictEqual(
      reduceRightLazySyntaxExprF<Mixed, Array<string>>(layer, () => [], {
        Expr: (rest, n) => [String(n), ...rest()],
        Stmt: (rest, stmt) => [stmt, ...rest()]
      }),
      ['a', 'b', '1']
    )
    assert.strictEqual(reduceSyntaxStmtF<Printed, number>({ type: 'Print', expr: 'x' }, 0, {}), 0)
  })

  /** Seeds for both sorts: how deep to go. */
  type Depths = { Expr: number; Stmt: number }
  const grow = {
    Expr: (depth: number): SyntaxExprF<Depths> =>
      depth <= 0
        ? { type: 'Lit', value: depth }
        : depth % 2 === 0
          ? { type: 'Add', left: depth - 1, right: depth - 2 }
          : { type: 'Block', body: [depth - 1, depth - 2], result: depth - 1 },
    Stmt: (depth: number): SyntaxStmtF<Depths> =>
      depth <= 0
        ? { type: 'Print', expr: 0 }
        : depth % 2 === 0
          ? { type: 'Let', name: `x${depth}`, value: depth - 1 }
          : { type: 'While', cond: depth - 1, body: [depth - 1] }
  }
  type Sizes = { Expr: number; Stmt: ReadonlyArray<number> }
  const sizes = {
    Expr: (layer: SyntaxExprF<Sizes>): number =>
      1 + reduceSyntaxExprF(layer, 0, { Expr: (sum, n) => sum + n, Stmt: (sum, ns) => sum + ns.length }),
    Stmt: (layer: SyntaxStmtF<Sizes>): ReadonlyArray<number> =>
      reduceSyntaxStmtF(layer, [0], { Expr: (all, n) => [...all, n], Stmt: (all, ns) => [...all, ...ns] })
  }

  test('laws, at every sort', () =>
    fc.assert(
      fc.property(fc.nat({ max: 6 }), depth => {
        const samples = anaSyntax<Depths>(grow)
        checkFamilyLaws<Syntax, SyntaxFTypeLambda, never, never, never, Depths, Sizes>(
          SyntaxInstances.Recursive,
          SyntaxInstances.Corecursive,
          { Expr: [block, samples.Expr(depth)], Stmt: [loop, samples.Stmt(depth)] },
          { Expr: [depth], Stmt: [depth] },
          grow,
          sizes
        )
      })
    ))

  test('the schemes of the runtime take the instances; cataSyntax is its cata', () => {
    assert.strictEqual(cataSyntax<Sizes>(sizes).Expr(add(lit(1), lit(2))), 3)
    assert.strictEqual(cataSyntax<Sizes>(sizes).Expr(block), cata(SyntaxInstances.Recursive)<Sizes>(sizes).Expr(block))

    // The variables that are read before a statement of the same block has bound them.
    type Free = { Expr: ReadonlyArray<string>; Stmt: ReadonlyArray<string> }
    const free = para(SyntaxInstances.Recursive)<Free>({
      Expr: layer => {
        switch (layer.type) {
          case 'Lit':
            return []
          case 'Var':
            return [layer.name]
          case 'Add':
            return [...layer.left[1], ...layer.right[1]]
          case 'Block': {
            const bound = new Set<string>()
            const all: Array<string> = []
            for (const [stmt, names] of layer.body) {
              all.push(...names.filter(of => !bound.has(of)))
              if (stmt.type === 'Let') bound.add(stmt.name)
            }
            return [...all, ...layer.result[1].filter(of => !bound.has(of))]
          }
        }
      },
      Stmt: layer =>
        layer.type === 'Let'
          ? layer.value[1]
          : layer.type === 'Print'
            ? layer.expr[1]
            : [...layer.cond[1], ...layer.body.flatMap(([, names]) => names)]
    })
    assert.deepStrictEqual(free.Expr(block), ['y'])
    assert.deepStrictEqual(free.Stmt(loop), ['x', 'x'])

    // Evaluate, where a statement gives nothing and a variable has no value.
    const evaluate = cataM(
      SyntaxInstances.Recursive,
      SyntaxFInstances.Traversable,
      OptionMonad
    )<{ Expr: number; Stmt: null }, never, never, never>({
      Expr: layer =>
        layer.type === 'Lit'
          ? Option.some(layer.value)
          : layer.type === 'Var'
            ? Option.none()
            : Option.some(layer.type === 'Add' ? layer.left + layer.right : layer.result),
      Stmt: () => Option.some(null)
    })
    assert.deepStrictEqual(evaluate.Expr(add(lit(1), add(lit(2), lit(3)))), Option.some(6))
    assert.deepStrictEqual(evaluate.Expr(block), Option.none())
  })

  // The variables that an expression reads or a statement prints, next to the sizes above.
  type Names = { Expr: ReadonlyArray<string>; Stmt: { names: ReadonlyArray<string> } }
  const names = {
    Expr: (layer: SyntaxExprF<Names>): ReadonlyArray<string> =>
      layer.type === 'Var'
        ? [layer.name]
        : reduceSyntaxExprF<Names, ReadonlyArray<string>>(layer, [], {
            Expr: (all, ns) => [...all, ...ns],
            Stmt: (all, stmt) => [...all, ...stmt.names]
          }),
    Stmt: (layer: SyntaxStmtF<Names>): { names: ReadonlyArray<string> } => ({
      names: reduceSyntaxStmtF<Names, ReadonlyArray<string>>(layer, [], {
        Expr: (all, ns) => [...all, ...ns],
        Stmt: (all, stmt) => [...all, ...stmt.names]
      })
    })
  }

  test('zip: cataSyntax takes the two algebras as one, and infers what it folds to', () =>
    fc.assert(
      fc.property(fc.nat({ max: 6 }), depth => {
        const sample = anaSyntax<Depths>(grow)
        const both = cataSyntax(zip(SyntaxInstances.Recursive)<Sizes, Names>(sizes, names))
        const expr: readonly [number, ReadonlyArray<string>] = both.Expr(sample.Expr(depth))
        const stmt: readonly [ReadonlyArray<number>, { names: ReadonlyArray<string> }] = both.Stmt(sample.Stmt(depth))
        const [size, read] = [cataSyntax<Sizes>(sizes), cataSyntax<Names>(names)]
        assert.deepStrictEqual(expr, [size.Expr(sample.Expr(depth)), read.Expr(sample.Expr(depth))])
        assert.deepStrictEqual(stmt, [size.Stmt(sample.Stmt(depth)), read.Stmt(sample.Stmt(depth))])
        assert.deepStrictEqual(both.Expr(block), [size.Expr(block), ['y', 'x', 'x', 'x']])
      })
    ))

  test('zygo: how many blocks read a name, the example of docs/recursion-schemes.md', () => {
    type Read = { Expr: ReadonlyArray<string>; Stmt: ReadonlyArray<string> }
    type Count = { Expr: number; Stmt: number }
    const read: Algebras<Syntax, SyntaxFTypeLambda, never, never, never, Read> = {
      Expr: layer =>
        layer.type === 'Var'
          ? [layer.name]
          : reduceSyntaxExprF<Read, ReadonlyArray<string>>(layer, [], {
              Expr: (all, ns) => [...all, ...ns],
              Stmt: (all, ns) => [...all, ...ns]
            }),
      Stmt: layer =>
        reduceSyntaxStmtF<Read, ReadonlyArray<string>>(layer, [], {
          Expr: (all, ns) => [...all, ...ns],
          Stmt: (all, ns) => [...all, ...ns]
        })
    }
    const blocks = zygo(SyntaxInstances.Recursive)<Read, Count>(read, {
      Expr: layer => {
        if (layer.type === 'Add') return layer.left[1] + layer.right[1]
        if (layer.type !== 'Block') return 0
        const reads = [...layer.body, layer.result].some(([names]) => names.length > 0)
        return (reads ? 1 : 0) + layer.body.reduce((sum, [, n]) => sum + n, layer.result[1])
      },
      Stmt: layer => {
        if (layer.type === 'While') return layer.body.reduce((sum, [, n]) => sum + n, layer.cond[1])
        return layer.type === 'Let' ? layer.value[1] : layer.expr[1]
      }
    })
    const silent: Expr = { type: 'Block', body: [], result: lit(1) }
    assert.strictEqual(blocks.Expr(block), 1)
    assert.strictEqual(blocks.Expr(add(silent, { type: 'Block', body: [loop], result: block })), 2)
  })

  test('zygo is cata on pairs of the helper and the main result', () =>
    fc.assert(
      fc.property(fc.nat({ max: 6 }), depth => {
        type Both = Zipped<keyof Syntax, Names, Sizes>
        const first = { Expr: ([n]: Both['Expr']) => n, Stmt: ([n]: Both['Stmt']) => n }
        // The size, where an expression counts only if something in it is read.
        const main = {
          Expr: (layer: SyntaxExprF<Both>): number =>
            reduceSyntaxExprF<Both, number>(layer, 0, {
              Expr: (sum, [read, n]) => sum + (read.length > 0 ? n + 1 : 0),
              Stmt: (sum, [, ns]) => sum + ns.length
            }),
          Stmt: (layer: SyntaxStmtF<Both>): ReadonlyArray<number> =>
            reduceSyntaxStmtF<Both, ReadonlyArray<number>>(layer, [0], {
              Expr: (all, [read, n]) => (read.length > 0 ? [...all, n] : all),
              Stmt: (all, [, ns]) => [...all, ...ns]
            })
        }
        const viaZygo = zygo(SyntaxInstances.Recursive)<Names, Sizes>(names, main)
        const viaCata = cataSyntax<Both>({
          Expr: layer => [names.Expr(mapSyntaxExprF<Both, Names>(layer, first)), main.Expr(layer)],
          Stmt: layer => [names.Stmt(mapSyntaxStmtF<Both, Names>(layer, first)), main.Stmt(layer)]
        })
        const sample = anaSyntax<Depths>(grow)
        for (const expr of [block, sample.Expr(depth)]) assert.strictEqual(viaZygo.Expr(expr), viaCata.Expr(expr)[1])
        for (const stmt of [loop, sample.Stmt(depth)]) assert.deepStrictEqual(viaZygo.Stmt(stmt), viaCata.Stmt(stmt)[1])
      })
    ))
})

describe('Parity: Even and Odd as a family', () => {
  const even: Even<number> = {
    type: 'SuccEven',
    head: 1,
    tail: {
      type: 'SuccOdd',
      head: 2,
      tail: { type: 'SuccEven', head: 3, tail: { type: 'SuccOdd', head: 4, tail: { type: 'Zero' } } }
    }
  }

  test('each of the two has a base functor and a carrier of its own', () => {
    // An Even gives the sum of the elements at its even positions, and an Odd both sums.
    type Sums = { Even: number; Odd: { even: number; odd: number } }
    const sums = cataParity<number, Sums>({
      Even: layer => (layer.type === 'Zero' ? 0 : layer.head + layer.tail.even),
      Odd: layer => ({ even: layer.tail, odd: layer.head })
    })
    assert.strictEqual(sums.Even(even), 4)
    assert.deepStrictEqual(sums.Odd({ type: 'SuccOdd', head: 5, tail: even }), { even: 4, odd: 5 })
  })

  test('with one result type, the fold of the family is the fold of Even with the Odd inside each layer', () =>
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer(), fc.integer()), { maxLength: 8 }), pairs => {
        const sample = anaParity<number, { Even: number; Odd: number }>({
          Even: i => (i >= pairs.length ? { type: 'Zero' } : { type: 'SuccEven', head: pairs[i][0], tail: i }),
          Odd: i => ({ type: 'SuccOdd', head: pairs[i][1], tail: i + 1 })
        }).Even(0)
        const asFamily = cataParity<number, { Even: number; Odd: number }>({
          Even: layer => (layer.type === 'Zero' ? 0 : layer.head + layer.tail),
          Odd: layer => layer.head + layer.tail
        })
        const asOne = cataEven<number, number>(sample, layer =>
          layer.type === 'Zero' ? 0 : layer.head + layer.tail.head + layer.tail.tail
        )
        assert.strictEqual(asFamily.Even(sample), asOne)
      })
    ))

  test('bimap of a base functor, a function and a record, is its map after the map over the type parameter alone', () =>
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer(), fc.integer()), { maxLength: 8 }),
        fc.func(fc.string()),
        fc.func(fc.boolean()),
        fc.func(fc.integer()),
        (pairs, f, toEven, toOdd) => {
          const sample = anaParity<number, { Even: number; Odd: number }>({
            Even: i => (i >= pairs.length ? { type: 'Zero' } : { type: 'SuccEven', head: pairs[i][0], tail: i }),
            Odd: i => ({ type: 'SuccOdd', head: pairs[i][1], tail: i + 1 })
          }).Even(0)
          const g = { Even: toEven, Odd: toOdd }
          cataParity<number, { Even: number; Odd: number }>({
            Even: layer => {
              assert.deepStrictEqual(bimapParityEvenF(layer, f, g), mapParityEvenF(mapParityEvenFOverA(layer, f), g))
              return layer.type === 'Zero' ? 0 : layer.head + layer.tail
            },
            Odd: layer => {
              assert.deepStrictEqual(bimapParityOddF(layer, f, g), mapParityOddF(mapParityOddFOverA(layer, f), g))
              return layer.head + layer.tail
            }
          }).Even(sample)
        }
      )
    ))

  test('a sort is its base functor at the family, and the other way around', () => {
    const layer: ParityEvenF<number, Parity<number>> = even
    const back: Even<number> = layer
    const odd = (o: Odd<string>): ParityOddF<string, Parity<string>> => o
    const oddBack = (o: ParityOddF<string, Parity<string>>): Odd<string> => o
    assert.strictEqual(back, even)
    assert.strictEqual(typeof odd, typeof oddBack)
  })

  test('laws, at both sorts', () =>
    fc.assert(
      fc.property(fc.nat({ max: 10 }), n => {
        type Seeds = { Even: number; Odd: number }
        const countdown = {
          Even: (k: number): ParityEvenF<number, Seeds> =>
            k <= 0 ? { type: 'Zero' } : { type: 'SuccEven', head: k, tail: k },
          Odd: (k: number): ParityOddF<number, Seeds> => ({ type: 'SuccOdd', head: -k, tail: k - 1 })
        }
        const samples = anaParity<number, Seeds>(countdown)
        checkFamilyLaws<Parity<number>, ParityFTypeLambda, never, never, number, Seeds, Seeds>(
          ParityInstances.Recursive<number>(),
          ParityInstances.Corecursive<number>(),
          { Even: [samples.Even(n)], Odd: [samples.Odd(n)] },
          { Even: [n], Odd: [n] },
          countdown,
          {
            Even: layer => (layer.type === 'Zero' ? 0 : layer.head + layer.tail),
            Odd: layer => layer.head * layer.tail
          }
        )
      })
    ))

  test('zip and zygo of a family with a type parameter', () =>
    fc.assert(
      fc.property(fc.nat({ max: 10 }), fc.func(fc.integer({ min: -9, max: 9 })), (n, headAt) => {
        type Length = { Even: number; Odd: { length: number } }
        type Text = { Even: string; Odd: string }
        type Of<A extends { Even: unknown; Odd: unknown }> = Algebras<
          Parity<number>,
          ParityFTypeLambda,
          never,
          never,
          number,
          A
        >
        const length: Of<Length> = {
          Even: layer => (layer.type === 'Zero' ? 0 : 1 + layer.tail.length),
          Odd: layer => ({ length: 1 + layer.tail })
        }
        const text: Of<Text> = {
          Even: layer => (layer.type === 'Zero' ? '' : `${layer.head};${layer.tail}`),
          Odd: layer => `${layer.head};${layer.tail}`
        }
        const sample = anaParity<number, { Even: number; Odd: number }>({
          Even: k => (k <= 0 ? { type: 'Zero' } : { type: 'SuccEven', head: headAt(k), tail: k }),
          Odd: k => ({ type: 'SuccOdd', head: -headAt(k), tail: k - 1 })
        })
        const T = ParityInstances.Recursive<number>()
        const both = cataParity(zip(T)<Length, Text>(length, text))
        const lengths = cataParity<number, Length>(length)
        const texts = cataParity<number, Text>(text)
        const evenPair: readonly [number, string] = both.Even(sample.Even(n))
        const oddPair: readonly [{ length: number }, string] = both.Odd(sample.Odd(n))
        assert.deepStrictEqual(evenPair, [lengths.Even(sample.Even(n)), texts.Even(sample.Even(n))])
        assert.deepStrictEqual(oddPair, [lengths.Odd(sample.Odd(n)), texts.Odd(sample.Odd(n))])

        const ignoring = zygo(T)<Length, Text>(length, {
          Even: layer => (layer.type === 'Zero' ? '' : `${layer.head};${layer.tail[1]}`),
          Odd: layer => `${layer.head};${layer.tail[1]}`
        })
        assert.strictEqual(ignoring.Even(sample.Even(n)), texts.Even(sample.Even(n)))
        assert.strictEqual(ignoring.Odd(sample.Odd(n)), texts.Odd(sample.Odd(n)))

        // Each element with the number of elements after it.
        const numbered = zygo(T)<Length, Text>(length, {
          Even: layer => (layer.type === 'Zero' ? '' : `${layer.tail[0].length} ${layer.tail[1]}`),
          Odd: layer => `${layer.tail[0]} ${layer.tail[1]}`
        })
        assert.strictEqual(
          numbered.Even(sample.Even(n)),
          Array.from({ length: 2 * n }, (_, i) => `${2 * n - 1 - i} `).join('')
        )
      })
    ))
})

describe('Sql: a family that is indexed by a record parameter', () => {
  const column: ColumnExpr<Parsed> = { typ: 'Ident', ann: undefined, name: ['a'] }
  const inner: Select<Parsed> = {
    typ: 'Select',
    exprs: [{ typ: 'Ident', ann: undefined, name: ['b'] }],
    from: { typ: 'TIdent', name: ['db', 'inner'] },
    orderBy: []
  }
  const query: Select<Parsed> = {
    typ: 'Select',
    exprs: [
      column,
      { typ: 'Call', ann: undefined, name: 'count', args: [column], over: 'w' },
      { typ: 'Sub', ann: undefined, query: inner }
    ],
    from: { typ: 'TSub', query: { ...inner, from: { typ: 'TIdent', name: ['db', 'outer'] } } },
    where: { typ: 'Call', ann: undefined, name: 'f', args: [column] },
    orderBy: [{ expr: column, desc: true }]
  }

  /** An expression gives its depth, a table the names it reads, and a query both for all that is in it. */
  type Summary = {
    Expr: number
    Table: ReadonlyArray<string>
    Select: { depth: number; tables: ReadonlyArray<string> }
  }

  const summarize = cataSql<Parsed, Summary>({
    Expr: layer =>
      layer.typ === 'Ident' ? 1 : layer.typ === 'Call' ? 1 + Math.max(0, ...layer.args) : 1 + layer.query.depth,
    Table: layer => (layer.typ === 'TIdent' ? [layer.name.join('.')] : layer.query.tables),
    Select: layer => ({
      depth: Math.max(...layer.exprs, layer.where ?? 0, ...layer.orderBy.map(by => by.expr)),
      tables: layer.from ?? []
    })
  })

  test('the base functors keep the record parameter, and each of the three sorts has its own carrier', () => {
    assert.deepStrictEqual(summarize.Select(query), { depth: 2, tables: ['db.outer'] })
    assert.deepStrictEqual(summarize.Table({ typ: 'TSub', query: inner }), ['db.inner'])
    assert.strictEqual(summarize.Expr({ typ: 'Sub', ann: undefined, query }), 3)
  })

  test('a sort is its base functor at the family, and the other way around', () => {
    const select: SqlSelectF<Parsed, Sql<Parsed>> = query
    const back: Select<Parsed> = select
    const expr = (e: ColumnExpr<Parsed>): SqlExprF<Parsed, Sql<Parsed>> => e
    const exprBack = (e: SqlExprF<Parsed, Sql<Parsed>>): ColumnExpr<Parsed> => e
    const table = (t: Table<Parsed>): SqlTableF<Parsed, Sql<Parsed>> => t
    const tableBack = (t: SqlTableF<Parsed, Sql<Parsed>>): Table<Parsed> => t
    assert.strictEqual(back, query)
    assert.deepStrictEqual(
      [expr, exprBack, table, tableBack].map(f => typeof f),
      Array(4).fill('function')
    )
  })

  // The example of "Changing the type parameter in the same pass" in docs/recursion-schemes.md.
  const resolve = {
    Column: (name: Array<string>) => ({ table: name.slice(0, -1).join('.'), column: name.at(-1) ?? '' }),
    Function: (name: string) => ({ name, arity: 1 }),
    Table: (name: Array<string>) => ({ database: name[0], table: name.slice(1).join('.') }),
    Window: (name: string) => ({ name }),
    Expr: () => ({ type: 'unknown' })
  }

  /** The databases that a resolved query reads. */
  type Databases = { Expr: ReadonlyArray<string>; Table: ReadonlyArray<string>; Select: ReadonlyArray<string> }
  const databases = {
    Expr: (layer: SqlExprF<Resolved, Databases>): ReadonlyArray<string> =>
      layer.typ === 'Ident' ? [] : layer.typ === 'Call' ? layer.args.flat() : layer.query,
    Table: (layer: SqlTableF<Resolved, Databases>): ReadonlyArray<string> =>
      layer.typ === 'TIdent' ? [layer.name.database] : layer.query,
    Select: (layer: SqlSelectF<Resolved, Databases>): ReadonlyArray<string> => [
      ...layer.exprs.flat(),
      ...(layer.from ?? []),
      ...(layer.where ?? [])
    ]
  }

  test('bimap of the base functors: a fold that resolves the names of each layer first is the fold after map', () => {
    const inOnePass = cataSql<Parsed, Databases>({
      Expr: layer => databases.Expr(bimapSqlExprF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s })),
      Table: layer => databases.Table(bimapSqlTableF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s })),
      Select: layer =>
        databases.Select(bimapSqlSelectF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s }))
    })
    const after = cataSql<Resolved, Databases>(databases)
    assert.deepStrictEqual(inOnePass.Select(query), after.Select(mapSelect(query, resolve)))
    assert.deepStrictEqual(inOnePass.Select(query), ['db', 'db'])
  })

  test('bimap of a base functor is its map after the map over the record parameter alone, and keeps a layer with identities', () => {
    const length = { Expr: (n: number) => `${n}`, Table: (n: number) => `${n}`, Select: (n: number) => `${n}` }
    const same = { Column: <A>(a: A): A => a, Function: <A>(a: A): A => a, Table: <A>(a: A): A => a }
    const identity = { ...same, Window: <A>(a: A): A => a, Expr: <A>(a: A): A => a }
    type Depths = { Expr: number; Table: number; Select: number }
    cataSql<Parsed, Depths>({
      Expr: layer => {
        assert.deepStrictEqual(
          bimapSqlExprF(layer, resolve, length),
          mapSqlExprF(bimapSqlExprF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s }), length)
        )
        assert.deepStrictEqual(bimapSqlExprF(layer, identity, length), mapSqlExprF(layer, length))
        assert.deepStrictEqual(bimapSqlExprF(layer, identity, { Expr: e => e, Table: t => t, Select: s => s }), layer)
        assert.deepStrictEqual(
          mapSqlExprFOverP(layer, resolve),
          bimapSqlExprF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s })
        )
        return 1
      },
      Table: layer => {
        assert.deepStrictEqual(bimapSqlTableF(layer, identity, length), mapSqlTableF(layer, length))
        assert.deepStrictEqual(bimapSqlTableF(layer, identity, { Expr: e => e, Table: t => t, Select: s => s }), layer)
        return 1
      },
      Select: layer => {
        assert.deepStrictEqual(bimapSqlSelectF(layer, identity, length), mapSqlSelectF(layer, length))
        assert.deepStrictEqual(bimapSqlSelectF(layer, identity, { Expr: e => e, Table: t => t, Select: s => s }), layer)
        return 1
      }
    }).Select(query)
  })

  test('on generated queries, bimap of every base functor is its map after the map over the record parameter alone', () => {
    // Plain objects, as the derived functions build them.
    const plain = { noNullPrototype: true } as const
    const names = fc.array(fc.string(), { minLength: 1, maxLength: 2 })
    const { select } = fc.letrec<{ expr: ColumnExpr<Parsed>; table: Table<Parsed>; select: Select<Parsed> }>(tie => ({
      expr: fc.oneof(
        { depthSize: 'small' },
        fc.record({ typ: fc.constant('Ident' as const), ann: fc.constant(undefined), name: names }, plain),
        fc.record(
          {
            typ: fc.constant('Call' as const),
            ann: fc.constant(undefined),
            name: fc.string(),
            args: fc.array(tie('expr'), { maxLength: 2 }),
            over: fc.string()
          },
          { ...plain, requiredKeys: ['typ', 'ann', 'name', 'args'] }
        ),
        fc.record({ typ: fc.constant('Sub' as const), ann: fc.constant(undefined), query: tie('select') }, plain)
      ),
      table: fc.oneof(
        { depthSize: 'small' },
        fc.record({ typ: fc.constant('TIdent' as const), name: names }, plain),
        fc.record({ typ: fc.constant('TSub' as const), query: tie('select') }, plain)
      ),
      select: fc.record(
        {
          typ: fc.constant('Select' as const),
          exprs: fc
            .tuple(tie('expr'), fc.array(tie('expr'), { maxLength: 2 }))
            .map(([first, rest]): [ColumnExpr<Parsed>, ...ColumnExpr<Parsed>[]] => [first, ...rest]),
          from: tie('table'),
          where: tie('expr'),
          orderBy: fc.array(fc.record({ expr: tie('expr'), desc: fc.boolean() }, plain), { maxLength: 2 })
        },
        { ...plain, requiredKeys: ['typ', 'exprs', 'orderBy'] }
      )
    }))
    type Sizes = { Expr: number; Table: number; Select: number }
    return fc.assert(
      fc.property(
        select,
        fc.func(fc.string()),
        fc.func(fc.boolean()),
        fc.func(fc.integer()),
        (sample, Expr, Table, Select) => {
          const g = { Expr, Table, Select }
          cataSql<Parsed, Sizes>({
            Expr: layer => {
              assert.deepStrictEqual(bimapSqlExprF(layer, resolve, g), mapSqlExprF(mapSqlExprFOverP(layer, resolve), g))
              return layer.typ === 'Ident' ? 1 : layer.typ === 'Call' ? layer.args.length : layer.query
            },
            Table: layer => {
              assert.deepStrictEqual(
                bimapSqlTableF(layer, resolve, g),
                mapSqlTableF(mapSqlTableFOverP(layer, resolve), g)
              )
              return layer.typ === 'TIdent' ? 1 : layer.query
            },
            Select: layer => {
              assert.deepStrictEqual(
                bimapSqlSelectF(layer, resolve, g),
                mapSqlSelectF(mapSqlSelectFOverP(layer, resolve), g)
              )
              return layer.exprs.length + (layer.from ?? 0) + (layer.where ?? 0) + layer.orderBy.length
            }
          }).Select(sample)
        }
      )
    )
  })

  test('hoist rebuilds every sort a layer at a time: with bimap of the base functors it is map', () => {
    const resolved = hoist(
      SqlInstances.Recursive<Parsed>(),
      SqlInstances.Corecursive<Resolved>()
    )({
      Expr: layer => bimapSqlExprF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s }),
      Table: layer => bimapSqlTableF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s }),
      Select: layer => bimapSqlSelectF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s })
    })
    assert.deepStrictEqual(resolved.Select(query), mapSelect(query, resolve))
    assert.deepStrictEqual(resolved.Expr(column), mapColumnExpr(column, resolve))

    const same = hoist(
      SqlInstances.Recursive<Parsed>(),
      SqlInstances.Corecursive<Parsed>()
    )({ Expr: layer => layer, Table: layer => layer, Select: layer => layer })
    assert.deepStrictEqual(same.Select(query), query)
  })

  test('zip and zygo: with a record parameter, whose names the main algebra resolves in the same walk', () => {
    type Depth = { Expr: number; Table: number; Select: number }
    const depth: Algebras<Sql<Parsed>, SqlFTypeLambda, never, never, Parsed, Depth> = {
      Expr: layer =>
        layer.typ === 'Ident' ? 1 : layer.typ === 'Call' ? 1 + Math.max(0, ...layer.args) : 1 + layer.query,
      Table: layer => (layer.typ === 'TIdent' ? 1 : 1 + layer.query),
      Select: layer =>
        1 + Math.max(...layer.exprs, layer.from ?? 0, layer.where ?? 0, ...layer.orderBy.map(by => by.expr))
    }
    type Both = Zipped<keyof Depth, Depth, Databases>
    const second = {
      Expr: ([, names]: Both['Expr']) => names,
      Table: ([, names]: Both['Table']) => names,
      Select: ([, names]: Both['Select']) => names
    }
    const T = SqlInstances.Recursive<Parsed>()
    const main = zygo(T)<Depth, Databases>(depth, {
      Expr: layer => databases.Expr(bimapSqlExprF<Parsed, Both, Resolved, Databases>(layer, resolve, second)),
      Table: layer => databases.Table(bimapSqlTableF<Parsed, Both, Resolved, Databases>(layer, resolve, second)),
      Select: layer => databases.Select(bimapSqlSelectF<Parsed, Both, Resolved, Databases>(layer, resolve, second))
    })
    assert.deepStrictEqual(
      main.Select(query),
      cataSql<Resolved, Databases>(databases).Select(mapSelect(query, resolve))
    )

    const inParsed: Algebras<Sql<Parsed>, SqlFTypeLambda, never, never, Parsed, Databases> = {
      Expr: layer => (layer.typ === 'Ident' ? [] : layer.typ === 'Call' ? layer.args.flat() : layer.query),
      Table: layer => (layer.typ === 'TIdent' ? [layer.name[0]] : layer.query),
      Select: layer => [...layer.exprs.flat(), ...(layer.from ?? []), ...(layer.where ?? [])]
    }
    const [deep, read]: readonly [number, ReadonlyArray<string>] = cataSql(
      zip(T)<Depth, Databases>(depth, inParsed)
    ).Select(query)
    assert.strictEqual(deep, cataSql<Parsed, Depth>(depth).Select(query))
    assert.deepStrictEqual(read, ['db', 'db'])
  })

  test('laws, at every sort', () => {
    type Seeds = { Expr: number; Table: number; Select: number }
    const grow = {
      Expr: (depth: number): SqlExprF<Parsed, Seeds> =>
        depth <= 0
          ? { typ: 'Ident', ann: undefined, name: [`c${depth}`] }
          : depth % 2 === 0
            ? { typ: 'Call', ann: undefined, name: 'f', args: [depth - 1, depth - 2] }
            : { typ: 'Sub', ann: undefined, query: depth - 1 },
      Table: (depth: number): SqlTableF<Parsed, Seeds> =>
        depth <= 0 ? { typ: 'TIdent', name: ['t'] } : { typ: 'TSub', query: depth - 1 },
      Select: (depth: number): SqlSelectF<Parsed, Seeds> => ({
        typ: 'Select',
        exprs: [depth - 1],
        ...(depth > 1 ? { from: depth - 1 } : {}),
        orderBy: depth > 2 ? [{ expr: depth - 2, desc: false }] : []
      })
    }
    checkFamilyLaws<Sql<Parsed>, SqlFTypeLambda, never, never, Parsed, Seeds, Summary>(
      SqlInstances.Recursive<Parsed>(),
      SqlInstances.Corecursive<Parsed>(),
      {
        Expr: [column, { typ: 'Sub', ann: undefined, query }],
        Table: [{ typ: 'TSub', query }],
        Select: [query, inner]
      },
      { Expr: [0, 3, 4], Table: [0, 4], Select: [1, 5] },
      grow,
      {
        Expr: layer =>
          layer.typ === 'Ident' ? 1 : layer.typ === 'Call' ? 1 + Math.max(0, ...layer.args) : 1 + layer.query.depth,
        Table: layer => (layer.typ === 'TIdent' ? [layer.name.join('.')] : layer.query.tables),
        Select: layer => ({
          depth: Math.max(...layer.exprs, layer.where ?? 0, ...layer.orderBy.map(by => by.expr)),
          tables: layer.from ?? []
        })
      }
    )
  })
})
