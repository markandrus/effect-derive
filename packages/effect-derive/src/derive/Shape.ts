import type {
  EnumDeclaration,
  InterfaceDeclaration,
  Node,
  ParameterDeclaration,
  TypeAliasDeclaration,
  TypeNode,
  TypeParameterDeclaration
} from 'ts-morph'

/**
 * The shape of a type with respect to its holes: one type parameter, or several, or the properties of one that is a
 * record of them (see {@link Derivation}). This is the only thing the code generators look at: `map`, `reduce` and
 * `traverse` are folds over a Shape.
 *
 * It mirrors the case analysis in GHC's DeriveFunctor, adapted to TypeScript's structural types. A Shape does not
 * say whether the hole is produced or consumed: that follows from how many function parameters it is inside, which
 * the generators count as they go (see "Polarity" in CONTRIBUTING.md).
 */
export type Shape = Const | Hole | Struct | Tuple | Union | Choice | App | Fn

/** No hole occurs. */
export interface Const {
  kind: 'Const'
}

/** A hole itself. */
export interface Hole {
  kind: 'Hole'
  node: Node
  /** Which one, counted as {@link Derivation.holes} lists them. */
  index: number
}

/** An object type, or an intersection of object types; only fields that mention a hole are listed. */
export interface Struct {
  kind: 'Struct'
  node: Node
  fields: Array<Field>
}

export interface Field {
  /** `null` for a member of an intersection that is a reference to another type: it is rebuilt whole and spread. */
  name: string | null
  optional: boolean
  node: TypeNode
  shape: Shape
}

/** A tuple; every element is listed. At most one is a rest element, whose shape is that of its array type. */
export interface Tuple {
  kind: 'Tuple'
  node: TypeNode
  elems: Array<Elem>
}

export interface Elem {
  node: TypeNode
  rest: boolean
  shape: Shape
}

/**
 * A union of object types; every member is listed. They are told apart by one property, the `tag`, that is switched
 * on, or, without one, by a test of each case but the last (`when`), tried in order.
 */
export interface Union {
  kind: 'Union'
  node: TypeNode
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
   * hole in its member (only with `allowUnlawful`), and the compiler does not narrow by a type parameter.
   */
  cast?: TypeNode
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
  node: TypeNode
  cases: Array<{ kinds: Array<RuntimeKind>; shape: Shape }>
  rest: Shape
}

/** Another type constructor applied to something that mentions a hole, for example `ReadonlyArray<Foo<A>>`. */
export interface App {
  kind: 'App'
  node: TypeNode
  /** The type arguments that mention a hole. A derivation over one type parameter has one. */
  args: Array<Arg>
  /**
   * The type's own derivation over the parameters of all `args` at once, when they are several and the type is one
   * of the user's: `Both<A, B>`. In a derivation over a record of holes it is also there for a type that is given
   * the record itself, `Stmt<P>`, which has no `args`; its derivation is over the same record.
   */
  together: (() => Derivation) | null
}

export interface Arg {
  node: TypeNode
  /** The type constructor, and the parameter that this is the argument for. */
  target: Target
  shape: Shape
}

/** A function with a hole in its parameters, its result, or both. */
export interface Fn {
  kind: 'Fn'
  node: TypeNode
  /**
   * The parameters, or `null` when they cannot be written out again one by one (a destructured one, say). None of
   * them mentions the hole then, and the generated function passes its arguments on as they come.
   */
  params: Array<Param> | null
  /** It takes no parameters, so it can be called to fold or traverse its result. */
  thunk: boolean
  ret: Shape
}

export interface Param {
  name: string
  node: ParameterDeclaration
  type: TypeNode
  shape: Shape
}

/** The type constructor an {@link App} goes through, and one of its parameters whose argument mentions a hole. */
export interface Target {
  /** The name as declared, for example `Option` for a reference written `O.Option<A>`. */
  typeName: string
  paramIndex: number
  paramName: string | undefined
  isLastParam: boolean
  /** Declared outside the user's sources (the standard library or a package). */
  external: boolean
  /** Path of the declaring file, when known. */
  sourcePath: string | undefined
  /** The target's declaration, when it is a type alias or interface in the user's sources. */
  decl: Decl | null
  /** Derive a helper for the target, when it has such a declaration. */
  local: (() => Derivation) | null
}

export type Decl = TypeAliasDeclaration | InterfaceDeclaration

/**
 * A declaration analysed with respect to some of its type parameters. With one, that is the hole. With several, each
 * is a hole. With one that is constrained to an object type, `P extends Phase`, the holes are the properties of it,
 * written `P['Column']`: the type is indexed by a record of holes.
 */
export interface Derivation {
  decl: Decl
  /** The type parameters it is over, and where each is among those of the type. */
  over: Array<TypeParameterDeclaration>
  indices: Array<number>
  /** The names of the properties that are the holes, for a record of them. */
  keys: Array<string> | null
  /** A name for each hole: `keys`, or the names of the type parameters. */
  holes: Array<string>
  /** Unique suffix for generated identifiers, for example `List`, `EitherOverL` or `BothOverAB`. */
  name: string
  typeName: string
  /** The type parameters as analysed; those of a scratch declaration when `decl` is an interface that was flattened. */
  typeParams: Array<TypeParameterDeclaration>
  params: Array<string>
  shape: Shape
}
