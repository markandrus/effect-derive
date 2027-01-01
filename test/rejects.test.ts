import * as assert from 'node:assert'
import { describe, test } from 'node:test'

import type { Options } from '../packages/effect-derive/src/derive/derive.ts'
import { derive } from './helpers.ts'

/**
 * One row for every error that the generator raises: the name of the test, a source that the generator rejects, and
 * a pattern that the error message must match. A row can also have options for the generator, and other files that
 * the source imports.
 */
type Row = [name: string, source: string, message: RegExp, options?: Options, files?: Record<string, string>]

/** A stand-in for the `effect` package, which the in-memory file system does not have. */
const effect = {
  '/node_modules/effect/index.d.ts': 'export interface Effect<A, E = never, R = never> { a: A; e: E; r: R }'
}

const rows: ReadonlyArray<Row> = [
  [
    '@derive with nothing after it',
    `// @derive
export type Foo<A> = { a: A }`,
    /^Cannot parse "\/\/ @derive"; expected: \/\/ @derive <Class>, \.\.\. \[for <Name>\] \[over <Param>,[\s\S]*\n {4}at \/Foo\.ts:1:1$/
  ],
  [
    'a type that does not exist',
    `// @derive Covariant
export type Foo<A> = { a: A; b: Missing<A> }`,
    /Cannot find the type Missing[\s\S]*\n {4}at \/Foo\.ts:2:33$/
  ],
  [
    'a type that is not exported',
    `// @derive Covariant
type Foo<A> = { a: A }`,
    /Foo must be exported so that the generated file can import it$/m
  ],
  [
    'a type that is not exported, and that a base functor refers to without copying it',
    `interface Line { text: string }
interface Wrap { e: Expr; line: Line }
// @derive BaseFunctor
export type Expr = { kind: 'A'; w: Wrap } | { kind: 'B' }`,
    /Line must be exported so that the generated file can import it\. Only a type that the recursion goes through is copied into the generated file, and such a type does not need to be exported[\s\S]*\n {4}at \/Foo\.ts:1:1$/
  ],
  [
    'a type query on a value that is not exported',
    `const config = { n: 1 }
// @derive Traversable
export type Foo<A> = { inner: { a: A; meta: typeof config } }`,
    /^config must be exported so that the generated file can import it\n {4}at \/Foo\.ts:1:7$/
  ],
  [
    'a type query on a value that has the name of a parameter in a function type',
    `export const config = { n: 1 }
// @derive Covariant
export type Foo<A> = { on: (config: number) => A; pair: [typeof config, A] }`,
    /^The generated file writes the type query "typeof config", and a generated function has a parameter or a constant named "config"\. Inside that function, "typeof config" would be the type of the parameter or the constant\. Rename the value config, or the parameter of that name in a function type\n {4}at \/Foo\.ts:3:65$/
  ],
  [
    'a class that does not exist',
    `// @derive Monad
export type Foo<A> = { a: A }`,
    /Unknown class "Monad" in @derive\. The classes are Covariant \(or Functor\),/
  ],
  [
    'a directive with a blank line under it',
    `// @allow-unlawful

export type Foo<A> = { a: A }`,
    /"\/\/ @allow-unlawful" is not read: a directive goes on the lines directly/
  ],
  [
    'Bicovariant for a type with one type parameter',
    `// @derive Bicovariant
export type P<A> = { a: A }`,
    /P has one type parameter, so Bicovariant cannot be derived/
  ],
  [
    'a misspelt directive',
    `// @derrive Covariant
export type Foo<A> = { a: A }`,
    /Unknown directive "@derrive"; did you mean "@derive"\?/
  ],
  [
    'an optional property that is the type parameter',
    `// @derive Covariant
export type Foo<A> = { a?: A }`,
    /^"a\?: A" is not a lawful functor position\. When A is itself undefined, or f[\s\S]*\n {4}at \/Foo\.ts:2:24$/
  ],
  [
    'a directive under its declaration',
    `export type Foo<A> = { a: A }
// @discriminator type`,
    /"\/\/ @discriminator type" is not read: a directive goes on the lines directly/
  ],
  [
    'a directive in a block comment',
    `/** @derive Covariant */
export type Foo<A> = { a: A }`,
    /@derive in a block comment is not read; write the directive as a line/
  ],
  [
    'the type parameter in two type arguments of a type of the library',
    `// @derive Functor
export type T<A> = { p: Map<A, A> }`,
    /A occurs in 2 type arguments of Map<A, A>; only one is supported, except for/
  ],
  [
    'Traversable through a Set',
    `// @derive Traversable
export type Foo<A> = { a: Set<A> }`,
    /Traversable cannot be derived for a Set, because a Set cannot be mapped lawfully\. A Set is Foldable only\. Use an array instead\. To use an instance of your own, supply it with:\n {4}\/\/ @instance Traversable Set from/
  ],
  [
    'Foldable through a Promise',
    `// @derive Foldable
export type Foo<A> = { a: Promise<A> }`,
    /Foldable cannot be derived for a Promise, because the value that the Promise resolves to is only available asynchronously\. A Promise is Covariant only\./
  ],
  [
    'Foldable through an Effect',
    `import type { Effect } from 'effect'
// @derive Foldable
export type Foo<A> = { a: Effect<A> }`,
    /Foldable cannot be derived for an Effect, because the value that the Effect succeeds with is only available when it runs\. An Effect is Covariant only\. To use an instance of your own, supply it with:\n {4}\/\/ @instance Foldable Effect from/,
    undefined,
    effect
  ],
  [
    'Traversable through an Effect',
    `import type { Effect } from 'effect'
// @derive Traversable
export type Foo<A> = { a: Effect<A> }`,
    /Traversable cannot be derived for an Effect, because the value that the Effect succeeds with is only available when it runs\. An Effect is Covariant only\./,
    undefined,
    effect
  ],
  [
    'Covariant over the error of an Effect',
    `import type { Effect } from 'effect'
// @derive Covariant
export type Foo<A> = { a: Effect<string, A> }`,
    /No Covariant instance is known for Effect over E, its type parameter number 2\./,
    undefined,
    effect
  ],
  [
    'a type that is named Option and is not the Option of the effect package',
    `export class Option<A> { constructor(readonly value: A) {} }
// @derive Covariant
export type Foo<A> = { a: Option<A> }`,
    /No Covariant instance is known for Option\. Supply one with:/
  ],
  [
    'a type that no instance is known for',
    `// @derive Covariant
export type Foo<A> = { p: WeakSet<A> }`,
    /No Covariant instance is known for WeakSet\. Supply one with:/
  ],
  [
    'a union with a member that is not an object, a primitive or an array',
    `// @derive Covariant
export type Foo<A> = { a: A } | unknown`,
    /^In Foo: Cannot tell the members of this union apart at runtime: "unknown" is[\s\S]*\n {4}at \/Foo\.ts:2:33$/
  ],
  [
    'a union of object types without a tag',
    `// @derive Covariant
export type Foo<A> = { a: A } | { b: A }`,
    /In Foo: Cannot tell the members of this union apart at runtime: they share no/
  ],
  [
    'a tag with a value that two members share',
    `// @derive Covariant
export type Foo<A> = { kind: 'a' | 'b'; a: A } | { kind: 'b' | 'c'; b: A }`,
    /In Foo: Cannot tell the members of this union apart at runtime: the property "kind" is "b" in more than one member\n {4}at \/Foo\.ts:2:50$/
  ],
  [
    'a tag with one value that two members write differently',
    `export enum Kind { One = 1 }
// @derive Covariant
export type Foo<A> = { kind: Kind.One; a: A } | { kind: 0x1; b: A }`,
    /In Foo: Cannot tell the members of this union apart at runtime: the property "kind" is 1 in more than one member\n {4}at \/Foo\.ts:3:49$/
  ],
  [
    'an array next to an object type that an array is a value of',
    `// @derive Covariant
export type Foo<A> = { a: { length: number; label?: string } | A[] }`,
    /In Foo, property "a": Cannot tell the members of this union apart at runtime: "\{ length: number; label\?: string \}" requires no property that an array lacks, so an array can be a value of it, and the test that recognises "A\[\]" \(isArray\) would take such a value for the wrong member\. Give "\{ length: number; label\?: string \}" a required property that arrays do not have \(for example kind: "\.\.\."\), or wrap the array in an object\n {4}at \/Foo\.ts:2:27$/
  ],
  [
    'a tag that one member does not write as literals',
    `// @derive Covariant
export type Foo<A> = { kind: 'a'; a: A } | { kind: string; b: A }`,
    /In Foo, property "kind": Cannot tell the members of this union apart at runtime: every member has the property "kind", but one writes it as "kind: string", which is not a literal or a union of literals\n {4}at \/Foo\.ts:2:46$/
  ],
  [
    'a child of a base functor next to null',
    `// @derive BaseFunctor
export type Foo = { next: Foo | null }`,
    /In the base functor of Foo, property "next": "Foo \| null" is not a lawful/
  ],
  [
    'a constrained type parameter',
    `// @derive Functor
export type T<P extends string> = { x: P }`,
    /T: the type parameter P has a constraint \(P extends string\), so the type is not/
  ],
  [
    'Covariant over a consumed type parameter',
    `// @derive Covariant
export type T<A> = { f: (t: T<A>) => A }`,
    /Property "f": A occurs in a contravariant position \(a function parameter, or a/
  ],
  [
    'Contravariant over a produced type parameter',
    `// @derive Contravariant
export type Foo<A> = { get: () => A }`,
    /Property "get": A occurs in a covariant position, so Foo has no Contravariant/
  ],
  [
    'a base functor whose child is consumed',
    `// @derive BaseFunctor
// @derive Covariant for TF
export type T = { f: (t: T) => number }`,
    /In the base functor of T, property "f": T occurs in a contravariant position \(a/
  ],
  [
    'Profunctor over one type parameter twice',
    `// @derive Profunctor over A, A
export type P<A, B> = { b: B }`,
    /Profunctor is over two different type parameters/
  ],
  [
    '"over" a type parameter that does not exist',
    `// @derive Profunctor over A, C
export type P<A, B> = { b: B }`,
    /P has no type parameter named C/
  ],
  [
    'an indexed access type',
    `// @derive Functor
export interface T<A> { a: A; b: this["a"] }`,
    /Unsupported type syntax \(IndexedAccessType\): T<A>\["a"\]/
  ],
  [
    'a union with two members that are arrays',
    `// @derive Covariant
export type Foo<A> = A[] | readonly [A, A]`,
    /In Foo: Cannot tell the members of this union apart at runtime: more than one/
  ],
  [
    'a utility type that computes its result',
    `// @derive Covariant
export type Foo<A> = { p: NonNullable<A> }`,
    /Unsupported type: "NonNullable<A>"\. NonNullable computes a type from its/
  ],
  [
    'Covariant through a Set',
    `// @derive Covariant
export type Foo<A> = { a: ReadonlySet<A> }`,
    /Covariant cannot be derived for a Set, because a Set merges equal elements:[\s\S]*\n {4}\/\/ @instance Covariant ReadonlySet from/
  ],
  [
    'Foldable over a consumed type parameter',
    `// @derive Foldable
export type Foo<A> = { set: (a: A) => void }`,
    /A occurs in a function parameter \(a contravariant position\); Foldable cannot/
  ],
  [
    'Profunctor whose second type parameter is consumed',
    `// @derive Profunctor
export type Fn<A, B> = { run: (b: B) => A }`,
    /Property "run": B occurs in a contravariant position \(a function parameter, or a/
  ],
  [
    'Foldable through a function that takes parameters',
    `// @derive Foldable
export type Foo<A> = { run: (n: number) => A }`,
    /A occurs in the result of a function that takes parameters; Foldable cannot/
  ],
  [
    'Bicovariant over one type parameter',
    `// @derive Bicovariant over A
export type P<A, B> = { a: A; b: B }`,
    /Bicovariant is over two type parameters; write "over <Param>, <Param>", or/
  ],
  [
    'an optional tuple element',
    `// @derive Covariant
export type Foo<A> = { as: [string, a?: A[]] }`,
    /Optional tuple elements are not supported; write the element without "\?", with the type "/
  ],
  [
    '@discriminator without a property',
    `// @derive Covariant
// @discriminator
export type Foo<A> = { a: A }`,
    /Cannot parse "\/\/ @discriminator"; expected: \/\/ @discriminator <property>/
  ],
  [
    'Foldable over several type parameters through a type of the library',
    `// @derive Foldable over A, B
export type P<A, B> = { m: Map<A, B> }`,
    /"Map<A, B>" mentions the type parameters that this derivation is over in 2 of/
  ],
  [
    'a type in itself at other type arguments, for a base functor',
    `// @derive BaseFunctor
export type Foo<A> = { next: Foo<A[]> | null }`,
    /Foo refers to itself at different type arguments \(Foo<A\[\]>\); such a type has/
  ],
  [
    'Contravariant over several type parameters',
    `// @derive Contravariant over A, B
export type P<A, B> = { a: A; b: B }`,
    /Contravariant cannot be derived over several type parameters at once \("over/
  ],
  [
    'an optional function parameter',
    `// @derive Contravariant
export type Foo<A> = { set: (on?: (a: A) => void) => void }`,
    /A occurs in an optional parameter; write it as "on: \(\(a: A\) => void\) \| undefined"/
  ],
  [
    '@allow-unlawful with something after it',
    `// @derive Covariant
// @allow-unlawful yes
export type Foo<A> = { a: A }`,
    /Cannot parse "\/\/ @allow-unlawful yes"; expected: \/\/ @allow-unlawful, with/
  ],
  [
    'a property in two members of an intersection',
    `// @derive Covariant
export type Foo<A> = { value: A } & { value: string }`,
    /Property "value" is in more than one member of this intersection, and A/
  ],
  [
    'an interface that extends a type of the library',
    `// @derive Covariant
export interface Foo<A> extends Array<A> { extra: A }`,
    /Foo extends Array<A>, whose members cannot be listed: only an interface, or/
  ],
  [
    'Covariant over several type parameters, one of them consumed',
    `// @derive Functor over A, B
export type P<A, B> = { a: A; b: (b: B) => void }`,
    /Property "b": B occurs in a contravariant position \(a function parameter, or a/
  ],
  [
    'a destructured function parameter',
    `// @derive Contravariant
export type Foo<A> = { set: ({ a }: { a: A }) => void }`,
    /A occurs in a parameter of a function whose parameters cannot be written out/
  ],
  [
    '"over" several for a class over one and a class over two',
    `// @derive Covariant, Bicovariant over A, B
export type P<A, B> = { a: A; b: B }`,
    /"over A, B" means two things here: Covariant over all of them at once, with a/
  ],
  [
    'a constraint that refers to a type parameter inside an object type',
    `// @derive Covariant
export type Foo<K, T extends { key: K }, A> = { t: T; a: A }`,
    /The constraint of T refers to K inside an object type, which a TypeLambda/
  ],
  [
    'BaseFunctor with "over"',
    `// @derive BaseFunctor, Recursive over A
export type T<A> = { a: A; next: T<A>[] }`,
    /BaseFunctor, Recursive take no "over": the base functor of T is over its/
  ],
  [
    'a union of two type parameters',
    `// @derive Functor over A, B
// @allow-unlawful
export type P<A, B> = { x: A | B }`,
    /In P, property "x": Cannot tell the members of this union apart at runtime: "A"/
  ],
  [
    'the type parameter next to an object type',
    `// @derive Covariant over A
export type Foo<A, B> = { a: A | { x: number }; b: B }`,
    /In Foo, property "a": Cannot tell the members of this union apart at runtime: A/,
    { allowUnlawful: true }
  ],
  [
    'an untagged union that only the type parameter tells apart',
    `// @derive Covariant
export type Foo<A> = { a: A; b?: never } | { b: A; a?: never }`,
    /In Foo, property "a": The property "a: A" is the only thing that tells this member of the union apart from the/
  ],
  [
    'a second derivation without "as"',
    `// @derive Functor
// @derive Functor over A, B
export type P<A, B> = { a: A; b: B }`,
    /P already has instances over B; name the ones over A, B with "as", for/
  ],
  [
    'an interface that is declared twice',
    `// @derive Covariant
export interface Foo<A> { a: A }
export interface Foo<A> { b: A }`,
    /Foo is declared more than once, and the declarations merge; write it as one/
  ],
  [
    'a family whose sort refers to the family',
    `export type T = { all: All }
// @family
// @derive BaseFunctor
export type All = { T: T }`,
    /Its sort T refers to All itself, which is the record of the sorts and not one/
  ],
  [
    'a carried type parameter whose constraint refers to a later one',
    `// @derive Covariant
export type P<K extends keyof A, X, Y, A> = { k: K; x: X; y: Y; a: A }`,
    /The constraint of K refers to A, which the TypeLambda of P cannot express\. /
  ],
  [
    'a discriminator that no union has',
    `// @discriminator id
// @derive Covariant
export type Foo<A> = { t: 'a'; a: A } | { t: 'b' }`,
    /In Foo: "id" does not tell the members of this union apart\. Name a property in @discriminator/
  ],
  [
    'an intersection with a union',
    `// @derive Covariant
export type Foo<A> = { id: number } & ({ type: 'a'; a: A } | { type: 'b' })`,
    /Unsupported member of an intersection: "\(\{ type: 'a'; a: A \} \| \{ type: 'b'/
  ],
  [
    'two names for the same instances',
    `// @derive Covariant as Right
// @derive Foldable as Other
export type These<A, B> = { a: A; b: B }`,
    /These's instances over B are already named Right; they cannot also be named/
  ],
  [
    'recursion through a type with other type parameters',
    `// @derive BaseFunctor
export type Foo<A> = { bar: Bar | null }
export type Bar = { foo: Foo<string> }`,
    /^Foo recurs through Bar, which has different type parameters \(<> rather than <A>\); such a type has no base functor\n {4}at /
  ],
  [
    'a type named as a generated export',
    `export type FooInstances = string
// @derive Covariant
export type Foo<A> = { a: A; b: [FooInstances, A] }`,
    /The generated file would declare "FooInstances", which clashes with an import/
  ],
  [
    'an intersection of two references',
    `// @derive Covariant
export type Foo<A> = P<A> & Q<A>
export type P<T> = { p: T }
export type Q<T> = { q: T }`,
    /More than one member of this intersection is a reference to a type that/
  ],
  [
    'a type named as a generated declaration',
    `export type FooTypeLambda = string
// @derive Covariant
export type Foo<A> = { a: A; b: (c: FooTypeLambda) => A }`,
    /The generated file would import "FooTypeLambda" from "\.\/Foo\.ts", which/
  ],
  [
    'an inherited optional child of a base functor',
    `export interface Base { alias?: Expr }
// @derive BaseFunctor
export interface Expr extends Base { args: Expr[] }`,
    /^In the base functor of Expr, property "alias": "alias\?: Expr" is not a lawful[\s\S]*\n {4}at \/Foo\.ts:1:25$/
  ],
  [
    'a class that @instance cannot supply',
    `export type Box<A> = { a: A }
// @instance Functr Box from "./x.ts#x"
// @derive Functor
export type T<A> = { b: Box<A> }`,
    /Unknown class "Functr" in @instance\. An instance can be supplied for/
  ],
  [
    'an @instance that nothing refers to',
    `export type Box<A> = { a: A }
// @instance Functor Bxo from "./x.ts#x"
// @derive Functor
export type T<A> = { b: Box<A> }`,
    /The @instance directive for Bxo is not used: nothing that is derived in this/
  ],
  [
    'a record parameter in a type operator',
    `export interface Phase { Column: unknown; Table: unknown }
// @derive Functor
export type T<P extends Phase> = { p: keyof P }`,
    /Unsupported type syntax \(TypeOperator\): keyof P\. P is a record parameter:/
  ],
  [
    'a record parameter handed to a type of the library',
    `export interface Phase { Column: unknown; Table: unknown }
// @derive Functor
export type T<P extends Phase> = { ps: Array<P> }`,
    /P is a record parameter, and "Array<P>" hands it to Array, which is not one/
  ],
  [
    'a property that the record parameter does not have',
    `export interface Phase { Column: unknown; Table: unknown }
// @derive Functor
export type T<P extends Phase> = { x: P['Colum'] }`,
    /"P\['Colum'\]" is not a property of P\. The properties of P are the properties of its constraint,/
  ],
  [
    'a sort next to an object type',
    `export type E = { t: 'a' } | S
export type S = { t: 'b'; e: E }
// @family
// @derive BaseFunctor
export type Fam = { E: E; S: S }`,
    /In the family Fam, in E: This position holds the sort S or the object type "\{/
  ],
  [
    'a type inside a namespace',
    `export namespace N { export type Inner<T> = { t: T } }
// @derive Covariant
export type Foo<A> = { x: N.Inner<A>; n: N.Inner<string> }`,
    /N\.Inner<A> is declared inside a namespace, where the generated file cannot/
  ],
  [
    'a record parameter as a type of its own',
    `export interface Phase { Column: unknown; Table: unknown }
// @derive Functor
export type T<P extends Phase> = { x: P['Column']; p: P }`,
    /P is a record parameter, and it is used here as a type of its own\. Write one/
  ],
  [
    'Contravariant over a record parameter',
    `export interface Phase { Column: unknown; Table: unknown }
// @derive Functor, Contravariant
export type T<P extends Phase> = { x: P['Column'] }`,
    /Contravariant cannot be derived for T over the properties of P \(Column,/
  ],
  [
    'a sort with other type parameters than the family',
    `export type E<A> = { a: A; s: S<A>[] }
export type S<B> = { e: E<B> }
// @family
// @derive BaseFunctor
export type Fam<A> = { E: E<A>; S: S<A> }`,
    /Its sort S is S, which has different type parameters from the family \(<B>/
  ],
  [
    'a family whose sort is consumed',
    `export type E = { t: 'a'; f: (s: S) => void }
export type S = { t: 'b'; e: E }
// @family
// @derive BaseFunctor
// @derive Covariant for FamF
export type Fam = { E: E; S: S }`,
    /In the family Fam, in E, property "f": S occurs in a contravariant position \(a/
  ],
  [
    'a sort at other type arguments',
    `export type E<A> = { a: A; s: S<A[]>[] }
export type S<A> = { e: E<A> }
// @family
// @derive BaseFunctor
export type Fam<A> = { E: E<A>; S: S<A> }`,
    /The family Fam lists S at the family's own type parameters, but S is used here at other type arguments/
  ],
  [
    'a sort that is not written at the type parameters of the family',
    `export type E<A> = { a: A; s: S<A>[] }
export type S<A> = { e: E<A> }
// @family
// @derive BaseFunctor
export type Fam<A> = { E: E<A>; S: S<string> }`,
    /Its property "S" is "S<string>"; a sort is written at the type parameters of/
  ],
  [
    'an object type where a record parameter is expected',
    `export interface Phase { Column: unknown; Table: unknown }
// @derive Functor
export type T<P extends Phase> = { x: T<{ Column: P['Column']; Table: string }> }`,
    /The type parameter P of T is a record parameter, and "\{ Column:/
  ],
  [
    'a record parameter handed to a type that takes none',
    `export type Box<A> = { value: A }
export interface Phase { Column: unknown; Table: unknown }
// @derive Functor
export type T<P extends Phase> = { box: Box<P> }`,
    /"Box<P>" passes the record parameter P on to Box, whose type parameter A is/
  ],
  [
    'a family through a type with other type parameters',
    `export type E<A> = { a: A; h: H[] }
export type H = { s: S<string> }
export type S<A> = { e: E<A> }
// @family
// @derive BaseFunctor
export type Fam<A> = { E: E<A>; S: S<A> }`,
    /The family Fam goes through H, which refers to a sort and has different type/
  ],
  [
    '@family without @derive BaseFunctor',
    `export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }
export type Stmt = { type: 'Print'; expr: Expr } | { type: 'While'; cond: Expr; body: Stmt[] }
// @family
export type Syntax = { Expr: Expr; Stmt: Stmt }`,
    /"\/\/ @family" above Syntax has no effect without a line "\/\/ @derive BaseFunctor" above the same type\. Add that line/
  ],
  [
    'a family that is not a record',
    `export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }
export type Stmt = { type: 'Print'; expr: Expr } | { type: 'While'; cond: Expr; body: Stmt[] }
// @family
// @derive BaseFunctor
export type Syntax = Expr | Stmt`,
    /It must be an object type whose properties are written out, and not an interface/
  ],
  [
    'a family with a property that is not a type of the user',
    `export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }
export type Stmt = { type: 'Print'; expr: Expr } | { type: 'While'; cond: Expr; body: Stmt[] }
// @family
// @derive BaseFunctor
export type Syntax = { Expr: Expr; n: number }`,
    /Its property "n" is "number", which is not a type alias or an interface of/
  ],
  [
    'a family with an optional sort',
    `export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }
export type Stmt = { type: 'Print'; expr: Expr } | { type: 'While'; cond: Expr; body: Stmt[] }
// @family
// @derive BaseFunctor
export type Syntax = { Expr: Expr; Stmt?: Stmt }`,
    /"Stmt\?: Stmt" must be a required property with a plain name/
  ],
  [
    'a family with one type as two sorts',
    `export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }
export type Stmt = { type: 'Print'; expr: Expr } | { type: 'While'; cond: Expr; body: Stmt[] }
// @family
// @derive BaseFunctor
export type Syntax = { Expr: Expr; Other: Expr }`,
    /Its properties "Expr" and "Other" are the same type, Expr; list it once/
  ],
  [
    'an inherited optional property of a record parameter',
    `export interface Phase { Binder: unknown }
export interface Base<P extends Phase> { alias?: P['Binder'] }
// @derive Covariant
export interface Ident<P extends Phase> extends Base<P> { typ: 'Ident' }
// @derive Covariant
export interface Call<P extends Phase> extends Base<P> { typ: 'Call'; args: Ident<P>[] }`,
    /"alias\?: P\['Binder'\]" is not a lawful functor position\. When P\['Binder'\] is/
  ],
  [
    'several sorts in one position',
    `export interface Phase { Column: unknown }
export interface DataType<P extends Phase> { typ: 'DataType'; name: string; arguments?: (DataType<P> | Expr<P>)[] }
export interface Expr<P extends Phase> { typ: 'Expr'; ref: P['Column']; cast?: DataType<P> }
// @family
// @allow-unlawful
// @derive BaseFunctor
export type Sql<P extends Phase> = { DataType: DataType<P>; Expr: Expr<P> }`,
    /In the family Sql, in DataType, property "arguments": This position holds one of/
  ],
  [
    '@family with something after it',
    `export type Expr = { type: 'Lit'; value: number } | { type: 'Block'; body: Stmt[]; result: Expr }
export type Stmt = { type: 'Print'; expr: Expr } | { type: 'While'; cond: Expr; body: Stmt[] }
// @family of sorts
// @derive BaseFunctor
export type Syntax = { Expr: Expr; Stmt: Stmt }`,
    /Cannot parse "\/\/ @family of sorts"; expected: \/\/ @family, with nothing after/
  ],
  [
    'an error inside a type that leaves a type argument out',
    `export type Pair<X, Y = X> = { x: X; y: Y }
// @derive Functor
export type T<A> = {
  p: Pair<A>
  q: { r: Partial<A> }
}`,
    /^Unsupported type: "Partial<A>"\. Partial computes a type from its arguments,[\s\S]*\n {4}at \/Foo\.ts:5:11$/
  ],
  [
    'no instance over a type parameter that is not the last',
    `// @derive Covariant
export type Foo<A> = { p: Map<A, string> }`,
    /No Covariant instance is known for Map over K, its type parameter number 1\./
  ],
  [
    'an interface that extends a union',
    `type U<T> = { a: T } | { b: T }
// @derive Covariant
export interface Foo<A> extends U<A> { extra: A }`,
    /Foo extends U<A>, whose members cannot be listed: only an interface, or an/
  ],
  [
    'an optional property that is an alias of the type parameter',
    `export type Id<T> = T
export type Id2<T> = Id<T>
// @derive Covariant
export type Foo<A> = { w?: Id<A> }`,
    /"w\?: Id<A>" is not a lawful functor position\. When A is itself undefined, or/
  ],
  [
    'a base functor whose members only its children tell apart',
    `// @derive BaseFunctor
export type Foo = { tail: Foo; end?: never } | { end: Foo; tail?: never }`,
    /In the base functor of Foo, property "tail": The property "tail: Foo" is the only thing that tells this/
  ],
  [
    'the type parameter next to a primitive',
    `// @derive Covariant
export type Foo<A> = { a: A | string }`,
    /"A \| string" is not a lawful functor position\. When A is itself a string, or/
  ],
  [
    'a consumed property of a record parameter',
    `export interface Phase { Column: unknown; Table: unknown }
// @derive Functor
export type T<P extends Phase> = { run: (column: P['Column']) => void }`,
    /Property "run": P\['Column'\] occurs in a contravariant position \(a function/
  ],
  [
    'recursion through a type at other type arguments',
    `// @derive BaseFunctor
export type Foo<A> = { bar: Bar<A[]> | null }
export type Bar<A> = { foo: Foo<A> }`,
    /Foo refers to Bar at different type arguments \(Bar<A\[\]>\); such a type has no/
  ],
  [
    'a child of a base functor next to an object type',
    `// @derive BaseFunctor
export type List<A> = { typ: 'Nil' } | { typ: 'Cons'; head: A; tail: List<A> | End }
export type End = { typ: 'End' }`,
    /In the base functor of List, property "tail": This position holds List<A> itself/
  ],
  [
    'a misspelt class',
    `// @derive Covarient
export type Foo<A> = { a: A }`,
    /Unknown class "Covarient" in @derive; did you mean Covariant\? The classes are/
  ],
  [
    'a derivation named as another type',
    `// @derive Covariant as Bar
export type Foo<A> = { a: A }
// @derive Covariant
export type Bar<A> = { a: A }`,
    /^Two types would export functions with the same names, such as mapBar\. The first is Foo, which a directive names Bar with "as", at \S*Foo\.ts:2:1\. The second is Bar\. Give Foo another name with "as" in its directive, for example:\n {4}\/\/ @derive Covariant as MyFoo\n {4}at \/Foo\.ts:4:1$/
  ],
  [
    'a derivation named as a part of a base functor',
    `// @derive BaseFunctor
// @derive Covariant for EvenF
export type Even = { t: 'Z' } | { t: 'S'; odd: Odd }
export type Odd = { t: 'S'; even: Even }
// @derive Covariant as EvenF_Odd
export type Other<A> = { a: A }`,
    /^Two types would export functions with the same names, such as mapEvenF_Odd\. The first is Other, which a directive names EvenF_Odd with "as", at \S*Foo\.ts:6:1\. The second is EvenF_Odd, which is a part of the base functor of Even\. Give Other another name[^\n]*\n[^\n]*\n {4}at \/Foo\.ts:4:1$/
  ],
  [
    'a derivation named as a base functor',
    `// @derive BaseFunctor
export type Expr = { t: 'Lit' } | { t: 'Neg'; e: Expr }
// @derive Covariant as ExprF
export type Other<A> = { a: A }`,
    /The generated file would declare "ExprFTypeLambda", which clashes with another/
  ],
  [
    'Bicovariant whose first type parameter is consumed',
    `// @derive Bicovariant
export type Fn<A, B> = { run: (a: A) => B }`,
    /Property "run": A occurs in a contravariant position \(a function parameter, or a/
  ],
  [
    'an untagged union in an interface that inherits',
    `export interface Base { id: number }
// @derive Covariant
export interface Foo<A> extends Base { u: { a: A } | { b: A } }`,
    /In Foo, property "u": Cannot tell the members of this union apart at runtime:/
  ],
  [
    'BaseFunctor with "as"',
    `// @derive BaseFunctor, Recursive as Foo
export type T<A> = { a: A; next: T<A>[] }`,
    /BaseFunctor, Recursive take no "as": the base functor of T is over its/
  ],
  [
    '"for" naming a type that the declaration does not generate',
    `// @derive BaseFunctor
// @derive Bifunctor for TG
export type T<A> = { a: A; next: T<A>[] }`,
    /"for TG" names nothing that the directives of T generate; the base functor of T is TF/
  ],
  [
    '"for" without BaseFunctor',
    `// @derive Covariant
// @derive Bifunctor for TF
export type T<A> = { a: A; next: T<A>[] }`,
    /"for TF" needs "\/\/ @derive BaseFunctor" above T: "for" names the base functor/
  ],
  [
    'Recursive without the Covariant of the base functor',
    `// @derive BaseFunctor, Recursive, Corecursive
// @derive Foldable for TF
export type T = { next: T[] }`,
    /^Recursive and Corecursive of T need the base functor of T and its Covariant instance, because every recursion scheme maps one layer with the map of the base functor\. Add:\n {4}\/\/ @derive Covariant for TF\n {4}at \/Foo\.ts:3:1$/
  ],
  [
    'Recursive without BaseFunctor',
    `// @derive Recursive
export type T = { next: T[] }`,
    /Recursive of T needs the base functor of T and its Covariant instance, because every recursion scheme maps one layer with the map of the base functor\. Add:\n {4}\/\/ @derive BaseFunctor\n {4}\/\/ @derive Covariant for TF\n/
  ],
  [
    '"for" with "over" for classes over the children and classes over two arguments',
    `// @derive BaseFunctor
// @derive Covariant, Bifoldable for TF over A
export type T<A> = { a: A; next: T<A>[] }`,
    /"over A" means two things here: Covariant for TF over A and not over the children, and Bifoldable over A and the children\. Write a directive for each/
  ],
  [
    '"for" with "over" for a type without type parameters',
    `// @derive BaseFunctor
// @derive Foldable for TF over A
export type T = { next: T[] }`,
    /T has no type parameters, so TF has only its children, and "over A" names nothing/
  ],
  [
    'Bifoldable through a type with three type arguments that the derivation is over',
    `export type Three<A, B, C> = { a: A; b: B; c: C }
// @derive BaseFunctor
// @derive Bifoldable for TF
export type T<A> = { three: Three<A, T<A>, A>; next: T<A>[] }`,
    /In the base functor of T, property "three": "Three<A, X, A>" mentions the type parameters that this derivation is over in 3 of its type arguments\. Bifoldable can be derived through a type with at most two such type arguments, because the function of that type takes one argument for each/
  ],
  [
    'a class asked for with "for" that the base functor cannot have',
    `// @derive BaseFunctor
// @derive Traversable for TF
export type T<A> = { a: A; next: (n: number) => T<A> }`,
    /^In the base functor of T, property "next": T<A> occurs in the result of a function that takes parameters; Traversable cannot/
  ],
  [
    'Bifunctor with "for" over a type parameter that is consumed',
    `// @derive BaseFunctor
// @derive Bifunctor for TF
export type T<A> = { a: (a: A) => void; next: T<A>[] }`,
    /^In the base functor of T, property "a": A occurs in a contravariant position[^.]*, so TF has no Covariant instance over it\. Bicovariant for TF is Covariant over A and over the children/
  ],
  [
    'Bifunctor with "for" and without "over" for a type with several type parameters',
    `// @derive BaseFunctor
// @derive Bifunctor, Bifoldable for TF
export type T<A, B> = { a: A; b: B; next: T<A, B>[] }`,
    /Bicovariant, Bifoldable for TF are over a type parameter of T and the children, and T has 2 type parameters \(A, B\)\. Name the type parameter with "over", for example:\n {4}\/\/ @derive Bicovariant, Bifoldable for TF over B\n/
  ],
  [
    '"for" with "over" a type parameter that the base functor does not have',
    `// @derive BaseFunctor
// @derive Bifunctor for TF over B
export type T<A> = { a: A; next: T<A>[] }`,
    /Bicovariant for TF is over type parameters of T and the children, and T has no type parameter named B\. Its type parameters are: A/
  ],
  [
    '"for" with "over" the same type parameter twice',
    `// @derive BaseFunctor
// @derive Bifunctor for TF over A, A
export type T<A> = { a: A; next: T<A>[] }`,
    /Bicovariant for TF is over different type parameters of T/
  ],
  [
    '"for" with "as"',
    `// @derive BaseFunctor
// @derive Bifunctor for TF as Foo
export type T<A> = { a: A; next: T<A>[] }`,
    /The base functor of T is named TF, and its instances TFInstances; "as" does not rename them/
  ],
  [
    '"for" with a class that it does not support',
    `// @derive BaseFunctor
// @derive Profunctor for TF
export type T<A> = { a: A; next: T<A>[] }`,
    /Profunctor cannot be derived with "for"; Covariant \(or Functor\), Foldable, Traversable, Bicovariant \(or Bifunctor\), Bifoldable and Bitraversable can/
  ],
  [
    'Bifunctor with "for" for a type without type parameters',
    `// @derive BaseFunctor
// @derive Bifunctor for TF
export type T = { next: T[] }`,
    /T has no type parameters, so TF has only its children, and Bicovariant cannot be derived for it/
  ],
  [
    'Bifunctor with "for" twice',
    `// @derive BaseFunctor
// @derive Bifunctor for TF
// @derive Bifunctor for TF over A
export type T<A> = { a: A; next: T<A>[] }`,
    /TFInstances already has a Bicovariant/
  ]
]

describe('rejects', () => {
  for (const [name, source, message, options, files] of rows) {
    test(name, () => {
      assert.throws(() => derive(source, options, files), { name: 'DeriveErrors', message })
    })
  }
})
