import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { derive, flat } from './helpers.ts'

describe('deriveSourceFile', () => {
  describe('unions without a tag', () => {
    test('are told apart by typeof and by being an array, with one object type as what is left', () => {
      const out = derive('// @derive Covariant, Foldable\nexport type Foo<A> = string | A[] | { value: A }')!
      assert.match(out, /import \{ ArrayFoldable, isArray \} from/)
      assert.match(
        out,
        /return \(typeof self === "string" \? self : isArray\(self\) \? self\.map<B>\(a => f\(a\)\) : \{ \.\.\.self, value: f\(self\.value\) \}\)/
      )
      assert.match(
        out,
        /if \(typeof self !== "string"\) \{\n {4}if \(isArray\(self\)\) \{\n[^}]*\} else \{\n {6}b = f\(b, self\.value\)/
      )
    })

    test('need no test for members that stay as they are, when what is left does too', () => {
      const out = derive("// @derive Covariant\nexport type Foo<A> = 'none' | 1 | true | { fixed: string } | A[]")!
      assert.match(out, /return \(isArray\(self\) \? self\.map<B>\(a => f\(a\)\) : self\)/)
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
        /\(\(typeof self === "string" \|\| typeof self === "number" \|\| self === null\) \? self : isArray\(self\) \? self\.map<B>\(a => f\(a\)\) : mapBox<A, B>\(self, f\)\)/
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
      assert.match(
        out,
        /export const StreamFInstances = \{\n {2}Covariant: .*,\n {2}Foldable: [^}]*,\n {2}Traversable: /
      )
      const reader = derive('// @derive BaseFunctor\nexport type Ask = { next: (answer: string) => Ask }')!
      assert.match(reader, /export const AskFInstances = \{\n {2}Covariant: .*\n\}/)
    })
  })

  test('a rest element in a tuple is handled as an array, wherever it is', () => {
    const out = derive('// @derive Covariant, Foldable\nexport type Foo<A> = [first: A, ...middle: A[], last: string]')!
    assert.match(
      flat(out),
      /return \(\[f\(self\[0\]\), \.\.\.\(self\.slice\(1, -1\) as A\[\]\)\.map<B>\(a => f\(a\)\), \(self\[self\.length - 1\] as string\)\] satisfies \[first: B, \.\.\.middle: B\[\], last: string\]\)/
    )
    assert.match(
      out,
      /b = f\(b, self\[0\]\)\n {2}for \(const a of \(self\.slice\(1, -1\) as A\[\]\)\) b = f\(b, a\)\n {2}return b/
    )
    assert.match(
      derive('// @derive Covariant\nexport type Foo<A> = readonly [string, ...A[]]')!,
      /\[self\[0\], \.\.\.\(self\.slice\(1\) as A\[\]\)\.map<B>\(a => f\(a\)\)\] satisfies readonly \[string, \.\.\.B\[\]\]/
    )
  })

  describe('intersections', () => {
    test('of object types are one object with the fields of them all', () => {
      const out = derive(`\
export interface Meta { id: number }
// @derive Covariant, Foldable
export type Foo<A> = Meta & { value: A } & { more: A[] }`)!
      assert.match(out, /return \{ \.\.\.self, value: f\(self\.value\), more: self\.more\.map<B>\(a => f\(a\)\) \}/)
      assert.match(out, /b = f\(b, self\.value\)\n {2}for \(const a of self\.more\) b = f\(b, a\)/)
    })

    test('may have one member that is another generic type, which every function visits first', () => {
      const out = derive(`\
export type Named<T> = { name: T }
// @derive Covariant, Foldable, Traversable
export type Foo<A> = { value: A } & Named<A>`)!
      assert.match(out, /b = reduceNamed<A, B>\(self, b, f\)\n {2}return f\(b, self\.value\)/)
      assert.match(out, /F\.product\(traverseNamed\(F\)<A, B, R, O, E>\(self, f\), f\(self\.value\)\)/)
      assert.match(
        out,
        /return \{ \.\.\.\(self as Omit<typeof self, keyof Named<A>>\), \.\.\.mapNamed<A, B>\(self, f\), value: f\(self\.value\) \}/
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

    test('accepts a type parameter that may be null, undefined or absent', () => {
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
      assert.match(out, /b: \(self\.b === null \? null : mapFoo<A, B>\(self\.b, f\)\)/)
    })

    test('accepts the type parameter next to primitives and arrays, as what is left when it is none of them', () => {
      const out = unlawful('// @derive Covariant, Foldable, Traversable\nexport type Foo<A> = A | string')
      assert.match(out, /return \(typeof self === "string" \? \(self as B \| string\) : f\(self\)\)/)
      assert.match(out, /if \(typeof self !== "string"\) \{\n {4}b = f\(b, self\)\n {2}\}/)
      assert.match(
        out,
        /return \(typeof self === "string" \? F\.of<Foo<B>, R, O, E>\(\(self as Foo<B>\)\) : \(f\(self\) as Kind<F, R, O, E, Foo<B>>\)\)/
      )
    })

    test('tests for every other member first, mapping those that mention the type parameter', () => {
      const out = unlawful("// @derive Covariant\nexport type Foo<A> = { a: A | A[] | 'none' | number | null }")
      assert.match(
        flat(out),
        /a: \(self\.a === null \? null : \(\(typeof self\.a === "string" \|\| typeof self\.a === "number"\) \? \(self\.a as B \| B\[\] \| 'none' \| number \| null\) : isArray\(self\.a\) \? self\.a\.map<B>\(a => f\(a\)\) : f\(self\.a\)\)\)/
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
        'the type parameter next to an object type',
        'A | { x: number }',
        /A can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "\{ x: number \}"/
      ],
      ['the type parameter next to members that clash', 'A | string[] | A[]', /more than one of them can be an array/],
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
      assert.match(out, /bars: self\.bars\.map<FooF_Bar<A, B>>\(x1 => mapFooF_Bar<A, X, B>\(x1, f\)\)/)
      assert.match(out, /function mapFooF_Baz<A, X, B>\(self: FooF_Baz<A, X>, f: \(a: X\) => B\): FooF_Baz<A, B>/)
      assert.deepStrictEqual(out.match(/export const \w+/g), [
        'export const FooFInstances',
        'export const FooInstances'
      ])
    })
  })

  describe('comments in a type', () => {
    test('after a member of a union are not copied into its base functor, which keeps every member', () => {
      const out = derive(`\
export type Neg = { type: 'Neg'; arg: E }
export type Lit = { type: 'Lit'; value: number }
export type Add = { type: 'Add'; left: E; right: E }
// @derive BaseFunctor, Recursive
export type E =
  | Neg
  | Lit // a trailing comment
  | Add`)!
      assert.match(out, /^export type EF<X> = EF_Neg<X> \| Lit \| EF_Add<X>$/m)
      assert.match(
        out,
        /export function mapEF<X, B>\(self: EF<X>, f: \(a: X\) => B\): EF<B> \{\n {2}switch \(self\.type\) \{\n {4}case "Neg":\n {6}return mapEF_Neg<X, B>\(self, f\)\n {4}case "Lit":\n {6}return self\n {4}case "Add":\n {6}return mapEF_Add<X, B>\(self, f\)\n {2}\}\n\}/
      )
    })

    test('of every kind and in every place are left out of a base functor and its copies', () => {
      const out = derive(`\
export type Neg = { type: 'Neg'; /* why */ arg: E // the argument
}
export type Add = {
  // before the first field
  type: 'Add' // no separator but the line break
  /** The left one. */
  left: E /* l */
  /* before a field */ right: E; // after a separator
  // after the last field
}
export interface Mul {
  // before the first member
  type: 'Mul' // tag
  /** The factors. */
  args: Array</* of */ E> // after the last member
}
// @derive BaseFunctor
export type E =
  // before the first member
  | Neg /* a block */
  /** JSDoc on a member. */
  | Add // a trailing comment
  | Mul
  | { type: 'Url'; url: 'http://x' /* not the string */; next: E } // after the last member`)!
      assert.match(
        out,
        /^export type EF<X> = EF_Neg<X> \| EF_Add<X> \| EF_Mul<X> \| \{ type: 'Url'; url: 'http:\/\/x'; next: X \}$/m
      )
      assert.match(out, /^export type EF_Neg<X> = \{ type: 'Neg'; arg: X \}$/m)
      assert.match(out, /^export type EF_Add<X> = \{ type: 'Add'; left: X; right: X; \}$/m)
      assert.match(out, /^export type EF_Mul<X> = \{ type: 'Mul'; args: Array<X> \}$/m)
      assert.deepStrictEqual(/^export function mapEF<[\s\S]*?^\}/m.exec(out)?.[0].match(/case "\w+"/g), [
        'case "Neg"',
        'case "Add"',
        'case "Mul"',
        'case "Url"'
      ])
      // After the first line of the file, only the marks on the instances are comments.
      assert.doesNotMatch(out.replace(/^.*\n/, '').replaceAll("'http://x'", ''), /\/\/|\/\*(?!#__PURE__\*\/)/)
    })

    test('are left out of the types that the functions of any derivation are annotated with', () => {
      const out = derive(`\
// @derive Covariant
export interface Foo<K extends string // or
  | number, A> {
  // before
  pair: [A, // the second
    K] // after
  /** A function. */
  f?: (x: number /* p */) => /* result */ A
  u: { t: 1; a: A } // one
    | { t: 2 } // two
}`)!
      assert.match(out, /readonly type: Foo<this\["Out1"\] & \(string \| number\), this\["Target"\]>/)
      assert.match(
        out,
        /export function mapFoo<K extends string \| number, A, B>\(self: Foo<K, A>, f: \(a: A\) => B\): Foo<K, B> \{/
      )
      assert.match(flat(out), /pair: \(\[f\(self\.pair\[0\]\), self\.pair\[1\]\] satisfies \[B, K\]\)/)
      assert.doesNotMatch(out.replace(/^.*\n/, ''), /\/\/|\/\*(?!#__PURE__\*\/)/)
    })
  })
})
