import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project } from 'ts-morph'

import { deriveSourceFile, type Options } from '../../packages/effect-derive/src/derive/derive.ts'
import { derive } from './helpers.ts'

describe('deriveSourceFile', () => {
  describe('imports', () => {
    test('the runtime comes from the package by default', () => {
      const out = derive('// @derive Covariant\nexport type Foo<A> = { a: Record<string, A> }')!
      assert.match(out, /from "@markandrus\/effect-derive-runtime\/typeclass\/Covariant"/)
      assert.match(out, /import \{ RecordCovariant \} from "@markandrus\/effect-derive-runtime\/instances\/Record"/)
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

  describe('an interface that is inherited from another file', () => {
    function deriveWith(directive: string): string {
      const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
      project.createSourceFile('/lib/Base.ts', `${directive}export interface Base<T> {\n  id: number\n  alias?: T\n}`)
      const sourceFile = project.createSourceFile(
        '/Foo.ts',
        "import type { Base } from './lib/Base.ts'\n// @derive Covariant\nexport interface Foo<A> extends Base<A> { a: A }"
      )
      return deriveSourceFile(sourceFile)!
    }

    test('an unlawful position in an inherited property is reported in that file, at the property', () => {
      assert.throws(
        () => deriveWith(''),
        /"alias\?: A" is not a lawful functor position: .* above Base, which declares the property, or above a type that inherits it [^\n]*\n {4}at \/lib\/Base\.ts:3:3$/
      )
    })

    test('and "// @allow-unlawful" above the interface there accepts it', () => {
      assert.match(deriveWith('// @allow-unlawful\n'), /alias: f\(self\.alias\)/)
    })
  })

  describe('a field of a type that another file of the run derives for', () => {
    /** Derive for `/Foo.ts` in a run that also has `/lib/Maybe.ts`, which starts with the given directives. */
    function deriveWith(directives: string, foo: string, options?: Options, alone = false): string {
      const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
      const maybe = project.createSourceFile(
        '/lib/Maybe.ts',
        `${directives}\nexport type Maybe<E, A> = { type: 'Nothing'; why: E } | { type: 'Just'; value: A }`
      )
      const sourceFile = project.createSourceFile('/Foo.ts', `import type { Maybe } from './lib/Maybe.ts'\n${foo}`)
      return deriveSourceFile(sourceFile, alone ? options : { ...options, files: [maybe, sourceFile] })!
    }
    const foo = '// @derive Covariant, Foldable\nexport type Foo<A> = { maybe: Maybe<string, A>; again: Foo<A> | null }'

    test('imports the functions that file exports, not its instances, and derives no helper for the type', () => {
      const out = deriveWith('// @derive Covariant, Foldable, Traversable', foo)
      assert.match(out, /import \{ mapMaybe, reduceMaybe, reduceRightLazyMaybe \} from "\.\/lib\/Maybe\.derived\.ts"/)
      assert.match(out, /maybe: mapMaybe<string, A, B>\(self\.maybe, f\)/)
      assert.match(out, /b = reduceMaybe<string, A, B>\(self\.maybe, b, f\)/)
      assert.match(out, /return reduceRightLazyMaybe<string, A, B>\(/)
      assert.doesNotMatch(out, /function \w+Maybe|import type \{ Maybe \}|MaybeInstances/)
      assert.match(
        out,
        /again: \(self\.again === null \? null : mapFoo<A, B>\(self\.again, f\)\)/,
        'same-file references stay local'
      )
    })

    test("calls that file's traverse with the applicative, for Traversable", () => {
      const out = deriveWith(
        '// @derive Traversable',
        '// @derive Traversable\nexport type Foo<A> = Maybe<string, A>[]'
      )
      assert.match(out, /import \{ traverseMaybe \} from "\.\/lib\/Maybe\.derived\.ts"/)
      assert.match(out, /traverseArray\(self, x1 => traverseMaybe\(F\)<string, A, B, R, O, E>\(x1, f\)\)/)
    })

    test('derives a helper for a class that file does not derive', () => {
      const out = deriveWith('// @derive Covariant', foo)
      assert.match(out, /import \{ mapMaybe \} from "\.\/lib\/Maybe\.derived\.ts"/)
      assert.match(out, /maybe: mapMaybe<string, A, B>\(self\.maybe, f\)/)
      assert.match(out, /\nfunction reduceMaybe</)
      assert.match(out, /b = reduceMaybe<string, A, B>\(self\.maybe, b, f\)/)
      assert.match(out, /import type \{ Maybe \} from "\.\/lib\/Maybe\.ts"/)
    })

    test('derives a helper when that file derives over another type parameter', () => {
      const out = deriveWith('// @derive Covariant, Foldable over E', foo)
      assert.doesNotMatch(out, /Maybe\.derived/)
      assert.match(out, /\nfunction mapMaybe<E, A, B>\(self: Maybe<E, A>, f: \(a: A\) => B\): Maybe<E, B>/)
      assert.match(out, /maybe: mapMaybe<string, A, B>\(self\.maybe, f\)/)
      const base = deriveWith('// @derive BaseFunctor', foo)
      assert.doesNotMatch(base, /Maybe\w*Instances/)
    })

    test('uses the name that "as" gave the functions, for each type parameter', () => {
      const out = deriveWith(
        '// @derive Covariant as Perhaps\n// @derive Covariant over E as Failing',
        '// @derive Covariant\nexport type Foo<A> = { value: Maybe<string, A>; why: Maybe<A, string> }'
      )
      assert.match(out, /import \{ mapFailing, mapPerhaps \} from "\.\/lib\/Maybe\.derived\.ts"/)
      assert.match(out, /value: mapPerhaps<string, A, B>\(self\.value, f\)/)
      // Those of the type, as that file declares them, and then what `f` gives: `mapFailing<E, A, B>`.
      assert.match(out, /why: mapFailing<A, string, B>\(self\.why, f\)/)
    })

    test('imports from where "out" and importExtension put that file\'s output', () => {
      const out = deriveWith('// @derive Covariant, Foldable', foo, {
        out: '{dir}/__generated__/{name}.derived.ts',
        importExtension: '.js'
      })
      assert.match(
        out,
        /import \{ mapMaybe, reduceMaybe, reduceRightLazyMaybe \} from "\.\.\/lib\/__generated__\/Maybe\.derived\.js"/
      )
    })

    test('gives way to @instance', () => {
      const out = deriveWith(
        '// @derive Covariant',
        '// @derive Covariant\n// @instance Covariant Maybe from "./mine.ts#MaybeCovariant"\nexport type Foo<A> = Maybe<string, A>[]'
      )
      assert.match(out, /x1 => MaybeCovariant\.map\(x1, f\)/)
      assert.doesNotMatch(out, /Maybe\.derived/)
    })

    test('derives a helper when the files of the run are not given', () => {
      const out = deriveWith('// @derive Covariant, Foldable', foo, undefined, true)
      assert.doesNotMatch(out, /Maybe\.derived/)
      assert.match(out, /function mapMaybe<E, A, B>/)
    })

    test('is used by the base functor too', () => {
      const out = deriveWith(
        '// @derive Covariant',
        "// @derive BaseFunctor\nexport type Foo = { type: 'Leaf' } | { type: 'Node'; next: Maybe<string, Foo> }"
      )
      assert.match(out, /next: mapMaybe<string, X, B>\(self\.next, f\)/)
    })
  })

  test('renames its own type parameters around yours', () => {
    const out = derive('// @derive Traversable\nexport type Foo<B, R, F> = { b: B; r: R; f: F }')!
    assert.match(out, /function traverseFoo<F1 extends TypeLambda>\(F: Applicative<F1>\)/)
    assert.match(out, /function go<B, R, F, B1, R1, O, E>/)
  })

  test('object types written over several lines without separators are given them', () => {
    const out = derive(`\
// @derive Covariant, BaseFunctor
export type Foo<A> = {
  pair: [{
    a: A
    b: string
  }, A]
  next: Foo<A>[]
}`)!
    assert.match(out, /satisfies \[\{ a: B; b: string \}, B\]/)
    assert.match(out, /export type FooF<A, X> = \{ pair: \[\{ a: A; b: string \}, A\]; next: X\[\] \}/)
  })

  test('a base functor replaces recursion nested inside other types', () => {
    const out = derive(`\
// @derive BaseFunctor
export type Expr = { type: 'Lit'; n: number } | { type: 'Sum'; xs: ReadonlyArray<Expr> }`)!
    assert.match(out, /export type ExprF<X> = .*xs: ReadonlyArray<X>/)
  })
})
