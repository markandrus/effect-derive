import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { Project } from 'ts-morph'

import { type Options, deriveFiles, deriveSourceFile, outputPath } from '../src/derive/derive.ts'

function derive(source: string, options?: Options): string | null {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
  return deriveSourceFile(project.createSourceFile('/Foo.ts', source), options)
}

const these = (directives: string): string => `${directives}\nexport type These<A, B> = { a?: A; b?: B }`

describe('deriveSourceFile', () => {
  test('returns null for a file without @derive', () => {
    assert.strictEqual(derive('export type Foo<A> = { a: A }'), null)
  })

  test('derives only what is asked for', () => {
    const out = derive('// @derive Foldable\nexport type Foo<A> = { a: A }')!
    assert.match(out, /export const FooInstances = \{\n {2}Foldable:/)
    assert.doesNotMatch(out, /Covariant:|Traversable:/)
  })

  test('imports the type under its own name and names its exports after it', () => {
    const out = derive('// @derive Covariant\nexport type Foo<E, A = string> = { e: E; a: A }')!
    assert.match(out, /import type \{ Foo \} from "\.\/Foo\.ts"/)
    assert.match(out, /export interface FooTypeLambda extends TypeLambda/)
    assert.match(out, /export const FooInstances = \{\n {2}Covariant: makeCovariant<FooTypeLambda>\(mapFoo\)\n\}/)
    assert.doesNotMatch(out, /export type/)
  })

  describe('directives', () => {
    test('are not read from JSDoc', () => {
      assert.strictEqual(derive('/** @derive Covariant */\nexport type Foo<A> = { a: A }'), null)
    })

    test('may have a JSDoc block before, between or after them', () => {
      for (const source of [
        '/** Doc. */\n// @derive Covariant\n// @discriminator id\nexport type Foo<A> =',
        '// @derive Covariant\n/** Doc. */\n// @discriminator id\nexport type Foo<A> =',
        '// @derive Covariant\n// @discriminator id\n/**\n * Doc.\n */\nexport type Foo<A> ='
      ]) {
        const out = derive(`${source} { type: 'Bar'; id: 1; value: A } | { type: 'Baz'; id: 2; value: A }`)!
        assert.match(out, /switch \(self\.id\)/)
      }
    })

    test('end at a blank line', () => {
      assert.strictEqual(derive('// @derive Covariant\n\n// A remark.\nexport type Foo<A> = { a: A }'), null)
    })

    test('@discriminator picks between candidate tags', () => {
      const source = (tag: string): string => `\
// @derive Covariant, BaseFunctor
// @discriminator ${tag}
export type Foo<A> = { type: 'Bar'; id: 1; value: A } | { type: 'Baz'; id: 2; value: A; next: Foo<A> }`

      assert.doesNotMatch(derive(source('type'))!, /self\.id/)
      assert.doesNotMatch(derive(source('id'))!, /self\.type/)
    })

    test('__typename is a discriminator, after the other preferred names', () => {
      const source = (other: string): string => `\
// @derive Covariant
export type Foo<A> = { __typename: 'Bar'; ${other}: 1; value: A } | { __typename: 'Baz'; ${other}: 2; value: A }`
      assert.match(derive(source('id'))!, /switch \(self\.__typename\)/)
      assert.match(derive(source('kind'))!, /switch \(self\.kind\)/)
    })
  })

  describe('names', () => {
    test('the first hole derived takes the name of the type, whichever parameter it is', () => {
      const out = derive(these('// @derive Covariant over A\n// @derive Foldable over A'))!
      assert.match(
        out,
        /export interface TheseTypeLambda extends TypeLambda \{\n {2}readonly type: These<this\["Target"\], this\["Out1"\]>/
      )
      assert.match(out, /export const TheseInstances = \{\n {2}Covariant: .*,\n {2}Foldable: .*\n\}/)
      assert.doesNotMatch(out, /export .*Over/)
    })

    test('a second hole is named with "as"', () => {
      const out = derive(
        these('// @derive Covariant\n// @derive Covariant over A as TheseLeft\n// @derive Foldable over A')
      )!
      assert.match(
        out,
        /export interface TheseTypeLambda extends TypeLambda \{\n {2}readonly type: These<this\["Out1"\], this\["Target"\]>/
      )
      assert.match(
        out,
        /export interface TheseLeftTypeLambda extends TypeLambda \{\n {2}readonly type: These<this\["Target"\], this\["Out1"\]>/
      )
      assert.match(
        out,
        /export const TheseLeftInstances = \{\n {2}Covariant: makeCovariant<TheseLeftTypeLambda>\(.*\),\n {2}Foldable: /
      )
    })

    test('a second hole without "as" is an error', () => {
      assert.throws(
        () => derive(these('// @derive Covariant\n// @derive Covariant over A')),
        /These already has instances over B; name the ones over A with "as"[\s\S]*at \/Foo\.ts:3/
      )
    })

    test('"as" also names the first hole, and one hole cannot have two names', () => {
      const out = derive(these('// @derive Covariant as Right'))!
      assert.match(out, /export interface RightTypeLambda/)
      assert.match(out, /export const RightInstances/)
      assert.throws(
        () => derive(these('// @derive Covariant as Right\n// @derive Foldable as Other')),
        /already named Right/
      )
    })

    test('defaultHole chooses what a @derive without "over" means', () => {
      const out = derive(these('// @derive Covariant\n// @derive Covariant over B as TheseRight'), {
        defaultHole: 'first'
      })!
      assert.match(
        out,
        /interface TheseTypeLambda extends TypeLambda \{\n {2}readonly type: These<this\["Target"\], this\["Out1"\]>/
      )
      assert.match(
        out,
        /interface TheseRightTypeLambda extends TypeLambda \{\n {2}readonly type: These<this\["Out1"\], this\["Target"\]>/
      )
    })

    test('a base functor is named after its type, and Recursive goes with the type', () => {
      const out = derive("// @derive Recursive\nexport type Nat = { type: 'Z' } | { type: 'S'; pred: Nat }")!
      assert.match(out, /export type NatF<X> =/)
      assert.match(out, /export interface NatFTypeLambda/)
      assert.match(out, /export const NatFInstances = \{/)
      assert.match(out, /export const NatInstances = \{\n {2}Recursive: \{ F: NatFInstances\.Covariant,/)
    })

    const clashes: Array<[name: string, source: string, message: RegExp]> = [
      [
        'an import',
        'export type FooTypeLambda = string\n// @derive Covariant\nexport type Foo<A> = { a: A; b: (c: FooTypeLambda) => A }',
        /would import "FooTypeLambda" from "\.\/Foo\.ts", which clashes with its own declaration/
      ],
      [
        'another derivation',
        '// @derive Covariant as Bar\nexport type Foo<A> = { a: A }\n// @derive Covariant\nexport type Bar<A> = { a: A }',
        /would declare "BarTypeLambda", which clashes with another declaration/
      ],
      [
        'a base functor',
        "// @derive Covariant as FooF\n// @derive BaseFunctor\nexport type Foo<A> = { type: 'a'; a: A } | { type: 'b'; next: Foo<A> }",
        /would declare "FooF(TypeLambda)?", which clashes/
      ]
    ]
    for (const [name, source, message] of clashes) {
      test(`a declared name that clashes with ${name} is an error`, () => {
        assert.throws(() => derive(source), message)
      })
    }
  })

  describe('@instance', () => {
    test('accepts a path into an exported object, imported under its own name', () => {
      const out = derive(`\
export class Box<A> { constructor(readonly value: A) {} }
// @derive Covariant
// @instance Covariant Box from "./Box.derived.ts#BoxInstances.Covariant"
export type Foo<A> = { box: Box<A> }`)!
      assert.match(out, /import \{ BoxInstances \} from "\.\/Box\.derived\.ts"/)
      assert.match(out, /box: BoxInstances\.Covariant\.map\(self\.box, f\)/)
    })

    test('is imported under an alias when its name is already taken', () => {
      const out = derive(`\
export class Box<A> { constructor(readonly value: A) {} }
// @derive Covariant
export type Bar<A> = { run: (box: Box<string>) => A }
// @derive Covariant
// @instance Covariant Box from "./instances.ts#Box.Covariant"
export type Foo<A> = { box: Box<A> }`)!
      assert.match(out, /import \{ Box as Box_ \} from "\.\/instances\.ts"/)
      assert.match(out, /box: Box_\.Covariant\.map\(self\.box, f\)/)
    })

    test('takes exactly one class', () => {
      assert.throws(
        () =>
          derive(`\
export class Box<A> { constructor(readonly value: A) {} }
// @derive Covariant
// @instance Covariant, Foldable Box from "./Box.ts#BoxInstances"
export type Foo<A> = { box: Box<A> }`),
        /Cannot parse "@instance Covariant, Foldable Box/
      )
    })

    test('without "over" follows defaultHole', () => {
      const source = `\
export class Pair<A, B> { constructor(readonly a: A, readonly b: B) {} }
// @derive Covariant
// @instance Covariant Pair from "./Pair.ts#PairCovariant"
export type Foo<A> = { first: Pair<A, string> }`
      assert.throws(() => derive(source), /No Covariant instance is known for Pair/)
      assert.match(derive(source, { defaultHole: 'first' })!, /PairCovariant\.map\(self\.first, f\)/)
    })
  })

  describe('imports', () => {
    test('the runtime comes from the package by default', () => {
      const out = derive('// @derive Covariant\nexport type Foo<A> = { a: A[] }')!
      assert.match(out, /from "@markandrus\/effect-derive\/typeclass\/Covariant"/)
      assert.match(out, /import \{ ArrayCovariant \} from "@markandrus\/effect-derive\/instances\/Array"/)
    })

    test("the extension is that of the source file's first relative import", () => {
      const source = (imports: string): string => `${imports}\n// @derive Covariant\nexport type Foo<A> = { a: A }`
      assert.match(derive(source(''))!, /from "\.\/Foo\.ts"/)
      assert.match(
        derive(source("import * as fs from 'node:fs'\nimport './a.js'\nimport './b.ts'"))!,
        /from "\.\/Foo\.js"/
      )
      assert.match(derive(source("import './a'"))!, /from "\.\/Foo"/)
      assert.match(derive(source("import './a.js'"), { importExtension: '.ts' })!, /from "\.\/Foo\.ts"/)
    })

    test('are relative to the directory that "out" puts the file in', () => {
      const out = derive(
        "import type { Bar } from './Bar.ts'\n// @derive Covariant\nexport type Foo<A> = { a: A; run: (bar: Bar) => A }",
        { out: '{dir}/__generated__/deep/{name}.derived.ts' }
      )!
      assert.match(out, /import type \{ Bar \} from "\.\.\/\.\.\/Bar\.ts"/)
      assert.match(out, /import type \{ Foo \} from "\.\.\/\.\.\/Foo\.ts"/)
    })
  })

  test('renames its own type parameters around yours', () => {
    const out = derive('// @derive Traversable\nexport type Foo<B, R, F> = { b: B; r: R; f: F }')!
    assert.match(out, /function traverseFoo<F1 extends TypeLambda>\(F: Applicative<F1>\)/)
    assert.match(out, /function go<B, R, F, B1, R1, O, E>/)
  })

  test('a base functor replaces recursion nested inside other types', () => {
    const out = derive(`\
// @derive BaseFunctor
export type Expr = { type: 'Lit'; n: number } | { type: 'Sum'; xs: ReadonlyArray<Expr> }`)!
    assert.match(out, /export type ExprF<X> = .*xs: ReadonlyArray<X>/)
  })

  describe('rejects', () => {
    const cases: Array<[name: string, source: string, message: RegExp]> = [
      ['a hole in a function parameter', 'export type Foo<A> = { test: (a: A) => boolean }', /contravariant position/],
      ['a hole in two type arguments', 'export type Foo<A> = { both: Map<A, A> }', /occurs in 2 type arguments/],
      [
        'a type with no known instance',
        'export type Foo<A> = { set: Set<A> }',
        /No Covariant instance is known for Set[\s\S]*@instance Covariant Set from/
      ],
      [
        'a union that cannot be told apart',
        'export type Foo<A> = { a: A } | { b: A }',
        /share no literal-typed property/
      ],
      ['a union with a bare type parameter', 'export type Foo<A> = A | { type: "x" }', /is not an object type/],
      ['a constrained type parameter', 'export type Foo<A extends string> = { a: A }', /constrained type parameters/],
      ['a rest element', 'export type Foo<A> = { as: [string, ...A[]] }', /rest tuple elements/],
      ['a mapped type', 'export type Foo<A> = { [K in "x" | "y"]: A }', /Unsupported type syntax \(MappedType\)/],
      ['an unknown class', 'export type Foo<A> = { a: A }', /Unknown class "Functor"/],
      ['an unexported type', 'type Foo<A> = { a: A }', /must be exported/]
    ]

    for (const [name, source, message] of cases) {
      test(name, () => {
        const derive_ = name === 'an unknown class' ? 'Functor' : 'Covariant'
        assert.throws(() => derive(`// @derive ${derive_}\n${source}`), message)
      })
    }

    test('Foldable through a function result', () => {
      assert.throws(
        () => derive('// @derive Foldable\nexport type Foo<A> = { run: () => A }'),
        /Foldable cannot be derived/
      )
    })

    test('a base functor, pointing at your declaration and not at the file it is analysed in', () => {
      assert.throws(
        () =>
          derive(
            "// A remark.\n\n// @derive BaseFunctor\nexport type Foo = { type: 'a' } | { type: 'b'; next: Set<Foo> }"
          ),
        (error: Error) =>
          /No Covariant instance is known for Set/.test(error.message) && error.message.endsWith('at /Foo.ts:4')
      )
    })

    test('a base functor for recursion at a different type argument', () => {
      assert.throws(
        () => derive('// @derive BaseFunctor\nexport type Foo<A> = { next: Foo<A[]> | null }'),
        /has no base functor/
      )
    })
  })
})

describe('outputPath', () => {
  test('fills in the directory and the name of the source file', () => {
    assert.strictEqual(outputPath('/src/model/List.ts'), '/src/model/List.derived.ts')
    assert.strictEqual(
      outputPath('/src/model/List.ts', '{dir}/__generated__/{name}.ts'),
      '/src/model/__generated__/List.ts'
    )
    assert.strictEqual(outputPath('/src/model/List.ts', '/gen/{name}.derived.ts'), '/gen/List.derived.ts')
  })
})

describe('examples', () => {
  const dir = path.resolve(import.meta.dirname, '../example')
  const runtime = path.resolve(import.meta.dirname, '../src/*.ts')
  // Everything in the directory, generated files included, as a glob on the command line would give.
  const inputs = fs
    .readdirSync(dir)
    .filter(file => file.endsWith('.ts'))
    .map(file => path.join(dir, file))

  test('the checked-in .derived.ts files are up to date', () => {
    const results = deriveFiles(inputs, { runtime })
    assert.strictEqual(results.length, 10)
    for (const result of results) {
      assert.strictEqual(fs.readFileSync(result.path, 'utf8'), result.contents, path.basename(result.path))
    }
  })

  test('"out" moves the generated files, and files it matches are not read as sources', () => {
    const out = '{dir}/__generated__/{name}.derived.ts'
    const generated = path.join(dir, '__generated__', 'List.derived.ts')
    const results = deriveFiles([path.join(dir, 'List.ts'), generated, path.join(dir, 'Peano.derived.ts')], {
      runtime,
      out
    })
    assert.deepStrictEqual(
      results.map(result => result.path),
      [generated]
    )
    assert.match(results[0].contents, /from "\.\.\/List\.ts"/)
    assert.match(results[0].contents, /from "\.\.\/\.\.\/src\/typeclass\/Covariant\.ts"/)
  })
})
