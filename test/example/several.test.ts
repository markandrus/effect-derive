import * as assert from 'node:assert'
import { describe, test } from 'node:test'
import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionApplicative } from '@markandrus/effect-derive-runtime/instances/Option'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'
import type { ColumnExpr, Parsed, Phase, Resolved, Select, Table } from '../../example/Phase.ts'
import type { Query } from '../../example/Query.ts'
import type { Entries, Scalar } from '../../example/Several.ts'
import type { SqlExprF } from '../../example/Sql.derived.ts'
import type { Sql } from '../../example/Sql.ts'
import { checkBicovariantLaws, checkLaws, checkRecursionLaws } from '../laws.ts'
import * as derived from './derived.ts'

const {
  QueryInstances,
  bimapEntriesF,
  bimapSqlExprF,
  cataEntries,
  mapEntries,
  mapEntriesF,
  mapEntriesFOverKV,
  mapSqlExprFOverP,
  anaQuery,
  cataQuery,
  mapColumnExpr,
  mapSelect,
  mapTable,
  mapScalar,
  mapScalarCol,
  mapScalarBoth,
  reduceColumnExpr,
  reduceRightLazyColumnExpr,
  reduceRightLazyScalarBoth,
  reduceRightLazySelect,
  reduceSelect,
  reduceScalar,
  reduceScalarCol,
  reduceScalarBoth,
  traverseColumnExpr,
  traverseScalarBoth
} = derived

/** `select a, count(x) over w, (select b from db.inner) from db.outer where f(a) order by a`, more or less. */
const inner: Select<Parsed> = {
  typ: 'Select',
  exprs: [{ typ: 'Ident', ann: undefined, name: ['b'] }],
  from: { typ: 'TIdent', name: ['db', 'inner'] },
  orderBy: []
}
const column: ColumnExpr<Parsed> = { typ: 'Ident', ann: undefined, span: [7, 8], name: ['a'] }
const query: Select<Parsed> = {
  typ: 'Select',
  exprs: [
    column,
    { typ: 'Call', ann: undefined, name: 'count', args: [{ typ: 'Ident', ann: undefined, name: ['x'] }], over: 'w' },
    { typ: 'Sub', ann: undefined, query: inner }
  ],
  from: { typ: 'TSub', query: { ...inner, from: { typ: 'TIdent', name: ['db', 'outer'] } } },
  where: { typ: 'Call', ann: undefined, name: 'f', args: [column] },
  orderBy: [{ expr: column, desc: true }]
}
const expr: ColumnExpr<Parsed> = { typ: 'Sub', ann: undefined, query }

/** A function for every extension field, from Parsed to Resolved, that records what it is called with. */
const resolve = (log: Array<string> = []) => {
  const noting =
    <A, B>(f: (a: A) => B, label: (a: A) => string) =>
    (a: A): B => {
      log.push(label(a))
      return f(a)
    }
  return {
    Column: noting(
      (name: string[]) => ({ table: 't', column: name.join('.') }),
      name => `column ${name}`
    ),
    Function: noting(
      (name: string) => ({ name, arity: 1 }),
      name => `function ${name}`
    ),
    Table: noting(
      (name: string[]) => ({ database: name[0], table: name[1] }),
      name => `table ${name.join('.')}`
    ),
    Window: noting(
      (name: string) => ({ name }),
      name => `window ${name}`
    ),
    Expr: noting(
      (_: undefined) => ({ type: 'Int64' }),
      () => 'expr'
    )
  }
}

const visited = [
  'expr',
  'expr',
  'column a',
  'expr',
  'function count',
  'expr',
  'column x',
  'window w',
  'expr',
  'expr',
  'column b',
  'table db.inner',
  'expr',
  'column b',
  'table db.outer',
  'expr',
  'function f',
  'expr',
  'column a',
  'expr',
  'column a'
]

/** The identity on every extension field of a phase. */
const same = <P extends Phase>(): { [K in keyof Phase]: (a: P[K]) => P[K] } => ({
  Column: a => a,
  Function: a => a,
  Table: a => a,
  Window: a => a,
  Expr: a => a
})

describe('a type indexed by a phase', () => {
  test('map takes every extension field from one phase to another in one walk, across the types', () => {
    const log: Array<string> = []
    // No type arguments: the new phase is inferred from what the functions return.
    const resolved: ColumnExpr<Resolved> = mapColumnExpr(expr, resolve(log))
    assert.deepStrictEqual(log, visited)
    assert.ok(resolved.typ === 'Sub')
    const [first, second, third] = resolved.query.exprs
    assert.deepStrictEqual(first, {
      typ: 'Ident',
      ann: { type: 'Int64' },
      span: [7, 8],
      name: { table: 't', column: 'a' }
    })
    assert.deepStrictEqual(second, {
      typ: 'Call',
      ann: { type: 'Int64' },
      name: { name: 'count', arity: 1 },
      args: [{ typ: 'Ident', ann: { type: 'Int64' }, name: { table: 't', column: 'x' } }],
      over: { name: 'w' }
    })
    assert.ok(third.typ === 'Sub')
    assert.deepStrictEqual(third.query.from, { typ: 'TIdent', name: { database: 'db', table: 'inner' } })
    assert.ok(resolved.query.from?.typ === 'TSub')
    assert.deepStrictEqual(resolved.query.from.query.from, {
      typ: 'TIdent',
      name: { database: 'db', table: 'outer' }
    })
    // An optional property that is absent stays absent.
    assert.ok(resolved.query.where?.typ === 'Call' && !('over' in resolved.query.where))
  })

  test('every type of the tree with a directive has the functions', () => {
    const table: Table<Parsed> = { typ: 'TIdent', name: ['db', 't'] }
    // TypeScript has narrowed `table` to the one member it was given, which no longer says what `P` is.
    const mapped = mapTable<Parsed, Resolved>(table, resolve())
    assert.deepStrictEqual(mapped, { typ: 'TIdent', name: { database: 'db', table: 't' } })
    const tables: Array<Table<Parsed>> = [table, { typ: 'TSub', query: inner }]
    const all: Array<Table<Resolved>> = tables.map(each => mapTable(each, resolve()))
    assert.strictEqual(all.length, 2)
    const select: Select<Resolved> = mapSelect(inner, resolve())
    assert.deepStrictEqual(select.from, { typ: 'TIdent', name: { database: 'db', table: 'inner' } })
  })

  test('reduce takes a function for the extension fields that are wanted, and finds them inside subqueries', () => {
    const tables = reduceColumnExpr(expr, [] as Array<string>, { Table: (names, name) => [...names, name.join('.')] })
    assert.deepStrictEqual(tables, ['db.inner', 'db.outer'])
    const names = reduceSelect(query, [] as Array<string>, {
      Column: (all, name) => [...all, ...name],
      Function: (all, name) => [...all, name],
      Window: (all, name) => [...all, name]
    })
    assert.deepStrictEqual(names, ['a', 'count', 'x', 'w', 'b', 'b', 'f', 'a', 'a'])
    assert.strictEqual(reduceColumnExpr(expr, 0, {}), 0)
  })

  test('reduce and traverse visit the extension fields in the order of the fields, as map does', () => {
    const tag =
      (kind: string) =>
      (log: Array<string>, a: unknown): Array<string> => [
        ...log,
        a === undefined ? kind : `${kind} ${Array.isArray(a) ? a.join(kind === 'table' ? '.' : ',') : a}`
      ]
    const folded = reduceColumnExpr(expr, [] as Array<string>, {
      Column: tag('column'),
      Function: tag('function'),
      Table: tag('table'),
      Window: tag('window'),
      Expr: tag('expr')
    })
    assert.deepStrictEqual(folded, visited)

    const log: Array<string> = []
    const to = resolve(log)
    const traversed = traverseColumnExpr(OptionApplicative)(expr, {
      Column: a => Option.some(to.Column(a)),
      Function: a => Option.some(to.Function(a)),
      Table: a => Option.some(to.Table(a)),
      Window: a => Option.some(to.Window(a)),
      Expr: a => Option.some(to.Expr(a))
    })
    assert.deepStrictEqual(log, visited)
    const expected: Option.Option<ColumnExpr<Resolved>> = Option.some(mapColumnExpr(expr, resolve()))
    assert.deepStrictEqual(traversed, expected)
  })

  test('reduceRightLazy visits them from the right, takes a function for some, and stops when one does', () => {
    const tag =
      (kind: string) =>
      (rest: () => Array<string>, a: unknown): Array<string> => [
        ...rest(),
        a === undefined ? kind : `${kind} ${Array.isArray(a) ? a.join(kind === 'table' ? '.' : ',') : a}`
      ]
    const folded = reduceRightLazyColumnExpr(expr, (): Array<string> => [], {
      Column: tag('column'),
      Function: tag('function'),
      Table: tag('table'),
      Window: tag('window'),
      Expr: tag('expr')
    })
    assert.deepStrictEqual(folded, visited.toReversed())

    const tables = reduceRightLazyColumnExpr(expr, (): Array<string> => [], {
      Table: (rest, name) => [name.join('.'), ...rest()]
    })
    assert.deepStrictEqual(tables, ['db.inner', 'db.outer'])
    assert.strictEqual(
      reduceRightLazyColumnExpr(expr, () => 0, {}),
      0
    )

    // The first function name, without a look at what comes after it.
    let seen = 0
    const first = reduceRightLazySelect(query, (): string | undefined => undefined, {
      Function: (_rest, name) => {
        seen++
        return name
      }
    })
    assert.strictEqual(first, 'count')
    assert.strictEqual(seen, 1)
  })

  test('traverse fails as a whole when a function does, and is map in Identity', () => {
    const unknownTable = traverseColumnExpr(OptionApplicative)(expr, {
      ...same<Parsed>(),
      Column: a => Option.some(a),
      Function: a => Option.some(a),
      Window: a => Option.some(a),
      Expr: a => Option.some(a),
      Table: (name: string[]) => (name[1] === 'outer' ? Option.none() : Option.some(name))
    })
    assert.deepStrictEqual(unknownTable, Option.none())
    assert.deepStrictEqual(traverseColumnExpr(IdentityApplicative)(expr, resolve()), mapColumnExpr(expr, resolve()))
  })

  test('identity, and composition in each extension field and in all of them', () => {
    assert.deepStrictEqual(mapColumnExpr(expr, same<Parsed>()), expr)
    const again = {
      Column: (column: Resolved['Column']) => column.column.length,
      Function: (fn: Resolved['Function']) => fn.name.toUpperCase(),
      Table: (table: Resolved['Table']) => [table.table, table.database],
      Window: (window: Resolved['Window']) => window.name === 'w',
      Expr: (ann: Resolved['Expr']) => ann.type.length
    }
    const first = resolve()
    assert.deepStrictEqual(
      mapColumnExpr(mapColumnExpr(expr, first), again),
      mapColumnExpr(expr, {
        Column: a => again.Column(first.Column(a)),
        Function: a => again.Function(first.Function(a)),
        Table: a => again.Table(first.Table(a)),
        Window: a => again.Window(first.Window(a)),
        Expr: a => again.Expr(first.Expr(a))
      })
    )
    // One extension field at a time, the others left as they are. The phases in between have no names, so this is not typed.
    const map = mapColumnExpr as (self: unknown, f: Record<keyof Phase, (a: never) => unknown>) => unknown
    const resolved = mapColumnExpr(expr, first)
    for (const key of ['Column', 'Function', 'Table', 'Window', 'Expr'] as const) {
      const one = { ...same(), [key]: first[key] }
      const two = { ...same(), [key]: again[key] }
      const both = { ...same(), [key]: (a: never) => again[key](first[key](a) as never) }
      assert.deepStrictEqual(map(map(expr, one), two), map(expr, both), key)
      assert.notDeepStrictEqual(map(expr, one), expr, key)
    }
    assert.deepStrictEqual(mapColumnExpr(resolved, same<Resolved>()), resolved)
  })

  // The example of "Phases and extension fields" in docs/types.md: `same`, above, is the record it spreads.
  test('one extension field alone: the identity for every field, spread, and the function for that one', () => {
    type Counted = Omit<Parsed, 'Expr'> & { Expr: number }
    const counted: ColumnExpr<Counted> = mapColumnExpr(expr, { ...same<Parsed>(), Expr: () => 1 })
    assert.strictEqual(counted.ann, 1)
    assert.deepStrictEqual(mapColumnExpr(counted, { ...same<Counted>(), Expr: () => undefined }), expr)
    // The same record serves the functions of a base functor that take one for the extension fields.
    const layer: SqlExprF<Parsed, Sql<Parsed>> = expr
    const over = { ...same<Parsed>(), Expr: () => 1 }
    assert.strictEqual(mapSqlExprFOverP(layer, over).ann, 1)
    assert.strictEqual(bimapSqlExprF(layer, over, { Expr: () => 'e', Table: () => 't', Select: () => 's' }).ann, 1)
  })
})

describe('several type parameters at once', () => {
  const term: Scalar<number, number> = {
    type: 'Case',
    arms: [
      { when: { type: 'Col', ref: 1 }, result: { type: 'Call', fn: 2, args: [{ type: 'Col', ref: 3 }] } },
      { when: { type: 'Call', fn: 4, args: [] }, result: { type: 'Col', ref: 5 } }
    ],
    otherwise: { type: 'Case', arms: [], otherwise: null }
  }
  // Plain objects, as the derived functions build them.
  const record = <T>(model: { [K in keyof T]: fc.Arbitrary<T[K]> }): fc.Arbitrary<T> =>
    fc.record<T>(model, { noNullPrototype: true }) as fc.Arbitrary<T>
  const terms: fc.Arbitrary<Scalar<number, number>> = fc.letrec<{ term: Scalar<number, number> }>(tie => ({
    term: fc.oneof(
      { depthSize: 'small' },
      record({ type: fc.constant('Col' as const), ref: fc.integer() }),
      record({ type: fc.constant('Call' as const), fn: fc.integer(), args: fc.array(tie('term'), { maxLength: 3 }) }),
      record({
        type: fc.constant('Case' as const),
        arms: fc.array(record({ when: tie('term'), result: tie('term') }), { maxLength: 2 }),
        otherwise: fc.option(tie('term'))
      })
    )
  })).term

  test('map over both is the map over each, one after the other, in one walk', () => {
    const mapped: Scalar<string, boolean> = mapScalarBoth(term, { Col: String, Fn: n => n > 2 })
    assert.deepStrictEqual(
      mapped,
      mapScalar(mapScalarCol(term, String), n => n > 2)
    )
    return fc.assert(
      fc.property(terms, fc.func(fc.string()), fc.func(fc.boolean()), (sample, f, g) => {
        assert.deepStrictEqual(mapScalarBoth(sample, { Col: f, Fn: g }), mapScalar(mapScalarCol(sample, f), g))
        assert.deepStrictEqual(mapScalarBoth(sample, { Col: a => a, Fn: a => a }), sample)
      })
    )
  })

  test('composition in each type parameter', () =>
    fc.assert(
      fc.property(
        terms,
        fc.func(fc.string()),
        fc.func(fc.boolean()),
        fc.func(fc.integer()),
        fc.func(fc.integer()),
        (sample, f, g, f2, g2) => {
          assert.deepStrictEqual(
            mapScalarBoth(mapScalarBoth(sample, { Col: f, Fn: g }), { Col: f2, Fn: g2 }),
            mapScalarBoth(sample, { Col: a => f2(f(a)), Fn: a => g2(g(a)) })
          )
        }
      )
    ))

  test('reduce with one function is the reduce over that type parameter, and with both is in the order of traverse', () => {
    const push = (all: Array<number>, n: number): Array<number> => [...all, n]
    assert.deepStrictEqual(reduceScalarBoth(term, [], { Col: push }), [1, 3, 5])
    assert.deepStrictEqual(reduceScalarBoth(term, [], { Fn: push }), [2, 4])
    assert.deepStrictEqual(reduceScalarBoth(term, [], { Col: push, Fn: push }), [1, 2, 3, 4, 5])
    return fc.assert(
      fc.property(terms, sample => {
        assert.deepStrictEqual(reduceScalarBoth(sample, [], { Col: push }), reduceScalarCol(sample, [], push))
        assert.deepStrictEqual(reduceScalarBoth(sample, [], { Fn: push }), reduceScalar(sample, [], push))
        const seen: Array<number> = []
        const note = (n: number): number => {
          seen.push(n)
          return n
        }
        assert.deepStrictEqual(traverseScalarBoth(IdentityApplicative)(sample, { Col: note, Fn: note }), sample)
        assert.deepStrictEqual(reduceScalarBoth(sample, [], { Col: push, Fn: push }), seen)

        const cons = (rest: () => Array<number>, n: number): Array<number> => [n, ...rest()]
        const none = (): Array<number> => []
        assert.deepStrictEqual(reduceRightLazyScalarBoth(sample, none, { Col: cons, Fn: cons }), seen)
        assert.deepStrictEqual(
          reduceRightLazyScalarBoth(sample, none, { Col: cons }),
          reduceScalarBoth(sample, [], { Col: push })
        )
        assert.deepStrictEqual(
          reduceRightLazyScalarBoth(sample, none, { Fn: cons }),
          reduceScalarBoth(sample, [], { Fn: push })
        )
      })
    )
  })

  test('traverse collects the effects of the functions for both', () => {
    const positive = (n: number): Option.Option<string> => (n > 0 ? Option.some(`${n}`) : Option.none())
    const some: Option.Option<Scalar<string, string>> = traverseScalarBoth(OptionApplicative)(term, {
      Col: positive,
      Fn: positive
    })
    assert.deepStrictEqual(some, Option.some(mapScalarBoth(term, { Col: String, Fn: String })))
    const none = traverseScalarBoth(OptionApplicative)(term, { Col: positive, Fn: n => positive(n - 4) })
    assert.deepStrictEqual(none, Option.none())
  })
})

describe('more type parameters than a TypeLambda has', () => {
  type Sample = Query<'users' | 'orders', string, string, number, number>
  const sample: Sample = {
    type: 'Where',
    ann: 1,
    fn: 'gt',
    args: [2, 3],
    from: { type: 'Select', ann: 4, columns: ['id'], from: { type: 'From', ann: 5, table: 'users' } }
  }

  test('the instances are functions of the type parameters that the TypeLambda carries', () => {
    const instances = {
      Covariant: QueryInstances.Covariant<'users' | 'orders', string>(),
      Foldable: QueryInstances.Foldable<'users' | 'orders', string>(),
      Traversable: QueryInstances.Traversable<'users' | 'orders', string>()
    }
    checkLaws<derived.QueryTypeLambda<'users' | 'orders', string>, never, string, number>(instances, sample)
    checkBicovariantLaws(QueryInstances.Bicovariant<'users' | 'orders', string>(), sample)
    const mapped: Query<'users' | 'orders', string, string, number, string> = instances.Covariant.map(sample, String)
    assert.strictEqual(mapped.ann, '1')
  })

  test('so are those of its base functor, which Recursive and Corecursive use', () => {
    const depth = cataQuery(sample, (layer): number => (layer.type === 'From' ? 1 : 1 + layer.from))
    assert.strictEqual(depth, 3)
    const built: Sample = anaQuery(
      3,
      (n: number): derived.QueryF<'users' | 'orders', string, string, number, number, number> =>
        n === 0 ? { type: 'From', ann: 0, table: 'orders' } : { type: 'Select', ann: n, columns: [], from: n - 1 }
    )
    assert.strictEqual(
      cataQuery(built, (layer): number => (layer.type === 'From' ? 1 : 1 + layer.from)),
      4
    )
    checkRecursionLaws(
      QueryInstances.Recursive<'users' | 'orders', string, string, number, number>(),
      QueryInstances.Corecursive<'users' | 'orders', string, string, number, number>(),
      sample,
      3,
      (n): derived.QueryF<'users' | 'orders', string, string, number, number, number> =>
        n === 0 ? { type: 'From', ann: 0, table: 'orders' } : { type: 'Select', ann: n, columns: [], from: n - 1 },
      (layer): number => (layer.type === 'From' ? 1 : 1 + layer.from)
    )
  })
})

describe('the bimap of a base functor whose type is mapped over several type parameters at once', () => {
  // Plain objects, as the derived functions build them.
  const plain = { noNullPrototype: true } as const
  const entries: fc.Arbitrary<Entries<number, number>> = fc.letrec<{ entries: Entries<number, number> }>(tie => ({
    entries: fc.oneof(
      { depthSize: 'small' },
      fc.record({ type: fc.constant('Entry' as const), key: fc.integer(), value: fc.integer() }, plain),
      fc.record(
        {
          type: fc.constant('Sections' as const),
          sections: fc.array(fc.record({ label: fc.integer(), entries: tie('entries') }, plain), { maxLength: 3 })
        },
        plain
      )
    )
  })).entries
  const size = (layer: derived.EntriesF<unknown, unknown, number>): number =>
    layer.type === 'Entry' ? 1 : layer.sections.reduce((n, section) => n + section.entries, 1)

  test('it takes the record of that map and a function for the children, in one walk over a layer', () => {
    const layer: derived.EntriesF<number, number, string> = {
      type: 'Sections',
      sections: [{ label: 1, entries: 'child' }]
    }
    assert.deepStrictEqual(
      bimapEntriesF(layer, { K: String, V: String }, child => child.length),
      { type: 'Sections', sections: [{ label: '1', entries: 5 }] }
    )
  })

  test('it is the map of the base functor after the map over the type parameters alone', () =>
    fc.assert(
      fc.property(entries, fc.func(fc.string()), fc.func(fc.boolean()), fc.func(fc.string()), (sample, K, V, g) => {
        cataEntries<number, number, number>(sample, layer => {
          assert.deepStrictEqual(bimapEntriesF(layer, { K, V }, g), mapEntriesF(mapEntriesFOverKV(layer, { K, V }), g))
          assert.deepStrictEqual(
            bimapEntriesF(layer, { K: a => a, V: a => a }, a => a),
            layer
          )
          return size(layer)
        })
      })
    ))

  test('a fold after a map is one fold whose algebra maps the layer first', () =>
    fc.assert(
      fc.property(entries, fc.func(fc.string()), fc.func(fc.boolean()), (sample, K, V) => {
        const show = (layer: derived.EntriesF<string, boolean, string>): string =>
          layer.type === 'Entry'
            ? `${layer.key}=${layer.value}`
            : `[${layer.sections.map(section => `${section.label}:${section.entries}`).join(',')}]`
        assert.strictEqual(
          cataEntries(mapEntries(sample, { K, V }), show),
          cataEntries<number, number, string>(sample, layer => show(bimapEntriesF(layer, { K, V }, child => child)))
        )
      })
    ))
})
