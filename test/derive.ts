import * as assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { Project } from 'ts-morph'

import { DeriveError } from '../src/derive/analyze.ts'
import type { Backend } from '../src/derive/backend/index.ts'
import {
  type Options,
  type Output,
  deriveFiles,
  deriveSourceFile,
  deriveSourceFiles,
  outputPath
} from '../src/derive/derive.ts'

/** The generated file and the warnings about it. */
function deriveOutput(source: string, options?: Options): Output | null {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
  return deriveSourceFile(project.createSourceFile('/Foo.ts', source), options)
}

function derive(source: string, options?: Options): string | null {
  return deriveOutput(source, options)?.contents ?? null
}

const these = (directives: string): string => `${directives}\nexport type These<A, B> = { a: A; b: B }`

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
    test('a type import and a helper function may share a name', () => {
      const out = derive('export type mapFoo = string\n// @derive Covariant\nexport type Foo<A> = { a: A; b: mapFoo }')!
      assert.match(out, /function mapFoo</)
    })

    test('a type import and an exported object may not share a name', () => {
      assert.throws(
        () =>
          derive(
            'export type FooInstances = string\n// @derive Covariant\nexport type Foo<A> = { a: A; b: [FooInstances, A] }'
          ),
        /clashes/
      )
    })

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

  describe('a field of a type that another file of the run derives for', () => {
    /** Derive for `/Foo.ts` in a run that also has `/lib/Maybe.ts`, which starts with the given directives. */
    function deriveWith(directives: string, foo: string, options?: Options, alone = false): string {
      const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
      const maybe = project.createSourceFile(
        '/lib/Maybe.ts',
        `${directives}\nexport type Maybe<E, A> = { type: 'Nothing'; why: E } | { type: 'Just'; value: A }`
      )
      const sourceFile = project.createSourceFile('/Foo.ts', `import type { Maybe } from './lib/Maybe.ts'\n${foo}`)
      return deriveSourceFile(sourceFile, alone ? options : { ...options, files: [maybe, sourceFile] })!.contents
    }
    const foo = '// @derive Covariant, Foldable\nexport type Foo<A> = { maybe: Maybe<string, A>; again: Foo<A> | null }'

    test('imports the instances that file exports, and derives no helper for the type', () => {
      const out = deriveWith('// @derive Covariant, Foldable, Traversable', foo)
      assert.match(out, /import \{ MaybeInstances \} from "\.\/lib\/Maybe\.derived\.ts"/)
      assert.match(out, /maybe: MaybeInstances\.Covariant\.map\(self\.maybe, f\)/)
      assert.match(out, /b = MaybeInstances\.Foldable\.reduce\(self\.maybe, b, f\)/)
      assert.doesNotMatch(out, /function \w+Maybe|import type \{ Maybe \}/)
      assert.match(
        out,
        /again: \(self\.again === null \? null : mapFoo\(self\.again, f\)\)/,
        'same-file references stay local'
      )
    })

    test('goes through traverse(F) for Traversable', () => {
      const out = deriveWith(
        '// @derive Traversable',
        '// @derive Traversable\nexport type Foo<A> = Maybe<string, A>[]'
      )
      assert.match(
        out,
        /ArrayTraversable\.traverse\(F\)\(self, x1 => MaybeInstances\.Traversable\.traverse\(F\)\(x1, f\)\)/
      )
    })

    test('derives a helper for a class that file does not derive', () => {
      const out = deriveWith('// @derive Covariant', foo)
      assert.match(out, /maybe: MaybeInstances\.Covariant\.map\(self\.maybe, f\)/)
      assert.match(out, /function reduceMaybe</)
      assert.match(out, /b = reduceMaybe\(self\.maybe, b, f\)/)
      assert.match(out, /import type \{ Maybe \} from "\.\/lib\/Maybe\.ts"/)
    })

    test('derives a helper when that file derives over another type parameter', () => {
      const out = deriveWith('// @derive Covariant, Foldable over E', foo)
      assert.doesNotMatch(out, /MaybeInstances/)
      assert.match(out, /maybe: mapMaybe\(self\.maybe, f\)/)
      const base = deriveWith('// @derive BaseFunctor', foo)
      assert.doesNotMatch(base, /Maybe\w*Instances/)
    })

    test('uses the name that "as" gave the instances, for each type parameter', () => {
      const out = deriveWith(
        '// @derive Covariant as Perhaps\n// @derive Covariant over E as Failing',
        '// @derive Covariant\nexport type Foo<A> = { value: Maybe<string, A>; why: Maybe<A, string> }'
      )
      assert.match(out, /import \{ FailingInstances, PerhapsInstances \} from "\.\/lib\/Maybe\.derived\.ts"/)
      assert.match(out, /value: PerhapsInstances\.Covariant\.map\(self\.value, f\)/)
      assert.match(out, /why: FailingInstances\.Covariant\.map\(self\.why, f\)/)
    })

    test('follows defaultHole, like the file that derives them', () => {
      const out = deriveWith('// @derive Covariant', foo, { defaultHole: 'first' })
      assert.doesNotMatch(out, /MaybeInstances/)
      const first = deriveWith(
        '// @derive Covariant',
        '// @derive Covariant\nexport type Foo<A> = Maybe<A, string>[]',
        {
          defaultHole: 'first'
        }
      )
      assert.match(first, /x1 => MaybeInstances\.Covariant\.map\(x1, f\)/)
    })

    test('imports from where "out" and importExtension put that file\'s output', () => {
      const out = deriveWith('// @derive Covariant, Foldable', foo, {
        out: '{dir}/__generated__/{name}.derived.ts',
        importExtension: '.js'
      })
      assert.match(out, /import \{ MaybeInstances \} from "\.\.\/lib\/__generated__\/Maybe\.derived\.js"/)
    })

    test('gives way to @instance', () => {
      const out = deriveWith(
        '// @derive Covariant',
        '// @derive Covariant\n// @instance Covariant Maybe from "./mine.ts#MaybeCovariant"\nexport type Foo<A> = Maybe<string, A>[]'
      )
      assert.match(out, /x1 => MaybeCovariant\.map\(x1, f\)/)
      assert.doesNotMatch(out, /MaybeInstances/)
    })

    test('derives a helper when the files of the run are not given', () => {
      const out = deriveWith('// @derive Covariant, Foldable', foo, undefined, true)
      assert.doesNotMatch(out, /MaybeInstances/)
      assert.match(out, /function mapMaybe<E, A, B>/)
    })

    test('is used by the base functor too', () => {
      const out = deriveWith(
        '// @derive Covariant',
        "// @derive BaseFunctor\nexport type Foo = { type: 'Leaf' } | { type: 'Node'; next: Maybe<string, Foo> }"
      )
      assert.match(out, /next: MaybeInstances\.Covariant\.map\(self\.next, f\)/)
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

  describe('unions without a tag', () => {
    test('are told apart by typeof and by being an array, with one object type as what is left', () => {
      const out = derive('// @derive Covariant, Foldable\nexport type Foo<A> = string | A[] | { value: A }')!
      assert.match(out, /import \{ ArrayCovariant, ArrayFoldable, isArray \} from/)
      assert.match(
        out,
        /return \(typeof self === "string" \? self : isArray\(self\) \? ArrayCovariant\.map\(self, f\) : \{ \.\.\.self, value: f\(self\.value\) \}\)/
      )
      assert.match(
        out,
        /if \(typeof self !== "string"\) \{\n {4}if \(isArray\(self\)\) \{\n[^}]*\} else \{\n {6}b = f\(b, self\.value\)/
      )
    })

    test('need no test for members that stay as they are, when what is left does too', () => {
      const out = derive("// @derive Covariant\nexport type Foo<A> = 'none' | 1 | true | { fixed: string } | A[]")!
      assert.match(out, /return \(isArray\(self\) \? ArrayCovariant\.map\(self, f\) : self\)/)
    })

    test('several objects among the members are told apart by their tag', () => {
      const out = derive(
        "// @derive Covariant\nexport type Foo<A> = string | { type: 'a'; a: A } | { type: 'b' } | null"
      )!
      assert.match(
        out,
        /return \(self === null \? null : \(typeof self === "string" \? self : \(self\.type === "a" \? \{ \.\.\.self, a: f\(self\.a\) \} : self\)\)\)/
      )
    })

    test('look through type aliases', () => {
      const out = derive(`\
export type Scalar = string | number | null
export type Box<T> = { value: T }
// @derive Covariant
export type Foo<A> = Scalar | Box<A> | ReadonlyArray<A>`)!
      assert.match(
        out,
        /\(\(typeof self === "string" \|\| typeof self === "number" \|\| self === null\) \? self : isArray\(self\) \? ReadonlyArrayCovariant\.map\(self, f\) : mapBox\(self, f\)\)/
      )
    })

    test('a tag is still the first choice', () => {
      const out = derive("// @derive Covariant\nexport type Foo<A> = { type: 'a'; a: A } | { type: 'b'; b: A[] }")!
      assert.match(out, /switch \(self\.type\)/)
      assert.doesNotMatch(out, /typeof|isArray/)
    })
  })

  describe('functions without parameters', () => {
    test('are called by reduce, and by traverse, which hands back a function returning the result', () => {
      const out = derive('// @derive Foldable, Traversable\nexport type Foo<A> = { run: () => A[] }')!
      assert.match(out, /\{\n {4}const r1 = self\.run\(\)\n {4}b = ArrayFoldable\.reduce\(r1, b, f\)\n {2}\}/)
      assert.match(
        out,
        /\(r1 => F\.map\(ArrayTraversable\.traverse\(F\)\(r1, f\), \(v2\): \(\(\) => B\[\]\) => \(\) => v2\)\)\(self\.run\(\)\)/
      )
    })

    test('give a base functor its Foldable and Traversable', () => {
      const out = derive('// @derive BaseFunctor\nexport type Stream = { head: number; tail: () => Stream }')!
      assert.match(out, /export const StreamFInstances = \{\n {2}Covariant: .*,\n {2}Foldable: .*,\n {2}Traversable: /)
      const reader = derive('// @derive BaseFunctor\nexport type Ask = { next: (answer: string) => Ask }')!
      assert.match(reader, /export const AskFInstances = \{\n {2}Covariant: .*\n\}/)
    })
  })

  test('a rest element in a tuple goes through the array instances, wherever it is', () => {
    const out = derive('// @derive Covariant, Foldable\nexport type Foo<A> = [first: A, ...middle: A[], last: string]')!
    assert.match(
      out,
      /return \(\[f\(self\[0\]\), \.\.\.ArrayCovariant\.map\(\(self\.slice\(1, -1\) as A\[\]\), f\), \(self\[self\.length - 1\] as string\)\] satisfies \[first: B, \.\.\.middle: B\[\], last: string\]\)/
    )
    assert.match(
      out,
      /b = f\(b, self\[0\]\)\n {2}b = ArrayFoldable\.reduce\(\(self\.slice\(1, -1\) as A\[\]\), b, f\)\n {2}return b/
    )
    assert.match(
      derive('// @derive Covariant\nexport type Foo<A> = readonly [string, ...A[]]')!,
      /\[self\[0\], \.\.\.ArrayCovariant\.map\(\(self\.slice\(1\) as A\[\]\), f\)\] satisfies readonly \[string, \.\.\.B\[\]\]/
    )
  })

  describe('intersections', () => {
    test('of object types are one object with the fields of them all', () => {
      const out = derive(`\
export interface Meta { id: number }
// @derive Covariant, Foldable
export type Foo<A> = Meta & { value: A } & { more: A[] }`)!
      assert.match(out, /return \{ \.\.\.self, value: f\(self\.value\), more: ArrayCovariant\.map\(self\.more, f\) \}/)
      assert.match(out, /b = f\(b, self\.value\)\n {2}b = ArrayFoldable\.reduce\(self\.more, b, f\)/)
    })

    test('may have one member that is another generic type, which is rebuilt first', () => {
      const out = derive(`\
export type Named<T> = { name: T }
// @derive Covariant, Traversable
export type Foo<A> = { value: A } & Named<A>`)!
      assert.match(
        out,
        /return \{ \.\.\.\(self as Omit<typeof self, keyof Named<A>>\), \.\.\.mapNamed\(self, f\), value: f\(self\.value\) \}/
      )
      assert.match(
        out,
        /\(\[v1, v2\]\): Foo<B> => \(\{ \.\.\.\(self as Omit<typeof self, keyof Named<A>>\), \.\.\.v2, value: v1 \}\)/
      )
    })

    test('can be the members of a tagged union', () => {
      const out = derive(
        "// @derive Covariant\nexport type Foo<A> = ({ id: number } & { type: 'a'; a: A }) | ({ id: number } & { type: 'b' })"
      )!
      assert.match(out, /switch \(self\.type\) \{\n {4}case "a":\n {6}return \{ \.\.\.self, a: f\(self\.a\) \}/)
    })
  })

  describe('lax', () => {
    const lax = (source: string): string => derive(source, { lax: true })!

    test('accepts a hole that may be null, undefined or absent', () => {
      const out = lax('// @derive Covariant\nexport type Foo<A> = { a?: A; b: A | null }')
      assert.match(
        out,
        /\.\.\.\(self\.a === undefined \? \{\} : \{ a: f\(self\.a\) \}\), b: \(self\.b === null \? null : f\(self\.b\)\)/
      )
    })

    test('is not needed where something else is nullable', () => {
      const out = derive(
        '// @derive Covariant\nexport type Foo<A> = { a?: A[]; b: Foo<A> | null; c: { d: A } | undefined }'
      )!
      assert.match(out, /b: \(self\.b === null \? null : mapFoo\(self\.b, f\)\)/)
    })

    test('accepts the hole next to primitives and arrays, as what is left when it is none of them', () => {
      const out = lax('// @derive Covariant, Foldable, Traversable\nexport type Foo<A> = A | string')
      assert.match(out, /return \(typeof self === "string" \? \(self as B \| string\) : f\(self\)\)/)
      assert.match(out, /if \(typeof self !== "string"\) \{\n {4}b = f\(b, self\)\n {2}\}/)
      assert.match(
        out,
        /return \(typeof self === "string" \? F\.of<Foo<B>, R, O, E>\(\(self as Foo<B>\)\) : F\.map\(f\(self\), \(v1\): Foo<B> => v1\)\)/
      )
    })

    test('tests for every other member first, mapping those that mention the hole', () => {
      const out = lax("// @derive Covariant\nexport type Foo<A> = { a: A | A[] | 'none' | number | null }")
      assert.match(
        out,
        /a: \(self\.a === null \? null : \(\(typeof self\.a === "string" \|\| typeof self\.a === "number"\) \? \(self\.a as B \| B\[\] \| 'none' \| number \| null\) : isArray\(self\.a\) \? ArrayCovariant\.map\(self\.a, f\) : f\(self\.a\)\)\)/
      )
    })

    test('applies to the recursive position of a base functor', () => {
      const out = lax('// @derive BaseFunctor\nexport type Foo = { next: Foo | null; other: Foo | string }')
      assert.match(out, /export type FooF<X> = \{ next: X \| null; other: X \| string \}/)
      assert.match(out, /next: \(self\.next === null \? null : f\(self\.next\)\)/)
      assert.match(
        out,
        /other: \(typeof self\.other === "string" \? \(self\.other as B \| string\) : f\(self\.other\)\)/
      )
    })

    const rejected: Array<[name: string, type: string, message: RegExp]> = [
      [
        'the hole next to an object type',
        'A | { x: number }',
        /A can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "\{ x: number \}"/
      ],
      ['the hole next to members that clash', 'A | string[] | A[]', /more than one of them can be an array/],
      ['another type parameter', 'A | B | string', /"B" is not an object type, a primitive or an array/]
    ]
    for (const [name, type, message] of rejected) {
      test(`still rejects ${name}, as it is rejected without lax`, () => {
        const source = `// @derive Covariant over A\nexport type Foo<A, B> = { a: ${type}; b: B }`
        assert.throws(() => derive(source, { lax: true }), message)
        assert.throws(() => derive(source), message)
      })
    }
  })

  describe('a base functor of mutually recursive types', () => {
    const out = derive(`\
// @derive BaseFunctor, Recursive
export type Foo<A> = { type: 'Leaf'; leaf: Leaf<A> } | { type: 'Bars'; bars: ReadonlyArray<Bar<A>> }
// @discriminator id
export interface Bar<A> { id: 1; kind: 'x'; foo: Foo<A>; again: Baz<A> | null; }
export type Baz<A> = { id: 2; kind: 'y'; bar: Bar<A> }
export type Leaf<A> = { a: A }`)!

    test('copies every type that leads back to it, with the recursion replaced in each', () => {
      assert.match(
        out,
        /export type FooF<A, X> = \{ type: 'Leaf'; leaf: Leaf<A> \} \| \{ type: 'Bars'; bars: ReadonlyArray<FooF_Bar<A, X>> \}/
      )
      assert.match(out, /export type FooF_Bar<A, X> = \{ id: 1; kind: 'x'; foo: X; again: FooF_Baz<A, X> \| null \}/)
      assert.match(out, /export type FooF_Baz<A, X> = \{ id: 2; kind: 'y'; bar: FooF_Bar<A, X> \}/)
    })

    test('leaves other types alone, and imports only those', () => {
      assert.match(out, /import type \{ Foo, Leaf \} from "\.\/Foo\.ts"/)
      assert.doesNotMatch(out, /FooF_Leaf/)
    })

    test('derives private helpers for the copies, and exports instances only for the base functor', () => {
      assert.match(out, /bars: ReadonlyArrayCovariant\.map\(self\.bars, x1 => mapFooF_Bar\(x1, f\)\)/)
      assert.match(out, /function mapFooF_Baz<A, X, B>\(self: FooF_Baz<A, X>, f: \(a: X\) => B\): FooF_Baz<A, B>/)
      assert.deepStrictEqual(out.match(/export const \w+/g), [
        'export const FooFInstances',
        'export const FooInstances'
      ])
    })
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
      [
        'a union with two arrays',
        'export type Foo<A> = A[] | readonly [string, string]',
        /more than one of them can be an array/
      ],
      [
        'a union of a primitive and objects without a tag',
        'export type Foo<A> = string | { a: A } | { b: A }',
        /share no literal-typed property/
      ],
      ['a constrained type parameter', 'export type Foo<A extends string> = { a: A }', /constrained type parameters/],
      ['an optional tuple element', 'export type Foo<A> = { as: [string, a?: A[]] }', /Optional tuple elements/],
      [
        'an intersection whose members share a property that mentions the hole',
        'export type Foo<A> = { value: A } & { value: string }',
        /Property "value" is in more than one member of this intersection, and A occurs in it/
      ],
      [
        'a union inside an intersection',
        "export type Foo<A> = { id: number } & ({ type: 'a'; a: A } | { type: 'b' })",
        /Unsupported member of an intersection: "\(\{ type: 'a'; a: A \} \| \{ type: 'b' \}\)"/
      ],
      [
        'an intersection of two references that mention the hole',
        'export type Foo<A> = P<A> & Q<A>\nexport type P<T> = { p: T }\nexport type Q<T> = { q: T }',
        /More than one member of this intersection is a reference to a type that mentions A/
      ],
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

    for (const cls of ['Foldable', 'Traversable']) {
      test(`${cls} through the result of a function that takes parameters`, () => {
        assert.throws(
          () => derive(`// @derive ${cls}\nexport type Foo<A> = { run: (n: number) => A }`),
          new RegExp(`A occurs in the result of a function that takes parameters; ${cls} cannot be derived`)
        )
      })
    }

    const unlawful = (what: string): RegExp =>
      new RegExp(
        `is not a lawful functor position: when A is itself ${what}, or f returns ${what}, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function\\. Wrap A in an object \\(for example Option\\), or run with --lax to accept this\\n {4}at /Foo\\.ts:2$`
      )
    const fields: Array<[field: string, what: string]> = [
      ['a: A | null', 'null'],
      ['a: A | undefined', 'undefined'],
      ['a?: A', 'undefined'],
      ['a: (A | null)[]', 'null'],
      ['a?: A | null', 'null'],
      ['a: A | null | undefined', 'null or undefined'],
      ['a: A | string', 'a string'],
      ['a: A | number | null', 'a number'],
      ['a: A | string[]', 'an array'],
      ["a: A | A[] | 'none' | boolean", 'an array or a string or a boolean']
    ]
    for (const [field, what] of fields) {
      test(`a hole that cannot be told from the rest of its union, without lax: ${field}`, () => {
        assert.throws(() => derive(`// @derive Covariant\nexport type Foo<A> = { ${field} }`), unlawful(what))
      })
    }

    test('the recursive position of a base functor that may be null or a string, without lax', () => {
      assert.throws(
        () => derive('// @derive BaseFunctor\nexport type Foo = { next: Foo | null }'),
        /"X \| null" is not a lawful functor position: when X is itself null[\s\S]*at \/Foo\.ts:2/
      )
      assert.throws(
        () => derive('// @derive BaseFunctor\nexport type Foo = { next: Foo | string }'),
        /"X \| string" is not a lawful functor position: when X is itself a string[\s\S]*at \/Foo\.ts:2/
      )
    })

    test('a base functor through a type with different type parameters', () => {
      assert.throws(
        () =>
          derive(
            '// @derive BaseFunctor\nexport type Foo<A> = { bar: Bar | null }\nexport type Bar = { foo: Foo<string> }'
          ),
        /Foo recurs through Bar, which has different type parameters \(<> rather than <A>\)[\s\S]*at \/Foo\.ts:3/
      )
      assert.throws(
        () =>
          derive(
            '// @derive BaseFunctor\nexport type Foo<A> = { bar: Bar<A[]> | null }\nexport type Bar<A> = { foo: Foo<A> }'
          ),
        /Foo refers to Bar at different type arguments \(Bar<A\[\]>\)/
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

describe('recursion', () => {
  const list =
    "// @derive Covariant, Foldable, Traversable\nexport type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }"
  const tree =
    '// @derive Covariant, Foldable, Traversable\nexport type Tree<A> = { value: A; tags: A[]; children: Tree<A>[] }'
  const recursion = 'trampoline'
  /** The chunks of a generated file that the modes must agree on: what it exports, but for step functions. */
  const exported = (out: string): Array<string> =>
    out.split('\n\n').filter(chunk => chunk.startsWith('export ') && !chunk.startsWith('export function '))

  test('is recursive unless it is given', () => {
    assert.strictEqual(derive(list), derive(list, { recursion: 'recursive' }))
    assert.match(derive(list)!, /tail: mapList\(self\.tail, f\)/)
  })

  test('an unknown mode is an error that names the modes there are', () => {
    assert.throws(
      () => derive(list, { recursion: 'stack' as 'trampoline' }),
      /Unknown recursion mode "stack"; expected one of recursive, trampoline/
    )
  })

  test('trampoline: a step function before each function, and the runtime that runs it', () => {
    const out = derive(list, { recursion })!
    assert.match(out, /import \{ type Bounce, done, run \} from "@markandrus\/effect-derive\/runtime\/Trampoline"/)
    assert.match(out, /return run\(mapList_K\(self, f, done<List<B>>\)\)/)
    assert.match(out, /return \(\) => mapList_K\(self\.tail, f, \(v\d+: List<B>\) => \(\) => k\(/)
    // A recursive call that is the last thing done is passed the continuation as it is.
    assert.match(out, /return \(\) => reduceList_K\(self\.tail, b, f, k\)/)
    assert.doesNotMatch(out, /mapList\(self\.tail|\bany\b|\bunknown\b/)
    assert.doesNotMatch(out, /export function/, 'no step function is exported unless another file needs it')
  })

  test("a type parameter named like the trampoline's own is not captured", () => {
    const out = derive('// @derive Covariant\nexport type Foo<T, A> = { t: T; a: A; next: Foo<T, A> | null }', {
      recursion
    })!
    assert.match(
      out,
      /function mapFoo_K<T, A, B, T1>\(self: Foo<T, A>, f: \(a: A\) => B, k: \(r: Foo<T, B>\) => Bounce<T1>\)/
    )
  })

  test('the instances exported are the same in both modes', () => {
    for (const source of [list, tree]) {
      const recursive = exported(derive(source)!)
      assert.ok(recursive.length > 1)
      assert.deepStrictEqual(exported(derive(source, { recursion })!), recursive)
    }
  })

  test('a type that does not recur is generated as in recursive mode', () => {
    const source = `\
// @derive Covariant, Foldable, Traversable
export type Foo<A> = { a: A; pair: [A, A]; list: A[]; bar: Bar<A> | null; lazy: () => A }
export type Bar<A> = { type: 'one'; a: A } | { type: 'many'; as: ReadonlyArray<A> }`
    assert.strictEqual(derive(source, { recursion }), derive(source))
  })

  test('an array of the type itself is looped over in place, and an array of holes is left to its instance', () => {
    const out = derive(tree, { recursion })!
    assert.match(out, /const v\d+ = ArrayCovariant\.map\(self\.tags, f\)/)
    assert.match(out, /b = ArrayFoldable\.reduce\(self\.tags, b, f\)/)
    assert.match(out, /ArrayTraversable\.traverse\(F\)\(self\.tags, f\)/)
    assert.doesNotMatch(out, /\(self\.children,/)
    assert.match(out, /const xs\d+ = self\.children\n/)
    assert.match(out, /import \{[^}]*type Snoc[^}]*\} from "@markandrus\/effect-derive\/instances\/Array"/)
  })

  test("types that recur through each other call each other's step functions", () => {
    const out = derive(
      "// @derive Covariant\nexport type Even<A> = { type: 'Zero' } | { type: 'Succ'; head: A; tail: Odd<A> }\nexport type Odd<A> = { head: A; tail: Even<A> }",
      { recursion }
    )!
    assert.match(out, /mapOdd_K\(self\.tail, f, /)
    assert.match(out, /mapEven_K\(self\.tail, f, /)
  })

  test('a type that is only referred to is called through its own function, which is a run of its own', () => {
    const out = derive(`${list}\n// @derive Covariant\nexport type Zipper<A> = { before: List<A>; after: List<A> }`, {
      recursion
    })!
    assert.match(out, /\{ \.\.\.self, before: mapList\(self\.before, f\), after: mapList\(self\.after, f\) \}/)
    assert.doesNotMatch(out, /mapZipper_K/)
  })

  test('recursion at another type argument is in steps, with the function for the argument handed along', () => {
    const out = derive(
      "// @derive Covariant\nexport type Perfect<A> = { type: 'Leaf'; a: A } | { type: 'Succ'; next: Perfect<[A, A]> }",
      { recursion }
    )!
    assert.match(out, /mapPerfect_K\(self\.next, x\d+ => \(\[f\(x\d+\[0\]\), f/)
  })

  describe('recursion through another type constructor', () => {
    /** Derive for a source that imports Effect's Option, which the in-memory project has a stand-in for. */
    function deriveWithOption(source: string, options?: Options): string {
      const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
      project.createSourceFile(
        '/node_modules/effect/Option.d.ts',
        "export type Option<A> = { _tag: 'None' } | { _tag: 'Some'; value: A }"
      )
      const file = project.createSourceFile(
        '/Foo.ts',
        `import type { Option } from './node_modules/effect/Option'\n${source}`
      )
      return deriveSourceFile(file, options)!.contents
    }

    test('Option and Record: the continuation-passing functions of the runtime, handed one that goes on in steps', () => {
      const out = deriveWithOption(
        `// @derive Covariant, Foldable, Traversable
export type Foo<A> = { a: A; next: Option<Foo<A>>; named: Record<string, Foo<A>>; index: { [key: string]: Foo<A> } }`,
        { recursion }
      )
      assert.match(
        out,
        /return \(\) => OptionKK\.map\(self\.next, <T1>\(x\d+: Foo<A>, k\d+: \(r: Foo<B>\) => Bounce<T1>\): Bounce<T1> => \(\) => mapFoo_K\(x\d+, f, k\d+\), \(v\d+: Option<Foo<B>>\) => \(\) => /
      )
      assert.match(out, /=> \(\) => RecordKK\.map\(self\.named, <T\d>\(x\d+: Foo<A>, /)
      assert.match(out, /=> \(\) => RecordKK\.map\(self\.index, <T\d>\(x\d+: Foo<A>, /)
      assert.match(out, /OptionKK\.reduce\(self\.next, b, <T1>\(b\d+: B, x\d+: Foo<A>, k\d+: \(r: B\) => Bounce<T1>\)/)
      assert.match(
        out,
        /OptionKK\.traverse\(F, self\.next, <T1>\(x\d+: Foo<A>, k\d+: \(r: Kind<F, R, O, E, Foo<B>>\) =>/
      )
      assert.match(
        out,
        /RecordKK\.reduce\(self\.index, b, .*, k\)\n/,
        'the last call is given the continuation as it is'
      )
      assert.doesNotMatch(out, /Option(Covariant|Foldable|Traversable)|Record(Covariant|Foldable|Traversable)/)
      assert.doesNotMatch(out, /mapFoo\(x|reduceFoo\(x|go\(x/)
    })

    test('Option and Record of the type parameter alone are left to their instances', () => {
      const out = deriveWithOption(
        `// @derive Covariant
export type Foo<A> = { a: Option<A>; named: Record<string, A>; next: Foo<A> | null }`,
        { recursion }
      )
      assert.match(out, /const v\d+ = OptionCovariant\.map\(self\.a, f\)/)
      assert.match(out, /const v\d+ = RecordCovariant<string>\(\)\.map\(self\.named, f\)/)
      assert.doesNotMatch(out, /KK/)
    })

    const rose =
      '// @derive Covariant, Foldable, Traversable\nexport type Rose<A> = { value: A; kids: Wrapper<Rose<A>> }\nexport type Wrapper<X> = { items: X[] }'

    test('a generic type of the file: its function takes a continuation-passing f, and gets one that goes on in steps', () => {
      const out = derive(rose, { recursion })!
      assert.match(
        out,
        /function mapWrapper_KK<X, B, T>\(self: Wrapper<X>, f: <T1>\(a: X, k: \(r: B\) => Bounce<T1>\) => Bounce<T1>, k: \(r: Wrapper<B>\) => Bounce<T>\): Bounce<T> \{/
      )
      assert.match(
        out,
        /return f\(x\d+, \(v\d+: B\) => \(\) => \{\n\s+out\d+\.push\(v\d+\)\n\s+return loop\d+\(i\d+ \+ 1\)/
      )
      assert.match(
        out,
        /return \(\) => mapWrapper_KK\(self\.kids, <T1>\(x\d+: Rose<A>, k\d+: \(r: Rose<B>\) => Bounce<T1>\): Bounce<T1> => \(\) => mapRose_K\(x\d+, f, k\d+\), \(v\d+: Wrapper<Rose<B>>\) => \(\) => k\(/
      )
      assert.match(
        out,
        /function reduceWrapper_KK<X, B, T>\(self: Wrapper<X>, b: B, f: <T1>\(b: B, a: X, k: \(r: B\) => Bounce<T1>\) => Bounce<T1>, /
      )
      assert.match(out, /return f\(b, x\d+, \(b\d+: B\) => \(\) => \{\n\s+b = b\d+\n/)
      assert.match(
        out,
        /function traverseWrapper_KK<F extends TypeLambda, X, B, R, O, E, T>\(F: Applicative<F>, self: Wrapper<X>, f: <T1>\(a: X, k: \(r: Kind<F, R, O, E, B>\) => Bounce<T1>\) => Bounce<T1>, /
      )
      // Nothing calls the functions of recursive mode: neither Rose's own nor a plain one for Wrapper.
      assert.doesNotMatch(out, /function mapWrapper<|mapRose\(x|mapWrapper\(/)
    })

    test('the same type gets no such function in recursive mode', () => {
      const out = derive(rose)!
      assert.match(out, /kids: mapWrapper\(self\.kids, x1 => mapRose\(x1, f\)\)/)
      assert.doesNotMatch(out, /_K|Bounce/)
    })

    test('the type itself, applied to itself', () => {
      const out = derive('// @derive Covariant\nexport type Foo<A> = { a: A; kids: Foo<Foo<A>> | null }', {
        recursion
      })!
      assert.match(
        out,
        /function mapFoo_KK<A, B, T>\(self: Foo<A>, f: <T1>\(a: A, k: \(r: B\) => Bounce<T1>\) => Bounce<T1>,/
      )
      // In mapFoo_KK every hole is a place to stop, and the function for the inner Foo passes f on as it is.
      assert.match(out, /return f\(self\.a, \(v\d+: B\) => \(\) => \{/)
      assert.match(out, /=> \(\) => mapFoo_KK\(x\d+, f, k\d+\), \(v\d+: Foo<Foo<B>>\) => \(\) => k\d+\(v\d+\)\)/)
      assert.match(out, /=> \(\) => mapFoo_K\(x\d+, f, k\d+\), \(v\d+: Foo<Foo<B>>\) => \(\) => k\d+\(v\d+\)\)/)
    })
  })

  describe('functions', () => {
    test('map leaves a function uncalled; the one that replaces it starts a run of its own when it is called', () => {
      const out = derive(
        '// @derive Covariant\nexport type Foo<A> = { a: A; get: (n: number) => Foo<A> | null; next: () => Foo<A> }',
        { recursion }
      )!
      assert.match(
        out,
        /const t\d+ = \(\): Bounce<Foo<B>> => \{\n\s+const r\d+ = x\d+\(\)\n\s+return \(\) => mapFoo_K\(r\d+, f, done\)\n/
      )
      assert.match(out, /next: \(\) => run\(t\d+\(\)\)/)
      assert.match(
        out,
        /const t\d+ = \(\.\.\.args: Parameters<\(n: number\) => Foo<A> \| null>\): Bounce<Foo<B> \| null> => \{/
      )
      assert.match(out, /\(\.\.\.args: Parameters<\(n: number\) => Foo<A> \| null>\) => run\(t\d+\(\.\.\.args\)\)/)
      assert.doesNotMatch(out, /mapFoo\(r/)
    })

    test('reduce and traverse call a function without parameters inside the run', () => {
      const out = derive('// @derive Foldable, Traversable\nexport type Foo<A> = { a: A; next: () => Foo<A> | null }', {
        recursion
      })!
      assert.match(out, /const (r\d+) = self\.next\(\)\n(.*\n)*? {2}return \(\) => reduceFoo_K\(\1, b, f, k\)/)
      assert.match(out, /const (r\d+) = self\.next\(\)\n(.*\n)*? {2}return \(\) => traverseFoo_K\(F, \1, f, /)
    })
  })

  describe('an @instance, which the generator cannot see into', () => {
    const bag = (cls: string): string => `// @instance ${cls} Bag from "./mine.ts#Bag${cls}"\n`
    const decl = 'export declare class Bag<A> { a: A }\n'

    test('is called as it is when what it is applied to does not lead back', () => {
      const out = derive(
        `${bag('Covariant')}// @derive Covariant\nexport type Foo<A> = { a: Bag<A>; other: Bag<Bar<A>>; next: Foo<A> | null }\nexport type Bar<A> = { a: A }\n${decl}`,
        { recursion }
      )!
      assert.match(out, /const v\d+ = BagCovariant\.map\(self\.a, f\)/)
      assert.match(out, /const v\d+ = BagCovariant\.map\(self\.other, x\d+ => mapBar\(x\d+, f\)\)/)
      assert.match(out, /return \(\) => mapFoo_K\(x\d+, f, \(v\d+: Foo<B>\) => \(\) => k\d+\(v\d+\)\)/)
    })

    const rest =
      'The generator cannot see into that instance, so this recursion stays on the call stack: a structure that is deep through Bag can overflow it, as with --recursion recursive\\. '
    const cases: Record<string, [source: string, warnings: Array<RegExp>, generated: RegExp]> = {
      'applied to the type itself': [
        `${bag('Covariant')}// @derive Covariant\nexport type Foo<A> = { a: A; next: Bag<Foo<A>> }\n${decl}`,
        [
          new RegExp(
            `^Foo\\.next: --recursion trampoline does not make Covariant stack-safe here\\. Bag<Foo<A>> goes through the Covariant instance of Bag, which an @instance directive supplies; it is applied to Foo<A>, which leads back to Foo, and the instance calls back into the derived code for it\\. ${rest}Everything else in Foo is stack-safe\\. To take it off the call stack, remove the @instance directive so that the generator handles Bag itself, if Bag can be derived\\.\n {4}at /Foo\\.ts:3$`
          )
        ],
        // The function that Bag is handed starts a run of its own for each Foo, and the result goes to k as usual.
        /const (t\d+) = \((x\d+): Foo<A>\): Bounce<Foo<B>> => \{\n {4}return \(\) => mapFoo_K\(\2, f, done\)\n {2}\}\n {2}return k\(\{ \.\.\.self, a: v\d+, next: BagCovariant\.map\(self\.next, \2 => run\(\1\(\2\)\)\) \}\)/
      ],
      'applied to a type that leads back': [
        `${bag('Foldable')}// @derive Foldable\nexport type Foo<A> = { a: A; deep: { more: Bag<Bar<A>[]> } }\nexport type Bar<A> = { foo: Foo<A> | null }\n${decl}`,
        [
          /^Foo\.deep\.more: --recursion trampoline does not make Foldable stack-safe here\. Bag<Bar<A>\[\]> goes through the Foldable instance of Bag, which an @instance directive supplies; it is applied to Bar<A>\[\], which leads back to Foo,/
        ],
        // What Bag is applied to is walked in steps inside that run.
        /return \(\) => reduceBar_K\(x\d+, b\d+, f, [^\n]*\n(.*\n)*? {2}b = BagFoldable\.reduce\(self\.deep\.more, b, \((b\d+), (x\d+)\) => run\(t\d+\(\2, \3\)\)\)\n {2}return k\(b\)/
      ],
      'for arrays, in place of the built-in one': [
        `// @instance Traversable Array from "./mine.ts#Mine"\n// @derive Traversable\nexport type Foo<A> = { a: A; next: Foo<A>[] }`,
        [
          /^Foo\.next: --recursion trampoline does not make Traversable stack-safe here\. Foo<A>\[\] goes through the Traversable instance of Array, which an @instance directive supplies; it is applied to Foo<A>, which leads back to Foo/
        ],
        /return \(\) => traverseFoo_K\(F, x\d+, f, done\)\n {2}\}\n {2}return k\(F\.map\(F\.product\(p\d+, Mine\.traverse\(F\)\(self\.next, (x\d+) => run\(t\d+\(\1\)\)\)\), /
      ],
      'inside a generic type that is applied to the type itself': [
        `${bag('Covariant')}// @derive Covariant\nexport type Foo<A> = { a: A; kids: Wrap<Foo<A>> }\nexport type Wrap<X> = { deep: { bag: Bag<X> } }\n${decl}`,
        [
          /^Wrap\.deep\.bag: --recursion trampoline does not make Covariant stack-safe here\. Bag<X> goes through the Covariant instance of Bag, which an @instance directive supplies; mapWrap_KK is the map of Wrap for when Wrap is applied to a type that recurs, or is a base functor: its f is where the recursion goes on, and the instance calls it\. [^\n]*Everything else in Wrap is stack-safe\./
        ],
        // There f takes a continuation, and the function that Bag is handed runs it to its end.
        /bag: BagCovariant\.map\(self\.deep\.bag, (x\d+) => run\(f\(\1, done<B>\)\)\)/
      ],
      'in a base functor, where a recursion scheme goes through it': [
        `${bag('Covariant')}${bag('Foldable')}${bag('Traversable')}// @derive Recursive\nexport type Foo = { n: number; kids: Bag<Foo> }\n${decl}`,
        [
          /^FooF\.kids: --recursion trampoline does not make Covariant stack-safe here\. Bag<X> goes through the Covariant instance of Bag, which an @instance directive supplies; mapFooF_KK is the map of FooF for when FooF is applied to a type that recurs, or is a base functor: [^\n]*\n {4}at \/Foo\.ts:5$/,
          /^FooF\.kids: --recursion trampoline does not make Traversable stack-safe here\. [^\n]*; traverseFooF_KK is the traverse of FooF /
        ],
        /function traverseFooF_KK<[^\n]*\n {2}return k\(F\.map\(BagTraversable\.traverse\(F\)\(self\.kids, (x\d+) => run\(f\(\1, done<Kind<F, R, O, E, B>>\)\)\), /
      ]
    }
    for (const [name, [source, warnings, generated]] of Object.entries(cases)) {
      test(`${name}: called on the call stack with a warning, an error with strict, and no warning with recursive`, () => {
        const output = deriveOutput(source, { recursion })!
        assert.strictEqual(output.warnings.length, warnings.length)
        for (const [i, warning] of warnings.entries()) {
          assert.ok(output.warnings[i] instanceof DeriveError)
          assert.match(output.warnings[i].message, warning)
        }
        assert.match(output.contents, generated)

        assert.throws(
          () => derive(source, { recursion, strict: true }),
          (thrown: unknown) => {
            assert.ok(thrown instanceof DeriveError)
            assert.strictEqual(thrown.message, output.warnings[0].message)
            return true
          }
        )

        for (const strict of [false, true]) {
          const plain = deriveOutput(source, { strict })!
          assert.deepStrictEqual(plain.warnings, [])
          assert.match(plain.contents, /(Bag\w+|Mine)\.(map|reduce|traverse)\b/)
          assert.doesNotMatch(plain.contents, /\brun\(/)
        }
      })
    }

    test('one place is warned about once for each class, whichever functions go through it', () => {
      // Wrap is needed in both forms: applied to A, which is plain, and to Foo<A>, where its Bag is on the call stack.
      const output = deriveOutput(
        `${bag('Covariant')}${bag('Foldable')}// @derive Covariant, Foldable\nexport type Foo<A> = { a: Wrap<A>; kids: Wrap<Foo<A>>; more: Wrap<Foo<A>> }\nexport type Wrap<X> = { bag: Bag<X> }\n${decl}`,
        { recursion }
      )!
      assert.deepStrictEqual(
        output.warnings.map(warning => warning.message.slice(0, warning.message.indexOf(' stack-safe'))),
        [
          'Wrap.bag: --recursion trampoline does not make Covariant',
          'Wrap.bag: --recursion trampoline does not make Foldable'
        ]
      )
    })

    test('with strict, a type that needs no warning derives as without it', () => {
      const source = `${bag('Covariant')}// @derive Covariant\nexport type Foo<A> = { a: Bag<A>; next: Foo<A> | null }\n${decl}`
      assert.deepStrictEqual(deriveOutput(source, { recursion, strict: true }), deriveOutput(source, { recursion }))
      assert.deepStrictEqual(deriveOutput(source, { recursion })!.warnings, [])
    })

    test('a base functor without the classes of the directive is fine: only what is derived is made stack-safe', () => {
      const source = `${bag('Covariant')}${bag('Foldable')}${bag('Traversable')}// @derive BaseFunctor\nexport type Foo = { n: number; kids: Bag<Foo> }\n${decl}`
      assert.strictEqual(derive(source, { recursion }), derive(source))
    })
  })

  describe('recursion schemes', () => {
    const source = `${list}\n// @derive Recursive, Corecursive\nexport type Tree = { kids: Tree[]; lazy: (n: number) => Tree }`

    test('trampoline: Recursive and Corecursive carry the continuation-passing functions of the base functor', () => {
      const out = derive(source.replace('Foldable, Traversable', 'Foldable, Traversable, Recursive, Corecursive'), {
        recursion
      })!
      assert.match(
        out,
        /function mapListF_KK<A, X, B, T>\(self: ListF<A, X>, f: <T1>\(a: X, k: \(r: B\) => Bounce<T1>\) => Bounce<T1>, k: \(r: ListF<A, B>\) => Bounce<T>\): Bounce<T> \{/
      )
      assert.match(out, /return f\(self\.tail, \(v\d+: B\) => \(\) => k\(\{ \.\.\.self, tail: v\d+ \}\)\)/)
      assert.match(
        out,
        /Recursive: <A>\(\): Recursive<List<A>, ListFTypeLambda, never, never, A> => \(\{ F: ListFInstances\.Covariant, project: t => t, mapKK: mapListF_KK, traverseKK: traverseListF_KK \}\)/
      )
      assert.match(
        out,
        /Corecursive: <A>\(\): Corecursive<List<A>, ListFTypeLambda, never, never, A> => \(\{ F: ListFInstances\.Covariant, embed: t => t, mapKK: mapListF_KK \}\)/
      )
      // TreeF has a function for a field, so it is not Traversable, and there is no traverseKK to carry.
      assert.match(out, /Recursive: \{ F: TreeFInstances\.Covariant, project: t => t, mapKK: mapTreeF_KK \} satisfies/)
      assert.match(out, /\(\.\.\.args: Parameters<\(n: number\) => X>\) => run\(t\d+\(\.\.\.args\)\)/)
      // The functions the instances hold for the base functor do not recurse, and are those of recursive mode.
      assert.match(out, /function mapListF<A, X, B>\(self: ListF<A, X>, f: \(a: X\) => B\): ListF<A, B> \{\n {2}switch/)
    })

    test('recursive: they do not', () => {
      const out = derive(source.replace('Foldable, Traversable', 'Foldable, Traversable, Recursive, Corecursive'))!
      assert.doesNotMatch(out, /KK|Bounce/)
    })

    test('a base functor copies the types the recursion goes through, and so do its functions', () => {
      const out = derive(
        "// @derive Recursive\nexport type Even = { type: 'Zero' } | { type: 'Succ'; pred: Odd }\nexport type Odd = { pred: Even }",
        { recursion }
      )!
      assert.match(out, /function mapEvenF_Odd_KK<X, B, T>\(/)
      assert.match(out, /return \(\) => mapEvenF_Odd_KK\(self\.pred, f, /)
    })
  })

  describe('a type that another file of the run derives for', () => {
    /** The outputs of a run over `/List.ts`, which has `list`, and `/Foo.ts`. */
    function outputs(foo: string, options?: Options, listDirectives = ''): [list: Output, foo: Output] {
      const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
      const files = [
        project.createSourceFile('/List.ts', `import type { Foo } from './Foo.ts'\n${listDirectives}${list}`),
        project.createSourceFile('/Foo.ts', `import type { List } from './List.ts'\n${foo}`)
      ]
      const [first, second] = deriveSourceFiles(files, { ...options, files })
      // deriveSourceFile gives what the file gets in such a run.
      assert.deepStrictEqual(deriveSourceFile(files[1], { ...options, files }), second)
      assert.deepStrictEqual(deriveSourceFile(files[0], { ...options, files }), first)
      return [first!, second!]
    }
    function run(foo: string, options?: Options, listDirectives = ''): [list: string, foo: string] {
      const [first, second] = outputs(foo, options, listDirectives)
      return [first.contents, second.contents]
    }

    test('applied to the type itself: its continuation-passing functions are exported there and called here', () => {
      const tree = '// @derive Covariant, Foldable\nexport type Foo<A> = { a: A; kids: List<Foo<A>> }'
      const [inList, inFoo] = run(tree, { recursion })
      assert.match(inFoo, /import \{ mapList_KK, reduceList_KK \} from "\.\/List\.derived\.ts"/)
      assert.match(
        inFoo,
        /return \(\) => mapList_KK\(self\.kids, <T1>\(x\d+: Foo<A>, k\d+: \(r: Foo<B>\) => Bounce<T1>\): Bounce<T1> => \(\) => mapFoo_K\(x\d+, f, k\d+\), /
      )
      assert.match(inFoo, /return \(\) => reduceList_KK\(self\.kids, b, <T1>\(/)
      assert.doesNotMatch(inFoo, /ListInstances|function \w+List/)
      assert.match(inList, /\nexport function mapList_KK<A, B, T>\(self: List<A>, f: <T1>\(a: A, /)
      assert.match(inList, /\nexport function reduceList_KK<A, B, T>\(/)
      // Only what is asked for: Foo does not derive Traversable, and calls no step function of List's own.
      assert.doesNotMatch(inList, /traverseList_KK|export function \w+_K\b/)

      const [recursiveList, recursiveFoo] = run(tree)
      assert.match(recursiveFoo, /kids: ListInstances\.Covariant\.map\(self\.kids, x1 => mapFoo\(x1, f\)\)/)
      assert.doesNotMatch(recursiveList, /export function/)
      assert.deepStrictEqual(exported(inList), exported(recursiveList))
      assert.deepStrictEqual(exported(inFoo), exported(recursiveFoo))
    })

    test('applied to the type parameter, and not leading back: called through its instances, as in recursive mode', () => {
      const zipper =
        '// @derive Covariant\nexport type Foo<A> = { before: List<A>; after: List<A>; next: Foo<A> | null }'
      const [inList, inFoo] = run(zipper, { recursion })
      assert.match(inFoo, /const v\d+ = ListInstances\.Covariant\.map\(self\.before, f\)/)
      assert.match(inFoo, /return \(\) => mapFoo_K\(x\d+, f, \(v\d+: Foo<B>\) => \(\) => k\d+\(v\d+\)\)/)
      assert.doesNotMatch(inList, /export function/)
    })

    test("leading back to the type: the two files call each other's step functions", () => {
      const directives = '// @derive Covariant\nexport type Back<A> = { foo: Foo<A> | null; list: List<A> }\n'
      const foo =
        "// @derive Covariant\nexport type Foo<A> = { a: A; back: Back<A> }\nimport type { Back } from './List.ts'"
      const [inList, inFoo] = run(foo, { recursion }, directives)
      assert.match(inFoo, /import \{ mapBack_K \} from "\.\/List\.derived\.ts"/)
      assert.match(inFoo, /return \(\) => mapBack_K\(self\.back, f, /)
      assert.match(inFoo, /\nexport function mapFoo_K<A, B, T>\(/)
      assert.match(inList, /import \{ mapFoo_K \} from "\.\/Foo\.derived\.ts"/)
      assert.match(inList, /\nexport function mapBack_K<A, B, T>\(/)
      assert.match(inList, /return \(\) => mapFoo_K\(x\d+, f, /)
      // List does not lead to Foo, so Back calls it as a type of its own file is called.
      assert.match(inList, /list: mapList\(self\.list, f\)/)
    })

    test('in a base functor: the recursion scheme goes through the exported function', () => {
      const [inList, inFoo] = run('// @derive Recursive\nexport type Foo = { n: number; kids: List<Foo> }', {
        recursion
      })
      assert.match(inFoo, /kids: ListInstances\.Covariant\.map\(self\.kids, f\)/)
      assert.match(inFoo, /function mapFooF_KK<X, B, T>\([^\n]*\n {2}return \(\) => mapList_KK\(self\.kids, f, /)
      assert.match(inFoo, /traverseList_KK\(F, self\.kids, f, /)
      assert.match(inList, /\nexport function mapList_KK</)
      assert.match(inList, /\nexport function traverseList_KK</)
    })

    test('an @instance in its place is called on the call stack where the recursion goes through it, with a warning', () => {
      const foo =
        '// @instance Covariant List from "./mine.ts#Mine"\n// @derive Covariant\nexport type Foo<A> = { a: A; kids: List<Foo<A>> }'
      const [inList, inFoo] = outputs(foo, { recursion })
      assert.deepStrictEqual(inList.warnings, [])
      assert.strictEqual(inFoo.warnings.length, 1)
      assert.match(
        inFoo.warnings[0].message,
        /^Foo\.kids: --recursion trampoline does not make Covariant stack-safe here\. List<Foo<A>> goes through the Covariant instance of List, which an @instance directive supplies/
      )
      assert.match(inFoo.contents, /Mine\.map\(self\.kids, x\d+ => run\(t\d+\(x\d+\)\)\)/)
      assert.throws(
        () => outputs(foo, { recursion, strict: true }),
        /^DeriveError: Foo\.kids: --recursion trampoline does not make Covariant stack-safe here\./
      )
    })

    test('a file that is generated again because another asks more of it warns once', () => {
      // Foo needs List's continuation-passing functions, so both files are generated a second time.
      const [inList, inFoo] = outputs(
        '// @instance Covariant Bag from "./mine.ts#BagCovariant"\n// @derive Covariant\nexport type Foo<A> = { a: A; kids: List<Foo<A>>; bag: Bag<Foo<A>> }\nexport declare class Bag<A> { a: A }',
        { recursion }
      )
      assert.match(inList.contents, /\nexport function mapList_KK</)
      assert.deepStrictEqual(inList.warnings, [])
      assert.strictEqual(inFoo.warnings.length, 1)
      assert.match(inFoo.warnings[0].message, /^Foo\.bag: [^\n]*\n {4}at \/Foo\.ts:4$/)
    })
  })

  test("a backend of your own is called for every function, with the emitter's names", () => {
    const calls: Array<string> = []
    const backend: Backend = {
      emit: (cls, ctx) => {
        calls.push(`${cls} ${ctx.d.typeName} ${ctx.name}`)
        return `declare const ${ctx.name}: any // from my backend`
      }
    }
    const out = derive(list, { recursion: backend })!
    assert.deepStrictEqual(calls, [
      'Covariant List mapList',
      'Foldable List reduceList',
      'Traversable List traverseList'
    ])
    assert.match(out, /declare const mapList: any \/\/ from my backend\n\ndeclare const reduceList/)
    assert.match(out, /Covariant: makeCovariant<ListTypeLambda>\(mapList\)/)
  })

  test('a backend of your own can have variants of a function, and put them in Recursive and Corecursive', () => {
    const calls: Array<string> = []
    const backend: Backend = {
      emit: (cls, ctx) => {
        calls.push(`${ctx.name} "${ctx.variant}"`)
        if (ctx.variant === '' && ctx.d.typeName === 'List') ctx.ensure(cls, ctx.d, 'Loop')
        return `declare const ${ctx.name}: any`
      },
      schemeMembers: [{ member: 'mapLoop', on: ['Recursive'], cls: 'Covariant', variant: 'Loop' }]
    }
    const out = derive(
      `${list}\n// @derive Recursive, Corecursive\nexport type Nat = { type: 'Z' } | { type: 'S'; pred: Nat }`,
      {
        recursion: backend
      }
    )!
    assert.deepStrictEqual(calls.slice(0, 2), ['mapList ""', 'mapList_Loop "Loop"'])
    assert.match(out, /Recursive: \{ F: NatFInstances\.Covariant, project: t => t, mapLoop: mapNatF_Loop \} satisfies/)
    assert.match(out, /Corecursive: \{ F: NatFInstances\.Covariant, embed: t => t \} satisfies/)
  })
})

describe('the command line', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const cli = (...args: Array<string>) =>
    spawnSync(process.execPath, ['src/cli.ts', '--runtime', './src/*.ts', ...args], { cwd: root, encoding: 'utf8' })

  test('--recursion chooses the mode', () => {
    const out = ['--out', 'example/trampoline/{name}.derived.ts']
    const run = cli('--check', '--recursion', 'trampoline', ...out, 'example/EvenOdd.ts')
    assert.strictEqual(run.status, 0, run.stderr)
    // The same check for another mode finds that output stale.
    const other = cli('--check', '--recursion', 'recursive', ...out, 'example/EvenOdd.ts')
    assert.strictEqual(other.status, 1)
    assert.match(other.stderr, /stale example\/trampoline\/EvenOdd\.derived\.ts/)
  })

  test('--recursion with an unknown mode is an error', () => {
    const run = cli('--recursion', 'stack', 'example/List.ts')
    assert.strictEqual(run.status, 1)
    assert.match(run.stderr, /effect-derive: Unknown recursion mode "stack"; expected one of recursive, trampoline/)
  })

  test('a warning goes to stderr, once, and the files are written; with --strict it is an error', () => {
    const dir = fs.mkdtempSync(path.join(root, 'test', '.tmp-'))
    try {
      // Foo recurs through the List of the other file, which makes the tool generate both files twice.
      const list = path.join(dir, 'List.ts')
      fs.writeFileSync(
        list,
        "// @derive Covariant\nexport type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }\n"
      )
      const file = path.join(dir, 'Foo.ts')
      fs.writeFileSync(
        file,
        'import type { List } from "./List.ts"\n// @instance Covariant Bag from "./Foo.ts#Mine"\n// @derive Covariant\nexport type Foo<A> = { a: A; next: Bag<Foo<A>>; kids: List<Foo<A>> }\nexport declare class Bag<A> { a: A }\n'
      )
      const derived = path.join(dir, 'Foo.derived.ts')
      const warning =
        /^effect-derive: warning: Foo\.next: --recursion trampoline does not make Covariant stack-safe here\. [^\n]*\n {4}at [^\n]*Foo\.ts:4$/gm

      const strict = cli('--recursion', 'trampoline', '--strict', list, file)
      assert.strictEqual(strict.status, 1)
      assert.match(
        strict.stderr,
        /^effect-derive: Foo\.next: --recursion trampoline does not make Covariant stack-safe here\./m
      )
      assert.doesNotMatch(strict.stderr, /effect-derive: warning:/)
      assert.ok(!fs.existsSync(derived))

      const run = cli('--recursion', 'trampoline', list, file)
      assert.strictEqual(run.status, 0, run.stderr)
      assert.strictEqual(run.stderr.match(warning)?.length, 1)
      assert.strictEqual(run.stderr.match(/effect-derive: warning:/g)?.length, 1)
      assert.match(run.stdout, /^wrote .*Foo\.derived\.ts$/m)
      assert.match(fs.readFileSync(derived, 'utf8'), /Mine\.map\(self\.next, /)

      // Checking warns as well, and a warning does not make the output stale.
      const check = cli('--check', '--recursion', 'trampoline', list, file)
      assert.strictEqual(check.status, 0, check.stderr)
      assert.strictEqual(check.stderr.match(warning)?.length, 1)

      // Recursive mode has nothing to warn about, with or without --strict.
      const recursive = cli('--check', '--strict', list, file)
      assert.strictEqual(recursive.status, 1)
      assert.match(recursive.stderr, /^stale /m)
      assert.doesNotMatch(recursive.stderr, /effect-derive: warning:|stack-safe/)
    } finally {
      fs.rmSync(dir, { recursive: true })
    }
  })

  test('--help prints what README.md shows', () => {
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
    const shown = /```\n(Usage: [\s\S]*?)```/.exec(readme)![1]
    assert.strictEqual(cli('--help').stdout, shown)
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
  // Everything in a directory, generated files included, as a glob on the command line would give.
  const inputs = (dir: string): Array<string> =>
    fs
      .readdirSync(dir)
      .filter(file => file.endsWith('.ts'))
      .map(file => path.join(dir, file))

  // The runs of `pnpm generate`: example/lax holds what only derives with the lax option, and example/trampoline
  // holds what the other value of the recursion option gives for the same sources.
  const trampoline = path.join(dir, 'trampoline')
  const runs: Array<[dir: string, options: Options, outputs: number]> = [
    [dir, { runtime }, 23],
    [path.join(dir, 'lax'), { runtime, lax: true }, 1],
    [dir, { runtime, recursion: 'trampoline', out: path.join(trampoline, '{name}.derived.ts') }, 23],
    [
      path.join(dir, 'lax'),
      { runtime, recursion: 'trampoline', lax: true, out: path.join(trampoline, 'lax', '{name}.derived.ts') },
      1
    ]
  ]
  for (const [from, options, outputs] of runs) {
    const where = path.relative(path.dirname(dir), path.dirname(outputPath(path.join(from, 'x.ts'), options.out)))
    test(`the checked-in .derived.ts files are up to date, in ${where}`, () => {
      const results = deriveFiles(inputs(from), options)
      assert.strictEqual(results.length, outputs)
      for (const result of results) {
        assert.strictEqual(fs.readFileSync(result.path, 'utf8'), result.contents, path.basename(result.path))
      }
    })
  }

  test('the only warnings are about Parcel in trampoline mode, where it recurs through the instances of Box', () => {
    const warned = runs.map(([from, options]) =>
      deriveFiles(inputs(from), options).flatMap(result =>
        result.warnings.map(
          warning => `${path.basename(result.path)}: ${/^\S+ .*? make \w+/.exec(warning.message)?.[0]}`
        )
      )
    )
    const sites = ['Padded.content:', 'Parcel.inside:']
    assert.deepStrictEqual(warned, [
      [],
      [],
      ['Covariant', 'Foldable', 'Traversable'].flatMap(cls =>
        sites.map(site => `Parcel.derived.ts: ${site} --recursion trampoline does not make ${cls}`)
      ),
      []
    ])
  })

  test('both recursion modes export the same instances, with the same types', () => {
    // But for the step functions that trampoline mode exports for other files: see Forest.ts, Ping.ts and Pong.ts.
    const exportsOf = (file: string): Array<string> =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n\n')
        .filter(chunk => chunk.startsWith('export ') && !chunk.startsWith('export function '))
        .map(chunk => chunk.replace(/, (map|traverse)KK: \w+/g, ''))
    const stepFunctions: Array<string> = []
    for (const file of fs.readdirSync(dir).filter(file => file.endsWith('.derived.ts'))) {
      assert.deepStrictEqual(exportsOf(path.join(trampoline, file)), exportsOf(path.join(dir, file)), file)
      assert.doesNotMatch(fs.readFileSync(path.join(dir, file), 'utf8'), /export function|KK|Bounce/, file)
      for (const [, name] of fs.readFileSync(path.join(trampoline, file), 'utf8').matchAll(/export function (\w+)/g)) {
        stepFunctions.push(`${file}: ${name}`)
      }
    }
    assert.deepStrictEqual(stepFunctions, [
      'List.derived.ts: mapList_KK',
      'List.derived.ts: reduceList_KK',
      'List.derived.ts: traverseList_KK',
      'Ping.derived.ts: mapPing_K',
      'Ping.derived.ts: reducePing_K',
      'Ping.derived.ts: traversePing_K',
      'Pong.derived.ts: mapPong_K',
      'Pong.derived.ts: reducePong_K',
      'Pong.derived.ts: traversePong_K'
    ])
  })

  test('the generated code has no any and no unknown, in either mode', () => {
    for (const from of [dir, path.join(dir, 'lax'), trampoline, path.join(trampoline, 'lax')]) {
      for (const file of fs.readdirSync(from).filter(file => file.endsWith('.derived.ts'))) {
        assert.doesNotMatch(fs.readFileSync(path.join(from, file), 'utf8'), /\b(any|unknown)\b/, file)
      }
    }
  })

  test('example/lax does not derive without the lax option', () => {
    assert.throws(() => deriveFiles(inputs(path.join(dir, 'lax')), { runtime }), /run with --lax to accept this/)
  })

  test('a file derived on its own does not import the instances of another', () => {
    const [together] = deriveFiles([path.join(dir, 'Zipper.ts'), path.join(dir, 'List.ts')], { runtime })
    assert.match(together.contents, /import \{ ListInstances \} from "\.\/List\.derived\.ts"/)
    const [alone] = deriveFiles([path.join(dir, 'Zipper.ts')], { runtime })
    assert.doesNotMatch(alone.contents, /ListInstances/)
    assert.match(alone.contents, /function mapList</)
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
