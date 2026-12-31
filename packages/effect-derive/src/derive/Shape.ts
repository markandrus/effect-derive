import type { EnumDeclaration } from 'ts-morph'
import type { Declared, TParam } from './lower.ts'
import type { FnParam, Type } from './Type.ts'

/**
 * A `Shape` describes where the type parameters of a derivation occur in a type. A derivation is over one type
 * parameter, over several, or over the properties of a record parameter (see {@link Derivation}). The printers read
 * nothing but the shape: `map`, `reduce` and `traverse` are folds over a `Shape`.
 *
 * The generator derives the base functor of this type with itself (see `Shape.derived.ts`), as it does for `Type`.
 * `Analyzer.ts` builds a shape with the generated `futuShape`, as an unfold from a `Type`, and the printers share one
 * algebra that the generated `paraShape` folds a shape with (see `Printer/visit.ts`). In the base functor, the children of a shape are the
 * shapes directly inside it. A shape that is behind a {@link Derivation} is not one of them.
 *
 * The cases mirror the case analysis in GHC's DeriveFunctor, adapted to TypeScript's structural types. A `Shape` does
 * not record whether a type parameter is produced or consumed. That depends on the function parameters that the type
 * parameter is inside: it is consumed inside one, and produced again inside a parameter of that parameter. The printers
 * keep track of this as they go into function types.
 */
// @derive BaseFunctor, Recursive, Corecursive
// @derive Covariant, Foldable for ShapeF
export type Shape = Const | TypeParam | Struct | Tuple | Union | Choice | App | Fn

/** A type that mentions none of the type parameters. The generated code leaves its values as they are. */
export interface Const {
  kind: 'Const'
}

/**
 * A position that is exactly one of the type parameters that the derivation is over: `A`. For a record parameter it is
 * one of its properties: `P['Column']`.
 */
export interface TypeParam {
  kind: 'TypeParam'
  type: Type
  /** The index of the type parameter, or of the property, in {@link Derivation.names}. */
  index: number
}

/**
 * An object type, or an intersection of object types. `fields` lists only the properties that mention a type parameter.
 */
export interface Struct {
  kind: 'Struct'
  type: Type
  fields: Array<Field>
}

export interface Field {
  /**
   * The name of the property. It is `null` for a member of an intersection that is a reference to another type, such as
   * `Box<A>` in `Box<A> & { extra: A }`. The generated code rebuilds such a member as a whole and spreads the result.
   */
  name: string | null
  optional: boolean
  type: Type
  shape: Shape
}

/**
 * A tuple type. `elems` lists every element, also the ones that mention no type parameter. At most one element is a
 * rest element, and its shape is the shape of its array type.
 */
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
 * A union of object types. `cases` lists every member. The members are usually told apart by one property, the `tag`,
 * and the generated code switches on it. When `tag` is `null`, no single property does that: every case except the last
 * has a test (`when`), and the generated code tries the tests in order.
 */
export interface Union {
  kind: 'Union'
  type: Type
  tag: string | null
  cases: Array<Case>
}

/** One value that a tag can have. */
export interface Literal {
  /**
   * The value as the generated code writes it in a comparison: `"a"`, `0x1`, `null`. For a member of an enum, it is
   * the name of the member: the `Red` of `Color.Red`.
   */
  text: string
  /**
   * The enum that the value is a member of. The generated file imports the enum to compare with the member, and
   * writes the member after the local name of that import.
   */
  enum: EnumDeclaration | undefined
}

export interface Case {
  /**
   * The values that the tag has in this member. The last case may have no values. It is then the `default` case, for
   * the member whose tag is none of the values of the other cases.
   */
  values: Array<Literal>
  /**
   * In a union without a tag, the test that recognises this member among the members that the earlier tests did not
   * match.
   */
  when?: Presence
  /**
   * The type of this member, set when the generated code has to cast a value to it: `self.v as { b: A; x1?: never }`.
   * The cast is needed when the test of this case, or of an earlier case, is on a property whose type is the type
   * parameter in its member. TypeScript does not narrow a union by such a property. This only happens with
   * `allowUnlawful`.
   */
  cast?: Type
  shape: Shape
}

/**
 * A test of the property `prop`, which has a value in one member of a union and is `null` or `undefined` in the others.
 *
 * - With `present` true, the test recognises the member in which the property has a value: the property is none of
 *   `kinds`.
 * - With `present` false, the test recognises the member in which the property is the one kind in `kinds`.
 *
 * For `{ data: A; error?: never } | { error: string; data?: never }`, the test of the first member is
 * `{ prop: 'data', kinds: ['undefined'], present: true }`, which the generated code writes as
 * `self.data !== undefined`.
 */
export interface Presence {
  prop: string
  kinds: Array<'null' | 'undefined'>
  present: boolean
}

/**
 * The kinds of value that a test at runtime can recognise without looking inside the value. The generated code tests
 * for them with `=== null`, `typeof` and `isArray`.
 */
export type RuntimeKind = 'null' | 'undefined' | 'string' | 'number' | 'boolean' | 'bigint' | 'symbol' | 'array'

/**
 * A union whose members are told apart by what they are at runtime, such as `A[] | null` or
 * `string | A[] | { value: A }`. A test recognises each of `cases`. `rest` is the one member that is left when every
 * test fails.
 */
export interface Choice {
  kind: 'Choice'
  type: Type
  cases: Array<Alternative>
  rest: Shape
}

/** A member of a {@link Choice} that a test recognises. A value whose kind is one of `kinds` belongs to this member. */
export interface Alternative {
  kinds: Array<RuntimeKind>
  shape: Shape
}

/**
 * A generic type applied to type arguments that mention a type parameter of the derivation, such as
 * `ReadonlyArray<Foo<A>>`. The generated code goes through the generic type with an instance for it, or with a helper
 * that is derived for it.
 */
export interface App {
  kind: 'App'
  type: Type
  /**
   * The type arguments that mention a type parameter of the derivation, except the ones in `recordParams`. There is
   * usually one. There can be several, as in `Both<A, B>`, and for a type of the user's also in a derivation over one
   * type parameter: `Pair<A, A>`.
   */
  args: Array<Arg>
  /**
   * The record parameters of the derivation that are passed to the type whole, as in `Stmt<P>`. Each entry has the
   * {@link Group} of the record parameter in the derivation, and the index of the parameter of the type that receives
   * it. These type arguments are not in `args`.
   */
  recordParams: Array<{ group: Group; paramIndex: number }>
  /**
   * Returns the derivation of the type over all of its parameters that `args` and `recordParams` are for, at once. It
   * is set when the type is one of the user's, and either there are several such parameters or one of them receives a
   * record parameter: `Both<A, B>`, `Stmt<P>`. Otherwise it is `null`.
   *
   * The groups of that derivation follow the groups of the derivation that this shape is part of (see `reference` in
   * `Analyzer.ts`). The function that is generated for the type then takes the same arguments as the function that
   * calls it.
   */
  together: (() => Derivation) | null
}

export interface Arg {
  type: Type
  /** The generic type, and which of its parameters this is the argument for. */
  target: Target
  shape: Shape
}

/** A function type that has a type parameter in its parameters, in its result, or in both. */
export interface Fn {
  kind: 'Fn'
  type: Type
  /**
   * The parameters. It is `null` when the generated code cannot write the parameters out again one by one, because one
   * of them is destructured, for example. None of the parameters mentions a type parameter in that case, and the
   * generated function passes its arguments on as they come.
   *
   * A function that has no parameters at all can be called by the generated code, so its result can be folded and
   * traversed.
   */
  params: Array<Param> | null
  ret: Shape
}

export interface Param {
  /** The parameter as declared. `shape` is the shape of its `type`. */
  param: FnParam
  shape: Shape
}

/**
 * The generic type that an {@link App} applies, and one of its parameters whose argument mentions a type parameter of
 * the derivation.
 */
export interface Target {
  /** The name of the type as declared, without a qualifier: `Option` for a reference written `O.Option<A>`. */
  typeName: string
  /** The index of the parameter among the parameters of the type. */
  paramIndex: number
  /** The name of the parameter. It is undefined when the declaration of the type is not known. */
  paramName: string | undefined
  /**
   * Whether the parameter is the last parameter of the type. The emitter needs to know this in two places. An
   * `@instance` directive without `over` is about the last type parameter of its type. And the runtime's functions for
   * a type of the standard library are over the last type parameter: the values of a `Map<K, V>`, and not its keys.
   */
  isLastParam: boolean
  /** Whether the type is declared outside the user's sources: in the standard library or in a package. */
  external: boolean
  /**
   * The name of the package that declares the type, when it is declared in a package: `effect` for Effect's `Option`.
   * It is undefined for one of the user's types, and for a type that is written with syntax of its own, such as `A[]`.
   */
  package: string | undefined
  /**
   * The declaration of the type, when it is a type alias or an interface at the top level of one of the user's files,
   * or a copy of one. Otherwise `null`.
   */
  declared: Declared | null
  /**
   * Returns the derivation of the type over this parameter, which a helper function is generated from. It is `null`
   * when the type is not one of the user's. It throws when the type is declared inside a namespace, where the generated
   * file cannot reach it.
   */
  local: (() => Derivation) | null
}

/**
 * The type parameters that one argument of a generated function is for. There are three kinds of group:
 *
 * - `one`: a single type parameter. The argument is a function: `f: (a: A) => B`.
 * - `several`: several type parameters that are derived over at once. The argument is a record with a function for
 *   each, under the name of the type parameter: `f: { A: (a: A) => A1; B: (a: B) => B2 }`.
 * - `recordParam`: a type parameter that is constrained to an object type, as in `P extends Phase`. A record parameter
 *   is always a group of its own. The argument is a record with a function for each property of the constraint. In the
 *   type, a property is written `P['Column']`.
 *
 * The properties of a record parameter are analysed as if they were type parameters named by their keys. So where a
 * comment in the generator says "a type parameter", it means such a property as well.
 */
export interface Group {
  /**
   * Which kind of group this is. The argument for `one` is a function. For the other two it is a record of functions,
   * with one under each of `names`.
   */
  kind: 'one' | 'several' | 'recordParam'
  /** The type parameters of the group. */
  over: Array<TParam>
  /** The index of each of `over` among the parameters of the type. */
  indices: Array<number>
  /**
   * A name for each thing that the group is over. For a record parameter these are the properties of its constraint.
   * Otherwise they are the names of the type parameters in `over`.
   */
  names: Array<string>
  /** The index in {@link Derivation.names} where the names of this group begin. */
  start: number
}

/** Returns the group that the name at `index` of {@link Derivation.names} belongs to. */
export function groupAt(d: Derivation, index: number): Group {
  return d.groups.findLast(group => group.start <= index)!
}

/**
 * Returns the index in {@link Derivation.names} of the type's parameter at `paramIndex`. The parameter has to be one
 * that the derivation is over, and not a record parameter.
 */
export function nameIndex(d: Derivation, paramIndex: number): number {
  const group = d.groups.find(candidate => candidate.indices.includes(paramIndex))!
  return group.start + group.indices.indexOf(paramIndex)
}

/**
 * A declaration, analysed for the type parameters that a derivation is over. The type parameters are in groups, and the
 * generated function takes one argument for each group. `map` has one group, of one type parameter or of several.
 * `bimap` and `dimap` have two groups.
 *
 * `Derivation` is a class because it has an identity. There is exactly one for a declaration and its groups, and the
 * functions that are generated from it are looked up by it. The identity is also what limits the base functor of
 * {@link Shape} to one shape. An {@link App} refers to the derivation of another type, and that derivation has a shape
 * of its own, so a fold over one shape does not go on into the other.
 */
export class Derivation {
  readonly declared: Declared
  readonly groups: Array<Group>
  /** The type parameters of all the groups, in the order of the groups. */
  readonly over: Array<TParam>
  /** The index of each of `over` among the parameters of the type. */
  readonly indices: Array<number>
  /**
   * The names of all the groups, in the order of the groups. The `index` of a {@link TypeParam} is an index into this
   * array.
   */
  readonly names: Array<string>
  /**
   * A unique suffix for the identifiers that are generated from this derivation: `List` in `mapList`, or `EitherOverL`,
   * or `BothOverAB`.
   */
  readonly name: string
  readonly typeName: string
  /** The names of all the type parameters of the type. */
  readonly params: Array<string>
  /**
   * The shape of the declaration. It is `Const` while the declaration is being analysed. The derivation exists before
   * its shape does, so that a recursive reference inside the declaration can find it.
   */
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
