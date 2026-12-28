import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project, ts } from 'ts-morph'

import { deriveSourceFile } from '../../packages/effect-derive/src/derive/derive.ts'
import { derive, flat } from './helpers.ts'

const types =
  "export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }\n" +
  "export type Stmt = { type: 'Print'; expr: Expr } | { type: 'While'; cond: Expr; body: Stmt[] }\n"

const family = (directive: string, record = 'export type Syntax = { Expr: Expr; Stmt: Stmt }'): string =>
  `${types}// @family\n// @derive ${directive}\n${record}`

/** The message of the error that deriving for a source throws, with its location. */
const messageOf = (source: string): string => {
  try {
    derive(source)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return assert.fail('expected an error')
}

const read =
  'has a "// @family" directive, which says that it is a family of types: a record whose every property is a sort, under its name.'

describe('a family of types, declared as a record of its sorts', () => {
  const out = derive(family('BaseFunctor, Recursive, Corecursive'))!

  test('each sort gets a base functor, with the carrier of every sort under its name', () => {
    assert.match(out, /^export type SyntaxSorts = \{ Expr: unknown; Stmt: unknown \}$/m)
    assert.ok(
      flat(out).includes(
        `export type SyntaxExprF<R extends SyntaxSorts> = | { type: 'Lit'; value: number } | { type: 'Block'; body: R["Stmt"][]; result: R["Expr"] }`
      )
    )
    assert.ok(
      flat(out).includes(
        `export type SyntaxStmtF<R extends SyntaxSorts> = | { type: 'Print'; expr: R["Expr"] } | { type: 'While'; cond: R["Expr"]; body: R["Stmt"][] }`
      )
    )
  })

  test('the functor of the family is the record of the base functors, and its TypeLambda takes the record of carriers', () => {
    assert.ok(
      out.includes(
        'export interface SyntaxF<R extends SyntaxSorts> {\n  Expr: SyntaxExprF<R>\n  Stmt: SyntaxStmtF<R>\n}'
      )
    )
    assert.ok(
      out.includes(
        'export interface SyntaxFTypeLambda extends TypeLambda {\n  readonly type: SyntaxF<this["Target"] & SyntaxSorts>\n}'
      )
    )
  })

  test('a base functor has the functions of a type with a record parameter: map, reduce, reduceRightLazy and traverse', () => {
    const code = flat(out)
    assert.ok(
      code.includes(
        'export function mapSyntaxStmtF<R extends SyntaxSorts, R2 extends SyntaxSorts>(self: SyntaxStmtF<R>, f: { [K in keyof R2 & keyof SyntaxSorts]: (a: R[K]) => R2[K] }): SyntaxStmtF<R2> {'
      )
    )
    assert.ok(
      code.includes(
        'case "While": return { ...self, cond: f.Expr(self.cond), body: self.body.map<R2["Stmt"]>(a => f.Stmt(a)) }'
      )
    )
    assert.ok(
      code.includes(
        'export function reduceSyntaxStmtF<R extends SyntaxSorts, B>(self: SyntaxStmtF<R>, b: B, f: { [K in keyof SyntaxSorts]?: (b: B, a: R[K]) => B }): B {'
      )
    )
    assert.ok(
      code.includes(
        'export function reduceRightLazySyntaxStmtF<R extends SyntaxSorts, B>(self: SyntaxStmtF<R>, b: () => B, f: { [K in keyof SyntaxSorts]?: (b: () => B, a: R[K]) => B }): B {'
      )
    )
    assert.ok(
      code.includes(
        'return function go<R extends SyntaxSorts, R2 extends SyntaxSorts, R1, O, E>(self: SyntaxStmtF<R>, f: { [K in keyof R2 & keyof SyntaxSorts]: (a: R[K]) => Kind<F, R1, O, E, R2[K]> }): Kind<F, R1, O, E, SyntaxStmtF<R2>> {'
      )
    )
  })

  test('the instances are of the family: a function for each sort, at carriers that are markers', () => {
    const markers = 'Markers<"A", keyof SyntaxSorts> & SyntaxSorts, Markers<"B", keyof SyntaxSorts> & SyntaxSorts'
    assert.ok(
      out.includes(
        '  Covariant: /*#__PURE__*/ makeCovariantFamilyAt<SyntaxFTypeLambda, keyof SyntaxSorts>({\n' +
          `    Expr: mapSyntaxExprF<${markers}>,\n    Stmt: mapSyntaxStmtF<${markers}>\n  }),`
      )
    )
    assert.ok(
      flat(out).includes(
        'Traversable: /*#__PURE__*/ makeTraversableFamilyAt<SyntaxFTypeLambda, keyof SyntaxSorts>({ ' +
          `Expr: F => traverseSyntaxExprF(F)< ${markers}, "FR", "FO", "FE" >, ` +
          `Stmt: F => traverseSyntaxStmtF(F)< ${markers}, "FR", "FO", "FE" > })`
      )
    )
    assert.ok(
      out.includes(
        '  Recursive: {\n    F: SyntaxFInstances.Covariant,\n    project: { Expr: t => t, Stmt: t => t }\n  } satisfies RecursiveFamily<Syntax, SyntaxFTypeLambda> as RecursiveFamily<Syntax, SyntaxFTypeLambda>,'
      )
    )
    assert.ok(out.includes('    embed: { Expr: t => t, Stmt: t => t }\n  } satisfies CorecursiveFamily<Syntax, '))
    assert.doesNotMatch(out, /Foldable:/)
  })

  test('cata takes an algebra for each sort and gives a fold for each', () => {
    assert.ok(
      out.includes(
        `export function cataSyntax<R extends SyntaxSorts>(algs: {
  Expr: (layer: SyntaxExprF<R>) => R["Expr"]
  Stmt: (layer: SyntaxStmtF<R>) => R["Stmt"]
}): {
  Expr: (self: Expr) => R["Expr"]
  Stmt: (self: Stmt) => R["Stmt"]
} {
  const fold = {
    Expr: (self: Expr): R["Expr"] => algs.Expr(mapSyntaxExprF<Syntax, R>(self, children)),
    Stmt: (self: Stmt): R["Stmt"] => algs.Stmt(mapSyntaxStmtF<Syntax, R>(self, children))
  }
`
      )
    )
    assert.ok(
      out.includes(
        '  const children = fold as { [K in keyof R & keyof SyntaxSorts]: (a: Syntax[K]) => R[K] }\n  return fold\n}'
      )
    )
  })

  test('ana takes a coalgebra for each sort and gives an unfold for each', () => {
    assert.ok(
      out.includes(
        `export function anaSyntax<R extends SyntaxSorts>(coalgs: {
  Expr: (seed: R["Expr"]) => SyntaxExprF<R>
  Stmt: (seed: R["Stmt"]) => SyntaxStmtF<R>
}): {
  Expr: (seed: R["Expr"]) => Expr
  Stmt: (seed: R["Stmt"]) => Stmt
} {
  const unfold = {
    Expr: (seed: R["Expr"]): Expr => mapSyntaxExprF<R, Syntax>(coalgs.Expr(seed), unfold),
    Stmt: (seed: R["Stmt"]): Stmt => mapSyntaxStmtF<R, Syntax>(coalgs.Stmt(seed), unfold)
  }
  return unfold
}`
      )
    )
  })

  test('Recursive and Corecursive are asked for one by one, as for a single type', () => {
    const functors = derive(family('BaseFunctor'))!
    assert.match(functors, /SyntaxFInstances/)
    assert.doesNotMatch(functors, /cataSyntax|anaSyntax|SyntaxInstances|RecursiveFamily/)
    const folds = derive(family('BaseFunctor, Recursive'))!
    assert.match(folds, /cataSyntax/)
    assert.doesNotMatch(folds, /anaSyntax|CorecursiveFamily/)
  })

  test('an interface declares a family as well, and a sort may be an interface', () => {
    const source =
      'export interface Tree { label: number; children: Forest }\n' +
      "export type Forest = { type: 'Nil' } | { type: 'Cons'; head: Tree; tail: Forest }\n" +
      '// @family\n// @derive BaseFunctor, Recursive\nexport interface Rose { Tree: Tree; Forest: Forest }'
    const rose = derive(source)!
    assert.match(rose, /^export type RoseTreeF<R extends RoseSorts> = \{ label: number; children: R\["Forest"\] \}$/m)
    assert.match(rose, /RecursiveFamily<Rose, RoseFTypeLambda>/)
  })

  test('a family of one sort has the same form', () => {
    const nats = derive(
      "export type Nat = { type: 'Zero' } | { type: 'Succ'; pred: Nat }\n// @family\n// @derive BaseFunctor, Recursive\nexport type Nats = { Nat: Nat }"
    )!
    assert.match(
      nats,
      /^export type NatsNatF<R extends NatsSorts> = \{ type: 'Zero' \} \| \{ type: 'Succ'; pred: R\["Nat"\] \}$/m
    )
    assert.match(
      nats,
      /^export function cataNats<R extends NatsSorts>\(algs: \{\n {2}Nat: \(layer: NatsNatF<R>\) => R\["Nat"\]\n\}\)/m
    )
  })
})

describe('the types of a family that are not sorts', () => {
  const source =
    "export type Expr = { type: 'Lit'; at: Pos } | { type: 'Block'; body: Body }\n" +
    'export type Pos = { line: number }\n' +
    'export type Body = { stmts: Stmt[]; last: Body | null }\n' +
    "export type Stmt = { type: 'Print'; expr: Expr }\n" +
    '// @family\n// @derive BaseFunctor, Recursive\nexport type Syntax = { Expr: Expr; Stmt: Stmt }'
  const out = derive(source)!

  test('one that leads to a sort is copied, as part of the base functors that it is in', () => {
    assert.match(out, /body: SyntaxF_Body<R> \}$/m)
    assert.match(
      out,
      /^export type SyntaxF_Body<R extends SyntaxSorts> = \{ stmts: R\["Stmt"\]\[\]; last: SyntaxF_Body<R> \| null \}$/m
    )
    assert.match(out, /^function mapSyntaxF_Body<R extends SyntaxSorts, R2 extends SyntaxSorts>\(/m)
    assert.match(out, /return \{ \.\.\.self, body: mapSyntaxF_Body<R, R2>\(self\.body, f\) \}/)
  })

  test('one that does not is left as it is', () => {
    assert.match(out, /\{ type: 'Lit'; at: Pos \}/)
    assert.match(out, /import type \{ Expr, Pos, Stmt, Syntax \} from "\.\/Foo\.ts"/)
    assert.doesNotMatch(out, /SyntaxF_Pos/)
  })

  test('a sort that no other sort refers to has a base functor without a carrier for itself', () => {
    const alone = derive(
      "export type A = { type: 'Z' } | { type: 'S'; pred: A }\nexport type B = { n: number }\n" +
        '// @family\n// @derive BaseFunctor, Recursive\nexport type AB = { A: A; B: B }'
    )!
    assert.match(alone, /^export type ABBF<_R extends ABSorts> = \{ n: number \}$/m)
    assert.ok(flat(alone).includes('): ABBF<R2> { return self }'))
  })
})

// A project that compiles with `noUnusedParameters` is told of a type parameter that an alias declares and does not
// mention (TS6196), unless its name starts with an underscore.
describe('a type parameter that a base functor of a family no longer mentions', () => {
  const out = derive(
    'export interface Phase { Column: unknown }\n' +
      "export type Expr<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; query: Query<P> }\n" +
      'export type Query<P extends Phase> = { exprs: Expr<P>[]; order: OrderBy<P>[]; limit: Limit<P> }\n' +
      'export type OrderBy<P extends Phase> = { expr: Expr<P>; desc: boolean }\n' +
      'export type Limit<P extends Phase> = { rows: number }\n' +
      '// @family\n// @derive BaseFunctor, Recursive\n' +
      'export type Sql<P extends Phase> = { Expr: Expr<P>; Query: Query<P>; Limit: Limit<P> }'
  )!

  test('is declared with an underscore, in its place: in the base functor of a sort, and in a copy', () => {
    assert.match(
      out,
      /^export type SqlF_OrderBy<_P extends Phase, R extends SqlSorts> = \{ expr: R\["Expr"\]; desc: boolean \}$/m
    )
    assert.match(out, /^export type SqlLimitF<_P extends Phase, _R extends SqlSorts> = \{ rows: number \}$/m)
  })

  test('one that reaches the alias only through a copy is mentioned', () => {
    assert.ok(
      flat(out).includes(
        'export type SqlQueryF<P extends Phase, R extends SqlSorts> = { exprs: R["Expr"][] order: SqlF_OrderBy<P, R>[] limit: R["Limit"] }'
      )
    )
  })

  test('the functions and the functor of the family are as they were', () => {
    assert.match(
      out,
      /^function mapSqlF_OrderBy<P extends Phase, R extends SqlSorts, R2 extends SqlSorts>\(\n {2}self: SqlF_OrderBy<P, R>,/m
    )
    assert.match(out, /^ {2}Limit: SqlLimitF<P, R>$/m)
    assert.doesNotMatch(out, /_P\b(?! extends Phase, _?R extends SqlSorts> = )/)
  })
})

describe('a family with type parameters', () => {
  test('the base functors keep them, before the record of carriers, and the instances are functions of them', () => {
    const out = derive(
      'export type E<A> = { a: A; s: S<A>[] }\nexport type S<A> = { e: E<A> }\n' +
        '// @family\n// @derive BaseFunctor, Recursive, Corecursive\nexport type Fam<A> = { E: E<A>; S: S<A> }'
    )!
    assert.match(out, /^export type FamEF<A, R extends FamSorts> = \{ a: A; s: R\["S"\]\[\] \}$/m)
    assert.match(out, /readonly type: FamF<this\["Out1"\], this\["Target"\] & FamSorts>/)
    assert.match(
      out,
      /^export function cataFam<A, R extends FamSorts>\(algs: \{\n {2}E: \(layer: FamEF<A, R>\) => R\["E"\]/m
    )
    assert.match(out, /E: \(self: E<A>\): R\["E"\] => algs\.E\(mapFamEF<A, Fam<A>, R>\(self, children\)\)/)
    assert.match(out, /S: \(seed: R\["S"\]\): S<A> => mapFamSF<A, R, Fam<A>>\(coalgs\.S\(seed\), unfold\)/)
    assert.ok(
      out.includes(
        '  Recursive: <A>(): RecursiveFamily<Fam<A>, FamFTypeLambda, never, never, A> =>\n    ({ F: FamFInstances.Covariant, project: { E: t => t, S: t => t } }),'
      )
    )
  })

  test('a parameter that is a record parameter stays one: the base functors have its properties and the carriers', () => {
    const out = derive(
      'export interface Phase { Column: unknown }\n' +
        "export type Expr<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; query: Query<P> }\n" +
        'export type Query<P extends Phase> = { exprs: Expr<P>[] }\n' +
        '// @family\n// @derive BaseFunctor, Recursive\nexport type Sql<P extends Phase> = { Expr: Expr<P>; Query: Query<P> }'
    )!
    assert.ok(
      flat(out).includes(
        `export type SqlExprF<P extends Phase, R extends SqlSorts> = | { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; query: R["Query"] }`
      )
    )
    assert.match(out, /^export function mapSqlExprF<P extends Phase, R extends SqlSorts, R2 extends SqlSorts>\(/m)
    assert.match(out, /Recursive: <P extends Phase>\(\): RecursiveFamily<Sql<P>, SqlFTypeLambda, never, never, P> =>/)
  })
})

describe('the bimap of the base functors of a family', () => {
  const fam = (e: string, s: string): string =>
    `${e}export type E<A> = { a: A; s: S<A>[] }\n${s}export type S<A> = { e: E<A> }\n` +
    '// @family\n// @derive BaseFunctor\nexport type Fam<A> = { E: E<A>; S: S<A> }'

  test('is over the type parameters of the family, and takes a function for each sort', () => {
    const out = derive(fam('', ''))!
    const g = 'g: { [K in keyof R2 & keyof FamSorts]: (a: R[K]) => R2[K] }'
    assert.ok(
      flat(out).includes(
        `export function bimapFamEF<A, R extends FamSorts, B, R2 extends FamSorts>(self: FamEF<A, R>, f: (a: A) => B, ${g}): FamEF<B, R2> { ` +
          'return { ...self, a: f(self.a), s: self.s.map<R2["S"]>(a => g.S(a)) } }'
      )
    )
    // A sort that has children and nothing of the type parameter does not use its function.
    assert.ok(
      flat(out).includes(
        `export function bimapFamSF<A, R extends FamSorts, B, R2 extends FamSorts>(self: FamSF<A, R>, _f: (a: A) => B, ${g}): FamSF<B, R2> { ` +
          'return { ...self, e: g.E(self.e) } }'
      )
    )
  })

  test('takes two records for a record parameter: a function for each property, and one for each sort', () => {
    const out = derive(
      'export interface Phase { Column: unknown }\n' +
        "// @derive Functor\nexport type Expr<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; query: Query<P> }\n" +
        '// @derive Functor\nexport type Query<P extends Phase> = { exprs: Expr<P>[] }\n' +
        '// @family\n// @derive BaseFunctor, Recursive\nexport type Sql<P extends Phase> = { Expr: Expr<P>; Query: Query<P> }'
    )!
    assert.ok(
      flat(out).includes(
        'export function bimapSqlExprF<P extends Phase, R extends SqlSorts, P1 extends Phase, R2 extends SqlSorts>(self: SqlExprF<P, R>, f: { [K in keyof P1 & keyof Phase]: (a: P[K]) => P1[K] }, g: { [K in keyof R2 & keyof SqlSorts]: (a: R[K]) => R2[K] }): SqlExprF<P1, R2> { ' +
          'switch (self.type) { case "Col": return { ...self, ref: f.Column(self.ref) } case "Sub": return { ...self, query: g.Query(self.query) } } }'
      )
    )
    // A sort without a property does not use the record of functions for them.
    assert.ok(
      flat(out).includes(
        'export function bimapSqlQueryF<P extends Phase, R extends SqlSorts, P1 extends Phase, R2 extends SqlSorts>(self: SqlQueryF<P, R>, _f: { [K in keyof P1 & keyof Phase]: (a: P[K]) => P1[K] }, g: { [K in keyof R2 & keyof SqlSorts]: (a: R[K]) => R2[K] }): SqlQueryF<P1, R2> { ' +
          'return { ...self, exprs: self.exprs.map<R2["Expr"]>(a => g.Expr(a)) } }'
      )
    )
    assert.doesNotMatch(out, /mapSql\w+FOverP<P, R, P1>\(/)
  })

  const names = (out: string): Array<string> => out.match(/\b(bimap\w+|map\w+FOver\w+)(?=<)/g) ?? []

  test('is there for every sort, whatever the sorts derive for themselves', () => {
    const all = ['mapFamEFOverA', 'bimapFamEF', 'mapFamSFOverA', 'bimapFamSF']
    assert.deepStrictEqual(names(derive(fam('', ''))!), all)
    assert.deepStrictEqual(names(derive(fam('// @derive Functor\n', ''))!), all)
    assert.deepStrictEqual(names(derive(fam('// @derive Functor\n', '// @derive Functor as Other\n'))!), all)
    assert.deepStrictEqual(names(derive(fam('// @derive Foldable\n', '// @derive Foldable as Other\n'))!), all)
  })

  test('takes a record with a function for each of several type parameters, also when a sort maps one of them', () => {
    const out = derive(
      '// @derive Functor over A\nexport type E<A, B> = { a: A; b: B; s: S<A, B>[] }\n' +
        'export type S<A, B> = { e: E<A, B> }\n' +
        '// @family\n// @derive BaseFunctor\nexport type Fam<A, B> = { E: E<A, B>; S: S<A, B> }'
    )!
    assert.deepStrictEqual(names(out), ['mapFamEFOverAB', 'bimapFamEF', 'mapFamSFOverAB', 'bimapFamSF'])
    assert.ok(
      flat(out).includes(
        'export function bimapFamEF<A, B, R extends FamSorts, A1, B2, R2 extends FamSorts>(self: FamEF<A, B, R>, f: { A: (a: A) => A1; B: (a: B) => B2 }, g: { [K in keyof R2 & keyof FamSorts]: (a: R[K]) => R2[K] }): FamEF<A1, B2, R2> { ' +
          'return { ...self, a: f.A(self.a), b: f.B(self.b), s: self.s.map<R2["S"]>(a => g.S(a)) } }'
      )
    )
  })

  test('does not take the name of a function that a sort derives', () => {
    const out = derive(fam('// @derive Functor as FamEFOverA\n', ''))!
    assert.match(out, /^export function mapFamEFOverA<A, B>\(self: E<A>, /m)
    assert.match(out, /^export function mapFamEFOverA_2<A, R extends FamSorts, B>\(self: FamEF<A, R>, /m)
    assert.match(out, /^export function bimapFamEF</m)
  })

  test('maps a type that is not a sort with a helper, which needs no directive either', () => {
    const out = derive(
      'export type Name<A> = { text: string; note: A }\n' +
        'export type Arm<A> = { name: Name<A>; then: E<A> }\n' +
        'export type E<A> = { name: Name<A>; arms: Arm<A>[] }\n' +
        '// @family\n// @derive BaseFunctor\nexport type Fam<A> = { E: E<A> }'
    )!
    assert.match(out, /^function mapName<A, B>\(self: Name<A>, f: \(a: A\) => B\): Name<B> \{$/m)
    assert.match(out, /^function bimapFamF_Arm<A, R extends FamSorts, B, R2 extends FamSorts>\($/m)
    assert.ok(
      flat(out).includes(
        'return { ...self, name: mapName<A, B>(self.name, f), arms: self.arms.map<FamF_Arm<B, R2>>(x1 => bimapFamF_Arm<A, R, B, R2>(x1, f, g)) }'
      )
    )
  })

  test('maps a type of another file with a helper too, or with the function that the file exports', () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: { strict: true, target: ts.ScriptTarget.ESNext }
    })
    const name = (directive: string) =>
      project.createSourceFile('/Name.ts', `${directive}export type Name<A> = { text: string; note: A }`, {
        overwrite: true
      })
    const fam = () =>
      project.createSourceFile(
        '/Fam.ts',
        "import type { Name } from './Name.ts'\nexport type E<A> = { name: Name<A>; next: E<A> | null }\n" +
          '// @family\n// @allow-unlawful\n// @derive BaseFunctor\nexport type Fam<A> = { E: E<A> }',
        { overwrite: true }
      )
    name('')
    const helper = deriveSourceFile(fam())!
    assert.match(helper, /^function mapName<A, B>\(/m)
    assert.match(helper, /^export function bimapFamEF</m)
    const files = [name('// @derive Functor\n'), fam()]
    const imported = deriveSourceFile(files[1], { files })!
    assert.match(imported, /^import \{ mapName \} from "\.\/Name\.derived\.ts"$/m)
    assert.doesNotMatch(imported, /function mapName/)
  })

  test('is left out, for every sort and without an error, when a type parameter is not in covariant positions alone', () => {
    const one = (a: string, rest = ''): string =>
      `export type E<A> = { a: ${a}; s: S<A>[] }\nexport type S<A> = { e: E<A>; a: A }\n${rest}` +
      '// @family\n// @derive BaseFunctor, Recursive\nexport type Fam<A> = { E: E<A>; S: S<A> }'
    for (const source of [
      one('(a: A) => void'),
      one('(a: A) => A'),
      one('Sink<A>', 'export type Sink<A> = { put: (a: A) => void }\n'),
      // Not a position that a map is derived for.
      one('A | null'),
      one('WeakSet<object> & A')
    ]) {
      const out = derive(source)!
      assert.deepStrictEqual(names(out), [])
      assert.match(out, /^export function mapFamSF<A, R extends FamSorts, R2 extends FamSorts>\(/m)
      assert.match(out, /^export function cataFam</m)
    }
    assert.deepStrictEqual(names(derive(one('A | null').replace('// @derive', '// @allow-unlawful\n// @derive'))!), [
      'mapFamEFOverA',
      'bimapFamEF',
      'mapFamSFOverA',
      'bimapFamSF'
    ])
  })

  test('is left out when a type parameter is a record parameter next to others, or has another constraint', () => {
    const two = (params: string, a: string): string =>
      `export interface Phase { Column: unknown }\nexport type E<${params}> = { a: ${a}; b: B; s: S<A, B>[] }\n` +
      `export type S<${params}> = { e: E<A, B> }\n` +
      `// @family\n// @derive BaseFunctor\nexport type Fam<${params}> = { E: E<A, B>; S: S<A, B> }`
    assert.deepStrictEqual(names(derive(two('A extends Phase, B', "A['Column']"))!), [])
    assert.deepStrictEqual(names(derive(two('A extends string, B', 'A'))!), [])
  })

  test('a sort that fails for its own directive after that is still an error', () => {
    assert.match(
      messageOf(
        'export type E<A> = { name: Name<A>; next: S<A> }\nexport type S<A> = { e: E<A> }\n' +
          '// @family\n// @derive BaseFunctor\nexport type Fam<A> = { E: E<A>; S: S<A> }\n' +
          '// @derive Functor\nexport type Name<A> = { note: A | null }'
      ),
      /^"A \| null" is not a lawful functor position: /
    )
  })

  test('a family without type parameters has none', () => {
    assert.deepStrictEqual(names(derive(family('BaseFunctor, Recursive, Corecursive'))!), [])
  })
})

describe('a family whose sorts are in other files', () => {
  test('the base functors are written where the record is, and import what they refer to', () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: { strict: true, target: ts.ScriptTarget.ESNext }
    })
    project.createSourceFile('/Pos.ts', 'export type Pos = { line: number }')
    project.createSourceFile(
      '/Expr.ts',
      "import type { Pos } from './Pos.ts'\nimport type { Stmt } from './Stmt.ts'\n" +
        "export type Expr = { type: 'Lit'; at: Pos } | { type: 'Block'; body: Stmt[] }"
    )
    project.createSourceFile(
      '/Stmt.ts',
      "import type { Expr } from './Expr.ts'\nexport type Stmt = { type: 'Print'; expr: Expr }"
    )
    const out = deriveSourceFile(
      project.createSourceFile(
        '/Syntax.ts',
        "import type { Expr } from './Expr.ts'\nimport type { Stmt } from './Stmt.ts'\n" +
          '// @family\n// @derive BaseFunctor, Recursive\nexport type Syntax = { Expr: Expr; Stmt: Stmt }'
      )
    )!
    assert.match(out, /import type \{ Expr \} from "\.\/Expr\.ts"/)
    assert.match(out, /import type \{ Pos \} from "\.\/Pos\.ts"/)
    assert.match(out, /import type \{ Stmt \} from "\.\/Stmt\.ts"/)
    assert.match(out, /import type \{ Syntax \} from "\.\/Syntax\.ts"/)
    assert.match(out, /\{ type: 'Lit'; at: Pos \} \| \{ type: 'Block'; body: R\["Stmt"\]\[\] \}/)
  })
})

describe('what is read as a family', () => {
  test('only a record with the directive: without it, a record of types of yours has a base functor, as any type', () => {
    const pair =
      "export type Tree = { type: 'Leaf' } | { type: 'Node'; left: Tree; right: Tree }\n" +
      '// @derive BaseFunctor\nexport type Pair = { left: Tree; right: Tree }'
    const out = derive(pair)!
    assert.match(out, /^export type PairF<_X> = \{ left: Tree; right: Tree \}$/m)
    assert.doesNotMatch(out, /PairSorts/)
    assert.match(derive(family('BaseFunctor').replace('// @family\n', ''))!, /^export type SyntaxF<_X> = /m)
  })

  test('the directive is for a record, and goes with @derive BaseFunctor', () => {
    assert.strictEqual(
      messageOf(`${types}// @family\n// @derive BaseFunctor\nexport type Syntax = Expr | Stmt`),
      `Syntax ${read} It is not an object type with properties, written out (and not an interface that extends another)\n    at /Foo.ts:5:1`
    )
    assert.strictEqual(
      messageOf(`${types}// @family\nexport type Syntax = { Expr: Expr; Stmt: Stmt }`),
      '"// @family" above Syntax does nothing by itself: it says that the record is a family for the line "// @derive BaseFunctor" (with Recursive and Corecursive, if wanted), which is missing\n    at /Foo.ts:3:1'
    )
    assert.strictEqual(
      messageOf(`${types}// @family of sorts\n// @derive BaseFunctor\nexport type Syntax = { Expr: Expr; Stmt: Stmt }`),
      'Cannot parse "// @family of sorts"; expected: // @family, with nothing after it\n    at /Foo.ts:3:1'
    )
    assert.strictEqual(
      messageOf(`${types}// @famly\n// @derive BaseFunctor\nexport type Syntax = { Expr: Expr; Stmt: Stmt }`),
      'Unknown directive "@famly"; did you mean "@family"?\n    at /Foo.ts:3:1'
    )
    assert.strictEqual(
      messageOf('export type T = { all: All }\n// @family\n// @derive BaseFunctor\nexport type All = { T: T }'),
      `All ${read} Its sort T refers to All itself, which is the record of the sorts and not one of them\n    at /Foo.ts:4:21`
    )
  })

  test('a record of sorts has to be one all through, and the error says what the directive asks for', () => {
    const cases: Array<[record: string, message: string]> = [
      [
        'export type Syntax = { Expr: Expr; n: number }',
        `Syntax ${read} Its property "n" is "number", which is not a type alias or an interface of yours\n    at /Foo.ts:5:36`
      ],
      [
        'export type Syntax = { Expr: Expr; Stmts: Array<Stmt> }',
        `Syntax ${read} Its property "Stmts" is "Array<Stmt>", which is not a type alias or an interface of yours\n    at /Foo.ts:5:36`
      ],
      [
        'export type Syntax = { Expr: Expr; Stmt?: Stmt }',
        `Syntax ${read} "Stmt?: Stmt" is not a property with a plain name that is always there\n    at /Foo.ts:5:36`
      ],
      [
        'export type Syntax = { Expr: Expr; Other: Expr }',
        `Syntax ${read} Its properties "Expr" and "Other" are the same type, Expr; list it once\n    at /Foo.ts:5:36`
      ]
    ]
    for (const [record, message] of cases) assert.strictEqual(messageOf(family('BaseFunctor', record)), message)
  })
})

describe('a family that has no base functors', () => {
  const generic = (e: string, s: string, record: string): string =>
    `export type E<A> = ${e}\nexport type S<${s}\n// @family\n// @derive BaseFunctor\nexport type Fam<A> = ${record}`

  test('every sort is the type at the type parameters of the family', () => {
    assert.strictEqual(
      messageOf(generic('{ a: A; s: S<A>[] }', 'A> = { e: E<A> }', '{ E: E<A>; S: S<string> }')),
      `Fam ${read} Its property "S" is "S<string>"; a sort is written at the type parameters of the family, as S<A>\n    at /Foo.ts:5:33`
    )
    assert.strictEqual(
      messageOf(generic('{ a: A; s: S<A>[] }', 'B> = { e: E<B> }', '{ E: E<A>; S: S<A> }')),
      `Fam ${read} Its sort S is S, which has different type parameters from the family (<B> rather than <A>)\n    at /Foo.ts:5:33`
    )
  })

  test('and is used at them everywhere', () => {
    assert.strictEqual(
      messageOf(generic('{ a: A; s: S<A[]>[] }', 'A> = { e: E<A> }', '{ E: E<A>; S: S<A> }')),
      'The family Fam has S at its own type parameters, and it is used here at others (S<A[]>); such a family has no base functors\n    at /Foo.ts:1:31'
    )
  })

  test('a type between two sorts has the type parameters of the family', () => {
    assert.strictEqual(
      messageOf(
        'export type E<A> = { a: A; h: H[] }\nexport type H = { s: S<string> }\nexport type S<A> = { e: E<A> }\n' +
          '// @family\n// @derive BaseFunctor\nexport type Fam<A> = { E: E<A>; S: S<A> }'
      ),
      'The family Fam goes through H, which refers to a sort and has different type parameters from the family (<> rather than <A>); such a family has no base functors\n    at /Foo.ts:2:1'
    )
  })

  test('an error in a sort names the family, the sort and the field', () => {
    const sorts = (e: string): string =>
      `export type E = ${e}\nexport type S = { t: 'b'; e: E }\n// @family\n// @derive BaseFunctor\nexport type Fam = { E: E; S: S }`
    assert.strictEqual(
      messageOf(sorts("{ t: 'a'; f: (s: S) => void }")),
      'In the family Fam, in E, field "f": S occurs in a contravariant position (a function parameter, or a type that consumes it); such a family has no base functors\n    at /Foo.ts:1:34'
    )
    assert.strictEqual(
      messageOf(sorts("{ t: 'a'; k: keyof S }")),
      'In the family Fam, in E, field "k": Unsupported type syntax (TypeOperator): keyof S\n    at /Foo.ts:1:30'
    )
  })

  const arguments_ = (type: string): string =>
    'export interface Phase { Column: unknown }\n' +
    `export interface DataType<P extends Phase> { typ: 'DataType'; name: string; arguments?: ${type} }\n` +
    "export interface Expr<P extends Phase> { typ: 'Expr'; ref: P['Column']; cast?: DataType<P> }\n" +
    '// @family\n// @allow-unlawful\n// @derive BaseFunctor\nexport type Sql<P extends Phase> = { DataType: DataType<P>; Expr: Expr<P> }'
  const fold = (replaced: string): string => `In a fold ${replaced}, so nothing at runtime tells`

  test('two sorts in one position are carriers that nothing tells apart, and the error shows them wrapped', () => {
    assert.strictEqual(
      messageOf(arguments_('(DataType<P> | Expr<P>)[]')),
      'In the family Sql, in DataType, field "arguments": This position holds one of several sorts, DataType<P> or Expr<P>. ' +
        `${fold('each sort is replaced by its carrier, and the carriers can be any types (all of them could be numbers)')} them apart. ` +
        'Wrap each sort in an object with a tag of its own, for example:\n' +
        "    | { typ: 'DataType'; dataType: DataType<P> }\n    | { typ: 'Expr'; expr: Expr<P> }\n    at /Foo.ts:2:77"
    )
    // What the message shows is accepted.
    const wrapped = derive(
      arguments_("({ typ: 'DataType'; dataType: DataType<P> } | { typ: 'Expr'; expr: Expr<P> })[]")
    )!
    assert.ok(
      flat(wrapped).includes(
        'x1.typ === "DataType" ? { ...x1, dataType: f.DataType(x1.dataType) } : { ...x1, expr: f.Expr(x1.expr) }'
      )
    )
  })

  test('a sort next to an object type is one too, and the tag is named as that of the other member', () => {
    assert.strictEqual(
      messageOf(arguments_("DataType<P> | { kind: 'Star' }")),
      `In the family Sql, in DataType, field "arguments": This position holds the sort DataType<P> or the object type "{ kind: 'Star' }". ` +
        `${fold('DataType<P> is replaced by its carrier, which can be any type (a number, or another object)')} the two apart. ` +
        'Wrap DataType<P> in an object with a tag of its own, for example:\n' +
        "    | { kind: 'DataType'; dataType: DataType<P> }\n    | { kind: 'Star' }\n    at /Foo.ts:2:77"
    )
    const sorts = (e: string): string =>
      `export type E = ${e}\nexport type S = { t: 'b'; e: E }\n// @family\n// @derive BaseFunctor\nexport type Fam = { E: E; S: S }`
    assert.strictEqual(
      messageOf(sorts("{ t: 'a' } | S")),
      `In the family Fam, in E: This position holds the sort S or the object type "{ t: 'a' }". ` +
        `${fold('S is replaced by its carrier, which can be any type (a number, or another object)')} the two apart. ` +
        "Wrap S in an object with a tag of its own, for example:\n    | { t: 'S'; s: S }\n    | { t: 'a' }\n    at /Foo.ts:1:17"
    )
  })

  test('the functions of the sorts themselves take such a union, since a tree has its tag', () => {
    const out = derive(
      arguments_('(DataType<P> | Expr<P>)[]')
        .replaceAll('export interface DataType', '// @derive Functor\nexport interface DataType')
        .replace(/\/\/ @family.*$/s, '')
    )!
    assert.ok(flat(out).includes('(x1.typ === "DataType" ? mapDataType<P, P1>(x1, f) : mapExpr<P, P1>(x1, f))'))
  })
})

describe('an unlawful position in a family', () => {
  const optional =
    "export type Expr = { type: 'Lit' } | { type: 'Block'; body: Stmt[] }\n" +
    "export type Stmt = { type: 'Print'; expr: Expr } | { type: 'If'; cond: Expr; else?: Stmt }\n"

  test('is an error that names the sort, and the directive goes above the sort or above the family', () => {
    assert.strictEqual(
      messageOf(`${optional}// @family\n// @derive BaseFunctor\nexport type Syntax = { Expr: Expr; Stmt: Stmt }`),
      'In the family Syntax, in Stmt, field "else": "else?: Stmt" is not a lawful functor position: when what stands in for Stmt is itself undefined, or f returns undefined, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function. Wrap Stmt in an object (for example Option), or accept this with a line "// @allow-unlawful" above Stmt, which declares it, or above Syntax, the family (--allow-unlawful does so for every type of a run)\n    at /Foo.ts:2:78'
    )
  })

  test('@allow-unlawful above the family accepts it for every sort', () => {
    const source = `${optional}// @family\n// @allow-unlawful\n// @derive BaseFunctor\nexport type Syntax = { Expr: Expr; Stmt: Stmt }`
    assert.match(derive(source)!, /\.\.\.\(self\.else === undefined \? \{\} : \{ else: f\.Stmt\(self\.else\) \}\)/)
    assert.match(
      derive(`${optional}// @family\n// @derive BaseFunctor\nexport type Syntax = { Expr: Expr; Stmt: Stmt }`, {
        allowUnlawful: true
      })!,
      /else: f\.Stmt\(self\.else\)/
    )
  })
})

describe('a family with a base functor that cannot be folded or traversed', () => {
  const family = (field: string): string =>
    `export type E = { t: 'a'; f: ${field} }\nexport type S = { t: 'b'; e: E; ss: S[] }\n` +
    '// @family\n// @derive BaseFunctor, Recursive\nexport type Fam = { E: E; S: S }'
  const exported = (out: string): Array<string> =>
    [...out.matchAll(/^export function (\w+)/gm)].map(([, name]) => name).sort()

  test('a sort as the result of a function: that base functor has map alone, and the others have everything', () => {
    const out = derive(family('(n: number) => S'))!
    assert.match(out, /f: \(n: number\) => R\["S"\]/)
    assert.deepStrictEqual(exported(out), [
      'cataFam',
      'mapFamEF',
      'mapFamSF',
      'reduceFamSF',
      'reduceRightLazyFamSF',
      'traverseFamSF'
    ])
  })

  test('a sort in a Promise: the same, as Promise has map alone', () => {
    const out = derive(family('Promise<S>'))!
    assert.deepStrictEqual(exported(out), [
      'cataFam',
      'mapFamEF',
      'mapFamSF',
      'reduceFamSF',
      'reduceRightLazyFamSF',
      'traverseFamSF'
    ])
  })

  test('the instances of the family have Covariant, and Traversable only when every base functor can be traversed', () => {
    const out = derive(family('(n: number) => S'))!
    assert.match(out, /Covariant: \/\*#__PURE__\*\/ makeCovariantFamilyAt</)
    assert.doesNotMatch(out, /makeTraversableFamily/)
    assert.match(derive(family('S[]'))!, /Traversable: \/\*#__PURE__\*\/ makeTraversableFamilyAt</)
  })
})
