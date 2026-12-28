import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { Project } from 'ts-morph'

import { DeriveError, DeriveErrors } from '../../packages/effect-derive/src/derive/analyze.ts'
import { deriveSourceFile } from '../../packages/effect-derive/src/derive/derive.ts'
import { derive, flat } from './helpers.ts'

describe('deriveSourceFile', () => {
  describe('rejects', () => {
    const cases: Array<[name: string, source: string, message: RegExp]> = [
      [
        'the type parameter in a function parameter',
        'export type Foo<A> = { test: (a: A) => boolean }',
        /contravariant position/
      ],
      [
        'the type parameter in two type arguments',
        'export type Foo<A> = { both: Map<A, A> }',
        /occurs in 2 type arguments/
      ],
      [
        'a type with no known instance',
        'export type Foo<A> = { set: WeakSet<A> }',
        /No Covariant instance is known for WeakSet[\s\S]*@instance Covariant WeakSet from/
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
      [
        'a constrained type parameter',
        'export type Foo<A extends string> = { a: A }',
        /the type parameter A is constrained \(A extends string\), so the type is not a functor over it/
      ],
      ['an optional tuple element', 'export type Foo<A> = { as: [string, a?: A[]] }', /Optional tuple elements/],
      [
        'an intersection whose members share a property that mentions the type parameter',
        'export type Foo<A> = { value: A } & { value: string }',
        /Property "value" is in more than one member of this intersection, and A occurs in it/
      ],
      [
        'a union inside an intersection',
        "export type Foo<A> = { id: number } & ({ type: 'a'; a: A } | { type: 'b' })",
        /Unsupported member of an intersection: "\(\{ type: 'a'; a: A \} \| \{ type: 'b' \}\)"/
      ],
      [
        'an intersection of two references that mention the type parameter',
        'export type Foo<A> = P<A> & Q<A>\nexport type P<T> = { p: T }\nexport type Q<T> = { q: T }',
        /More than one member of this intersection is a reference to a type that mentions A/
      ],
      ['a mapped type', 'export type Foo<A> = { [K in "x" | "y"]: A }', /Unsupported type syntax \(MappedType\)/],
      ['an unknown class', 'export type Foo<A> = { a: A }', /Unknown class "Monad"/],
      ['an unexported type', 'type Foo<A> = { a: A }', /must be exported/]
    ]

    for (const [name, source, message] of cases) {
      test(name, () => {
        const derive_ = name === 'an unknown class' ? 'Monad' : 'Covariant'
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
        `is not a lawful functor position: when A is itself ${what}, or f returns ${what}, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function\\. Wrap A in an object \\(for example Option\\), or accept this with a line "\\/\\/ @allow-unlawful" above Foo \\(--allow-unlawful does so for every type of a run\\)\\n {4}at /Foo\\.ts:2:\\d+$`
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
      test(`a type parameter that cannot be told from the rest of its union, without allowUnlawful: ${field}`, () => {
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
            "// A remark.\n\n// @derive BaseFunctor\nexport type Foo = { type: 'a' } | { type: 'b'; next: WeakSet<Foo> }"
          ),
        (error: Error) =>
          error.message.startsWith(
            'In the base functor of Foo, field "next": No Covariant instance is known for WeakSet.'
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

describe('a union whose members cannot be told apart', () => {
  const reasonOf = (source: string): string => {
    try {
      derive(source)
    } catch (error) {
      if (error instanceof DeriveErrors) return error.errors[0].message
      throw error
    }
    return ''
  }
  const apart = 'Cannot tell the members of this union apart at runtime: '
  const untagged = `${apart}they share no literal-typed property with distinct values, and no property that has a value in one of them and is null, undefined or never in the others`

  test('is reported with the type it is in', () => {
    assert.strictEqual(
      reasonOf('// @derive Covariant\nexport type Foo<A> = { a: A } | { b: A }'),
      `In Foo: ${untagged}\n    at /Foo.ts:2:22`
    )
    assert.strictEqual(
      reasonOf('// @derive Covariant\nexport type Foo<A> = A[] | readonly [A, A]'),
      `In Foo: ${apart}more than one of them can be an array\n    at /Foo.ts:2:22`
    )
    assert.strictEqual(
      reasonOf('// @derive Covariant\nexport type Foo<A> = { a: A } | unknown'),
      `In Foo: ${apart}"unknown" is not an object type, a primitive or an array\n    at /Foo.ts:2:33`
    )
    assert.strictEqual(
      reasonOf("// @discriminator id\n// @derive Covariant\nexport type Foo<A> = { t: 'a'; a: A } | { t: 'b' }"),
      'In Foo: "id" does not discriminate the members of this union\n    at /Foo.ts:3:22'
    )
  })

  test('and with the path of the field it is in', () => {
    assert.strictEqual(
      reasonOf('// @derive Covariant\nexport type Foo<A> = { outer: { "in-ner": Array<{ a: A } | { b: A }> } }'),
      `In Foo, field "outer.in-ner": ${untagged}\n    at /Foo.ts:2:49`
    )
    assert.strictEqual(
      reasonOf('// @allow-unlawful\n// @derive Covariant\nexport interface Foo<A> { u: { v: A | { a: A } } }'),
      `In Foo, field "u.v": ${apart}A can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "{ a: A }"\n    at /Foo.ts:3:39`
    )
  })

  test('in the type that declares it, when that is another one than has the directive', () => {
    assert.strictEqual(
      reasonOf(
        '// @derive Covariant\nexport type Foo<A> = { bar: Bar<A> }\nexport type Bar<A> = { u: { a: A } | { b: A } }'
      ),
      `In Bar, field "u": ${untagged}\n    at /Foo.ts:3:27`
    )
  })

  test('in the interface, at the member, when its members are listed with those it inherits', () => {
    assert.strictEqual(
      reasonOf(
        'export interface Base { id: number }\n// @derive Covariant\nexport interface Foo<A> extends Base { u: { a: A } | { b: A } }'
      ),
      `In Foo, field "u": ${untagged}\n    at /Foo.ts:3:40`
    )
  })

  test('in a base functor, as its other errors are', () => {
    assert.strictEqual(
      reasonOf('// @derive BaseFunctor\nexport type Foo = { deep: { x: { a: Foo } | { b: Foo } } }'),
      `In the base functor of Foo, field "deep.x": ${untagged}\n    at /Foo.ts:2:32`
    )
  })

  test('in a base functor, the type itself next to an object type: its carrier is what cannot be told apart', () => {
    const list = (directive: string): string =>
      `// @derive ${directive}\nexport type List<A> = { typ: 'Nil' } | { typ: 'Cons'; head: A; tail: List<A> | End }\n` +
      "export type End = { typ: 'End' }"
    assert.strictEqual(
      reasonOf(list('BaseFunctor')),
      'In the base functor of List, field "tail": This position holds List<A> itself or the object type "End". ' +
        'In a fold List<A> is replaced by the carrier, which can be any type (a number, or another object), so nothing at runtime tells the two apart. ' +
        "Wrap List<A> in an object with a tag of its own, for example:\n    | { typ: 'List'; list: List<A> }\n    | End\n    at /Foo.ts:2:64"
    )
    // The type's own functions go by the tag that a List has.
    assert.match(
      derive(list('Functor'))!,
      /\(self\.tail\.typ === "Nil" \|\| self\.tail\.typ === "Cons"\) \? mapList<A, B>\(self\.tail, f\)/
    )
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
    const [error] = errorsOf('// @derive Covariant\nexport type Foo<A> = { set: WeakSet<A> }')
    assert.ok(error instanceof DeriveError)
    assert.deepStrictEqual([error.file, error.line, error.column], ['/src/Foo.ts', 2, 29])
    assert.match(error.reason, /^No Covariant instance is known for WeakSet\./)
    assert.strictEqual(error.message, `${error.reason}\n    at /src/Foo.ts:2:29`)
  })

  test('are all reported, one for each declaration that fails', () => {
    const errors = errorsOf(`\
// @derive Covariant
export type Foo<A> = { set: WeakSet<A> }
// @derive Covariant
export type Fine<A> = { a: A }
// @derive Covariant, Foldable
export type Bar<A> = { map: WeakMap<object, A> }
// @derive Covariant
type Hidden<A> = { a: A }`)
    assert.deepStrictEqual(
      errors.map(error => `${error.line}: ${error.reason.split(/[.;(]/)[0]}`),
      [
        '2: No Covariant instance is known for WeakSet',
        '6: No Covariant instance is known for WeakMap',
        '8: Hidden must be exported so that the generated file can import it'
      ]
    )
  })
})

describe('inputs that used to be accepted wrongly', () => {
  test('the type parameter behind an alias, next to null or as an optional property', () => {
    const source = (field: string): string =>
      `export type Id<T> = T\nexport type Id2<T> = Id<T>\n// @derive Covariant\nexport type Foo<A> = { ${field} }`
    assert.throws(() => derive(source('v: Id<A> | null')), /"Id<A> \| null" is not a lawful functor position/)
    assert.throws(() => derive(source('w?: Id<A>')), /"w\?: Id<A>" is not a lawful functor position/)
    assert.throws(() => derive(source('w?: Id2<Id<A>>')), /is not a lawful functor position/)
    assert.match(derive(source('v: Id<A[]> | null; w?: Id<{ a: A }>'))!, /mapId/)
    assert.match(derive(source('v: Id<A> | null; w?: Id<A>'), { allowUnlawful: true })!, /mapId/)
  })

  test('traverse of an optional type parameter goes by the input, like map, when f returns undefined', () => {
    const out = derive('// @derive Covariant, Traversable\nexport type Foo<A> = { a?: A; n: number }', {
      allowUnlawful: true
    })!
    assert.match(out, /\.\.\.\(self\.a === undefined \? \{\} : \{ a: f\(self\.a\) \}\)/)
    assert.match(flat(out), /\.\.\.\(self\.a === undefined \? \{\} : \{ a: v\d as B \}\)/)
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
      reasonFor('WeakSet<A>'),
      'No Covariant instance is known for WeakSet. Supply one with:\n    // @instance Covariant WeakSet from "<module>#<export>"'
    )
    assert.strictEqual(
      reasonFor('Map<A, string>'),
      'No Covariant instance is known for Map over K, its type parameter number 1. Supply one with:\n    // @instance Covariant Map over K from "<module>#<export>"'
    )
  })
})
