import * as assert from 'node:assert'
import { describe, test } from 'node:test'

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

  test('the slot of a TypeLambda is intersected with the constraint, which may be about another parameter', () => {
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
      /return \{ \.\.\.self, first: self\.first\.map\(x1 => x1\.map\(a => f\(a\)\)\), second: self\.second\.map\(a => f\(a\)\), own: f\(self\.own\) \}/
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
    assert.match(out, /switch \(self\.kind\) \{\n {4}case "node":\n {6}return mapBranch\(self, f\)/)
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

  test('an error in an inherited member is reported at the interface', () => {
    assert.throws(
      () =>
        derive(
          'interface Base<T> { test: (t: T) => boolean }\n// @derive Covariant\nexport interface Foo<A> extends Base<A> {}'
        ),
      /A occurs in a contravariant position[^\n]*\n {4}at \/Foo\.ts:3:1/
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
      /switch \(self\.error\) \{\n {4}case undefined:\n {6}return \{ \.\.\.self, data: f\(self\.data\) \}\n {4}case null:\n {6}return \{ \.\.\.self, data: self\.data\.map\(a => f\(a\)\) \}\n {4}default:\n {6}return self\n {2}\}/
    )
    const nested = derive(
      '// @derive Covariant\nexport type Foo<A> = { r: { error: null; data: A } | { error: string; data: null } }'
    )!
    assert.match(nested, /r: \(self\.r\.error === null \? \{ \.\.\.self\.r, data: f\(self\.r\.data\) \} : self\.r\)/)
  })

  test('a property that may be null in two members, or is optional, does not', () => {
    for (const members of [
      '{ error: null; data: A } | { error: string | null; data: null }',
      '{ error: null; data: A } | { error?: string; data: null }',
      '{ error: number; data: A } | { error: string; data: null }'
    ]) {
      assert.throws(
        () => derive(`// @derive Covariant\nexport type Foo<A> = ${members}`),
        /they share no literal-typed property with distinct values/
      )
    }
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
      /a: PromiseCovariant\.map\(self\.a, x1 => x1\.map\(a => f\(a\)\)\)/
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
      /export function cataNat<B>\(self: Nat, alg: \(layer: NatF<B>\) => B\): B \{\n {2}return alg\(mapNatF\(self, \(child: Nat\) => cataNat\(child, alg\)\)\)\n\}/
    )
    assert.match(
      out,
      /export function anaNat<S>\(seed: S, coalg: \(seed: S\) => NatF<S>\): Nat \{\n {2}return mapNatF\(coalg\(seed\), next => anaNat\(next, coalg\)\)\n\}/
    )
  })

  test('of a type that is not recursive take a base functor that does not use its parameter', () => {
    for (const [name, type] of [
      ['Flat', "{ typ: 'A' } | { typ: 'B' }"],
      ['Refs', 'Leaf | { leaves: Leaf[] }'],
      ['Gen<T>', "{ typ: 'A'; t: T } | { typ: 'B' }"]
    ]) {
      const out = derive(
        `export type Leaf = { n: number }\n// @derive BaseFunctor, Recursive, Corecursive\nexport type ${name} = ${type}`
      )!
      const [stem, self, params] = name === 'Gen<T>' ? ['Gen', 'Gen<T>', 'T, '] : [name, name, '']
      assert.ok(out.includes(`export type ${stem}F<${params}X> = ${type}\n`))
      // The parameter of the callback has its type: it cannot be inferred from a base functor that has no child.
      assert.ok(
        out.includes(
          `export function cata${stem}<${params}B>(self: ${self}, alg: (layer: ${stem}F<${params}B>) => B): B {\n` +
            `  return alg(map${stem}F(self, (child: ${self}) => cata${stem}(child, alg)))\n}`
        )
      )
      assert.ok(out.includes(`  return map${stem}F(coalg(seed), next => ana${stem}(next, coalg))\n`))
      assert.match(out, new RegExp(`export function map${stem}F<${params}X, B>\\(.*\\{\\n {2}return self\\n\\}`))
    }
  })

  test('each only with its class', () => {
    assert.doesNotMatch(derive(source('BaseFunctor'))!, /cataNat|anaNat/)
    assert.doesNotMatch(derive(source('Recursive'))!, /anaNat/)
    assert.doesNotMatch(derive(source('Corecursive'))!, /function cataNat/)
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
