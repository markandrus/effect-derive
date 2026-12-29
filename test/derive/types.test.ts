import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { DeriveErrors } from '../../packages/effect-derive/src/derive/analyze.ts'
import { derive, flat } from './helpers.ts'

describe('type parameters with constraints and defaults', () => {
  test('a constraint is copied into every signature, and a default is left out', () => {
    const out = derive(`\
// @derive Covariant, Traversable
// @derive BaseFunctor, Recursive
export type Foo<K extends string = 'a', A = number> = { key: K; a: A; next: Foo<K, A>[] }`)!
    assert.match(out, /export function mapFoo<K extends string, A, B>\(self: Foo<K, A>, f: \(a: A\) => B\): Foo<K, B>/)
    assert.match(out, /return function go<K extends string, A, B, R, O, E>\(/)
    assert.match(out, /export type FooF<K extends string, A, X> = /)
    assert.match(out, /Recursive: <K extends string, A>\(\): Recursive<Foo<K, A>, FooFTypeLambda, never, K, A> =>/)
    assert.match(out, /export function cataFoo<K extends string, A, B>\(self: Foo<K, A>, alg: /)
  })

  test('a type parameter of a TypeLambda is intersected with the constraint, which may be about another parameter', () => {
    const out = derive(`\
export type HasKey<K> = { key: K }
// @derive Covariant
export type Foo<K extends string | number, T extends HasKey<K>, A> = { t: T; a: A }`)!
    assert.match(
      flat(out),
      /readonly type: Foo< this\["Out2"\] & \(string \| number\), this\["Out1"\] & HasKey<this\["Out2"\] & \(string \| number\)>, this\["Target"\] >/
    )
    assert.match(out, /import type \{ Foo, HasKey \} from "\.\/Foo\.ts"/)
  })

  test('a type the constraint names does not get shadowed by a generated type parameter', () => {
    const out = derive(
      'export type B = string\n// @derive Covariant\nexport type Foo<K extends B, A> = { k: K; a: A }'
    )!
    assert.match(out, /export function mapFoo<K extends B, A, B1>\(self: Foo<K, A>, f: \(a: A\) => B1\): Foo<K, B1>/)
  })

  test('a constraint on the parameter derived over is an error, and so is one that needs `this` in an object type', () => {
    assert.throws(
      () => derive('// @derive Covariant over K\nexport type Foo<K extends string, A> = { k: K; a: A }'),
      /Foo: the type parameter K is constrained \(K extends string\), so the type is not a functor over it[^\n]*\n {4}at \/Foo\.ts:2:17/
    )
    assert.throws(
      () => derive('// @derive Covariant\nexport type Foo<K, T extends { key: K }, A> = { t: T; a: A }'),
      /The constraint of T refers to K inside an object type, which a TypeLambda cannot express/
    )
  })
})

describe('an interface with an extends clause', () => {
  test('has the inherited members, at the type arguments it extends with', () => {
    const out = derive(`\
export interface Base<T, U = string> { first: T; label: U }
interface Middle<V> extends Base<V[]> { second: V }
// @derive Covariant, Foldable
export interface Foo<A> extends Middle<A[]>, Named { own: A }
interface Named { name: string }`)!
    assert.match(
      flat(out),
      /return \{ \.\.\.self, first: self\.first\.map<\(B\[\]\)>\(x1 => x1\.map<B>\(a => f\(a\)\)\), second: self\.second\.map<B>\(a => f\(a\)\), own: f\(self\.own\) \}/
    )
    assert.match(out, /import type \{ Foo \} from "\.\/Foo\.ts"/)
    assert.doesNotMatch(out, /__Foo|Middle|Base/)
  })

  test('a member declared again replaces the inherited one', () => {
    const out = derive(`\
interface Base<T> { value: T | string; other: T }
// @derive Covariant
export interface Foo<A> extends Base<A> { value: string }`)!
    assert.match(out, /return \{ \.\.\.self, other: f\(self\.other\) \}/)
  })

  test('is a member of a tagged union by a tag that it inherits, and can have a base functor', () => {
    const out = derive(`\
interface Node_ { kind: 'node' }
export interface Branch<A> extends Node_ { value: A; children: Tree<A>[] }
// @derive Covariant, BaseFunctor
export type Tree<A> = Branch<A> | { kind: 'leaf' }`)!
    assert.match(out, /switch \(self\.kind\) \{\n {4}case "node":\n {6}return mapBranch<A, B>\(self, f\)/)
    assert.match(out, /export type TreeF_Branch<A, X> = \{ kind: 'node'; value: A; children: X\[\] \}/)
  })

  test('what cannot be flattened is an error at the extends clause', () => {
    assert.throws(
      () => derive('// @derive Covariant\nexport interface Foo<A> extends Array<A> { extra: A }'),
      /Foo extends Array<A>, whose members cannot be listed: only an interface, or an alias of an object type, that is declared in your own sources can be inherited from\. Write the members out\n {4}at \/Foo\.ts:2:33/
    )
    assert.throws(
      () =>
        derive(
          'type U<T> = { a: T } | { b: T }\n// @derive Covariant\nexport interface Foo<A> extends U<A> { extra: A }'
        ),
      /whose members cannot be listed/
    )
  })

  test('an error in an inherited member is reported at the member, where it is declared', () => {
    assert.throws(
      () =>
        derive(
          'interface Base<T> { test: (t: T) => boolean }\n// @derive Covariant\nexport interface Foo<A> extends Base<A> {}'
        ),
      /A occurs in a contravariant position[^\n]*\n {4}at \/Foo\.ts:1:21$/
    )
  })
})

describe('discriminators', () => {
  test('a member of an enum is compared with, and the enum imported as a value', () => {
    const out = derive(`\
export enum Kind { Leaf = 'leaf', Node = 'node' }
// @derive Covariant, Foldable
export type Tree<A> = { kind: Kind.Leaf; value: A } | { kind: Kind.Node; children: Tree<A>[] }`)!
    assert.match(out, /import \{ Kind, type Tree \} from "\.\/Foo\.ts"/)
    assert.match(
      out,
      /switch \(self\.kind\) \{\n {4}case Kind\.Leaf:\n {6}return \{ \.\.\.self, value: f\(self\.value\) \}\n {4}case Kind\.Node:/
    )
  })

  test('an enum has to be exported', () => {
    assert.throws(
      () =>
        derive(
          'enum Kind { A, B }\n// @derive Covariant\nexport type Foo<A> = { kind: Kind.A; a: A } | { kind: Kind.B }'
        ),
      /Kind must be exported so that the generated file can import it/
    )
  })

  test('a union of literals, also behind an alias, gives one case for each', () => {
    const out = derive(`\
type Empty = 'nil' | 'none'
// @derive Covariant
export type Foo<A> = { type: Empty } | { type: 'one' | 'some'; value: A }`)!
    assert.match(
      out,
      /case "nil":\n {4}case "none":\n {6}return self\n {4}case "one":\n {4}case "some":\n {6}return \{/
    )
  })

  test('undefined is a value of a tag like any literal, and what an optional tag is when it is absent', () => {
    for (const last of ['kind: undefined', 'kind?: undefined', "kind?: 'c' | 'd'"]) {
      const out = derive(
        `// @derive Covariant\nexport type Foo<A> = { kind: 'a'; a: A } | { kind: 'b' } | { ${last}; c: A }`
      )!
      assert.match(
        out,
        /switch \(self\.kind\) \{\n {4}case "a":\n {6}return \{ \.\.\.self, a: f\(self\.a\) \}\n {4}case "b":\n {6}return self\n(?: {4}case "[cd]":\n)* {4}case undefined:\n {6}return \{ \.\.\.self, c: f\(self\.c\) \}\n {2}\}/
      )
    }
  })

  test('null is a value of a tag like any literal', () => {
    const out = derive(
      "// @derive Covariant\nexport type Foo<A> = { kind: 'a'; x: A } | { kind: 'b'; y: A } | { kind: null; z: A }"
    )!
    assert.match(
      out,
      /switch \(self\.kind\) \{\n {4}case "a":\n {6}return \{ \.\.\.self, x: f\(self\.x\) \}\n {4}case "b":\n {6}return \{ \.\.\.self, y: f\(self\.y\) \}\n {4}case null:\n {6}return \{ \.\.\.self, z: f\(self\.z\) \}\n {2}\}/
    )
    const state = derive(
      "// @derive Covariant\nexport type Foo<A> = { state: null } | { state: 'loading' } | { state: 'done'; value: A }"
    )!
    assert.match(
      state,
      /switch \(self\.state\) \{\n {4}case null:\n {6}return self\n {4}case "loading":\n {6}return self\n {4}case "done":\n {6}return \{ \.\.\.self, value: f\(self\.value\) \}\n {2}\}/
    )
    // Together with `undefined`, in one member and in two.
    const both = derive(
      '// @derive Covariant\nexport type Foo<A> = { kind: null | undefined; x: A } | { kind: 1; y: A[] }'
    )!
    assert.match(both, /case null:\n {4}case undefined:\n {6}return \{ \.\.\.self, x: f\(self\.x\) \}\n {4}case 1:/)
    const each = derive('// @derive Covariant\nexport type Foo<A> = { kind: null; x: A } | { kind?: 1; y: A[] }')!
    assert.match(each, /case null:\n {6}return \{ \.\.\.self, x: f\(self\.x\) \}\n {4}case 1:\n {4}case undefined:/)
  })

  test('a tag that is null in two members does not tell them apart', () => {
    for (const members of [
      "{ kind: null; a: A } | { kind: 'b' | null; b: A }",
      '{ kind?: null; a: A } | { kind: undefined; b: A }'
    ]) {
      assert.throws(
        () => derive(`// @derive Covariant\nexport type Foo<A> = ${members}`),
        /they share no literal-typed property with distinct values/
      )
    }
  })

  test('bigint, negative number and boolean literals are values of a tag', () => {
    const out = derive(`\
// @derive Covariant
export type Foo<A> = { v: 1n; a: A } | { v: -1n; b: A } | { v: -1; c: A } | { v: 1; d: A } | { v: true; e: A } | { v: false }`)!
    assert.match(
      out,
      /case 1n:\n {6}return \{ \.\.\.self, a: f\(self\.a\) \}\n {4}case -1n:\n {6}return \{ \.\.\.self, b: f\(self\.b\) \}\n {4}case -1:\n {6}return \{ \.\.\.self, c: f\(self\.c\) \}\n {4}case 1:\n {6}return \{ \.\.\.self, d: f\(self\.d\) \}\n {4}case true:\n {6}return \{ \.\.\.self, e: f\(self\.e\) \}\n {4}case false:\n {6}return self/
    )
  })

  test('a tag that is absent or undefined in two members, or declared in only one, does not tell them apart', () => {
    for (const members of [
      "{ kind?: 'a'; a: A } | { kind?: 'b'; b: A }",
      "{ kind: 'a' | undefined; a: A } | { kind?: 'b'; b: A }",
      "{ kind: 'a'; a: A } | { b: A }"
    ]) {
      assert.throws(
        () => derive(`// @derive Covariant\nexport type Foo<A> = ${members}`),
        /they share no literal-typed property with distinct values/
      )
    }
  })

  test('a property that is null or undefined in all members but one tells them apart, the other one last', () => {
    const out = derive(`\
// @derive Covariant
export type Foo<A> = { error: string; data: null } | { error: undefined; data: A } | { error: null; data: A[] }`)!
    assert.match(
      out,
      /switch \(self\.error\) \{\n {4}case undefined:\n {6}return \{ \.\.\.self, data: f\(self\.data\) \}\n {4}case null:\n {6}return \{ \.\.\.self, data: self\.data\.map<B>\(a => f\(a\)\) \}\n {4}default:\n {6}return self\n {2}\}/
    )
    const nested = derive(
      '// @derive Covariant\nexport type Foo<A> = { r: { error: null; data: A } | { error: string; data: null } }'
    )!
    assert.match(nested, /r: \(self\.r\.error === null \? \{ \.\.\.self\.r, data: f\(self\.r\.data\) \} : self\.r\)/)
  })

  test('a property that may be null in two members, or is optional, does not, and another one may', () => {
    for (const error of ['error: string | null', 'error?: string']) {
      assert.throws(
        () => derive(`// @derive Covariant\nexport type Foo<A> = { error: null; data: A[] } | { ${error}; data: A[] }`),
        /they share no literal-typed property with distinct values/
      )
      const out = derive(
        `// @derive Covariant\nexport type Foo<A> = { error: null; data: A[] } | { ${error}; data: null }`
      )!
      assert.match(out, /switch \(self\.data\) \{\n {4}case null:\n {6}return self\n {4}default:/)
    }
  })
})

describe('unions told apart by which property has a value', () => {
  const lines = (...text: Array<string>): string => text.join('\n')

  test('never and undefined, in an optional property or a required one, are a value that is not there', () => {
    for (const [error, data] of [
      ['error?: never', 'data?: never'],
      ['error?: undefined', 'data?: undefined'],
      ['error: undefined', 'data: undefined'],
      ['error?: never', 'data: null']
    ]) {
      const out = derive(
        `// @derive Covariant, Foldable, Traversable\nexport type Foo<A> = { data: A; ${error} } | { error: string; ${data} }`
      )!
      assert.ok(
        out.includes(
          lines(
            'export function mapFoo<A, B>(self: Foo<A>, f: (a: A) => B): Foo<B> {',
            '  switch (self.error) {',
            '    case undefined:',
            '      return { ...self, data: f(self.data) }',
            '    default:',
            '      return self',
            '  }',
            '}'
          )
        ),
        error
      )
      assert.match(
        out,
        /switch \(self\.error\) \{\n {4}case undefined:\n {6}return f\(b, self\.data\)\n {4}default:\n {6}return b\n/
      )
      assert.match(
        out,
        /case undefined:\n {8}return F\.map\(f\(self\.data\), \(v1\): Foo<B> => \(\{ \.\.\.self, data: v1 \}\)\)/
      )
      assert.doesNotMatch(out, / in self|self as /)
    }
  })

  test('one property that finds every member is switched on, whichever member has the value', () => {
    const out = derive(
      '// @derive Covariant\nexport type Foo<A> = { value: A[]; missing?: never } | { missing: true; value?: never }'
    )!
    assert.match(
      out,
      /switch \(self\.value\) \{\n {4}case undefined:\n {6}return self\n {4}default:\n {6}return \{ \.\.\.self, value: self\.value\.map<B>\(a => f\(a\)\) \}\n {2}\}/
    )
    const both = derive('// @derive Covariant\nexport type Foo<A> = { a: A[]; b?: null } | { b: string; a: null }')!
    assert.match(both, /switch \(self\.a\) \{\n {4}case null:\n {6}return self\n {4}default:/)
  })

  test('more members are found one at a time, in the order written, each by a test that returns', () => {
    const out = derive(`\
// @derive Covariant, Foldable, Traversable
export type Foo<A> =
  | { a: A[]; b?: never; c?: never }
  | { b: { value: A }; a?: never; c?: never }
  | { c: readonly [A, A]; a?: never; b?: never }`)!
    assert.ok(
      out.includes(
        lines(
          'export function mapFoo<A, B>(self: Foo<A>, f: (a: A) => B): Foo<B> {',
          '  if (self.a !== undefined) {',
          '    return { ...self, a: self.a.map<B>(a => f(a)) }',
          '  }',
          '  if (self.b !== undefined) {',
          '    return { ...self, b: { ...self.b, value: f(self.b.value) } }',
          '  }',
          '  return { ...self, c: ([f(self.c[0]), f(self.c[1])] satisfies readonly [B, B]) }',
          '}'
        )
      )
    )
    assert.ok(
      out.includes(
        lines(
          'export function reduceFoo<A, B>(self: Foo<A>, b: B, f: (b: B, a: A) => B): B {',
          '  if (self.a !== undefined) {',
          '    for (const a of self.a) b = f(b, a)',
          '    return b',
          '  }',
          '  if (self.b !== undefined) {',
          '    return f(b, self.b.value)',
          '  }',
          '  b = f(b, self.c[0])',
          '  return f(b, self.c[1])',
          '}'
        )
      )
    )
    assert.match(
      out,
      /if \(self\.b !== undefined\) \{\n {4}return f\(b, self\.b\.value\)\n {2}\}\n {2}return f\(\(\) => f\(b, self\.c\[1\]\), self\.c\[0\]\)/
    )
    assert.match(
      out,
      /if \(self\.a !== undefined\) \{\n {6}return F\.map\(traverseArray\(self\.a, f\), \(v1\): Foo<B> => \(\{ \.\.\.self, a: v1 \}\)\)\n {4}\}/
    )
    assert.doesNotMatch(out, / in self|self as /)
  })

  test('a property that is null in some of the others and undefined in the rest is compared with both', () => {
    const out = derive(`\
// @derive Covariant
export type Foo<A> = { v: A[]; w: null; x?: never } | { w: number; v: null; x?: null } | { x: A[]; v?: undefined; w: undefined }`)!
    assert.match(
      out,
      /if \(self\.v !== null && self\.v !== undefined\) \{\n {4}return \{ \.\.\.self, v: self\.v\.map<B>\(a => f\(a\)\) \}\n {2}\}\n {2}if \(self\.w !== undefined\) \{\n {4}return self\n {2}\}\n {2}return \{ \.\.\.self, x: self\.x\.map<B>\(a => f\(a\)\) \}/
    )
  })

  test('a test that comes to the same either way is left out', () => {
    const out = derive(`\
// @derive Covariant, Foldable
export type Foo<A> = { a: A[]; b?: never; c?: never } | { b: string; a?: never; c?: never } | { c: number; a?: never; b?: never }`)!
    assert.match(
      out,
      /if \(self\.a !== undefined\) \{\n {4}return \{ \.\.\.self, a: self\.a\.map<B>\(a => f\(a\)\) \}\n {2}\}\n {2}return self\n\}/
    )
    assert.doesNotMatch(out, /self\.b/)
  })

  test('inside a field they are a conditional expression, and in reduce a chain of statements', () => {
    const out = derive(`\
// @derive Covariant, Foldable
export type Foo<A> = { r: { a: A[]; b?: never; c?: never } | { b: string; a?: never; c?: never } | { c: A[]; a?: never; b?: never } }`)!
    assert.match(
      flat(out),
      /r: \(self\.r\.a !== undefined \? \{ \.\.\.self\.r, a: self\.r\.a\.map<B>\(a => f\(a\)\) \} : self\.r\.b !== undefined \? self\.r : \{ \.\.\.self\.r, c: self\.r\.c\.map<B>\(a => f\(a\)\) \}\)/
    )
    assert.ok(
      out.includes(
        lines(
          '  if (self.r.a !== undefined) {',
          '    for (const a of self.r.a) b = f(b, a)',
          '  } else if (self.r.b === undefined) {',
          '    for (const a of self.r.c) b = f(b, a)',
          '  }',
          '  return b'
        )
      )
    )
  })

  test('a literal tag wins, and a property with a value that is not the type parameter over one that is', () => {
    const tagged = derive(
      "// @derive Covariant\nexport type Foo<A> = { kind: 'a'; a: A; b?: never } | { kind: 'b'; b: A; a?: never }"
    )!
    assert.match(
      tagged,
      /switch \(self\.kind\) \{\n {4}case "a":\n {6}return \{ \.\.\.self, a: f\(self\.a\) \}\n {4}case "b":/
    )
    const other = derive('// @derive Covariant\nexport type Foo<A> = { a: A; b?: never } | { b: A[]; a?: never }')!
    assert.match(
      other,
      /switch \(self\.b\) \{\n {4}case undefined:\n {6}return \{ \.\.\.self, a: f\(self\.a\) \}\n {4}default:/
    )
    assert.throws(
      () =>
        derive(
          '// @discriminator a\n// @derive Covariant\nexport type Foo<A> = { a: A[]; b?: never } | { b: string; a?: never }'
        ),
      /"a" does not discriminate the members of this union/
    )
  })

  test('functions, enums and template literals are values; a type that may be null or undefined is not', () => {
    const out = derive(`\
export enum Level { Low, High }
// @derive Contravariant
export type Foo<A> = { on: (a: A) => void; level?: never } | { level: Level; on?: never }`)!
    assert.match(
      out,
      /switch \(self\.on\) \{\n {4}case undefined:\n {6}return self\n {4}default:\n {6}return \{ \.\.\.self, on: \(a: B\) => self\.on\(f\(a\)\) \}/
    )
    for (const members of [
      '{ a: A[] | undefined; b?: never } | { b: string | undefined; a?: never }',
      '{ a?: A[]; b?: never } | { b?: string; a?: never }',
      '{ a: A[] } | { b: string }',
      '{ a: A[]; b?: string } | { b: string }',
      'export type T = unknown\n{ a: T; x: A; b?: never } | { b: T; a?: never }'
    ]) {
      const [type, ...before] = members.split('\n').reverse()
      assert.throws(
        () => derive(`${before.join('\n')}\n// @derive Covariant\nexport type Foo<A> = ${type}`),
        /In Foo: Cannot tell the members of this union apart at runtime: they share no literal-typed property with distinct values, and no property that has a value in one of them and is null, undefined or never in the others/,
        members
      )
    }
  })

  test('a property that is the type parameter in its member is an unlawful position, named with its type and field', () => {
    const message = (source: string): string => {
      try {
        derive(source)
      } catch (error) {
        return String(error)
      }
      return ''
    }
    assert.strictEqual(
      message('// @derive Covariant\nexport type Foo<A> = { a: A; b?: never } | { b: A; a?: never }'),
      'DeriveErrors: In Foo, field "a": "a: A" is all that tells this member of the union from the others, in which the property is undefined. That is not a lawful functor position: when A is itself undefined, or f returns undefined, the value is mistaken for another member, so mapping twice differs from mapping once with the composed function. Give the members a tag (for example kind: "..."), or accept this with a line "// @allow-unlawful" above Foo (--allow-unlawful does so for every type of a run)\n    at /Foo.ts:2:24'
    )
    // The third member is found lawfully; what is left is the first two.
    assert.match(
      message(
        '// @derive Covariant\nexport type Foo<A> = { x: { a: A; b: null; c?: never } | { b: A | string; a: null; c?: never } | { c: A[]; a?: never; b?: never } }'
      ),
      /^DeriveErrors: In Foo, field "x\.a": "a: A" is all that tells this member of the union from the others, in which the property is null\. .*\n {4}at \/Foo\.ts:2:29$/
    )
    assert.match(
      message('// @derive BaseFunctor\nexport type Foo = { tail: Foo; end?: never } | { end: Foo; tail?: never }'),
      /^DeriveErrors: In the base functor of Foo, field "tail": "tail: Foo" is all that tells [^\n]* when what stands in for Foo is itself undefined, or f returns undefined/
    )
  })

  test('with @allow-unlawful it is accepted, and the members are cast, since TypeScript does not narrow by a type parameter', () => {
    const out = derive(`\
// @derive Covariant, Foldable, Traversable
// @allow-unlawful
export type Foo<A> = { a: A; b?: never; c?: never } | { b: A; a?: never; c?: never } | { c: A[]; a?: never; b?: never }`)!
    assert.ok(
      out.includes(
        lines(
          'export function mapFoo<A, B>(self: Foo<A>, f: (a: A) => B): Foo<B> {',
          '  if (self.c !== undefined) {',
          '    return { ...self, c: self.c.map<B>(a => f(a)) }',
          '  }',
          '  if (self.a !== undefined) {',
          '    const self1 = self as { a: A; b?: never; c?: never }',
          '    return { ...self1, a: f(self1.a) }',
          '  }',
          '  const self2 = self as { b: A; a?: never; c?: never }',
          '  return { ...self2, b: f(self2.b) }',
          '}'
        )
      )
    )
    assert.match(out, /const self1 = self as \{ a: A; b\?: never; c\?: never \}\n {4}return f\(b, self1\.a\)/)
    assert.match(
      out,
      /const self4 = self as \{ b: A; a\?: never; c\?: never \}\n {4}return F\.map\(f\(self4\.b\), \(v5\): Foo<B> => \(\{ \.\.\.self4, b: v5 \}\)\)/
    )

    const two = derive('// @derive Covariant\nexport type Foo<A> = { a: A; b?: never } | { b: A; a?: never }', {
      allowUnlawful: true
    })!
    assert.match(
      two,
      /switch \(self\.a\) \{\n {4}case undefined: \{\n {6}const self1 = self as \{ b: A; a\?: never \}\n {6}return \{ \.\.\.self1, b: f\(self1\.b\) \}\n {4}\}\n {4}default: \{\n {6}const self2 = self as \{ a: A; b\?: never \}\n {6}return \{ \.\.\.self2, a: f\(self2\.a\) \}\n {4}\}/
    )

    const nested = derive(
      '// @derive Covariant, Foldable\nexport type Foo<A> = { q: { a: A; b?: never } | { b: A; a?: never } }',
      { allowUnlawful: true }
    )!
    assert.match(
      flat(nested),
      /q: \(self\.q\.a === undefined \? \(x1 => \(\{ \.\.\.x1, b: f\(x1\.b\) \}\)\)\(self\.q as \{ b: A; a\?: never \}\) : \(x2 => \(\{ \.\.\.x2, a: f\(x2\.a\) \}\)\)\(self\.q as \{ a: A; b\?: never \}\)\)/
    )
    assert.match(nested, /case undefined:\n {6}b = f\(b, \(self\.q as \{ b: A; a\?: never \}\)\.b\)\n {6}break/)
  })

  test('members that are references, base functors and several type parameters at once', () => {
    const refs = derive(`\
export interface Ok<T> { value: T; error?: never }
export interface Err { error: Error; value?: never }
// @derive Covariant
export type Foo<A> = Ok<A[]> | Err`)!
    assert.match(
      refs,
      /switch \(self\.error\) \{\n {4}case undefined:\n {6}return mapOk<A\[\], B\[\]>\(self, x1 => x1\.map<B>\(a => f\(a\)\)\)\n {4}default:\n {6}return self/
    )

    // The properties may be inherited, or those of a member of an intersection.
    const inherited = derive(`\
interface Base { id: string; error?: never }
export interface Ok<T> extends Base { value: T }
export type Err = { id: string } & { error: Error; value?: never }
// @derive Covariant
export type Foo<A> = Ok<A[]> | Err`)!
    assert.match(inherited, /switch \(self\.error\) \{\n {4}case undefined:\n {6}return mapOk<A\[\], B\[\]>\(self, /)

    const base = derive(
      '// @derive BaseFunctor\nexport type Foo<A> = { head: A; tail: Foo<A>; end?: never } | { end: true; head?: never; tail?: never }'
    )!
    assert.match(
      base,
      /export type FooF<A, X> = \{ head: A; tail: X; end\?: never \} \| \{ end: true; head\?: never; tail\?: never \}/
    )
    assert.match(
      base,
      /switch \(self\.end\) \{\n {4}case undefined:\n {6}return \{ \.\.\.self, tail: f\(self\.tail\) \}\n {4}default:\n {6}return self/
    )

    const keyed = derive(`\
// @derive Covariant, Foldable, Traversable over A, B
export type Foo<A, B> = { left: A[]; right?: never; both?: never } | { right: B[]; left?: never; both?: never } | { both: [A, B][]; left?: never; right?: never }`)!
    assert.match(
      keyed,
      /if \(self\.left !== undefined\) \{\n {4}return \{ \.\.\.self, left: self\.left\.map<A1>\(a => f\.A\(a\)\) \}\n {2}\}\n {2}if \(self\.right !== undefined\) \{\n {4}return \{ \.\.\.self, right: self\.right\.map<B2>\(a => f\.B\(a\)\) \}\n {2}\}\n {2}return \{/
    )
    assert.match(
      keyed,
      /if \(self\.left !== undefined\) \{\n {4}for \(const a of self\.left\) if \(f\.A !== undefined\) b = f\.A\(b, a\)\n {4}return b\n {2}\}/
    )
    assert.match(
      keyed,
      /if \(self\.right !== undefined\) \{\n {6}return F\.map\(traverseArray\(self\.right, f\.B\), \(v2\): Foo<A1, B2> => \(\{ \.\.\.self, right: v2 \}\)\)/
    )
    const pair = derive(
      '// @derive Bicovariant\nexport type Foo<A, B> = { left: A[]; right?: never } | { right: B[]; left?: never }'
    )!
    assert.match(
      pair,
      /switch \(self\.left\) \{\n {4}case undefined:\n {6}return \{ \.\.\.self, right: self\.right\.map<D>\(a => g\(a\)\) \}\n {4}default:/
    )
  })
})

describe('a call from one generated function to another', () => {
  const out = derive(`\
export type Box<A, T = string> = { a: A; t: T }
export type Pair<L, R> = { l: L; r: R }
// @derive Covariant, Foldable, Traversable
export type Foo<A> = { box: Box<A>; full: Box<A[], number>; pair: Pair<string, Foo<A>>; next: Foo<[A, A]> | null }`)!

  test('names its type arguments: those of the type, then what takes the place of the type parameter', () => {
    assert.match(out, /full: mapBoxOverA<A\[\], number, B\[\]>\(self\.full, x1 => x1\.map<B>\(a => f\(a\)\)\)/)
    assert.match(out, /pair: mapPair<string, Foo<A>, Foo<B>>\(self\.pair, x2 => mapFoo<A, B>\(x2, f\)\)/)
    assert.match(out, /mapFoo<\[A, A\], \[B, B\]>\(self\.next, x3 => /)
  })

  test('in reduce and reduceRightLazy the last one is the type of the accumulator', () => {
    assert.match(out, /b = reducePair<string, Foo<A>, B>\(self\.pair, b, \(b3, x4\) => reduceFoo<A, B>\(x4, b3, f\)\)/)
    assert.match(out, /b = reduceFoo<\[A, A\], B>\(self\.next, b, /)
    assert.match(out, /reduceRightLazyPair<string, Foo<A>, B>\(/)
    assert.match(out, /\(rest6, x7\) => reduceRightLazyFoo<A, B>\(x7, rest6, f\)/)
  })

  test('in traverse they end with those of the applicative, also where the function calls itself', () => {
    assert.match(
      out,
      /traversePair\(F\)<string, Foo<A>, Foo<B>, R, O, E>\(self\.pair, x4 => go<A, B, R, O, E>\(x4, f\)\)/
    )
    assert.match(flat(out), /go<\[A, A\], \[B, B\], R, O, E>\(x\d, /)
  })

  test('has none where the type is written with a type argument left to its default', () => {
    assert.match(out, /box: mapBoxOverA\(self\.box, f\)/)
    assert.match(out, /b = reduceBoxOverA\(self\.box, b, f\)/)
  })
})

describe('a long chain of types that refer to one another', () => {
  test('is derived without a call for each of them on the stack: 300 used to overflow it', () => {
    const n = 1000
    const types = Array.from(
      { length: n },
      (_, i) => `export type T${i}<A> = { a: A; next: T${(i + 1) % n}<A> | null }`
    )
    const out = derive(`// @derive Functor, Foldable, Traversable\n${types.join('\n')}`)!
    // Each function still comes after the ones it calls.
    assert.ok(out.indexOf('function mapT999<') < out.indexOf('function mapT1<'))
    assert.ok(out.indexOf('function mapT1<') < out.indexOf('export function mapT0<'))
    assert.match(out, /next: \(self\.next === null \? null : mapT1<A, B>\(self\.next, f\)\)/)
  })
})

describe('the map of an array', () => {
  const out = derive(`\
type Hidden = { n: number }
// @derive Covariant
export type Foo<A> = {
  plain: A[]
  self: ReadonlyArray<Foo<A>>
  nested: A[][]
  inline: { v: A }[]
  fn: Array<(n: number) => A>
  long: { value: A; label: string; another: number; yetAnother: ReadonlyArray<string>; more: boolean }[]
  hidden: { v: A; h: Hidden }[]
}`)!

  test('names its type argument, the type of the elements after mapping', () => {
    assert.match(out, /plain: self\.plain\.map<B>\(a => f\(a\)\)/)
    assert.match(out, /self: self\.self\.map<Foo<B>>\(x1 => mapFoo<A, B>\(x1, f\)\)/)
    assert.match(out, /nested: self\.nested\.map<B\[\]>\(x2 => x2\.map<B>\(a => f\(a\)\)\)/)
    assert.match(out, /inline: self\.inline\.map<\{ v: B \}>\(x3 => /)
    assert.match(out, /fn: self\.fn\.map<\(n: number\) => B>\(x4 => /)
  })

  test('has none for an element type that is written inline and is long, or that names a type that is not exported', () => {
    assert.match(out, /long: self\.long\.map\(x5 => /)
    assert.match(out, /hidden: self\.hidden\.map\(x6 => /)
    assert.doesNotMatch(out, /import type \{[^}]*Hidden/)
  })
})

describe('types of the standard library', () => {
  test('Map and ReadonlyMap are instances over their values, for any key type', () => {
    const out = derive(
      '// @derive Covariant, Foldable, Traversable\nexport type Foo<K, A> = { a: Map<K, A>; b: ReadonlyMap<string, A[]> | null }'
    )!
    assert.match(out, /a: MapCovariant<K>\(\)\.map\(self\.a, f\)/)
    assert.match(out, /ReadonlyMapFoldable<string>\(\)\.reduce\(self\.b, b, /)
    assert.match(out, /const traverseReadonlyMap = ReadonlyMapTraversable<string>\(\)\.traverse\(F\)/)
    assert.match(out, /MapTraversable<K>\(\)\.traverse\(F\)\(self\.a, f\)/)
    assert.throws(
      () => derive('// @derive Covariant\nexport type Foo<A> = { a: Map<A, string> }'),
      /No Covariant instance is known for Map over K, its type parameter number 1\. Supply one with/
    )
  })

  test('a Set is Foldable only, and the error says why', () => {
    assert.match(
      derive('// @derive Foldable\nexport type Foo<A> = { a: Set<A> }')!,
      /SetFoldable\.reduce\(self\.a, b, f\)/
    )
    assert.throws(
      () => derive('// @derive Covariant\nexport type Foo<A> = { a: ReadonlySet<A> }'),
      /No Covariant instance for ReadonlySet\. A Set merges elements that are equal, [^\n]*; it is Foldable only\. Use an array, or supply an instance of your own with:\n {4}\/\/ @instance Covariant ReadonlySet from "<module>#<export>"\n {4}at \/Foo\.ts:2:27/
    )
    assert.throws(() => derive('// @derive Traversable\nexport type Foo<A> = { a: Set<A> }'), /it is Foldable only/)
  })

  test('a Promise is Covariant only', () => {
    assert.match(
      derive('// @derive Covariant\nexport type Foo<A> = { a: Promise<A[]> }')!,
      /a: PromiseCovariant\.map\(self\.a, x1 => x1\.map<B>\(a => f\(a\)\)\)/
    )
    assert.throws(
      () => derive('// @derive Foldable\nexport type Foo<A> = { a: Promise<A> }'),
      /No Foldable instance for Promise\. What a Promise resolves to is not there to fold until later/
    )
  })

  test('an @instance directive takes the place of a built-in instance, and supplies a missing one', () => {
    const out = derive(
      '// @derive Covariant\n// @instance Covariant Set from "./sets.ts#SetCovariant"\nexport type Foo<A> = { a: Set<A> }'
    )!
    assert.match(out, /a: SetCovariant\.map\(self\.a, f\)/)
  })

  test('a type of your own with the name of one of them is derived like any other', () => {
    const out = derive(
      'export type Map<K, V> = { key: K; value: V }\n// @derive Covariant\nexport type Foo<A> = { a: Map<string, A> }'
    )!
    assert.match(out, /function mapMap<K, V, B>/)
  })
})

describe('@allow-unlawful', () => {
  const field = (directive: string): string => `\
// @derive Covariant
${directive}export type Foo<A> = { a: A | null; other: Bar<A> }
export type Bar<A> = { b?: A }`

  test('accepts the unlawful positions of the type it is above, and of no other', () => {
    assert.throws(() => derive(field('')), /"A \| null" is not a lawful functor position/)
    assert.throws(() => derive(field('// @allow-unlawful\n')), /"b\?: A" is not a lawful functor position/)
    const out = derive(field('// @allow-unlawful\n').replace('export type Bar', '// @allow-unlawful\nexport type Bar'))!
    assert.match(out, /a: \(self\.a === null \? null : f\(self\.a\)\)/)
  })

  describe('above an interface that others inherit a property from', () => {
    const inherited = (directive: string, above = ''): string => `\
export interface Phase { Binder: unknown }
${directive}export interface Base<P extends Phase> { alias?: P['Binder'] }
// @derive Covariant
${above}export interface Ident<P extends Phase> extends Base<P> { typ: 'Ident' }
// @derive Covariant
export interface Call<P extends Phase> extends Base<P> { typ: 'Call'; args: Ident<P>[] }`

    test('accepts the property wherever it is inherited', () => {
      const out = derive(inherited('// @allow-unlawful\n'))!
      assert.strictEqual(
        out.match(/\(self\.alias === undefined \? \{\} : \{ alias: f\.Binder\(self\.alias\) \}\)/g)?.length,
        2
      )
    })

    test('without it there is one error, at the property, that says where the directive goes', () => {
      assert.throws(
        () => derive(inherited('')),
        (error: unknown) => {
          assert.ok(error instanceof DeriveErrors)
          assert.strictEqual(error.errors.length, 1)
          assert.match(
            error.errors[0].message,
            /^"alias\?: P\['Binder'\]" is not a lawful functor position: .* accept this with a line "\/\/ @allow-unlawful" above Base, which declares the property, or above a type that inherits it \(--allow-unlawful does so for every type of a run\)\n {4}at \/Foo\.ts:2:42$/
          )
          return true
        }
      )
    })

    test('above a type that inherits it, the directive accepts it for that type alone', () => {
      assert.throws(
        () => derive(inherited('', '// @allow-unlawful\n')),
        (error: unknown) => {
          assert.ok(error instanceof DeriveErrors)
          // Call inherits it too, and has no directive.
          assert.strictEqual(error.errors.length, 1)
          assert.match(error.errors[0].message, /^"alias\?: P\['Binder'\]" is not a lawful functor position/)
          return true
        }
      )
    })

    test('holds for the base functor of a type that inherits it', () => {
      const source = (directive: string): string =>
        `${directive}export interface Base { alias?: Expr }\n// @derive BaseFunctor\nexport interface Expr extends Base { args: Expr[] }`
      assert.throws(
        () => derive(source('')),
        /In the base functor of Expr, field "alias": "alias\?: Expr" is not a lawful functor position: .* above Base, which declares it, or above the type \([^\n]*\n {4}at \/Foo\.ts:1:25$/
      )
      assert.match(derive(source('// @allow-unlawful\n'))!, /alias: f\(self\.alias\)/)
    })
  })

  test('above a type that a sort of a family goes through, it holds for the copy of that type', () => {
    const source = (directive: string): string =>
      "export type Expr = { type: 'Lit' } | { type: 'Block'; body: Stmt[] }\n" +
      `${directive}export type Else = { stmt?: Stmt }\n` +
      "export type Stmt = { type: 'If'; cond: Expr; else: Else }\n" +
      '// @family\n// @derive BaseFunctor\nexport type Syntax = { Expr: Expr; Stmt: Stmt }'
    assert.throws(() => derive(source('')), /above Else, which declares it, or above Syntax, the family/)
    assert.match(derive(source('// @allow-unlawful\n'))!, /stmt: f\.Stmt\(self\.stmt\)/)
  })

  test('holds for the base functor of the type', () => {
    const source = (directive: string): string =>
      `// @derive BaseFunctor\n${directive}export type Expr = { type: 'if'; then: Expr; else?: Expr } | { type: 'lit' }`
    assert.throws(() => derive(source('')), /In the base functor of Expr, field "else": "else\?: Expr" is not a lawful/)
    assert.match(
      derive(source('// @allow-unlawful\n'))!,
      /\.\.\.\(self\.else === undefined \? \{\} : \{ else: f\(self\.else\) \}\)/
    )
  })

  test('takes nothing after it, and a misspelt one is an error', () => {
    assert.throws(
      () => derive('// @derive Covariant\n// @allow-unlawful yes\nexport type Foo<A> = { a: A }'),
      /Cannot parse "\/\/ @allow-unlawful yes"; expected: \/\/ @allow-unlawful, with nothing after it\n {4}at \/Foo\.ts:2:1/
    )
    assert.throws(
      () => derive('// @derive Covariant\n// @allow-unlawfull\nexport type Foo<A> = { a: A }'),
      /Unknown directive "@allow-unlawfull"; did you mean "@allow-unlawful"\?/
    )
    assert.throws(
      () => derive('// @allow-unlawful\n\nexport type Foo<A> = { a: A }'),
      /"\/\/ @allow-unlawful" is not read/
    )
  })
})

describe('a fold and an unfold as plain functions', () => {
  const source = (classes: string): string =>
    `// @derive ${classes}\nexport type Nat = { type: 'Z' } | { type: 'S'; pred: Nat }`

  test('come with Recursive and Corecursive, and call the map of the base functor', () => {
    const out = derive(source('Recursive, Corecursive'))!
    assert.match(
      out,
      /export function cataNat<B>\(self: Nat, alg: \(layer: NatF<B>\) => B\): B \{\n {2}return alg\(mapNatF<Nat, B>\(self, child => cataNat<B>\(child, alg\)\)\)\n\}/
    )
    assert.match(
      out,
      /export function anaNat<S>\(seed: S, coalg: \(seed: S\) => NatF<S>\): Nat \{\n {2}return mapNatF<S, Nat>\(coalg\(seed\), next => anaNat<S>\(next, coalg\)\)\n\}/
    )
  })

  test('of a type that is not recursive take a base functor that does not use its parameter, `_X`', () => {
    for (const [name, type] of [
      ['Flat', "{ typ: 'A' } | { typ: 'B' }"],
      ['Refs', 'Leaf | { leaves: Leaf[] }'],
      ['Gen<T>', "{ typ: 'A'; t: T } | { typ: 'B' }"]
    ]) {
      const out = derive(
        `export type Leaf = { n: number }\n// @derive BaseFunctor, Recursive, Corecursive\nexport type ${name} = ${type}`
      )!
      const [stem, self, params] = name === 'Gen<T>' ? ['Gen', 'Gen<T>', 'T, '] : [name, name, '']
      assert.ok(out.includes(`export type ${stem}F<${params}_X> = ${type}\n`))
      // The type arguments say what the child is: it cannot be inferred from a base functor that has no child.
      assert.ok(
        out.includes(
          `export function cata${stem}<${params}B>(self: ${self}, alg: (layer: ${stem}F<${params}B>) => B): B {\n` +
            `  return alg(map${stem}F<${params}${self}, B>(self, child => cata${stem}<${params}B>(child, alg)))\n}`
        )
      )
      assert.ok(
        out.includes(
          `  return map${stem}F<${params}S, ${self}>(coalg(seed), next => ana${stem}<${params}S>(next, coalg))\n`
        )
      )
      assert.match(out, new RegExp(`export function map${stem}F<${params}X, B>\\(.*\\{\\n {2}return self\\n\\}`))
    }
  })

  test('each only with its class', () => {
    assert.doesNotMatch(derive(source('BaseFunctor'))!, /cataNat|anaNat/)
    assert.doesNotMatch(derive(source('Recursive'))!, /anaNat/)
    assert.doesNotMatch(derive(source('Corecursive'))!, /function cataNat/)
  })
})

// What a project that compiles with `noUnusedParameters` is told of otherwise: TS6196 for a type parameter of an
// alias, TS6133 for a parameter of a function. Neither is reported for a name that starts with an underscore.
describe('what a generated declaration declares and does not mention', () => {
  test('a type parameter of a base functor gets an underscore, and keeps its place', () => {
    const out = derive('// @derive Covariant, BaseFunctor, Recursive\nexport type Tree<A> = { kids: Tree<A>[] }')!
    assert.match(out, /^export type TreeF<_A, X> = \{ kids: X\[\] \}$/m)
    assert.match(out, /readonly type: TreeF<this\["Out1"\], this\["Target"\]>/)
    assert.match(out, /^export function mapTreeF<A, X, B>\(self: TreeF<A, X>, f: \(a: X\) => B\): TreeF<A, B> \{$/m)
    assert.match(out, /alg: \(layer: TreeF<A, B>\) => B\)/)
  })

  test('one that is mentioned only in the constraint of another is left', () => {
    const out = derive(
      '// @derive BaseFunctor\nexport type Tree<A, K extends keyof A> = { key: K; kids: Tree<A, K>[] }'
    )!
    assert.match(out, /^export type TreeF<A, K extends keyof A, X> = \{ key: K; kids: X\[\] \}$/m)
  })

  test('the new name is not one that the alias has or mentions', () => {
    const taken = derive('// @derive BaseFunctor\nexport type Tree<A, _A> = { a: _A; kids: Tree<A, _A>[] }')!
    assert.match(taken, /^export type TreeF<_A1, _A, X> = \{ a: _A; kids: X\[\] \}$/m)
    const named = derive(
      'export type _A = { n: number }\n// @derive BaseFunctor\nexport type Tree<A> = { a: _A; kids: Tree<A>[] }'
    )!
    assert.match(named, /^export type TreeF<_A1, X> = \{ a: _A; kids: X\[\] \}$/m)
  })

  test('one that has an underscore already is left as well', () => {
    const out = derive('// @derive Covariant, BaseFunctor\nexport type Tag<_A> = { tag: string }')!
    assert.match(out, /^export type TagF<_A, _X> = \{ tag: string \}$/m)
    assert.match(out, /^export function mapTag<_A, B>\(self: Tag<_A>, _f: \(a: _A\) => B\): Tag<B> \{$/m)
  })

  test('a property that is named as a type parameter is not a mention of it', () => {
    const out = derive('// @derive BaseFunctor\nexport type Tree<A> = { A: number; kids: Tree<A>[] }')!
    assert.match(out, /^export type TreeF<_A, X> = \{ A: number; kids: X\[\] \}$/m)
  })

  test('a parameter of a function gets one too: of a type that holds no value of its type parameter', () => {
    const out = derive('// @derive Covariant, Foldable, Traversable\nexport type Tag<A> = { tag: string }')!
    assert.match(
      out,
      /^export function mapTag<A, B>\(self: Tag<A>, _f: \(a: A\) => B\): Tag<B> \{\n {2}return self\n\}/m
    )
    assert.match(
      out,
      /^export function reduceTag<A, B>\(_self: Tag<A>, b: B, _f: \(b: B, a: A\) => B\): B \{\n {2}return b\n\}/m
    )
    assert.match(out, /^export function reduceRightLazyTag<A, B>\(_self: Tag<A>, b: \(\) => B, _f: /m)
    assert.match(out, /return function go<A, B, R, O, E>\(self: Tag<A>, _f: \(a: A\) => Kind<F, R, O, E, B>\)/)
  })

  test('a property that is named as a parameter is not a mention of it', () => {
    const out = derive('// @derive Bicovariant\nexport type Pair<A, B> = { f: A; g: string }')!
    assert.match(out, /_g: \(b: B\) => D\): Pair<C, D> \{\n {2}return \{ \.\.\.self, f: f\(self\.f\) \}/)
    const other = derive('// @derive Bicovariant\nexport type Pair<A, B> = { f: string; g: B }')!
    assert.match(
      other,
      /_f: \(a: A\) => C, g: \(b: B\) => D\): Pair<C, D> \{\n {2}return \{ \.\.\.self, g: g\(self\.g\) \}/
    )
  })
})

describe('the bimap of a base functor', () => {
  const foo = (directives: string, type = 'Foo<A> = { a: A; next: Foo<A>[] }'): string =>
    `${directives}\nexport type ${type}`

  test('comes with BaseFunctor when the type has a map under its own name, and is over what that is over', () => {
    for (const directives of ['// @derive Functor\n// @derive BaseFunctor', '// @derive BaseFunctor, Covariant']) {
      const out = derive(foo(directives))!
      assert.ok(
        out.includes(
          'export function bimapFooF<A, X, C, D>(self: FooF<A, X>, f: (a: A) => C, g: (b: X) => D): FooF<C, D> {\n' +
            '  return { ...self, a: f(self.a), next: self.next.map<D>(a => g(a)) }\n}'
        )
      )
      assert.match(
        out,
        /^ {2}Bicovariant: \/\*#__PURE__\*\/ makeBicovariantAt<FooFTypeLambda>\(bimapFooF<"Out1", "Target", "Out1B", "TargetB">\)$/m
      )
    }
    const first = derive(
      foo('// @derive Functor over E\n// @derive BaseFunctor', 'Foo<E, A> = { e: E; next: Foo<E, A>[] }')
    )!
    assert.match(
      first,
      /bimapFooF<E, A, X, C, D>\(self: FooF<E, A, X>, f: \(a: E\) => C, g: \(b: X\) => D\): FooF<C, A, D>/
    )
    assert.match(first, /readonly type: FooF<this\["Out1"\], this\["Out2"\], this\["Target"\]>/)
  })

  test('not without such a map: no Covariant, one that is named with "as", or another class', () => {
    for (const directives of [
      '// @derive BaseFunctor, Recursive',
      '// @derive Foldable\n// @derive BaseFunctor',
      '// @derive Covariant as Bar\n// @derive BaseFunctor'
    ]) {
      assert.doesNotMatch(derive(foo(directives))!, /bimap|Bicovariant/)
    }
    const consumes = 'Foo<A> = { run: (a: A) => void; next: Foo<A>[] }'
    assert.doesNotMatch(derive(foo('// @derive Contravariant\n// @derive BaseFunctor', consumes))!, /bimap/)
    const both = 'Foo<A> = { run: (a: A) => A; next: Foo<A>[] }'
    assert.doesNotMatch(derive(foo('// @derive Invariant\n// @derive BaseFunctor', both))!, /bimap/)
  })

  test('takes the record that a map over several type parameters takes, and is still one walk', () => {
    const out = derive(
      foo('// @derive Covariant over A, B\n// @derive BaseFunctor', 'Foo<A, B> = { a: A; b: B; next: Foo<A, B>[] }')
    )!
    assert.ok(
      flat(out).includes(
        'export function bimapFooF<A, B, X, A1, B2, B1>(self: FooF<A, B, X>, f: { A: (a: A) => A1; B: (a: B) => B2 }, g: (a: X) => B1): FooF<A1, B2, B1> { ' +
          'return { ...self, a: f.A(self.a), b: f.B(self.b), next: self.next.map<B1>(a => g(a)) } }'
      )
    )
    assert.match(out, /^export function mapFooFOverAB</m)
    // It is exported, and nothing calls it.
    assert.strictEqual(out.match(/mapFooFOverAB/g)?.length, 1)
    assert.doesNotMatch(out, /Bicovariant/)
  })

  test('a part of the base functor has a bimap of its own, and a type outside it the function over what it is given', () => {
    const out = derive(
      'export type Both<A, B> = { a: A; b: B }\n' +
        "export type Either<L, R> = { t: 'l'; l: L } | { t: 'r'; r: R }\n" +
        'export type Arm<A, B> = { both: Both<A, B>; swapped: Both<B, A>; rec: Foo<A, B>; e: Either<A, Foo<A, B>> }\n' +
        '// @derive Covariant over A, B\n// @derive BaseFunctor\n' +
        'export type Foo<A, B> = { a: A; arms: Arm<A, B>[]; next: () => Foo<A, B> }'
    )!
    assert.ok(
      flat(out).includes(
        'export function bimapFooF<A, B, X, A1, B2, B1>(self: FooF<A, B, X>, f: { A: (a: A) => A1; B: (a: B) => B2 }, g: (a: X) => B1): FooF<A1, B2, B1> { ' +
          'return { ...self, a: f.A(self.a), arms: self.arms.map<FooF_Arm<A1, B2, B1>>(x1 => bimapFooF_Arm<A, B, X, A1, B2, B1>(x1, f, g)), next: () => g(self.next()) } }'
      )
    )
    // The record itself where the names agree, a record of its functions where they do not, and for two type
    // parameters of which one is a child, the bimap of that type.
    assert.ok(
      flat(out).includes(
        'function bimapFooF_Arm<A, B, X, A1, B2, B1>(self: FooF_Arm<A, B, X>, f: { A: (a: A) => A1; B: (a: B) => B2 }, g: (a: X) => B1): FooF_Arm<A1, B2, B1> { ' +
          'return { ...self, both: mapBothOverAB<A, B, A1, B2>(self.both, f), swapped: mapBothOverAB<B, A, B2, A1>(self.swapped, { A: f.B, B: f.A }), rec: g(self.rec), e: bimapEither<A, X, A1, B1>(self.e, f.A, g) } }'
      )
    )
  })

  test('takes a function for each property of a record parameter', () => {
    const out = derive(
      'export interface Phase { Col: unknown; Fn: unknown }\n' +
        '// @derive Functor\n// @derive BaseFunctor\n' +
        "export type Expr<P extends Phase> = { type: 'Col'; col: P['Col'] } | { type: 'Call'; fn: P['Fn']; args: Expr<P>[] }"
    )!
    assert.ok(
      flat(out).includes(
        'export function bimapExprF<P extends Phase, X, P1 extends Phase, B>(self: ExprF<P, X>, f: { [K in keyof P1 & keyof Phase]: (a: P[K]) => P1[K] }, g: (a: X) => B): ExprF<P1, B> { ' +
          'switch (self.type) { case "Col": return { ...self, col: f.Col(self.col) } ' +
          'case "Call": return { ...self, fn: f.Fn(self.fn), args: self.args.map<B>(a => g(a)) } } }'
      )
    )
  })

  test('the map over the first alone is exported with it, named after what it is over', () => {
    const plain = derive(foo('// @derive Functor\n// @derive BaseFunctor'))!
    assert.ok(
      plain.includes(
        'export function mapFooFOverA<A, X, B>(self: FooF<A, X>, f: (a: A) => B): FooF<B, X> {\n' +
          '  return { ...self, a: f(self.a) }\n}'
      )
    )
    // The bimap is one walk, and does not call it.
    assert.strictEqual(plain.match(/mapFooFOverA/g)?.length, 1)
    const phase = derive(
      'export interface Phase { Col: unknown }\n// @derive Functor\n// @derive BaseFunctor\n' +
        "export type Expr<P extends Phase> = { col: P['Col']; args: Expr<P>[] }"
    )!
    assert.match(phase, /^export function mapExprFOverP<P extends Phase, X, P1 extends Phase>\(/m)
    assert.doesNotMatch(derive(foo('// @derive BaseFunctor'))!, /mapFooFOverA/)
  })

  test('a part of the base functor that has none of the properties is left as it is, with no function of its own', () => {
    const out = derive(
      'export interface Phase { Col: unknown }\n' +
        'export type Order<P extends Phase> = { by: Expr<P>; desc: boolean }\n' +
        '// @derive Functor\n// @derive BaseFunctor\n' +
        "export type Expr<P extends Phase> = { col: P['Col']; order: Order<P>[]; last: Order<P> }"
    )!
    assert.doesNotMatch(out, /mapExprF_OrderOverP/)
    assert.ok(
      flat(out).includes(
        'export function mapExprFOverP<P extends Phase, X, P1 extends Phase>(self: ExprF<P, X>, f: { [K in keyof P1 & keyof Phase]: (a: P[K]) => P1[K] }): ExprF<P1, X> { ' +
          'return { ...self, col: f.Col(self.col) } }'
      )
    )
  })
})

describe('names inside generated functions', () => {
  const source = (first: string, second: string): string => `\
// @derive Traversable${first}
export type Foo<A> = { a: ReadonlyArray<A> }
// @derive Traversable${second}
export type Bar<A> = { b: ReadonlyArray<A> }`

  test('a constant for a built-in traverse does not take the name of a function of the file', () => {
    const out = derive(source(' as ReadonlyArray', ''))!
    assert.match(out, /export function traverseReadonlyArray<F extends TypeLambda>/)
    assert.match(out, /const traverseReadonlyArray2 = ReadonlyArrayTraversable\.traverse\(F\)/)
    assert.doesNotMatch(out, /const traverseReadonlyArray = /)
  })

  test('nor a function the name of a constant that an earlier one has', () => {
    assert.throws(
      () => derive(source('', ' as ReadonlyArray')),
      /would declare "traverseReadonlyArray", which clashes with another declaration of that name/
    )
  })
})
