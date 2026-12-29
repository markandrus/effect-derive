import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project, ts } from 'ts-morph'

import { deriveSourceFile } from '../../packages/effect-derive/src/derive/derive.ts'
import { derive, flat } from './helpers.ts'

/** Derive for every one of some source files that exist only in memory, as one run; the outputs by file name. */
function deriveAll(sources: Record<string, string>): Record<string, string | null> {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { strict: true, target: ts.ScriptTarget.ESNext }
  })
  const files = Object.entries(sources).map(([name, source]) => project.createSourceFile(`/${name}`, source))
  return Object.fromEntries(files.map(file => [file.getBaseName(), deriveSourceFile(file, { files })]))
}

describe('more type parameters than a TypeLambda has', () => {
  const wide = 'export type P<K extends string, X, Y, A, B> = { k: K; x: X; y: Y; run: (a: A) => B }'

  test('the first ones are type parameters of the TypeLambda, with their constraints, and the instances are functions of them', () => {
    const out = derive(`// @derive Covariant\n${wide}`)!
    assert.match(
      out,
      /export interface PTypeLambda<K extends string, X> extends TypeLambda \{\n {2}readonly type: P<K, X, this\["Out2"\], this\["Out1"\], this\["Target"\]>\n\}/
    )
    assert.match(
      out,
      /Covariant: <K extends string, X>\(\) => makeCovariantAt<PTypeLambda<K, X>>\(\s*mapP<K, X, "Out2", "Out1", "Target", "TargetB">\s*\)/
    )
    assert.match(
      out,
      /export function mapP<K extends string, X, Y, A, B, B1>\(self: P<K, X, Y, A, B>, f: \(a: B\) => B1\)/
    )
  })

  test('a type that fits is declared as before', () => {
    const out = derive('// @derive Covariant\nexport type P<X, Y, A> = { x: X; y: Y; a: A }')!
    assert.match(
      out,
      /interface PTypeLambda extends TypeLambda \{\n {2}readonly type: P<this\["Out2"\], this\["Out1"\], this/
    )
    assert.match(
      out,
      /Covariant: \/\*#__PURE__\*\/ makeCovariantAt<PTypeLambda>\(mapP<"Out2", "Out1", "Target", "TargetB">\)/
    )
  })

  test('Profunctor has four of them among the four of the TypeLambda, and Bicovariant three', () => {
    const profunctor = derive(`// @derive Profunctor\n${wide}`)!
    assert.match(
      profunctor,
      /interface PProfunctorTypeLambda<K extends string> extends TypeLambda \{\n {2}readonly type: P<K, this\["Out2"\], this\["Out1"\], this\["In"\], this\["Target"\]>/
    )
    assert.match(
      profunctor,
      /Profunctor: <K extends string>\(\) => makeProfunctorAt<PProfunctorTypeLambda<K>>\(\s*dimapP<K, "Out2", "Out1", "In", "Target", "InB", "TargetB">\s*\)/
    )

    const bicovariant = derive('// @derive Bifunctor\nexport type P<X, Y, A, B> = { x: X; y: Y; a: A; b: B }')!
    assert.match(
      bicovariant,
      /interface PTypeLambda<X> extends TypeLambda \{\n {2}readonly type: P<X, this\["Out2"\], this\["Out1"\], this\["Target"\]>/
    )
    assert.match(
      bicovariant,
      /Bicovariant: <X>\(\) => makeBicovariantAt<PTypeLambda<X>>\(bimapP<X, "Out2", "Out1", "Target", "Out1B", "TargetB">\)/
    )
  })

  test('a base functor, which has one parameter more, and Recursive and Corecursive over it', () => {
    const out = derive(
      '// @derive BaseFunctor, Recursive, Corecursive\nexport type T<A extends string, B, C> = { a: A; b: B; c: C; kids: T<A, B, C>[] }'
    )!
    assert.match(
      out,
      /interface TFTypeLambda<A extends string> extends TypeLambda \{\n {2}readonly type: TF<A, this\["Out2"\], this\["Out1"\], this\["Target"\]>/
    )
    assert.match(
      out,
      /Covariant: <A extends string>\(\) => makeCovariantAt<TFTypeLambda<A>>\(mapTF<A, "Out2", "Out1", "Target", "TargetB">\)/
    )
    assert.match(
      flat(out),
      /Recursive: <A extends string, B, C>\(\): Recursive<T<A, B, C>, TFTypeLambda<A>, never, B, C> => \(\{ F: TFInstances\.Covariant<A>\(\), project: t => t \}\)/
    )
    assert.match(
      out,
      /export function cataT<A extends string, B, C, B1>\(self: T<A, B, C>, alg: \(layer: TF<A, B, C, B1>\) => B1\): B1/
    )
  })

  test('a constraint cannot refer from a type parameter that the TypeLambda carries to one of its four', () => {
    assert.throws(
      () => derive('// @derive Covariant\nexport type P<K extends keyof A, X, Y, A> = { k: K; x: X; y: Y; a: A }'),
      /The constraint of K refers to A, which is the Target of the TypeLambda, while K is one of the type parameters that the TypeLambda carries \(P has more type parameters than Effect's TypeLambda has\)\. Put K after the type parameters its constraint does not need\n {4}at \/Foo\.ts:2:15/
    )
  })

  test('another file of the run imports the functions of such a type, not its instances', () => {
    const out = deriveAll({
      'Big.ts': '// @derive Functor, Foldable\nexport type Big<W, X, Y, A> = { w: W; x: X; y: Y; a: A }',
      'Use.ts':
        "import type { Big } from './Big.ts'\n// @derive Functor, Foldable\nexport type Use<A> = { big: Big<1, 2, 3, A> }"
    })['Use.ts']!
    assert.match(out, /import \{ mapBig, reduceBig, reduceRightLazyBig \} from "\.\/Big\.derived\.ts"/)
    assert.match(out, /return \{ \.\.\.self, big: mapBig<1, 2, 3, A, B>\(self\.big, f\) \}/)
    assert.doesNotMatch(out, /BigInstances|function mapBig/)
  })
})

describe('bimap and dimap in one pass', () => {
  test("go through a type of the user's with both parameters by its own bimap or dimap, a helper of the file", () => {
    const out = derive(
      'export type Fn<A, B> = { run: (a: A) => B }\nexport type Both<A, B> = { a: A; b: B }\n' +
        '// @derive Profunctor\nexport type W<A, B> = { inner: Fn<A, B>; again: W<A, B> | null; k: (on: (both: Both<B, B[]>) => void) => void }'
    )!
    assert.match(
      out,
      /\nfunction dimapFn<A, B, C, D>\(self: Fn<A, B>, f: \(c: C\) => A, g: \(b: B\) => D\): Fn<C, D> \{/
    )
    assert.match(out, /inner: dimapFn<A, B, C, D>\(self\.inner, f, g\)/)
    assert.match(out, /again: \(self\.again === null \? null : dimapW<A, B, C, D>\(self\.again, f, g\)\)/)
    assert.match(
      out,
      /\nfunction bimapBoth<A, B, C, D>\(self: Both<A, B>, f: \(a: A\) => C, g: \(b: B\) => D\): Both<C, D> \{/
    )
    assert.match(
      flat(out),
      /k: \(on: \(both: Both<D, D\[\]>\) => void\) => self\.k\(\(both: Both<B, B\[\]>\) => on\(bimapBoth<B, B\[\], D, D\[\]>\(both, g, x1 => x1\.map<D>\(a => g\(a\)\)\)\)\)/
    )
  })

  test('go through a type with one of the two by its function over that one', () => {
    const out = derive(
      'export type Box<T> = { value: T }\n// @derive Bifunctor\nexport type P<A, B> = { a: Box<A>; b: Box<[A, B]>[] }'
    )!
    assert.match(
      flat(out),
      /return \{ \.\.\.self, a: mapBox<A, C>\(self\.a, f\), b: self\.b\.map<Box<\[C, D\]>>\(x1 => mapBox<\[A, B\], \[C, D\]>\(x1, x2 => \(\[f\(x2\[0\]\), g\(x2\[1\]\)\] satisfies \[C, D\]\)\)\) \}/
    )
  })

  test('a function that is not used gets an underscore', () => {
    const out = derive('// @derive Bifunctor\nexport type P<A, B> = { b: B }')!
    assert.match(out, /bimapP<A, B, C, D>\(self: P<A, B>, _f: \(a: A\) => C, g: \(b: B\) => D\): P<C, D>/)
  })

  test('two pairs of one type have a function each', () => {
    const out = derive(
      'export type T<A, B, C> = { a: A; b: B; c: C }\n// @derive Bifunctor\nexport type P<A, B> = { x: T<A, string, B>; y: T<string, A, B> }'
    )!
    assert.match(
      out,
      /function bimapT<A, B, C, C1, D>\(self: T<A, B, C>, f: \(a: A\) => C1, g: \(b: C\) => D\): T<C1, B, D>/
    )
    assert.match(
      out,
      /function bimapTOverBC<A, B, C, C1, D>\(self: T<A, B, C>, f: \(a: B\) => C1, g: \(b: C\) => D\): T<A, C1, D>/
    )
    assert.match(
      out,
      /x: bimapT<A, string, B, C, D>\(self\.x, f, g\), y: bimapTOverBC<string, A, B, C, D>\(self\.y, f, g\)/
    )
  })

  test('a type that is neither Bicovariant nor a Profunctor is gone through one parameter after the other', () => {
    const out = derive(
      'export type Sink<A, B> = { a: (a: A) => void; b: (b: B) => void }\n// @derive Bifunctor\nexport type P<A, B> = { k: (s: Sink<A, B>) => void }'
    )!
    assert.match(
      out,
      /k: \(s: Sink<C, D>\) => self\.k\(contramapSink<A, D, B>\(contramapSinkOverA<C, D, A>\(s, f\), g\)\)/
    )
  })

  test('so is a type that has @instance directives, with the instances they name', () => {
    const out = derive(
      'export type Pair<X, Y> = { x: X; y: Y }\n// @derive Bifunctor\n' +
        '// @instance Covariant Pair over X from "./pair.ts#First"\n// @instance Covariant Pair from "./pair.ts#Second"\n' +
        'export type P<A, B> = { pair: Pair<A, B[]> }'
    )!
    assert.match(out, /pair: Second\.map\(First\.map\(self\.pair, f\), x1 => x1\.map<D>\(a => g\(a\)\)\)/)
  })
})

describe('several type parameters at once', () => {
  const source =
    'export type Q<X, Y> = { x: X; y: Y }\n' +
    '// @derive Functor, Foldable, Traversable over A, B\n' +
    'export type P<A, B, C> = { a: A; b: B[]; c: C; p: P<A, B, C> | null; q: Q<B, A> }'

  test('map takes a record with a function for each, and applies them in one pass', () => {
    const out = derive(source)!
    assert.match(
      flat(out),
      /export function mapP<A, B, C, A1, B2>\(self: P<A, B, C>, f: \{ A: \(a: A\) => A1; B: \(a: B\) => B2 \}\): P<A1, B2, C> \{ return \{ \.\.\.self, a: f\.A\(self\.a\), b: self\.b\.map<B2>\(a => f\.B\(a\)\), p: \(self\.p === null \? null : mapP<A, B, C, A1, B2>\(self\.p, f\)\), q: mapQOverXY<B, A, B2, A1>\(self\.q, \{ X: f\.B, Y: f\.A \}\) \} \}/
    )
    assert.match(
      out,
      /\nfunction mapQOverXY<X, Y, X1, Y1>\(self: Q<X, Y>, f: \{ X: \(a: X\) => X1; Y: \(a: Y\) => Y1 \}\): Q<X1, Y1> \{/
    )
  })

  test('reduce takes a function for some of them, and passes over the others', () => {
    const out = derive(source)!
    assert.match(
      flat(out),
      /export function reduceP<A, B, C, B1>\(self: P<A, B, C>, b: B1, f: \{ A\?: \(b: B1, a: A\) => B1; B\?: \(b: B1, a: B\) => B1 \}\): B1 \{ if \(f\.A !== undefined\) b = f\.A\(b, self\.a\) for \(const a of self\.b\) if \(f\.B !== undefined\) b = f\.B\(b, a\) if \(self\.p !== null\) \{ b = reduceP<A, B, C, B1>\(self\.p, b, f\) \}/
    )
    assert.match(
      flat(out),
      /return reduceQOverXY<B, A, B1>\(self\.q, b, \{ X: \(b1, x2\) => \(f\.B === undefined \? b1 : f\.B\(b1, x2\)\), Y: \(b3, x4\) => \(f\.A === undefined \? b3 : f\.A\(b3, x4\)\) \}\)/
    )
  })

  test('reduceRightLazy does the same from the right: without a function for one, it goes on to the rest', () => {
    const out = flat(derive(source)!)
    assert.ok(
      out.includes(
        'export function reduceRightLazyP<A, B, C, B1>(self: P<A, B, C>, b: () => B1, f: { A?: (b: () => B1, a: A) => B1; B?: (b: () => B1, a: B) => B1 }): B1 {'
      )
    )
    assert.ok(out.includes('return (f.A === undefined ? rest11() : f.A(rest11, self.a))'))
    assert.ok(
      out.includes(
        'ArrayFoldable.reduceRightLazy(self.b, rest8, (rest9, x10) => (f.B === undefined ? rest9() : f.B(rest9, x10)))'
      )
    )
    assert.ok(
      out.includes(
        'reduceRightLazyQOverXY<B, A, B1>(self.q, b, { X: (rest1, x2) => (f.B === undefined ? rest1() : f.B(rest1, x2)), Y: (rest3, x4) => (f.A === undefined ? rest3() : f.A(rest3, x4)) })'
      )
    )
  })

  test('traverse takes a function with an effect for each', () => {
    const out = flat(derive(source)!)
    assert.match(
      out,
      /return function go<A, B, C, A1, B2, R, O, E>\(self: P<A, B, C>, f: \{ A: \(a: A\) => Kind<F, R, O, E, A1>; B: \(a: B\) => Kind<F, R, O, E, B2> \}\): Kind<F, R, O, E, P<A1, B2, C>> \{/
    )
    assert.match(out, /F\.product\(f\.A\(self\.a\), traverseArray\(self\.b, f\.B\)\)/)
    assert.match(out, /: \(go<A, B, C, A1, B2, R, O, E>\(self\.p, f\) as Kind<F, R, O, E, P<A1, B2, C> \| null>\)/)
    assert.match(out, /traverseQOverXY\(F\)<B, A, B2, A1, R, O, E>\(self\.q, \{ X: f\.B, Y: f\.A \}\)/)
  })

  test('a call of such a function names its type arguments, and one with a defaulted type argument leaves them out', () => {
    const out = derive(
      '// @derive Functor over A, B\nexport type P<A, B, C = string> = { a: A; b: B; c: C; p: P<A, B>[]; q: P<B[], A, C> | null }'
    )!
    assert.match(out, /p: self\.p\.map<P<A1, B2>>\(x1 => mapP\(x1, f\)\)/)
    assert.match(out, /mapP<B\[\], A, C, B2\[\], A1>\(self\.q, \{ A: x2 => x2\.map<B2>\(a => f\.B\(a\)\), B: f\.A \}\)/)
  })

  test('there is no instance and no TypeLambda: no class of the encoding is over several', () => {
    const out = derive(source)!
    assert.doesNotMatch(out, /Instances|TypeLambda \{|make\w+</)
  })

  test('the first derivation of a type has its name, and another is named with "as"', () => {
    const out = derive(
      '// @derive Functor\n// @derive Functor over A, B as PBoth\nexport type P<A, B> = { a: A; b: B }'
    )!
    assert.match(out, /export function mapP<A, B, B1>\(self: P<A, B>, f: \(a: B\) => B1\): P<A, B1>/)
    assert.match(
      out,
      /export function mapPBoth<A, B, A1, B2>\(self: P<A, B>, f: \{ A: \(a: A\) => A1; B: \(a: B\) => B2 \}\): P<A1, B2>/
    )
    assert.throws(
      () => derive('// @derive Functor\n// @derive Functor over A, B\nexport type P<A, B> = { a: A; b: B }'),
      /P already has instances over B; name the ones over A, B with "as", for example:\n {4}\/\/ @derive Covariant over A, B as POverAB/
    )
  })

  test('a type of the same family is handed the record as it is, when its type parameters have the same names', () => {
    const out = derive(
      '// @derive Functor over Col, Fn as ExprBoth\nexport type Expr<Col, Fn> = { col: Col; fn: Fn; body: Stmt<Col, Fn>[] }\n' +
        '// @derive Functor over Col, Fn as StmtBoth\nexport type Stmt<Col, Fn> = { value: Expr<Col, Fn> }'
    )!
    assert.match(out, /body: self\.body\.map<Stmt<Col1, Fn1>>\(x1 => mapStmtBoth<Col, Fn, Col1, Fn1>\(x1, f\)\)/)
    assert.match(
      out,
      /\): Stmt<Col1, Fn1> \{\n {2}return \{ \.\.\.self, value: mapExprBoth<Col, Fn, Col1, Fn1>\(self\.value, f\) \}/
    )
  })

  test('what cannot be derived', () => {
    const cases: Array<[source: string, message: RegExp]> = [
      [
        '// @derive Contravariant over A, B\nexport type P<A, B> = { a: A; b: B }',
        /Contravariant cannot be derived over several type parameters at once \("over A, B"\); Covariant, Foldable and Traversable can, and Bicovariant and Profunctor are over two/
      ],
      [
        '// @derive Functor over A, B\nexport type P<A, B> = { a: A; b: (b: B) => void }',
        /Field "b": B occurs in a contravariant position \(a function parameter, or a type that consumes it\), so a derivation over several type parameters at once is Covariant in each, and P is not\n {4}at \/Foo\.ts:2:38/
      ],
      [
        '// @derive Functor over A, A\nexport type P<A, B> = { a: A; b: B }',
        /Covariant is over two different type parameters/
      ],
      [
        '// @derive Foldable over A, B\nexport type P<A, B> = { m: Map<A, B> }',
        /"Map<A, B>" mentions the type parameters that this derivation is over in 2 of its type arguments\. Foldable can be derived through such a type only when it is one of your own: the instances over one type parameter each would visit the values of one argument before those of the next, whatever the order of the fields\n {4}at \/Foo\.ts:2:28/
      ],
      [
        '// @derive Functor over A, B\n// @allow-unlawful\nexport type P<A, B> = { x: A | B }',
        /In P, field "x": Cannot tell the members of this union apart at runtime: "A" and "B" can each be anything/
      ],
      [
        '// @derive Functor\nexport type T<A> = { p: Map<A, A> }',
        /A occurs in 2 type arguments of Map<A, A>; only one is supported, except for a type of your own/
      ]
    ]
    for (const [input, message] of cases) assert.throws(() => derive(input), message, input)
  })
})

describe('a type parameter that is a record parameter', () => {
  const phase = 'export interface Phase { Column: unknown; Table: unknown }\n'
  const expr =
    '// @derive Functor, Foldable, Traversable\n' +
    "export type Expr<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'In'; table: P['Table']; args: Expr<P>[] }"

  test('map takes a function for each property, and gives the type at a record that they decide', () => {
    const out = derive(phase + expr)!
    assert.match(
      flat(out),
      /export function mapExpr<P extends Phase, P1 extends Phase>\(self: Expr<P>, f: \{ \[K in keyof P1 & keyof Phase\]: \(a: P\[K\]\) => P1\[K\] \}\): Expr<P1> \{ switch \(self\.type\) \{ case "Col": return \{ \.\.\.self, ref: f\.Column\(self\.ref\) \} case "In": return \{ \.\.\.self, table: f\.Table\(self\.table\), args: self\.args\.map<Expr<P1>>\(x1 => mapExpr<P, P1>\(x1, f\)\) \} \} \}/
    )
  })

  test('reduce takes a function for some of them, and traverse one with an effect for each', () => {
    const out = flat(derive(phase + expr)!)
    assert.match(
      out,
      /export function reduceExpr<P extends Phase, B>\(self: Expr<P>, b: B, f: \{ \[K in keyof Phase\]\?: \(b: B, a: P\[K\]\) => B \}\): B \{/
    )
    assert.match(
      out,
      /case "In": if \(f\.Table !== undefined\) b = f\.Table\(b, self\.table\) for \(const x1 of self\.args\) b = reduceExpr<P, B>\(x1, b, f\) return b/
    )
    assert.match(
      out,
      /return function go<P extends Phase, P1 extends Phase, R, O, E>\(self: Expr<P>, f: \{ \[K in keyof P1 & keyof Phase\]: \(a: P\[K\]\) => Kind<F, R, O, E, P1\[K\]> \}\): Kind<F, R, O, E, Expr<P1>> \{/
    )
    assert.match(
      out,
      /F\.product\(f\.Table\(self\.table\), traverseArray\(self\.args, x3 => go<P, P1, R, O, E>\(x3, f\)\)\)/
    )
    assert.ok(
      out.includes(
        'export function reduceRightLazyExpr<P extends Phase, B>(self: Expr<P>, b: () => B, f: { [K in keyof Phase]?: (b: () => B, a: P[K]) => B }): B {'
      )
    )
    assert.ok(
      out.includes(
        'case "In": { const rest3 = () => ArrayFoldable.reduceRightLazy(self.args, b, (rest1, x2) => reduceRightLazyExpr<P, B>(x2, rest1, f)) return (f.Table === undefined ? rest3() : f.Table(rest3, self.table)) }'
      )
    )
    assert.doesNotMatch(out, /Instances|TypeLambda \{/)
  })

  test('the record may be written out as the constraint, stand next to other type parameters, and have any property names', () => {
    const out = flat(
      derive(
        "// @derive Functor, Foldable\n// @allow-unlawful\nexport type T<A, P extends { X: unknown; 'a-b': unknown }> = { a: A; x: Map<string, P['X']>; y: P['a-b'] | null }"
      )!
    )
    assert.match(
      out,
      /function mapT<A, P extends \{ X: unknown; 'a-b': unknown \}, P1 extends \{ X: unknown; 'a-b': unknown \}>\(self: T<A, P>, f: \{ \[K in keyof P1 & keyof \{ X: unknown; 'a-b': unknown \}\]: \(a: P\[K\]\) => P1\[K\] \}\): T<A, P1>/
    )
    assert.match(
      out,
      /x: MapCovariant<string>\(\)\.map\(self\.x, f\.X\), y: \(self\.y === null \? null : f\["a-b"\]\(self\.y\)\)/
    )
    assert.match(
      out,
      /MapFoldable<string>\(\)\.reduce\(self\.x, b, \(b1, x2\) => \(f\.X === undefined \? b1 : f\.X\(b1, x2\)\)\)/
    )
  })

  test('inherited members, and the properties of a constraint that extends another, are properties too', () => {
    const out = derive(
      'export interface Names { Column: unknown }\nexport interface Phase extends Names { Ann: unknown }\n' +
        'export interface Node<P extends Phase> { ann: P["Ann"] }\n' +
        '// @derive Functor\nexport interface Ident<P extends Phase> extends Node<P> { name: P["Column"] }'
    )!
    assert.match(out, /return \{ \.\.\.self, ann: f\.Ann\(self\.ann\), name: f\.Column\(self\.name\) \}/)
  })

  test('an optional property is the unlawful position it is for one type parameter', () => {
    const optional = `${phase}// @derive Functor\nexport type T<P extends Phase> = { over?: P['Column'] }`
    assert.throws(
      () => derive(optional),
      /"over\?: P\['Column'\]" is not a lawful functor position: when P\['Column'\] is itself undefined, or f returns undefined[^\n]*Wrap P\['Column'\] in an object/
    )
    const out = derive(optional.replace('// @derive', '// @allow-unlawful\n// @derive'))!
    assert.match(out, /\.\.\.\(self\.over === undefined \? \{\} : \{ over: f\.Column\(self\.over\) \}\)/)
  })

  test('a family in several files: each calls the functions that the others export', () => {
    const out = deriveAll({
      'Phase.ts': phase,
      'Expr.ts':
        "import type { Phase } from './Phase.ts'\nimport type { Stmt } from './Stmt.ts'\n// @derive Functor, Foldable, Traversable\n" +
        "export type Expr<P extends Phase> = { type: 'Col'; ref: P['Column'] } | { type: 'Sub'; body: Stmt<P>[] }",
      'Stmt.ts':
        "import type { Phase } from './Phase.ts'\nimport type { Expr } from './Expr.ts'\n// @derive Functor, Foldable, Traversable\n" +
        "export type Stmt<P extends Phase> = { from: P['Table']; where: Expr<P> | null }"
    })
    assert.strictEqual(out['Phase.ts'], null)
    assert.match(
      out['Expr.ts']!,
      /import \{ mapStmt, reduceRightLazyStmt, reduceStmt, traverseStmt \} from "\.\/Stmt\.derived\.ts"/
    )
    assert.match(out['Expr.ts']!, /body: self\.body\.map<Stmt<P1>>\(x1 => mapStmt<P, P1>\(x1, f\)\)/)
    assert.match(out['Expr.ts']!, /traverseArray\(self\.body, x2 => traverseStmt\(F\)<P, P1, R, O, E>\(x2, f\)\)/)
    assert.match(
      out['Stmt.ts']!,
      /import \{ mapExpr, reduceExpr, reduceRightLazyExpr, traverseExpr \} from "\.\/Expr\.derived\.ts"/
    )
    assert.match(out['Stmt.ts']!, /b = reduceExpr<P, B>\(self\.where, b, f\)/)
    assert.doesNotMatch(out['Stmt.ts']!, /function mapExpr/)
  })

  test('other uses of the record are errors', () => {
    const t = (body: string): string => `${phase}// @derive Functor\nexport type T<P extends Phase> = ${body}`
    const cases: Array<[source: string, message: RegExp]> = [
      [
        t("{ x: P['Column']; p: P }"),
        /P is a record parameter, and it is used here as a type of its own\. Write one of its properties \(P\["Column"\]\), or pass P on, alone, to another of your types that takes a record parameter with the same properties\n {4}at \/Foo\.ts:3:55/
      ],
      [
        t('{ p: keyof P }'),
        /Unsupported type syntax \(TypeOperator\): keyof P\. P is a record parameter: only its properties \(P\["Column"\]\) are understood, and P itself as a type argument of another of your types/
      ],
      [
        t("{ x: P['Colum'] }"),
        /"P\['Colum'\]" is not one of the properties of P\. They are those of what P is constrained to, each written with its name: P\["Column"\], P\["Table"\]/
      ],
      [
        t('{ ps: Array<P> }'),
        /P is a record parameter, and "Array<P>" hands it to Array, which is not one of your types that takes a record parameter with the same properties/
      ],
      [
        `export type Box<A> = { value: A }\n${t('{ box: Box<P> }')}`,
        /"Box<P>" passes the record parameter P on to Box, whose type parameter A is not constrained to an object type with the same properties \(Column, Table\)/
      ],
      [
        t("{ x: T<{ Column: P['Column']; Table: string }> }"),
        /T takes a record parameter, its type parameter P, which "\{ Column: P\['Column'\]; Table: string \}" is not: give it a type parameter that is constrained to the same object type/
      ],
      [
        t("{ run: (column: P['Column']) => void }"),
        /Field "run": P\['Column'\] occurs in a contravariant position[^\n]*, so a derivation over a record parameter is Covariant in each of its properties, and T is not/
      ],
      [
        `${phase}// @derive Functor, Contravariant\nexport type T<P extends Phase> = { x: P['Column'] }`,
        /Contravariant cannot be derived for T over the properties of P \(Column, Table\); Covariant, Foldable and Traversable can/
      ],
      [
        '// @derive Functor\nexport type T<P extends string> = { x: P }',
        /T: the type parameter P is constrained \(P extends string\), so the type is not a functor over it/
      ]
    ]
    for (const [input, message] of cases) assert.throws(() => derive(input), message, input)
  })
})
