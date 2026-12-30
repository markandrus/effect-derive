import type { EnumDeclaration } from 'ts-morph'
import type { Declared, TParam } from './lower.ts'
import type { FnParam, Type } from './Type.ts'

/**
 * The shape of a type with respect to what a derivation is over: one type parameter, or several, or the extension
 * fields of a record parameter (see {@link Derivation}). This is the only thing the code generators look at: `map`, `reduce` and
 * `traverse` are folds over a Shape.
 *
 * The generator derives the base functor of this type with itself (`Shape.derived.ts`), as it does for `Type`, and
 * writes those folds as algebras for it. The base functor has the shapes directly inside a shape as its children,
 * and nothing that is behind a {@link Derivation}.
 *
 * It mirrors the case analysis in GHC's DeriveFunctor, adapted to TypeScript's structural types. A Shape does not
 * say whether a type parameter is produced or consumed: that follows from how many function parameters it is
 * inside, which the generators count as they go (see "Polarity" in CONTRIBUTING.md).
 */
// @derive BaseFunctor, Recursive
export type Shape = Const | TypeParam | Struct | Tuple | Union | Choice | App | Fn

/** None of the type parameters occurs. */
export interface Const {
  kind: 'Const'
}

/** One of the type parameters that the derivation is over, itself; or, for a record parameter, one of its properties. */
export interface TypeParam {
  kind: 'TypeParam'
  type: Type
  /** Which one, counted as {@link Derivation.names} lists them. */
  index: number
}

/** An object type, or an intersection of object types; only fields that mention a type parameter are listed. */
export interface Struct {
  kind: 'Struct'
  type: Type
  fields: Array<Field>
}

export interface Field {
  /** `null` for a member of an intersection that is a reference to another type: it is rebuilt whole and spread. */
  name: string | null
  optional: boolean
  type: Type
  shape: Shape
}

/** A tuple; every element is listed. At most one is a rest element, whose shape is that of its array type. */
export interface Tuple {
  kind: 'Tuple'
  type: Type
  elems: Array<Elem>
}

export interface Elem {
  type: Type
  rest: boolean
  shape: Shape
}

/**
 * A union of object types; every member is listed. They are told apart by one property, the `tag`, that is switched
 * on, or, without one, by a test of each case but the last (`when`), tried in order.
 */
export interface Union {
  kind: 'Union'
  type: Type
  tag: string | null
  /** The enums whose members are among the values of the tag; the generated code compares with them. */
  enums: Array<EnumDeclaration>
  cases: Array<Case>
}

export interface Case {
  /**
   * Source text of each value the tag can take for this member: `"Cons"`, `Kind.Leaf`, `null`. The last case may
   * have none, when it is the member whose tag is whatever the others' are not.
   */
  values: Array<string>
  /** In a union without a tag, the test that finds this member among those that the tests before it left. */
  when?: Presence
  /**
   * The member, where TypeScript does not narrow to it: its test, or an earlier one, is of a property that is the
   * type parameter in its member (only with `allowUnlawful`), and the compiler does not narrow by a type parameter.
   */
  cast?: Type
  shape: Shape
}

/**
 * A test of a property that has a value in one member and is `null` or `undefined` (`kinds`) in the others:
 * `present` finds the member that has the value, and otherwise the test finds the one that has the one of `kinds`.
 */
export interface Presence {
  prop: string
  kinds: Array<'null' | 'undefined'>
  present: boolean
}

/** What a value can be recognised as at runtime without looking inside it. */
export type RuntimeKind = 'null' | 'undefined' | 'string' | 'number' | 'boolean' | 'bigint' | 'symbol' | 'array'

/**
 * A union told apart by what its members are at runtime, for example `T | null` or `string | A[] | { value: A }`.
 * Each case is recognised by a test; `rest` is the one member that is whatever fails them all.
 */
export interface Choice {
  kind: 'Choice'
  type: Type
  cases: Array<Alternative>
  rest: Shape
}

/** A member of a {@link Choice} that a test recognises: a value of any of `kinds` is of it. */
export interface Alternative {
  kinds: Array<RuntimeKind>
  shape: Shape
}

/** Another type constructor applied to something that mentions one, for example `ReadonlyArray<Foo<A>>`. */
export interface App {
  kind: 'App'
  type: Type
  /** The type arguments that mention one. A derivation over one type parameter has one. */
  args: Array<Arg>
  /**
   * The record parameters of the derivation that the type is given whole, `Stmt<P>`: the {@link Group} of the derivation that
   * each is, and which parameter of the type it is the argument for. They are not among `args`.
   */
  recordParams: Array<{ group: Group; paramIndex: number }>
  /**
   * The type's own derivation over all of its parameters that `args` and `recordParams` are for, at once, when they are
   * several or one is a record parameter, and the type is one of the user's: `Both<A, B>`, `Stmt<P>`. Its groups follow those
   * of the derivation at hand (see {@link Analyzer.reference}), so that its function takes what this one has.
   */
  together: (() => Derivation) | null
}

export interface Arg {
  type: Type
  /** The type constructor, and the parameter that this is the argument for. */
  target: Target
  shape: Shape
}

/** A function with a type parameter in its parameters, its result, or both. */
export interface Fn {
  kind: 'Fn'
  type: Type
  /**
   * The parameters, or `null` when they cannot be written out again one by one (a destructured one, say). None of
   * them mentions a type parameter then, and the generated function passes its arguments on as they come. A
   * function without any can be called to fold or traverse its result.
   */
  params: Array<Param> | null
  ret: Shape
}

export interface Param {
  /** The parameter as declared; its `type` is what `shape` is of. */
  param: FnParam
  shape: Shape
}

/** The type constructor an {@link App} goes through, and one of its parameters whose argument mentions one. */
export interface Target {
  /** The name as declared, for example `Option` for a reference written `O.Option<A>`. */
  typeName: string
  paramIndex: number
  paramName: string | undefined
  isLastParam: boolean
  /** Declared outside the user's sources (the standard library or a package). */
  external: boolean
  /** The target, when it is a type alias or an interface at the top level of the user's sources, or a copy of one. */
  declared: Declared | null
  /** Derive a helper for the target, when it has such a declaration. */
  local: (() => Derivation) | null
}

/**
 * The type parameters that one argument of a generated function is for. One type parameter takes a function. Several
 * take a record with a function for each, under its name. One that is constrained to an object type,
 * `P extends Phase`, is a record parameter, and is always a group of its own: the argument is a record with a function for each
 * of its properties, written `P['Column']`. Those are analysed as if they were type parameters named by their
 * keys, so "a type parameter" in the comments of the generator is also a property.
 */
export interface Group {
  /** Only `one` has a function as its argument; that of the others is a record of functions, one under each of `names`. */
  kind: 'one' | 'several' | 'recordParam'
  /** The type parameters, and where each is among those of the type. */
  over: Array<TParam>
  indices: Array<number>
  /** A name for each thing it is over: the properties of a record parameter, or the type parameters in `over`. */
  names: Array<string>
  /** Where `names` begin in {@link Derivation.names}. */
  start: number
}

/** The group that the name at `index` of {@link Derivation.names} is in. */
export function groupAt(d: Derivation, index: number): Group {
  return d.groups.findLast(group => group.start <= index)!
}

/** Where in {@link Derivation.names} the type parameter at `paramIndex` of the type is, when it is not a record parameter. */
export function nameIndex(d: Derivation, paramIndex: number): number {
  const group = d.groups.find(candidate => candidate.indices.includes(paramIndex))!
  return group.start + group.indices.indexOf(paramIndex)
}

/**
 * A declaration analysed with respect to the type parameters that a derivation is over, in groups: one group for
 * `map`, with one type parameter or several; two for `bimap` and `dimap`, each with an argument of its own.
 *
 * It is a class because it has an identity: there is one for a declaration and its groups, and the functions
 * generated from it are found by it. That is also what keeps the base functor of {@link Shape} to one shape: an
 * {@link App} refers to the derivation of another type, which has a shape of its own, and a fold of the one does not
 * go into the other.
 */
export class Derivation {
  readonly declared: Declared
  readonly groups: Array<Group>
  /** The type parameters of every group, in that order, and where each is among those of the type. */
  readonly over: Array<TParam>
  readonly indices: Array<number>
  /** The names of every group, in that order. A {@link TypeParam} is one of them. */
  readonly names: Array<string>
  /** Unique suffix for generated identifiers, for example `List`, `EitherOverL` or `BothOverAB`. */
  readonly name: string
  readonly typeName: string
  /** The names of the type parameters of the type. */
  readonly params: Array<string>
  /** `Const` until the declaration is analysed, which is after a reference from inside it can find the derivation. */
  shape: Shape = { kind: 'Const' }

  constructor(declared: Declared, groups: Array<Group>, name: string) {
    this.declared = declared
    this.groups = groups
    this.over = groups.flatMap(group => group.over)
    this.indices = groups.flatMap(group => group.indices)
    this.names = groups.flatMap(group => group.names)
    this.name = name
    this.typeName = declared.name
    this.params = declared.params.map(param => param.name)
  }
}
