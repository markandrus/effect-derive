import * as assert from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { Project } from 'ts-morph'

import { deriveFiles, deriveSourceFile } from '../src/derive/derive.ts'

function derive(source: string): string | null {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
  return deriveSourceFile(project.createSourceFile('/Foo.ts', source))
}

describe('deriveSourceFile', () => {
  test('returns null for a file without @derive', () => {
    assert.strictEqual(derive('export type Foo<A> = { a: A }'), null)
  })

  test('derives only what is asked for', () => {
    const out = derive('/** @derive Foldable */\nexport type Foo<A> = { a: A }')!
    assert.match(out, /export const Foo = \{\n {2}Foldable:/)
    assert.doesNotMatch(out, /Covariant:|Traversable:/)
  })

  test('exports the type again beside its companion object', () => {
    const out = derive('/** @derive Covariant */\nexport type Foo<E, A = string> = { e: E; a: A }')!
    assert.match(out, /import type \{ Foo as Foo_ \} from "\.\/Foo\.ts"/)
    assert.match(out, /export type Foo<E, A = string> = Foo_<E, A>/)
  })

  test('@instance accepts a path into an exported object', () => {
    const out = derive(`\
export class Box<A> { constructor(readonly value: A) {} }
/**
 * @derive Covariant
 * @instance Covariant Box from "./Box.derived.ts#Box.Covariant"
 */
export type Foo<A> = { box: Box<A> }`)!
    assert.match(out, /import \{ Box as BoxInstances \} from "\.\/Box\.derived\.ts"/)
    assert.match(out, /box: BoxInstances\.Covariant\.map\(self\.box, f\)/)
  })

  test('imports the runtime from the package by default', () => {
    const out = derive('/** @derive Covariant */\nexport type Foo<A> = { a: A[] }')!
    assert.match(out, /from "@markandrus\/effect-derive\/typeclass\/Covariant"/)
    assert.match(out, /import \{ ArrayCovariant \} from "@markandrus\/effect-derive\/instances\/Array"/)
  })

  test('@discriminator picks between candidate tags', () => {
    const source = (tag: string): string => `\
/**
 * @derive Covariant
 * @discriminator ${tag}
 */
export type Foo<A> = { type: 'Bar'; id: 1; value: A } | { type: 'Baz'; id: 2; value: A }`

    assert.match(derive(source('type'))!, /switch \(self\.type\)/)
    assert.match(derive(source('id'))!, /switch \(self\.id\)/)
  })

  test('renames its own type parameters around yours', () => {
    const out = derive('/** @derive Traversable */\nexport type Foo<B, R, F> = { b: B; r: R; f: F }')!
    assert.match(out, /function traverseFoo<F1 extends TypeLambda>\(F: Applicative<F1>\)/)
    assert.match(out, /function go<B, R, F, B1, R1, O, E>/)
  })

  test('a base functor replaces recursion nested inside other types', () => {
    const out = derive(`\
/** @derive BaseFunctor */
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
        assert.throws(() => derive(`/** @derive ${derive_} */\n${source}`), message)
      })
    }

    test('Foldable through a function result', () => {
      assert.throws(
        () => derive('/** @derive Foldable */\nexport type Foo<A> = { run: () => A }'),
        /Foldable cannot be derived/
      )
    })

    test('a base functor for recursion at a different type argument', () => {
      assert.throws(
        () => derive('/** @derive BaseFunctor */\nexport type Foo<A> = { next: Foo<A[]> | null }'),
        /has no base functor/
      )
    })
  })
})

describe('examples', () => {
  test('the checked-in .derived.ts files are up to date', () => {
    const dir = path.resolve(import.meta.dirname, '../example')
    const inputs = fs
      .readdirSync(dir)
      .filter(file => file.endsWith('.ts') && !file.endsWith('.derived.ts'))
      .map(file => path.join(dir, file))

    const results = deriveFiles(inputs, { runtime: path.resolve(import.meta.dirname, '../src/*.ts') })
    assert.ok(results.length > 10)
    for (const result of results) {
      assert.strictEqual(fs.readFileSync(result.path, 'utf8'), result.contents, path.basename(result.path))
    }
  })
})
