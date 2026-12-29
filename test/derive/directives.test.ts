import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { derive, flat, these } from './helpers.ts'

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
    assert.match(
      out,
      /export const FooInstances = \{\n {2}Covariant: \/\*#__PURE__\*\/ makeCovariantAt<FooTypeLambda>\(mapFoo<"Out1", "Target", "TargetB">\)\n\}/
    )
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
        /Cannot parse "\/\/ @derive"; expected: \/\/ @derive <Class>, \.\.\. \[over <Param>, \.\.\.\] \[as <Name>\]\n {4}at \/Foo\.ts:1:1/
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

  test('reads directives in a file with CRLF line endings, where a blank line still separates', () => {
    const out = derive('// @derive Foldable\r\n// @derive Covariant\r\nexport type Foo<A> = { a: A }\r\n')!
    assert.match(out, / {2}Foldable: /)
    assert.match(out, / {2}Covariant: /)
    assert.throws(
      () => derive('// @derive Covariant\r\n\r\nexport type Foo<A> = { a: A }\r\n'),
      /"\/\/ @derive Covariant" is not read: .* with no blank line in between\n {4}at \/Foo\.ts:1:1/
    )
  })

  describe('names', () => {
    test('the first type parameter derived over takes the name of the type, whichever it is', () => {
      const out = derive(these('// @derive Covariant over A\n// @derive Foldable over A'))!
      assert.match(
        out,
        /export interface TheseTypeLambda extends TypeLambda \{\n {2}readonly type: These<this\["Target"\], this\["Out1"\]>/
      )
      assert.match(out, /export const TheseInstances = \{\n {2}Covariant: .*,\n {2}Foldable: [^}]*\n\}/)
      assert.doesNotMatch(out, /export .*Over/)
    })

    test('a second type parameter is named with "as"', () => {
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
        /export const TheseLeftInstances = \{\n {2}Covariant: .*makeCovariantAt<TheseLeftTypeLambda>\(.*\),\n {2}Foldable: /
      )
    })

    test('a second type parameter without "as" is an error', () => {
      assert.throws(
        () => derive(these('// @derive Covariant\n// @derive Covariant over A')),
        /These already has instances over B; name the ones over A with "as"[\s\S]*at \/Foo\.ts:3/
      )
    })

    test('"as" also names the first, and the instances over one type parameter cannot have two names', () => {
      const out = derive(these('// @derive Covariant as Right'))!
      assert.match(out, /export interface RightTypeLambda/)
      assert.match(out, /export const RightInstances/)
      assert.throws(
        () => derive(these('// @derive Covariant as Right\n// @derive Foldable as Other')),
        /already named Right/
      )
    })

    test('the functions are exported, and named after the exports', () => {
      const out = derive(these('// @derive Covariant, Foldable\n// @derive Covariant over A as TheseLeft'))!
      assert.match(out, /export function mapThese<A, B, B1>\(self: These<A, B>, f: \(a: B\) => B1\): These<A, B1>/)
      assert.match(out, /export function reduceThese</)
      assert.match(out, /export function mapTheseLeft<A, B, B1>\(self: These<A, B>, f: \(a: A\) => B1\): These<B1, B>/)
      assert.match(
        out,
        /Covariant: \/\*#__PURE__\*\/ makeCovariantAt<TheseLeftTypeLambda>\(mapTheseLeft<"Target", "Out1", "TargetB">\)/
      )
    })

    test('a helper for a type without a directive is not exported, and one that gets a directive later is', () => {
      const out = derive(`\
export type Pair<A> = { first: A; second: A }
// @derive Covariant
export type Foo<A> = { pair: Pair<A>; bar: Bar<A> }
// @derive Covariant
export type Bar<A> = { a: A }`)!
      assert.match(out, /\nfunction mapPair</)
      assert.match(out, /\nexport function mapBar<[\s\S]*\nexport function mapFoo</)
    })

    test('Functor is another name for Covariant', () => {
      const out = derive('// @derive Functor, Foldable\nexport type Foo<A> = { a: A }')!
      assert.match(
        out,
        /export const FooInstances = \{\n {2}Covariant: .*makeCovariantAt<FooTypeLambda>\(mapFoo<"Target", "TargetB">\),\n {2}Foldable:/
      )
      assert.doesNotMatch(out, /Functor/)
    })

    test('a class that does not exist is an error that lists the ones that do', () => {
      assert.throws(
        () => derive('// @derive Covarient\nexport type Foo<A> = { a: A }'),
        /Unknown class "Covarient" in @derive; did you mean Covariant\? The classes are Covariant \(or Functor\), Contravariant, Invariant, Foldable, Traversable, TypeLambda, Bicovariant \(or Bifunctor\), Profunctor, BaseFunctor, Recursive and Corecursive\n {4}at \/Foo\.ts:1:1/
      )
      assert.throws(
        () => derive('// @derive Monad\nexport type Foo<A> = { a: A }'),
        /Unknown class "Monad" in @derive\. The classes are Covariant/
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

    test('may call Covariant Functor', () => {
      const out = derive(`\
export class Box<A> { constructor(readonly value: A) {} }
// @derive Functor
// @instance Functor Box from "./Box.ts#BoxCovariant"
export type Foo<A> = { box: Box<A> }`)!
      assert.match(out, /box: BoxCovariant\.map\(self\.box, f\)/)
    })

    test('takes several classes, when the export is an instance of each', () => {
      const out = derive(`\
export class Box<A> { constructor(readonly value: A) {} }
// @derive Covariant, Foldable
// @instance Functor, Foldable Box from "./Box.ts#BoxInstance"
export type Foo<A> = { box: Box<A> }`)!
      assert.match(out, /import \{ BoxInstance \} from "\.\/Box\.ts"/)
      assert.match(out, /box: BoxInstance\.map\(self\.box, f\)/)
      assert.match(out, /BoxInstance\.reduce\(self\.box, b, f\)/)
    })

    test('is what an Option needs: the generator has no built-in instance for it', () => {
      const source = (directive: string): string => `\
import type { Option } from "effect/Option"
// @derive Covariant
${directive}
export type Foo<A> = { option: Option<A> }`
      assert.throws(
        () => derive(source('// no instance')),
        /No Covariant instance is known for Option\. Supply one with:\n {4}\/\/ @instance Covariant Option from/
      )
      const runtime = '@markandrus/effect-derive-runtime/instances/Option'
      const out = derive(
        source(`// @instance Covariant, Foldable, Traversable Option from "${runtime}#OptionInstance"`)
      )!
      assert.ok(out.includes(`import { OptionInstance } from "${runtime}"`))
      assert.match(out, /option: OptionInstance\.map\(self\.option, f\)/)
    })

    test('without "over" is about the last type parameter', () => {
      const source = (field: string): string => `\
export class Pair<A, B> { constructor(readonly a: A, readonly b: B) {} }
// @derive Covariant
// @instance Covariant Pair from "./Pair.ts#PairCovariant"
export type Foo<A> = { field: ${field} }`
      assert.match(derive(source('Pair<string, A>'))!, /PairCovariant\.map\(self\.field, f\)/)
      assert.throws(() => derive(source('Pair<A, string>')), /No Covariant instance is known for Pair/)
    })
  })
})
