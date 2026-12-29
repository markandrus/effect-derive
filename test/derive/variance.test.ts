import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import { derive, flat } from './helpers.ts'

describe('the type parameter in function parameters', () => {
  test('Contravariant: the new function converts its argument and calls the old one', () => {
    const out = derive('// @derive Contravariant\nexport type Foo<A> = { test: (a: A) => boolean }')!
    assert.match(out, /export function contramapFoo<A, B>\(self: Foo<A>, f: \(b: B\) => A\): Foo<B> \{/)
    assert.match(out, /return \{ \.\.\.self, test: \(a: B\) => self\.test\(f\(a\)\) \}/)
    assert.match(
      out,
      /Contravariant: \/\*#__PURE__\*\/ makeContravariantAt<FooTypeLambda>\(contramapFoo<"Target", "TargetB">\)/
    )
  })

  test('Invariant: a function each way, and one that is not needed is marked as unused', () => {
    const both = derive('// @derive Invariant\nexport type Foo<A> = { get: () => A; set: (a: A) => void }')!
    assert.match(both, /export function imapFoo<A, B>\(self: Foo<A>, to: \(a: A\) => B, from: \(b: B\) => A\): Foo<B>/)
    assert.match(
      both,
      /return \{ \.\.\.self, get: \(\) => to\(self\.get\(\)\), set: \(a: B\) => self\.set\(from\(a\)\) \}/
    )
    const one = derive('// @derive Invariant\nexport type Foo<A> = { get: () => A }')!
    assert.match(one, /imapFoo<A, B>\(self: Foo<A>, to: \(a: A\) => B, _from: \(b: B\) => A\)/)
  })

  test('a parameter of a parameter is produced again, so the type is Covariant', () => {
    const out = derive('// @derive Covariant\nexport type Foo<A> = { run: (k: (a: A) => void) => void }')!
    assert.match(out, /run: \(k: \(a: B\) => void\) => self\.run\(\(a: A\) => k\(f\(a\)\)\)/)
  })

  test('the wrong class is an error that names the field and the class to derive', () => {
    const cases: Array<[cls: string, body: string, message: RegExp]> = [
      [
        'Covariant',
        '{ test: (a: A) => boolean }',
        /Field "test": A occurs in a contravariant position \(a function parameter, or a type that consumes it\), so Foo has no Covariant instance over it; derive Contravariant instead\n {4}at \/Foo\.ts:2:34/
      ],
      ['Covariant', '{ get: () => A; set: (a: A) => void }', /Field "set": [^\n]*; derive Invariant instead/],
      [
        'Contravariant',
        '{ get: () => A }',
        /Field "get": A occurs in a covariant position, so Foo has no Contravariant instance over it; derive Covariant instead/
      ],
      ['Contravariant', '{ get: () => A; set: (a: A) => void }', /Field "get": [^\n]*; derive Invariant instead/],
      [
        'Foldable',
        '{ set: (a: A) => void }',
        /A occurs in a function parameter \(a contravariant position\); Foldable cannot/
      ],
      ['Traversable', '{ set: (a: A) => void }', /A occurs in a function parameter[^\n]*; Traversable cannot/],
      ['Foldable', '{ get: (n: number) => A }', /A occurs in the result of a function that takes parameters; Foldable/]
    ]
    for (const [cls, body, message] of cases) {
      assert.throws(() => derive(`// @derive ${cls}\nexport type Foo<A> = ${body}`), message, `${cls} ${body}`)
    }
  })

  test('parameters keep their names, except where one would hide a name that the function uses', () => {
    const out = derive(
      '// @derive Invariant\nexport type Foo<A> = { set: (self: A, f: A, x1: A, cb: (self: A, cb: A) => void) => (to: A) => A }'
    )!
    assert.match(out, /set: \(self1: B, f2: B, x3: B, cb: \(self: B, cb: B\) => void\) => \{/)
    assert.match(
      out,
      /self\.set\(from\(self1\), from\(f2\), from\(x3\), \(self4: A, cb5: A\) => cb\(to\(self4\), to\(cb5\)\)\)/
    )
    assert.match(out, /return \(to7: B\) => to\(r6\(from\(to7\)\)\)/)
  })

  test('rest parameters are spread, and parameters without the type parameter are passed on', () => {
    const out = derive(
      '// @derive Contravariant\nexport type Foo<A> = { log: (label: string, flag?: boolean, ...rest: A[]) => void }'
    )!
    assert.match(
      out,
      /log: \(label: string, flag\?: boolean, \.\.\.rest: B\[\]\) => self\.log\(label, flag, \.\.\.rest\.map<A>\(a => f\(a\)\)\)/
    )
  })

  test('parameters that cannot be written out are passed on as they come, unless the type parameter is in one', () => {
    const out = derive('// @derive Covariant\nexport type Foo<A> = { get: ({ k }: { k: string }) => A }')!
    assert.match(
      out,
      /get: \(\.\.\.args: Parameters<\(\{ k \}: \{ k: string \}\) => A>\) => f\(self\.get\(\.\.\.args\)\)/
    )
    assert.throws(
      () => derive('// @derive Contravariant\nexport type Foo<A> = { set: ({ a }: { a: A }) => void }'),
      /A occurs in a parameter of a function whose parameters cannot be written out again; give each of them a plain name and a type, and leave out "this"\n {4}at \/Foo\.ts:2:30/
    )
    assert.throws(
      () => derive('// @derive Contravariant\nexport type Foo<A> = { set: (a?: A[]) => void }'),
      /A occurs in an optional parameter; write it as "a: A\[\] \| undefined"/
    )
  })

  test('a function in a union or an optional property is handed to a parameter, since a closure loses the test', () => {
    const out = derive('// @derive Covariant\nexport type Foo<A> = { a: ((n: number) => A) | null; b?: () => A }')!
    assert.match(out, /a: \(self\.a === null \? null : \(x1 => \(n: number\) => f\(x1\(n\)\)\)\(self\.a\)\)/)
    assert.match(out, /\.\.\.\(self\.b === undefined \? \{\} : \{ b: \(x2 => \(\) => f\(x2\(\)\)\)\(self\.b\) \}\)/)
  })

  test('the unlawful positions are rejected in parameters too, and accepted with the directive', () => {
    const source = 'export type Foo<A> = { set: (a: A | null) => void }'
    assert.throws(() => derive(`// @derive Contravariant\n${source}`), /"A \| null" is not a lawful functor position/)
    const out = derive(`// @derive Contravariant\n// @allow-unlawful\n${source}`)!
    assert.match(out, /set: \(a: B \| null\) => self\.set\(\(a === null \? null : f\(a\)\)\)/)
  })

  test('a base functor needs the recursion in covariant positions', () => {
    assert.throws(
      () => derive('// @derive BaseFunctor\nexport type T = { f: (t: T) => number }'),
      /In the base functor of T, field "f": T occurs in a contravariant position[^\n]*; such a type has no base functor/
    )
  })
})

describe('the type parameter in another type', () => {
  const pred = 'export type Pred<A> = (a: A) => boolean'

  test('goes through its contramap where the type consumes it, which turns the direction around', () => {
    const out = derive(`// @derive Covariant\nexport type Foo<A> = { on: (p: Pred<A>) => void }\n${pred}`)!
    assert.match(
      out,
      /function contramapPred<A, B>\(self: Pred<A>, f: \(b: B\) => A\): Pred<B> \{\n {2}return \(a: B\) => self\(f\(a\)\)/
    )
    assert.match(out, /on: \(p: Pred<B>\) => self\.on\(contramapPred<B, A>\(p, f\)\)/)
    assert.throws(
      () => derive(`// @derive Covariant\nexport type Foo<A> = { p: Pred<A> }\n${pred}`),
      /Field "p": A occurs in a contravariant position[^\n]*; derive Contravariant instead\n {4}at \/Foo\.ts:2:32/
    )
  })

  test('goes through its imap where it does both, with the two functions swapped inside a parameter', () => {
    const out = derive('// @derive Invariant\nexport type T<A> = { f: (t: T<A>) => A }')!
    assert.match(out, /f: \(t: T<B>\) => to\(self\.f\(imapT<B, A>\(t, from, to\)\)\)/)
    assert.throws(
      () => derive('// @derive Covariant\nexport type T<A> = { f: (t: T<A>) => A }'),
      /derive Invariant instead/,
      'T consumes itself, so it consumes what it produces'
    )
  })

  test('@instance supplies a Contravariant or an Invariant, which says how the type varies', () => {
    const sink = 'declare class Sink<A> { private a: A }'
    const out = derive(
      `// @derive Contravariant\n// @instance Contravariant Sink from "./sink.ts#SinkContravariant"\nexport type Foo<A> = { sink: Sink<A>; sinks: Sink<A>[] }\n${sink}`
    )!
    assert.match(
      flat(out),
      /sink: SinkContravariant\.contramap\(self\.sink, f\), sinks: self\.sinks\.map\(x1 => SinkContravariant\.contramap\(x1, f\)\)/
    )

    const invariant = (cls: string): string | null =>
      derive(
        `// @derive ${cls}\n// @instance Invariant Sink from "./sink.ts#SinkInvariant"\nexport type Foo<A> = { sink: Sink<A> }\n${sink}`
      )
    assert.match(invariant('Invariant')!, /sink: SinkInvariant\.imap\(self\.sink, to, from\)/)
    assert.throws(() => invariant('Covariant'), /Field "sink": [^\n]*derive Invariant instead/)
  })

  test('a type that nothing is known of is asked for the instance that would fit', () => {
    const sink = 'export declare class Sink<A> { private a: A }'
    assert.throws(
      () => derive(`// @derive Contravariant\nexport type Foo<A> = { sink: Sink<A> }\n${sink}`),
      /No Contravariant instance is known for Sink\. Supply one with:\n {4}\/\/ @instance Contravariant Sink from/
    )
    assert.throws(
      () => derive(`// @derive Covariant\nexport type Foo<A> = { on: (sink: Sink<A>) => void }\n${sink}`),
      /No Contravariant instance is known for Sink/
    )
    assert.throws(
      () => derive(`// @derive Invariant\nexport type Foo<A> = { sink: Sink<A> }\n${sink}`),
      /No Covariant instance is known for Sink/
    )
  })

  test('a type that does not use the parameter fits either way', () => {
    const out = derive(
      '// @derive Contravariant\nexport type Foo<A> = { tag: Phantom<A>; set: (a: A) => void }\nexport type Phantom<A> = { n: number }'
    )!
    assert.match(out, /tag: contramapPhantom<A, B>\(self\.tag, f\), set: \(a: B\) => self\.set\(f\(a\)\)/)
  })
})

describe('classes over two type parameters', () => {
  const fn = 'export type Fn<A, B> = { run: (a: A) => B }'

  test('Profunctor: dimap converts the first with one function and the second with the other, in one pass', () => {
    const out = derive(`// @derive Profunctor\n${fn}`)!
    assert.match(
      out,
      /export function dimapFn<A, B, C, D>\(self: Fn<A, B>, f: \(c: C\) => A, g: \(b: B\) => D\): Fn<C, D> \{\n {2}return \{ \.\.\.self, run: \(a: C\) => g\(self\.run\(f\(a\)\)\) \}\n\}/
    )
    assert.match(
      out,
      /interface FnProfunctorTypeLambda extends TypeLambda \{\n {2}readonly type: Fn<this\["In"\], this\["Target"\]>/
    )
    assert.match(
      out,
      /Profunctor: \/\*#__PURE__\*\/ makeProfunctorAt<FnProfunctorTypeLambda>\(dimapFn<"In", "Target", "InB", "TargetB">\)/
    )
    assert.doesNotMatch(out, /function (map|contramap)/)
  })

  test('Bicovariant: bimap maps both in one pass, and shares the TypeLambda of the second where it has both in the same places', () => {
    const out = derive('// @derive Covariant\n// @derive Bifunctor\nexport type P<A, B> = { a: A; b: B }')!
    assert.match(
      out,
      /export function bimapP<A, B, C, D>\(self: P<A, B>, f: \(a: A\) => C, g: \(b: B\) => D\): P<C, D> \{\n {2}return \{ \.\.\.self, a: f\(self\.a\), b: g\(self\.b\) \}\n\}/
    )
    assert.doesNotMatch(out, /mapPOverA/)
    assert.match(
      out,
      /Bicovariant: \/\*#__PURE__\*\/ makeBicovariantAt<PTypeLambda>\(bimapP<"Out1", "Target", "Out1B", "TargetB">\)/
    )
    assert.strictEqual(out.match(/interface \w+TypeLambda/g)?.length, 1)

    const apart = derive('// @derive Bicovariant over A, X as Left\nexport type P<A, X, B> = { a: A; x: X; b: B }')!
    assert.match(apart, /bimapLeft<A, X, B, C, D>\(self: P<A, X, B>, f: \(a: A\) => C, g: \(b: X\) => D\): P<C, D, B>/)
    assert.match(
      apart,
      /interface LeftBicovariantTypeLambda extends TypeLambda \{\n {2}readonly type: P<this\["Out1"\], this\["Target"\], this\["Out2"\]>/
    )
  })

  test('are over the last two type parameters, unless "over" names two', () => {
    const out = derive('// @derive Bicovariant\nexport type P<A, X, B> = { a: A; x: X; b: B }')!
    assert.match(out, /bimapP<A, X, B, C, D>\(self: P<A, X, B>, f: \(a: X\) => C, g: \(b: B\) => D\): P<A, C, D>/)
  })

  test('what cannot be derived says what the class needs', () => {
    const cases: Array<[source: string, message: RegExp]> = [
      [
        '// @derive Profunctor\nexport type Fn<A, B> = { run: (b: B) => A }',
        /Field "run": B occurs in a contravariant position \(a function parameter, or a type that consumes it\), so Fn has no Covariant instance over it\. Profunctor is Contravariant over A and Covariant over B\n {4}at \/Foo\.ts:2:35/
      ],
      [
        '// @derive Profunctor\nexport type Fn<A, B> = { a: A; run: () => B }',
        /Field "a": A occurs in a covariant position, so Fn has no Contravariant instance over it\. Profunctor is Contravariant over A and Covariant over B\n {4}at \/Foo\.ts:2:29/
      ],
      [
        `// @derive Bicovariant\n${fn}`,
        /Field "run": A occurs in a contravariant position[^\n]*\. Bicovariant is Covariant over A and Covariant over B/
      ],
      [
        '// @derive Covariant, Bicovariant over A, B\nexport type P<A, B> = { a: A; b: B }',
        /"over A, B" means two things here: Covariant over all of them at once, with a function for each, and Bicovariant, whose instance is kept with those over B alone\. Write a directive for each/
      ],
      [
        '// @derive Bicovariant over A\nexport type P<A, B> = { a: A; b: B }',
        /Bicovariant is over two type parameters; write "over <Param>, <Param>", or leave it out for the last two/
      ],
      [
        '// @derive Bicovariant\nexport type P<A> = { a: A }',
        /P has one type parameter, so Bicovariant cannot be derived/
      ],
      [
        '// @derive Profunctor over A, A\nexport type P<A, B> = { b: B }',
        /Profunctor is over two different type parameters/
      ],
      ['// @derive Profunctor over A, C\nexport type P<A, B> = { b: B }', /P has no type parameter named C/],
      [
        '// @derive Profunctor\n// @derive Profunctor over B, A\nexport type P<A, B> = { b: B }',
        /P already has instances over B; name the ones over A with "as", for example:\n {4}\/\/ @derive Profunctor over B, A as POverA/
      ],
      [
        '// @derive Bicovariant over A, B, C\nexport type P<A, B, C> = { c: C }',
        /Bicovariant is over two type parameters; write "over <Param>, <Param>", or leave it out for the last two/
      ]
    ]
    for (const [source, message] of cases) assert.throws(() => derive(source), message, source)
  })
})

describe('reduceRightLazy', () => {
  test('nests the folds of a few fields, each given the fold of those after it', () => {
    const out = derive(
      "// @derive Foldable\nexport type Foo<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: Foo<A> }"
    )!
    assert.match(
      out,
      /export function reduceRightLazyFoo<A, B>\(self: Foo<A>, b: \(\) => B, f: \(b: \(\) => B, a: A\) => B\): B \{\n {2}switch \(self\.type\) \{\n {4}case "Nil":\n {6}return b\(\)\n {4}case "Cons":\n {6}return f\(\(\) => reduceRightLazyFoo<A, B>\(self\.tail, b, f\), self\.head\)/
    )
    assert.match(
      out,
      /Foldable: \/\*#__PURE__\*\/ makeFoldableAt<FooTypeLambda>\(\s*reduceFoo<"Target", "TargetB">,\s*reduceRightLazyFoo<"Target", "TargetB">\s*\)/
    )
  })

  test('names them, last first, where there are many or one of them needs what follows it twice', () => {
    const out = derive(
      "// @derive Foldable\nexport type Foo<A> = { type: 'a'; a: A; next?: Foo<A>; c: () => A } | { type: 'b'; x: [A, string, A[]] }"
    )!
    assert.match(
      out,
      /case "a": \{\n {6}const rest1 = \(\) => f\(b, self\.c\(\)\)\n {6}const rest3 = \(\) => \(self\.next === undefined \? rest1\(\) : reduceRightLazyFoo<A, B>\(self\.next, rest1, f\)\)\n {6}return f\(rest3, self\.a\)\n {4}\}/
    )
    assert.match(
      out,
      /case "b":\n {6}return f\(\(\) => ArrayFoldable\.reduceRightLazy\(self\.x\[2\], b, f\), self\.x\[0\]\)/
    )
  })

  test('goes through the reduceRightLazy of other types, and calls a function without parameters when it gets there', () => {
    const out = derive('// @derive Foldable\nexport type Foo<A> = { head: A; tail: () => Foo<A>[] | null }')!
    assert.match(
      flat(out),
      /return f\(\(\) => \(r1 => \(r1 === null \? b\(\) : ArrayFoldable\.reduceRightLazy\(r1, b, \(rest2, x3\) => reduceRightLazyFoo<A, B>\(x3, rest2, f\)\)\)\)\(self\.tail\(\)\), self\.head\)/
    )
  })
})
