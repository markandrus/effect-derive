import * as assert from 'node:assert'
import * as path from 'node:path'
import { describe, test } from 'node:test'

import { Project } from 'ts-morph'

import { DeriveError, DeriveErrors } from '../src/derive/analyze.ts'
import { type Options, deriveSourceFile, outputPath } from '../src/derive/derive.ts'

/** Generated code on one line, as it is before long lines are broken. */
const flat = (code: string): string =>
  code
    .replace(/\s*\n\s*/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/ ([)\]])/g, '$1')

function derive(source: string, options?: Options): string | null {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
  return deriveSourceFile(project.createSourceFile('/Foo.ts', source), options)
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
    test('in a JSDoc or other block comment are an error', () => {
      assert.throws(
        () => derive('/** @derive Covariant */\nexport type Foo<A> = { a: A }'),
        /@derive in a block comment is not read; write the directive as a line comment: \/\/ @derive \.\.\.\n {4}at \/Foo\.ts:1:5/
      )
      assert.throws(
        () => derive('/**\n * Doc.\n * @instance Covariant Box from "./x.ts#y"\n */\nexport type Foo = 1'),
        /@instance in a block comment/
      )
      assert.strictEqual(derive('/** Put `// @derive Covariant` above a type. */\nexport type Foo<A> = { a: A }'), null)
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

    const misplaced =
      /"\/\/ @derive Covariant" is not read: a directive goes on the lines directly above a type alias or an interface at the top level of the file, with no blank line in between\n {4}at \/Foo\.ts:1:1/
    test('end at a blank line, and one above it is an error', () => {
      assert.throws(() => derive('// @derive Covariant\n\n// A remark.\nexport type Foo<A> = { a: A }'), misplaced)
    })

    test('above anything but a type alias or an interface are an error', () => {
      assert.throws(() => derive('// @derive Covariant\nexport class Foo<A> { a!: A }'), misplaced)
      assert.throws(
        () => derive('// @derive Covariant\nexport namespace N { export type Foo<A> = { a: A } }'),
        misplaced
      )
      assert.throws(
        () => derive('export type Foo<A> = { a: A }\n// @discriminator type'),
        /"\/\/ @discriminator type" is not read/
      )
      assert.strictEqual(derive('export const text = `\n// @derive Covariant\n`\n// see @derive in the README'), null)
    })

    const malformed: Array<[directive: string, message: RegExp]> = [
      [
        '// @derive',
        /Cannot parse "\/\/ @derive"; expected: \/\/ @derive <Class>, \.\.\. \[over <Param>\] \[as <Name>\]\n {4}at \/Foo\.ts:1:1/
      ],
      ['// @derive: Covariant', /Cannot parse "\/\/ @derive : Covariant"/],
      ['// @derive Covariant // why', /Cannot parse "\/\/ @derive Covariant \/\/ why"/],
      ['// @derive Covariant as Bar over A', /Cannot parse "\/\/ @derive Covariant as Bar over A"/],
      [
        '// @derive Covariant\n// @discriminator',
        /Cannot parse "\/\/ @discriminator"; expected: \/\/ @discriminator <property>\n {4}at \/Foo\.ts:2:1/
      ],
      ['// @derrive Covariant', /Unknown directive "@derrive"; did you mean "@derive"\?\n {4}at \/Foo\.ts:1:1/],
      [
        '// @derive Covariant\n// @instances Covariant Box from "./x.ts#y"',
        /Unknown directive "@instances"; did you mean "@instance"\?/
      ]
    ]
    for (const [directive, message] of malformed) {
      test(`that cannot be read are an error: ${directive.split('\n').at(-1)}`, () => {
        assert.throws(() => derive(`${directive}\nexport type Foo<A> = { a: A }`), message)
      })
    }

    test('other tags above a type are left alone', () => {
      assert.match(
        derive('// @deprecated\n// @internal\n// @derive Covariant\nexport type Foo<A> = { a: A }')!,
        /mapFoo/
      )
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
      assert.match(
        flat(out),
        /export const NatInstances = \{ Recursive: \{ F: NatFInstances\.Covariant, project: t => t \} satisfies/
      )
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
        /Cannot parse "\/\/ @instance Covariant, Foldable Box/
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
      const out = derive('// @derive Covariant\nexport type Foo<A> = { a: Record<string, A> }')!
      assert.match(out, /from "@markandrus\/effect-derive\/typeclass\/Covariant"/)
      assert.match(out, /import \{ RecordCovariant \} from "@markandrus\/effect-derive\/instances\/Record"/)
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
      return deriveSourceFile(sourceFile, alone ? options : { ...options, files: [maybe, sourceFile] })!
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
      assert.match(out, /traverseArray\(self, x1 => MaybeInstances\.Traversable\.traverse\(F\)\(x1, f\)\)/)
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
      assert.match(out, /import \{ isArray \} from/)
      assert.match(
        out,
        /return \(typeof self === "string" \? self : isArray\(self\) \? self\.map\(a => f\(a\)\) : \{ \.\.\.self, value: f\(self\.value\) \}\)/
      )
      assert.match(
        out,
        /if \(typeof self !== "string"\) \{\n {4}if \(isArray\(self\)\) \{\n[^}]*\} else \{\n {6}b = f\(b, self\.value\)/
      )
    })

    test('need no test for members that stay as they are, when what is left does too', () => {
      const out = derive("// @derive Covariant\nexport type Foo<A> = 'none' | 1 | true | { fixed: string } | A[]")!
      assert.match(out, /return \(isArray\(self\) \? self\.map\(a => f\(a\)\) : self\)/)
    })

    test('several objects among the members are told apart by their tag', () => {
      const out = derive(
        "// @derive Covariant\nexport type Foo<A> = string | { type: 'a'; a: A } | { type: 'b' } | null"
      )!
      assert.match(
        flat(out),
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
        flat(out),
        /\(\(typeof self === "string" \|\| typeof self === "number" \|\| self === null\) \? self : isArray\(self\) \? self\.map\(a => f\(a\)\) : mapBox\(self, f\)\)/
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
      assert.match(out, /\{\n {4}const r1 = self\.run\(\)\n {4}for \(const a of r1\) b = f\(b, a\)\n {2}\}/)
      assert.match(
        out,
        /\(r1 => F\.map\(traverseArray\(r1, f\), \(v2\): \(\(\) => B\[\]\) => \(\) => v2\)\)\(self\.run\(\)\)/
      )
    })

    test('give a base functor its Foldable and Traversable', () => {
      const out = derive('// @derive BaseFunctor\nexport type Stream = { head: number; tail: () => Stream }')!
      assert.match(out, /export const StreamFInstances = \{\n {2}Covariant: .*,\n {2}Foldable: .*,\n {2}Traversable: /)
      const reader = derive('// @derive BaseFunctor\nexport type Ask = { next: (answer: string) => Ask }')!
      assert.match(reader, /export const AskFInstances = \{\n {2}Covariant: .*\n\}/)
    })
  })

  test('a rest element in a tuple is handled as an array, wherever it is', () => {
    const out = derive('// @derive Covariant, Foldable\nexport type Foo<A> = [first: A, ...middle: A[], last: string]')!
    assert.match(
      flat(out),
      /return \(\[f\(self\[0\]\), \.\.\.\(self\.slice\(1, -1\) as A\[\]\)\.map\(a => f\(a\)\), \(self\[self\.length - 1\] as string\)\] satisfies \[first: B, \.\.\.middle: B\[\], last: string\]\)/
    )
    assert.match(
      out,
      /b = f\(b, self\[0\]\)\n {2}for \(const a of \(self\.slice\(1, -1\) as A\[\]\)\) b = f\(b, a\)\n {2}return b/
    )
    assert.match(
      derive('// @derive Covariant\nexport type Foo<A> = readonly [string, ...A[]]')!,
      /\[self\[0\], \.\.\.\(self\.slice\(1\) as A\[\]\)\.map\(a => f\(a\)\)\] satisfies readonly \[string, \.\.\.B\[\]\]/
    )
  })

  describe('intersections', () => {
    test('of object types are one object with the fields of them all', () => {
      const out = derive(`\
export interface Meta { id: number }
// @derive Covariant, Foldable
export type Foo<A> = Meta & { value: A } & { more: A[] }`)!
      assert.match(out, /return \{ \.\.\.self, value: f\(self\.value\), more: self\.more\.map\(a => f\(a\)\) \}/)
      assert.match(out, /b = f\(b, self\.value\)\n {2}for \(const a of self\.more\) b = f\(b, a\)/)
    })

    test('may have one member that is another generic type, which every function visits first', () => {
      const out = derive(`\
export type Named<T> = { name: T }
// @derive Covariant, Foldable, Traversable
export type Foo<A> = { value: A } & Named<A>`)!
      assert.match(out, /b = reduceNamed\(self, b, f\)\n {2}return f\(b, self\.value\)/)
      assert.match(out, /F\.product\(traverseNamed\(F\)\(self, f\), f\(self\.value\)\)/)
      assert.match(
        out,
        /return \{ \.\.\.\(self as Omit<typeof self, keyof Named<A>>\), \.\.\.mapNamed\(self, f\), value: f\(self\.value\) \}/
      )
      assert.match(
        out,
        /\(\[v1, v2\]\): Foo<B> => \(\{ \.\.\.\(self as Omit<typeof self, keyof Named<A>>\), \.\.\.v1, value: v2 \}\)/
      )
    })

    test('can be the members of a tagged union', () => {
      const out = derive(
        "// @derive Covariant\nexport type Foo<A> = ({ id: number } & { type: 'a'; a: A }) | ({ id: number } & { type: 'b' })"
      )!
      assert.match(out, /switch \(self\.type\) \{\n {4}case "a":\n {6}return \{ \.\.\.self, a: f\(self\.a\) \}/)
    })
  })

  describe('allowUnlawful', () => {
    const unlawful = (source: string): string => derive(source, { allowUnlawful: true })!

    test('accepts a hole that may be null, undefined or absent', () => {
      const out = unlawful('// @derive Covariant\nexport type Foo<A> = { a?: A; b: A | null }')
      assert.match(
        flat(out),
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
      const out = unlawful('// @derive Covariant, Foldable, Traversable\nexport type Foo<A> = A | string')
      assert.match(out, /return \(typeof self === "string" \? \(self as B \| string\) : f\(self\)\)/)
      assert.match(out, /if \(typeof self !== "string"\) \{\n {4}b = f\(b, self\)\n {2}\}/)
      assert.match(
        out,
        /return \(typeof self === "string" \? F\.of<Foo<B>, R, O, E>\(\(self as Foo<B>\)\) : \(f\(self\) as Kind<F, R, O, E, Foo<B>>\)\)/
      )
    })

    test('tests for every other member first, mapping those that mention the hole', () => {
      const out = unlawful("// @derive Covariant\nexport type Foo<A> = { a: A | A[] | 'none' | number | null }")
      assert.match(
        flat(out),
        /a: \(self\.a === null \? null : \(\(typeof self\.a === "string" \|\| typeof self\.a === "number"\) \? \(self\.a as B \| B\[\] \| 'none' \| number \| null\) : isArray\(self\.a\) \? self\.a\.map\(a => f\(a\)\) : f\(self\.a\)\)\)/
      )
    })

    test('applies to the recursive position of a base functor', () => {
      const out = unlawful('// @derive BaseFunctor\nexport type Foo = { next: Foo | null; other: Foo | string }')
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
      test(`still rejects ${name}, as it is rejected without allowUnlawful`, () => {
        const source = `// @derive Covariant over A\nexport type Foo<A, B> = { a: ${type}; b: B }`
        assert.throws(() => derive(source, { allowUnlawful: true }), message)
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
      assert.match(out, /bars: self\.bars\.map\(x1 => mapFooF_Bar\(x1, f\)\)/)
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
        `is not a lawful functor position: when A is itself ${what}, or f returns ${what}, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function\\. Wrap A in an object \\(for example Option\\), or run with --allow-unlawful to accept this\\n {4}at /Foo\\.ts:2:\\d+$`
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
      test(`a hole that cannot be told from the rest of its union, without allowUnlawful: ${field}`, () => {
        assert.throws(() => derive(`// @derive Covariant\nexport type Foo<A> = { ${field} }`), unlawful(what))
      })
    }

    test('the recursive position of a base functor that may be null or a string, in terms of the type as written', () => {
      assert.throws(
        () => derive('// @derive BaseFunctor\nexport type Foo = { next: Foo | null }'),
        /^DeriveErrors: In the base functor of Foo, field "next": "Foo \| null" is not a lawful functor position: when what stands in for Foo is itself null[^\n]* Wrap Foo in an object [^\n]*\n {4}at \/Foo\.ts:2:27$/
      )
      assert.throws(
        () => derive('// @derive BaseFunctor\nexport type Foo = { next: Foo | string }'),
        /"Foo \| string" is not a lawful functor position: when what stands in for Foo is itself a string/
      )
    })

    test('a field of a base functor, named as written and at its own line, without the type parameter that stands in', () => {
      const source = `\
// @derive BaseFunctor
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann }
  | {
      type: 'If'
      then: Expr<Ann>
      else?: Expr<Ann>
    }`
      assert.throws(
        () => derive(source),
        (error: Error) =>
          error.message.startsWith('In the base functor of Expr, field "else": "else?: Expr<Ann>" is not a lawful') &&
          error.message.endsWith('at /Foo.ts:7:7') &&
          !/\bX\b/.test(error.message)
      )
      // A type of the user's that is called X does not get in the way.
      assert.match(
        derive('export type X = string\n// @derive BaseFunctor\nexport type Foo = { x: X; next: Foo[] }')!,
        /export type FooF<X1> = \{ x: X; next: X1\[\] \}/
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
          error.message.startsWith(
            'In the base functor of Foo, field "next": No Covariant instance is known for Set.'
          ) && error.message.endsWith('at /Foo.ts:4:54')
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

describe('errors', () => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
  const errorsOf = (source: string): ReadonlyArray<DeriveError> => {
    try {
      deriveSourceFile(project.createSourceFile('/src/Foo.ts', source, { overwrite: true }))
    } catch (error) {
      if (error instanceof DeriveErrors) return error.errors
      throw error
    }
    return []
  }

  test('have the file, line and column of what they are about, and the message without them', () => {
    const [error] = errorsOf('// @derive Covariant\nexport type Foo<A> = { set: Set<A> }')
    assert.ok(error instanceof DeriveError)
    assert.deepStrictEqual([error.file, error.line, error.column], ['/src/Foo.ts', 2, 29])
    assert.match(error.reason, /^No Covariant instance is known for Set\./)
    assert.strictEqual(error.message, `${error.reason}\n    at /src/Foo.ts:2:29`)
  })

  test('are all reported, one for each declaration that fails', () => {
    const errors = errorsOf(`\
// @derive Covariant
export type Foo<A> = { set: Set<A> }
// @derive Covariant
export type Fine<A> = { a: A }
// @derive Covariant, Foldable
export type Bar<A> = { map: Map<string, A> }
// @derive Covariant
type Hidden<A> = { a: A }`)
    assert.deepStrictEqual(
      errors.map(error => `${error.line}: ${error.reason.split(/[.;(]/)[0]}`),
      [
        '2: No Covariant instance is known for Set',
        '6: No Covariant instance is known for Map',
        '8: Hidden must be exported so that the generated file can import it'
      ]
    )
  })
})

describe('inputs that used to be accepted wrongly', () => {
  test('the hole behind an alias, next to null or as an optional property', () => {
    const source = (field: string): string =>
      `export type Id<T> = T\nexport type Id2<T> = Id<T>\n// @derive Covariant\nexport type Foo<A> = { ${field} }`
    assert.throws(() => derive(source('v: Id<A> | null')), /"Id<A> \| null" is not a lawful functor position/)
    assert.throws(() => derive(source('w?: Id<A>')), /"w\?: Id<A>" is not a lawful functor position/)
    assert.throws(() => derive(source('w?: Id2<Id<A>>')), /is not a lawful functor position/)
    assert.match(derive(source('v: Id<A[]> | null; w?: Id<{ a: A }>'))!, /mapId/)
    assert.match(derive(source('v: Id<A> | null; w?: Id<A>'), { allowUnlawful: true })!, /mapId/)
  })

  test('traverse of an optional hole goes by the input, like map, when f returns undefined', () => {
    const out = derive('// @derive Covariant, Traversable\nexport type Foo<A> = { a?: A; n: number }', {
      allowUnlawful: true
    })!
    assert.match(out, /\.\.\.\(self\.a === undefined \? \{\} : \{ a: f\(self\.a\) \}\)/)
    assert.match(flat(out), /\.\.\.\(self\.a === undefined \? \{\} : \{ a: v\d \}\)/)
    assert.doesNotMatch(out, /v\d === undefined/)
  })

  test('a property named __proto__ is defined, not assigned', () => {
    const out = derive('// @derive Covariant, Foldable, Traversable\nexport type Foo<A> = { __proto__: A; b: A }')!
    assert.match(out, /return \{ \.\.\.self, \["__proto__"\]: f\(self\.__proto__\), b: f\(self\.b\) \}/)
    assert.match(out, /=> \(\{ \.\.\.self, \["__proto__"\]: v1, b: v2 \}\)/)
  })

  test('an interface declared more than once', () => {
    assert.throws(
      () => derive('// @derive Covariant\nexport interface Foo<A> { a: A }\nexport interface Foo<A> { b: A }'),
      /Foo is declared more than once, and the declarations merge; write it as one declaration\n {4}at \/Foo\.ts:2:1/
    )
  })

  test('a type in a namespace, which an @instance can still stand in for', () => {
    const source = (directive: string): string =>
      `export namespace N { export type Inner<T> = { t: T } }\n// @derive Covariant${directive}\nexport type Foo<A> = { x: N.Inner<A>; n: N.Inner<string> }`
    assert.throws(
      () => derive(source('')),
      /N\.Inner<A> is declared inside a namespace, where the generated file cannot reach it\. Move Inner to the top level of its file, or supply an instance with @instance\n {4}at \/Foo\.ts:3:27/
    )
    const out = derive(source('\n// @instance Covariant Inner from "./inner.ts#InnerCovariant"'))!
    assert.match(out, /x: InnerCovariant\.map\(self\.x, f\)/)
  })

  test('a type that is the default export is imported as that', () => {
    for (const source of ['type Foo<A> = { a: A }\nexport default Foo', 'export default interface Foo<A> { a: A }']) {
      const out = derive(`// @derive Covariant\n${source}`)!
      assert.match(out, /import type Foo from "\.\/Foo\.ts"/)
      assert.doesNotMatch(out, /\{ Foo \}/)
    }
  })

  test('a type that is exported apart from its declaration is imported under the name it is exported as', () => {
    const source = (exports: string): string => `// @derive Covariant\ntype Foo<A> = { a: A }\nexport { ${exports} }`
    assert.match(derive(source('Foo'))!, /import type \{ Foo \} from "\.\/Foo\.ts"/)
    assert.match(derive(source('Foo as Bar'))!, /import type \{ Bar as Foo \} from "\.\/Foo\.ts"/)
    assert.match(derive(source('Foo as default'))!, /import type Foo from "\.\/Foo\.ts"/)
    assert.throws(() => derive('// @derive Covariant\ntype Foo<A> = { a: A }'), /Foo must be exported/)
  })

  test('a utility type is an unsupported type, not a missing instance', () => {
    // The standard library has to be there for these names to resolve.
    const project = new Project({ compilerOptions: { strict: true } })
    for (const type of ['Partial<{ a: A }>', 'Pick<{ a: A; b: string }, "a">', 'NonNullable<A>']) {
      const sourceFile = project.createSourceFile(
        '/Util.ts',
        `// @derive Covariant\nexport type Foo<A> = { p: ${type} }`,
        { overwrite: true }
      )
      assert.throws(
        () => deriveSourceFile(sourceFile),
        (error: Error) =>
          error.message.includes(
            `${type.split('<')[0]} computes a type from its arguments, so the positions of A in it are not known from the syntax; write the type out`
          ) &&
          error.message.startsWith('Unsupported type: ') &&
          !error.message.includes('@instance')
      )
    }
  })

  test('a missing instance names a type parameter of the library only as the "over" of the directive to add', () => {
    const project = new Project({ compilerOptions: { strict: true } })
    const reasonFor = (type: string): string => {
      const sourceFile = project.createSourceFile(
        '/Lib.ts',
        `// @derive Covariant\nexport type Foo<A> = { p: ${type} }`,
        { overwrite: true }
      )
      try {
        deriveSourceFile(sourceFile)
      } catch (error) {
        return (error as DeriveErrors).errors[0].reason
      }
      return ''
    }
    assert.strictEqual(
      reasonFor('Set<A>'),
      'No Covariant instance is known for Set. Supply one with:\n    // @instance Covariant Set from "<module>#<export>"'
    )
    assert.strictEqual(
      reasonFor('Map<A, string>'),
      'No Covariant instance is known for Map over K, its type parameter number 1. Supply one with:\n    // @instance Covariant Map over K from "<module>#<export>"'
    )
  })
})

describe('layout', () => {
  test('no line of a generated file is longer than 120 columns, and short ones stay on one line', () => {
    const fields = Array.from({ length: 12 }, (_, i) => `field${i}: A; other${i}: Array<Foo<A>>`).join('; ')
    const out = derive(
      `// @derive Covariant, Foldable, Traversable\n// @derive BaseFunctor\nexport type Foo<A> = { type: 'a'; ${fields} } | { type: 'b'; b: A }`
    )!
    assert.deepStrictEqual(
      out.split('\n').filter(line => line.length > 120),
      []
    )
    assert.match(out, /return \{\n {8}\.\.\.self,\n {8}field0: f\(self\.field0\),\n/)
    assert.match(out, /export type FooF<A, X> =\n {2}\| \{\n {6}type: 'a'\n {6}field0: A\n/)
    assert.match(out, /\n {2}\| \{ type: 'b'; b: A \}\n/)
    assert.match(out, /case "b":\n {6}return \{ \.\.\.self, b: f\(self\.b\) \}/)
  })

  test('the header names the source and switches ESLint off for the file', () => {
    assert.match(
      derive('// @derive Covariant\nexport type Foo<A> = { a: A }', { out: '{dir}/gen/{name}.ts' })!,
      /^\/\/ @generated by effect-derive from \.\.\/Foo\.ts\. Do not edit\.\n\/\* eslint-disable \*\/\n\n/
    )
  })
})

describe('outputPath', () => {
  test('fills in the directory and the name of the source file', () => {
    assert.strictEqual(outputPath('/src/model/List.ts'), '/src/model/List.derived.ts')
    assert.strictEqual(outputPath('List.ts'), path.resolve('List.derived.ts'))
    assert.strictEqual(
      outputPath('/src/model/List.ts', '{dir}/__generated__/{name}.ts'),
      '/src/model/__generated__/List.ts'
    )
    assert.strictEqual(outputPath('/src/model/List.ts', '/gen/{name}.derived.ts'), '/gen/List.derived.ts')
  })
})
