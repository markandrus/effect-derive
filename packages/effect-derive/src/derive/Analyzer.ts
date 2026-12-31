import * as path from 'node:path'
import {
  type Type as CheckedType,
  type EnumDeclaration,
  type EnumMember,
  Node,
  type SourceFile,
  SyntaxKind
} from 'ts-morph'
import { DeriveError, fieldPath } from './errors.ts'
import {
  type Decl,
  type Declared,
  declaredOf,
  isExternal,
  levelOf,
  lower,
  memberText,
  type Origin,
  paramText,
  TParam,
  typeText,
  withoutParens
} from './lower.ts'
import {
  type Case,
  type Choice,
  Derivation,
  type Elem,
  type Field,
  type Group,
  type Presence,
  type RuntimeKind,
  type Shape,
  type Target,
  type TypeParam
} from './Shape.ts'
import {
  cataType,
  histoType,
  mapTypeF,
  mapTypeF_FnParam,
  mapTypeF_Member,
  reduceTypeF,
  reduceTypeF_Member,
  type TypeCofree,
  type TypeF,
  type TypeF_Member
} from './Type.derived.ts'
import type { Member, Type } from './Type.ts'

/** Returns the type alias or the interface that a node is written in, or `undefined` when it is in neither. */
function ownerOf(node: Node): Decl | undefined {
  return [node, ...node.getAncestors()].find(n => Node.isTypeAliasDeclaration(n) || Node.isInterfaceDeclaration(n))
}

/**
 * Returns a type, or a member of an object type, as text for an error message.
 *
 * For a base functor (`origin` is set), the text is the user's own source text. The type that is analysed is then a
 * copy, in which the new type parameter replaces every recursive reference. Printing the copy would show the new type
 * parameter where the user wrote `Expr<Ann>`.
 */
function written(of: Type | Member, origin: Origin | undefined): string {
  if (origin != null) return of.node.getText().replace(/[;,]$/, '')
  return of.kind === 'Property' || of.kind === 'IndexSignature' || of.kind === 'Other' ? memberText(of) : typeText(of)
}

/**
 * Returns a type as it is written before `| undefined`, for an error message. A type that binds less tightly than a
 * union, such as a function type, gets parentheses:
 *
 *     A[]               A[] | undefined
 *     (a: A) => void    ((a: A) => void) | undefined
 */
function optionalText(type: Type, origin: Origin | undefined): string {
  const text = written(type, origin)
  return levelOf(type) < levelOfUnion ? `(${text})` : text
}

/** How tightly a union binds (see `levelOf` in `lower.ts`). */
const levelOfUnion = 1

/** Returns the name of a member, or `undefined` for an index signature and for a member without a plain name. */
function propertyName(member: Member): string | undefined {
  return member.kind === 'IndexSignature' ? undefined : member.name
}

/** Returns which of `null` and `undefined` a type is, or `undefined` when it is neither. */
function nullish(type: Type): 'null' | 'undefined' | undefined {
  if (type.kind === 'Keyword' && type.text === 'undefined') return 'undefined'
  return type.kind === 'Literal' && type.text === 'null' ? 'null' : undefined
}

/** One value that a tag can have. */
interface Literal {
  /** The value as the generated code writes it in a comparison: `"a"`, `0x1`, `Color.Red`, `null`. */
  text: string
  /** The enum that the value is a member of. The generated file has to import the enum to compare with the member. */
  enum: EnumDeclaration | undefined
}

/**
 * The values that a tag can have. The key of a value is the value itself, so that two ways of writing one value have
 * the same key, and a union in which two members have the same value of a property does not take that property as
 * its tag:
 *
 *     'a'                            "a"
 *     1, 1.0 and 0x1                 1
 *     10n and 1_0n                   10n
 *     true, null and undefined       true, null and undefined
 *     Color.Red in enum Color { Red, Green }    0
 */
type Literals = Map<string, Literal>

/** Returns the one entry of {@link Literals} for a value that is written as `text` in the user's source. */
function literalOf(key: string, text: string, of?: EnumDeclaration): [string, Literal] {
  return [key, { text, enum: of }]
}

/**
 * Returns the key in {@link Literals} of a literal that is not a string, from its source text. A number and a bigint
 * are keyed by their value: `1` for `1.0` and for `0x1`, and `-10n` for `-1_0n`. `true`, `false` and `null` are keyed
 * by their text.
 */
function literalKey(text: string): string {
  const negative = text.startsWith('-')
  const digits = text.slice(negative ? 1 : 0).replaceAll('_', '')
  if (!/^[\d.]/.test(digits)) return text
  if (digits.endsWith('n')) {
    const value = BigInt(digits.slice(0, -1))
    return `${negative ? -value : value}n`
  }
  return String(negative ? -Number(digits) : Number(digits))
}

/**
 * Returns the entry of {@link Literals} for a member of an enum. The key is the value of the member. A member whose
 * value the compiler does not compute is keyed by its name, which no other value has.
 */
function enumLiteral(parent: EnumDeclaration, member: EnumMember): [string, Literal] {
  const text = `${parent.getName()}.${member.getName()}`
  const value = member.getValue()
  return literalOf(
    value == null ? text : typeof value === 'string' ? JSON.stringify(value) : String(value),
    text,
    parent
  )
}

/**
 * Returns the literal values of a type that consists of literals only: a literal, a union of literals, a member of an
 * enum, or a whole enum. Type aliases are followed. Returns `undefined` for any other type.
 *
 * Some types name their literals without writing them, such as `(typeof names)[number]` and `keyof typeof table`.
 * For these the type checker is asked (see {@link checkedLiteralsOf}).
 */
function literalsOf(type: Type, seen: ReadonlySet<Declared>): Literals | undefined {
  type = withoutParens(type)
  if (type.kind === 'Keyword')
    return type.text === 'undefined' ? new Map([literalOf('undefined', 'undefined')]) : undefined
  // A string is keyed and written by its JSON form. Any other literal is written as it is in the source.
  if (type.kind === 'Literal') {
    const text = type.value == null ? type.text : JSON.stringify(type.value)
    return new Map([literalOf(type.value == null ? literalKey(text) : text, text)])
  }

  if (type.kind === 'Union') {
    const out: Literals = new Map()
    for (const member of type.types) {
      const more = literalsOf(member, seen)
      if (more == null) return undefined
      for (const literal of more) out.set(...literal)
    }
    return out
  }

  if (type.kind === 'Ref' && type.args.length === 0) {
    const { decl, target } = type
    if (decl == null || isExternal(decl.getSourceFile())) return undefined
    if (Node.isEnumMember(decl)) return new Map([enumLiteral(decl.getParent(), decl)])
    if (Node.isEnumDeclaration(decl)) return new Map(decl.getMembers().map(member => enumLiteral(decl, member)))
    if (target != null && !target.isInterface && target.params.length === 0 && !seen.has(target)) {
      return literalsOf(target.raw, new Set(seen).add(target))
    }
  }

  if (type.kind === 'Indexed' || type.kind === 'Opaque') return checkedLiteralsOf(type.node.getType())
  return undefined
}

/**
 * Returns the literal values of a type as the type checker resolves it, or `undefined` when the type is anything but
 * strings, numbers, booleans, `null` and `undefined`. The keys are the same as the ones that {@link literalsOf} makes
 * from the syntax.
 *
 * A type that depends on a type parameter does not resolve to literals, so the answer is `undefined` for it. An enum
 * member is not read here either: the generated file would have to import the enum, and only the syntax says which
 * name to import.
 */
function checkedLiteralsOf(type: CheckedType): Literals | undefined {
  if (type.isEnumLiteral()) return undefined
  if (type.isUnion()) {
    const out: Literals = new Map()
    for (const member of type.getUnionTypes()) {
      const more = checkedLiteralsOf(member)
      if (more == null) return undefined
      for (const literal of more) out.set(...literal)
    }
    return out
  }
  const text = type.isStringLiteral()
    ? JSON.stringify(type.getLiteralValue())
    : type.isNumberLiteral()
      ? String(type.getLiteralValue())
      : type.isBooleanLiteral() || type.isNull() || type.isUndefined()
        ? type.getText()
        : undefined
  return text == null ? undefined : new Map([literalOf(text, text)])
}

/**
 * Property names that are tried first, in this order, when several properties of a union could be its tag. They are the
 * common conventions: `_tag` is Effect's, `type` and `kind` are usual in TypeScript (`kind` is the compiler's own),
 * `tag` and `case` come from the sum types of other languages, and `__typename` is GraphQL's.
 */
const preferredTags = ['_tag', 'type', 'kind', 'tag', 'case', '__typename']

/** The properties of a type that have a literal type, by name, with the literal values of each. */
type Tags = Map<string, Literals>

/**
 * Returns the properties of an object type that have a literal type. Type aliases, interfaces and intersections are
 * followed. Returns `undefined` for a type that is not an object type.
 *
 * For a union, returns the properties that can tell its members apart: every member has the property, and no two
 * members share a value of it.
 */
function tagsOf(type: Type, seen: ReadonlySet<Declared>): Tags | undefined {
  type = withoutParens(type)
  if (type.kind === 'Object') return tagsOfMembers(type.members)

  if (type.kind === 'Ref') return type.target == null ? undefined : tagsOfDeclared(type.target, seen)

  if (type.kind === 'Intersection') {
    const out: Tags = new Map()
    for (const member of type.types) for (const tag of tagsOf(member, seen) ?? []) out.set(...tag)
    return out
  }

  if (type.kind === 'Union') {
    let out: Tags | undefined
    for (const member of unionMembers(type)) {
      const tags = tagsOf(member, seen)
      if (tags == null) return undefined
      if (out == null) {
        out = tags
        continue
      }
      for (const [prop, values] of out) {
        const more = tags.get(prop)
        if (more == null || [...more.keys()].some(v => values.has(v))) out.delete(prop)
        else for (const literal of more) values.set(...literal)
      }
    }
    return out
  }
  return undefined
}

/**
 * Returns the tags of a declaration, with the ones that an interface inherits. An inherited property is read as it is
 * declared, without the type arguments that the interface passes on: a literal type does not depend on them.
 */
function tagsOfDeclared(d: Declared, seen: ReadonlySet<Declared>): Tags | undefined {
  if (seen.has(d)) return undefined
  const next = new Set(seen).add(d)
  if (!d.isInterface) return tagsOf(d.raw, next)
  const out: Tags = new Map()
  for (const base of d.bases) {
    for (const tag of (base.target == null ? undefined : tagsOfDeclared(base.target, next)) ?? []) out.set(...tag)
  }
  for (const tag of tagsOf(d.raw, next) ?? []) out.set(...tag)
  return out
}

/** Returns the properties among `members` that have a literal type. */
function tagsOfMembers(members: ReadonlyArray<Member>): Tags {
  const out: Tags = new Map()
  for (const member of members) {
    if (member.kind !== 'Property') continue
    const literals = literalsOf(member.type, new Set())
    // An optional property can be absent, and is then read as `undefined`.
    if (member.optional) literals?.set(...literalOf('undefined', 'undefined'))
    if (literals != null) out.set(member.name, literals)
  }
  return out
}

/** The types of the standard library whose values are objects, but not arrays. */
const objects = new Set(['Record', 'Map', 'ReadonlyMap', 'Set', 'ReadonlySet', 'Promise'])

/** The runtime kind of each keyword type that has one. */
const keywordKinds: Partial<Record<string, RuntimeKind>> = {
  undefined: 'undefined',
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  bigint: 'bigint',
  symbol: 'symbol'
}

/**
 * Returns the kinds of value that a type has at runtime: one or more {@link RuntimeKind}s, or `object` for objects that
 * are not arrays. Type aliases are followed. Returns `undefined` when the syntax does not show the kind, as for a type
 * parameter.
 */
function kindsOf(type: Type, seen: ReadonlySet<Declared>): Array<RuntimeKind | 'object'> | undefined {
  type = withoutParens(type)
  switch (type.kind) {
    case 'Keyword': {
      const kind = keywordKinds[type.text]
      return kind == null ? undefined : [kind]
    }
    case 'Literal':
      if (type.text === 'null') return ['null']
      if (type.value != null) return ['string']
      if (type.text === 'true' || type.text === 'false') return ['boolean']
      return [type.text.endsWith('n') ? 'bigint' : 'number']
    case 'Array':
    case 'Tuple':
      return ['array']
    case 'Object':
      return ['object']
    case 'Intersection':
      return type.types.every(member => kindsOf(member, seen)?.join() === 'object') ? ['object'] : undefined
    case 'Union': {
      const kinds = new Set<RuntimeKind | 'object'>()
      for (const member of type.types) {
        const more = kindsOf(member, seen)
        if (more == null) return undefined
        for (const kind of more) kinds.add(kind)
      }
      // There is no test for an object: the objects are the values that every other test rejects. So a type that can be
      // an object and also something else cannot be recognised, and its kind is unknown.
      return kinds.has('object') && kinds.size > 1 ? undefined : [...kinds]
    }
    case 'Ref': {
      const { name, decl, target } = type
      if (target?.external ?? (decl == null || isExternal(decl.getSourceFile()))) {
        if (name === 'Array' || name === 'ReadonlyArray') return ['array']
        if (objects.has(name)) return ['object']
      }
      if (target == null) return Node.isClassDeclaration(decl) ? ['object'] : undefined
      if (seen.has(target)) return undefined
      return target.isInterface ? ['object'] : kindsOf(target.raw, new Set(seen).add(target))
    }
    default:
      return undefined
  }
}

/**
 * The names of the properties that every array has: `length`, and the methods of `Array.prototype` and
 * `Object.prototype`, as the Node.js that runs the generator has them.
 */
const arrayProperties = new Set([
  'length',
  ...Object.getOwnPropertyNames(Array.prototype),
  ...Object.getOwnPropertyNames(Object.prototype)
])

/**
 * Returns whether an array could be a value of an object type, going by the names of its properties. That is the case
 * when every property that the object type requires is one of {@link arrayProperties}, and so also for an object type
 * that requires no property:
 *
 *     { length: number; a?: string }    true
 *     {}                                true
 *     { [index: number]: string }       true
 *     { value: string }                 false
 *     { [key: string]: string }         false: an array has no index signature for strings
 *
 * Type aliases, interfaces and intersections are followed. The types of the properties are not compared.
 */
function arrayFits(type: Type, seen: ReadonlySet<Declared>): boolean {
  type = withoutParens(type)
  const isNumber = (key: Type): boolean => key.kind === 'Keyword' && key.text === 'number'
  switch (type.kind) {
    case 'Object':
      return type.members.every(member => {
        if (member.kind === 'IndexSignature') return isNumber(withoutParens(member.key))
        if (member.kind === 'Property') return member.optional || arrayProperties.has(member.name)
        return member.name != null && arrayProperties.has(member.name)
      })
    case 'Intersection':
      return type.types.every(member => arrayFits(member, seen))
    case 'Union':
      return type.types.some(member => arrayFits(member, seen))
    case 'Ref': {
      const { target } = type
      if (target == null)
        return type.name === 'Record' && type.args.length === 2 && isNumber(withoutParens(type.args[0]))
      if (seen.has(target)) return false
      const next = new Set(seen).add(target)
      return arrayFits(target.raw, next) && target.bases.every(base => arrayFits(base, next))
    }
    default:
      return false
  }
}

/**
 * Returns the members of an object type, whether it is written out or named through an alias or an interface. Returns
 * `undefined` for any other type, and for an interface that extends another.
 */
function membersOf(type: Type): ReadonlyArray<Member> | undefined {
  type = withoutParens(type)
  if (type.kind === 'Object') return type.members
  if (type.kind !== 'Ref' || type.target == null) return undefined
  const { target } = type
  return target.isInterface && target.bases.length > 0 ? undefined : membersOf(target.raw)
}

/**
 * The state of the analysis of one declaration: the declaration, the groups of type parameters that the derivation is
 * over, and what the directives of the declaration say.
 */
interface Context {
  declared: Declared
  /** Set when the declaration is a copy that is made for a base functor. */
  origin: Origin | undefined
  groups: Array<Group>
  /** The type parameters of all the groups. */
  over: Array<TParam>
  /** The property that the `@discriminator` directive of the declaration names, when it has one. */
  discriminator: string | undefined
  /**
   * How the `@discriminator` property has been used so far. `some` is true once the property tells the members of at
   * least one union apart. `not` is the first union whose members it does not tell apart. The error for a discriminator
   * that is never used is reported there.
   */
  discriminated: { some: boolean; not: Type | undefined }
  /**
   * Whether a type parameter may share a position with `null`, `undefined`, primitives and arrays, as in `A | null`.
   */
  allowUnlawful: boolean
}

// The two representations of a type -----------------------------------------------------------------------------------
//
// The analysis reads a type in two representations:
//
// - A `Type` is the plain tree that `lower.ts` builds.
// - An `AnalysedNode` is a node of the same tree during the fold. It has the plain `Type` of the node, the result of
//   the analysis for the node, and the nodes below it, which are `AnalysedNode`s again.
//
// Both are needed. `literalsOf`, `tagsOf`, `kindsOf` and `membersOf` only read a type, and they follow a reference into
// the declaration that it names, which the fold does not visit. So they take a plain `Type`. The analysis of a union
// asks the members of the union for their shapes, so it takes `AnalysedNode`s.
//
// A few operations exist for both representations. The two versions have the same name, and the version for an
// `AnalysedNode` starts with `analysed`: `withoutParens` and `analysedWithoutParens`, `unionMembers` and
// `analysedUnionMembers`, `Property` and `AnalysedProperty`. `typeOf` and `plainMember` go from the analysed
// representation back to the plain one.

/**
 * The result of the analysis for one node of a {@link Type}. It is the carrier of the fold that {@link Analyzer} runs
 * over a type.
 */
interface Analysed {
  /**
   * The node as a plain `Type`. The fold gives the algebra a copy of the node whose children are analysed, so the
   * algebra builds the plain node again from the plain types of the children.
   */
  type: Type
  /**
   * The type parameters that are written in the node or anywhere below it: `K` and `A` for `Map<K, A[]>`. It is the
   * union of the sets of the children, so asking whether a node mentions a type parameter is a lookup.
   */
  mentioned: ReadonlySet<TParam>
  /**
   * Returns the shape of the node in a context. Throws a `DeriveError` for a type that cannot be derived over. See
   * {@link Analyzer} for why the shape is a function of the context.
   */
  shape: (ctx: Context) => Shape
}

/**
 * A node of a type during the fold. `head` is the result of the analysis for the node. `tail` is the node itself, as a
 * layer whose children are `AnalysedNode`s. `histoType` gives the algebra one of these for each child.
 *
 * For `(A | null)[]`, the algebra is called for the array with `layer.elem` as an `AnalysedNode`:
 *
 *     layer.elem.head.shape(ctx)       // the shape of (A | null)
 *     layer.elem.tail.kind             // 'Paren'
 *     layer.elem.tail.type.tail.types  // the two members of the union, as AnalysedNodes
 */
type AnalysedNode = TypeCofree<Analysed>

/** One layer of a {@link Type} whose children are {@link AnalysedNode}s. `K` selects the cases of the layer by kind. */
type AnalysedLayer<K extends Type['kind'] = Type['kind']> = Extract<TypeF<AnalysedNode>, { kind: K }>

/** A member of an object type, with the types inside it analysed. */
type AnalysedMember = TypeF_Member<AnalysedNode>

/** A property of an object type. */
type Property = Extract<Member, { kind: 'Property' }>

/** A property of an object type, with its type analysed. */
type AnalysedProperty = Extract<AnalysedMember, { kind: 'Property' }>

/** Returns the plain type of an analysed node. */
const typeOf = (node: AnalysedNode): Type => node.head.type

/** Returns the type parameters that an analysed node mentions. */
const mentionedOf = (node: AnalysedNode): ReadonlySet<TParam> => node.head.mentioned

/** Returns the shape of an analysed node in a context. */
const shapeOf = (node: AnalysedNode, ctx: Context): Shape => node.head.shape(ctx)

/** Returns a member of an object type as a plain member: each analysed type in it is replaced by its plain type. */
function plainMember(member: AnalysedProperty): Property
function plainMember(member: AnalysedMember): Member
function plainMember(member: AnalysedMember): Member {
  return mapTypeF_Member(member, typeOf)
}

/** Returns an analysed node without the parentheses around it. It is `withoutParens` for an {@link AnalysedNode}. */
function analysedWithoutParens(node: AnalysedNode): AnalysedNode {
  while (node.tail.kind === 'Paren') node = node.tail.type
  return node
}

/**
 * Returns the members of a union, with the unions among them flattened: `A | (B | C)` gives `A`, `B` and `C`. A type
 * that is not a union is returned as its own single member.
 */
function unionMembers(type: Type): Array<Type> {
  type = withoutParens(type)
  return type.kind === 'Union' ? type.types.flatMap(unionMembers) : [type]
}

/** Returns the members of an analysed union, flattened. It is {@link unionMembers} for an {@link AnalysedNode}. */
function analysedUnionMembers(node: AnalysedNode): Array<AnalysedNode> {
  node = analysedWithoutParens(node)
  return node.tail.kind === 'Union' ? node.tail.types.flatMap(analysedUnionMembers) : [node]
}

/** The set for a node that mentions no type parameter. Every such node has this one set. */
const noTypeParams: ReadonlySet<TParam> = new Set()

/** Returns `all` with the type parameters that `child` mentions. It is the step of the two folds below. */
function withMentioned(all: ReadonlySet<TParam>, child: AnalysedNode): ReadonlySet<TParam> {
  const more = mentionedOf(child)
  // Most layers have at most one child that mentions a type parameter, and they share the set of that child.
  if (more.size === 0) return all
  return all.size === 0 ? more : new Set([...all, ...more])
}

/**
 * Returns the type parameters that a layer mentions, given the type parameters that each of its children mentions. A
 * `Param` mentions its own type parameter. Any other layer mentions what its children mention:
 *
 *     A                {A}
 *     string           {}
 *     Map<K, A[]>      {K} and {A} from the two type arguments give {K, A}
 */
function mentionedIn(layer: AnalysedLayer): ReadonlySet<TParam> {
  if (layer.kind === 'Param') return new Set([layer.param])
  return reduceTypeF(layer, noTypeParams, withMentioned)
}

/** Returns the type parameters that a member of an object type mentions, in its type or in the type of its key. */
function mentionedInMember(member: AnalysedMember): ReadonlySet<TParam> {
  return reduceTypeF_Member(member, noTypeParams, withMentioned)
}

/** Returns whether one of `typeParams` is among `mentioned`, the type parameters that a type mentions. */
function mentionsAny(mentioned: ReadonlySet<TParam>, typeParams: ReadonlyArray<TParam>): boolean {
  return typeParams.some(typeParam => mentioned.has(typeParam))
}

/**
 * Returns the property names of a record parameter, or `null` when `param` is not a record parameter.
 *
 * A type parameter is a record parameter when it is constrained to an object type of the user's, as in
 * `P extends Phase`. Its properties are the properties of that constraint. A record parameter that the generator
 * creates for a family has its property names in `keys`.
 */
function propertyKeys(param: TParam): Array<string> | null {
  if (param.keys != null) return [...param.keys]
  const constraint = param.constraint
  const node = param.node?.getConstraint()
  if (constraint == null || node == null || kindsOf(constraint, new Set())?.join() !== 'object') return null
  const type = withoutParens(constraint)
  if (type.kind === 'Ref' && (type.decl == null || isExternal(type.decl.getSourceFile()))) return null
  const keys = node
    .getType()
    .getProperties()
    .map(property => property.getName())
  return keys.length === 0 ? null : keys
}

/**
 * Returns the name of the package that a source file belongs to, or `undefined` when the file is not in a
 * `node_modules` directory. The name is read from the path of the file, after the last `node_modules`:
 *
 *     /app/node_modules/effect/dist/Option.d.ts                                    effect
 *     /app/node_modules/.pnpm/effect@4.2.2/node_modules/effect/dist/Option.d.ts    effect
 *     /app/node_modules/@effect/typeclass/dist/dts/Covariant.d.ts                  @effect/typeclass
 */
function packageOf(sourceFile: SourceFile): string | undefined {
  // ts-morph writes every path with forward slashes, on Windows too.
  const [, inside] = sourceFile.getFilePath().split(/.*\/node_modules\//)
  if (inside == null) return undefined
  const [first, second] = inside.split('/')
  return first.startsWith('@') ? `${first}/${second}` : first
}

/**
 * The kinds of syntax that compute a type from their arguments. An alias from a library that is declared as one of
 * these, such as `Partial` or `Pick`, is rejected. `Record` is the one exception.
 */
const computedKinds = new Set([
  SyntaxKind.MappedType,
  SyntaxKind.ConditionalType,
  SyntaxKind.IndexedAccessType,
  SyntaxKind.TypeOperator,
  SyntaxKind.IntrinsicKeyword,
  // NonNullable<T> is T & {}.
  SyntaxKind.IntersectionType
])

/** How an error message names each kind of value. */
const kindNames: Record<RuntimeKind | 'object', string> = {
  null: 'null',
  undefined: 'undefined',
  string: 'a string',
  number: 'a number',
  boolean: 'a boolean',
  bigint: 'a bigint',
  symbol: 'a symbol',
  array: 'an array',
  object: 'an object'
}

/**
 * Returns the names of the things that a derivation is over, for an error message, joined by "or".
 *
 * A type parameter is named by its name, and a property of a record parameter by its text: `P['Column']`. The new type
 * parameter of a base functor is something that the user never wrote, so it is named by the recursive reference that it
 * replaces: `Expr<Ann>`. The type's own parameters keep their names in a base functor.
 */
export function overNames(origin: Origin | undefined, ...over: ReadonlyArray<TParam | Type>): string {
  const names = over.map(item => {
    const type = item instanceof TParam ? undefined : withoutParens(item)
    const object = type?.kind === 'Indexed' ? withoutParens(type.object) : type
    const param = item instanceof TParam ? item : object?.kind === 'Param' ? object.param : undefined
    if (origin == null || (param != null && param !== origin.param)) {
      return item instanceof TParam ? item.name : typeText(item)
    }
    const key = type?.kind === 'Indexed' ? withoutParens(type.index) : undefined
    return origin.recursion(key?.kind === 'Literal' ? key.value : undefined)
  })
  return [...new Set(names)].join(' or ')
}

/**
 * Returns the name of the declaration that an `@allow-unlawful` directive has to be above to accept the position at
 * `node`, for an error message. It is the declaration that the position is written in.
 *
 * For a property that an interface inherits, it is the declaration that declares the property. The directive there
 * accepts the property wherever it is inherited. A directive above the inheriting interface works as well, because it
 * also accepts what the interface inherits.
 */
function directivePlace(node: Node, { origin, declared }: Context): string {
  const owner = ownerOf(node)
  if (origin != null) {
    return owner == null || owner === origin.owner
      ? origin.directive
      : `${owner.getName()}, which declares it, or above ${origin.directive}`
  }
  if (owner == null) return 'the type'
  return owner === declared.decl
    ? owner.getName()
    : `${owner.getName()}, which declares the property, or above a type that inherits it`
}

/**
 * Returns the group of the record parameter that is among `mentioned`, the type parameters that a type mentions.
 * Returns `undefined` when no record parameter is among them.
 */
function recordParamIn(mentioned: ReadonlySet<TParam>, ctx: Context): Group | undefined {
  return ctx.groups.find(group => group.kind === 'recordParam' && mentionsAny(mentioned, group.over))
}

/**
 * Returns the error message for a record parameter that is used in a way that is not supported. There are two supported
 * ways: one of its properties, `P['Column']`, and the record parameter alone as a type argument of another type that
 * takes a record parameter. `how` describes the use that was found.
 */
function wholeRecord(group: Group, how: string): string {
  const name = group.over[0].name
  return `${name} is a record parameter, and ${how}. Write one of its properties (${name}[${JSON.stringify(group.names[0])}]), or pass ${name} on, alone, to another of your types that takes a record parameter with the same properties`
}

/** Returns the error for a type parameter that is derived over and has a constraint, but is not a record parameter. */
export function constrained(d: Declared, typeParam: TParam): DeriveError {
  return new DeriveError(
    `${d.name}: the type parameter ${typeParam.name} is constrained (${typeParam.node?.getText() ?? paramText(typeParam)}), so the type is not a functor over it: map would have to accept a function to any type. Only the other type parameters may have constraints. (A type parameter may be constrained to an object type of yours when the derivation is over that type parameter alone: it is then a record parameter, and the derivation is over its properties, written ${typeParam.name}["..."])`,
    typeParam.node ?? d.decl,
    d.origin
  )
}

/**
 * Returns the error for a type parameter that shares a position with other values, as in `A | null`, when
 * `allowUnlawful` is off. `text` is the position as written, `kinds` are the kinds of the other values, and `at` is the
 * type parameter.
 */
function unlawful(text: string, node: Node, kinds: Array<RuntimeKind>, at: TypeParam, ctx: Context): DeriveError {
  const name = overNames(ctx.origin, at.type)
  const value = isChild(at.type, ctx.origin) ? `the value that replaces ${name}` : name
  const what = [...new Set(kinds)].map(kind => kindNames[kind]).join(' or ')
  return new DeriveError(
    `"${text}" is not a lawful functor position: when ${value} is itself ${what}, or f returns ${what}, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function. Wrap ${name} in an object (for example Option), or accept this with a line "// @allow-unlawful" above ${directivePlace(node, ctx)} (--allow-unlawful does so for every type of a run)`,
    node,
    ctx.origin
  )
}

/**
 * Returns whether a type is one that {@link kindsOf} does not classify, but whose values are never `null` or
 * `undefined`: a function, `object`, a template literal type, an enum, or a member of an enum.
 */
function isValue(type: Type): boolean {
  if (type.kind === 'Fn' || (type.kind === 'Keyword' && type.text === 'object')) return true
  if (type.kind === 'Opaque') {
    const kind = type.node.getKind()
    return (
      kind === SyntaxKind.FunctionType || kind === SyntaxKind.ConstructorType || kind === SyntaxKind.TemplateLiteralType
    )
  }
  if (type.kind !== 'Ref' || type.args.length > 0) return false
  return Node.isEnumDeclaration(type.decl) || Node.isEnumMember(type.decl)
}

/** What a property holds in one member of a union without a tag. See {@link Analyzer.held}. */
type Held =
  /** A value that is never `null` or `undefined`. */
  | { kind: 'value' }
  /** A type parameter, which could be `null` or `undefined` for all that the analysis knows. */
  | { kind: 'typeParam'; typeParam: TypeParam }
  /** Nothing but `null`, `undefined`, or both: `kinds` says which. */
  | { kind: 'absent'; kinds: Array<'null' | 'undefined'> }

/**
 * Returns the error for a union whose members cannot be told apart. `node` is the union, or the one member that is the
 * problem.
 *
 * The message starts with the type and the property that the union is in: `In Result, field "value": ...`. For a base
 * functor, {@link DeriveError} adds that start itself.
 */
function indistinct(reason: string, node: Node, ctx: Context): DeriveError {
  if (ctx.origin != null) return new DeriveError(reason, node, ctx.origin)
  // Name the declaration that the union is written in. For an inherited property, that is the declaration that it is
  // inherited from.
  const decl = ownerOf(node)
  return new DeriveError(decl == null ? reason : `In ${decl.getName()}${fieldPath(node)}: ${reason}`, node)
}

/**
 * Looks for a property that is nearly the tag of a union, and returns why it is not, with the node to report. The
 * union is given by its `members` and the `tags` of each. Returns `undefined` when no property comes close.
 *
 * A property comes close when it has a literal type in at least one member, and every other member has it too. It
 * fails to be the tag for one of two reasons: some member gives it a type that is not made of literals, or two members
 * share a value of it. The property that `@discriminator` names is looked at first, then {@link preferredTags}.
 */
function nearTag(
  members: ReadonlyArray<Type>,
  tags: ReadonlyArray<Tags>,
  ctx: Context
): { reason: string; node: Node } | undefined {
  const found = tags.flatMap(memberTags => [...memberTags.keys()])
  const first = [ctx.discriminator, ...preferredTags].flatMap(prop =>
    prop != null && found.includes(prop) ? [prop] : []
  )
  for (const prop of new Set([...first, ...found])) {
    // The property as each member declares it, for the members where its type is not made of literals.
    const others = members.flatMap((member, i) =>
      tags[i].has(prop) ? [] : [membersOf(member)?.find(m => m.kind === 'Property' && m.name === prop)]
    )
    if (others.includes(undefined)) continue
    const other = others[0]
    if (other != null) {
      return {
        reason: `every member has the property "${prop}", but one writes it as "${written(other, ctx.origin)}", which is not a literal or a union of literals`,
        node: other.node
      }
    }
    const seen = new Set<string>()
    for (const [i, member] of members.entries()) {
      for (const value of tags[i].get(prop)?.keys() ?? []) {
        if (seen.has(value)) {
          return { reason: `the property "${prop}" is ${value} in more than one member`, node: member.node }
        }
        seen.add(value)
      }
    }
  }
  return undefined
}

/**
 * Returns the error for a union without a tag in which only a type parameter tells one member from the others, when
 * `allowUnlawful` is off. `prop` is the property that holds the type parameter in that member, `kinds` is what the
 * other members have there (`null`, `undefined`), and `at` is the type parameter.
 */
function ambiguous(prop: Property, kinds: Array<RuntimeKind>, at: TypeParam, ctx: Context): DeriveError {
  const name = overNames(ctx.origin, at.type)
  const value = isChild(at.type, ctx.origin) ? `the value that replaces ${name}` : name
  const what = kinds.map(kind => kindNames[kind]).join(' or ')
  return indistinct(
    `The property "${written(prop, ctx.origin)}" is the only thing that distinguishes this member of the union from the others, where the property is ${what}. That is not a lawful functor position: when ${value} is itself ${what}, or f returns ${what}, the value is mistaken for another member, so mapping twice differs from mapping once with the composed function. Give the members a tag (for example kind: "..."), or accept this with a line "// @allow-unlawful" above ${directivePlace(prop.node, ctx)} (--allow-unlawful does so for every type of a run)`,
    prop.node,
    ctx
  )
}

/**
 * Returns whether a type is a child of a base functor: the type that replaces a recursive reference. That is the new
 * type parameter of the base functor, or in a family, a property of it.
 */
function isChild(type: Type, origin: Origin | undefined): boolean {
  type = withoutParens(type)
  const param = type.kind === 'Indexed' ? withoutParens(type.object) : type
  return origin != null && param.kind === 'Param' && param.param === origin.param
}

/**
 * Returns the error for a union in a base functor that has a child as one of its members, next to another child or next
 * to an object type: `left: Expr | { type: 'Hole' }`.
 *
 * In the user's type, the members of such a union are types of the user's, which a tag may well tell apart. In a fold,
 * every child is replaced by a carrier, which can be any type, so nothing tells the members apart at runtime. The error
 * is reported at the property that the union is in, and its message shows each child wrapped in an object with a tag.
 */
function carriers(type: Type, children: Array<Type>, others: Array<Type>, ctx: Context): DeriveError {
  const names = children.map(child => overNames(ctx.origin, child))
  const family = children.some(child => withoutParens(child).kind === 'Indexed')
  const several = children.length > 1
  const objects = others.map(other => `"${written(other, ctx.origin)}"`)
  const next =
    objects.length === 0 ? '' : ` or the object type${objects.length > 1 ? 's' : ''} ${objects.join(' and ')}`
  const holds = several
    ? `one of several sorts, ${names.join(' or ')}${next === '' ? '' : `,${next}`}`
    : `${family ? `the sort ${names[0]}` : `${names[0]} itself`}${next}`
  const replaced = several
    ? 'each sort is replaced by its carrier, and the carriers can be any types (all of them could be numbers)'
    : `${names[0]} is replaced by ${family ? 'its' : 'the'} carrier, which can be any type (a number, or another object)`

  // The example in the message uses the tag name of the user's own types. It is looked for in the other members of the
  // union first, and then in the object type that the union is a property of. Without either, it is `type`.
  const at = [type.node, ...type.node.getAncestors()].find(Node.isPropertySignature) ?? type.node
  const parent = at.getParent()
  const around = Node.isTypeLiteral(parent)
    ? lower(parent)
    : Node.isInterfaceDeclaration(parent)
      ? declaredOf(parent).raw
      : undefined
  const tags = [
    ...others.map(other => tagsOf(other, new Set())),
    around?.kind === 'Object' ? tagsOfMembers(around.members) : undefined
  ].flatMap(found => (found == null || found.size === 0 ? [] : [[...found.keys()]]))[0]
  const tag = preferredTags.find(prop => tags?.includes(prop)) ?? tags?.[0] ?? 'type'
  const wrapped = names.map(name => {
    const sort = /[\w$]+(?=<|$)/.exec(name)?.[0] ?? 'Child'
    return `{ ${tag}: '${sort}'; ${sort[0].toLowerCase()}${sort.slice(1)}: ${name} }`
  })
  const example = [...wrapped, ...others.map(other => written(other, ctx.origin))]
    .map(member => `    | ${member}`)
    .join('\n')
  return new DeriveError(
    `This position holds ${holds}. In a fold ${replaced}, so nothing at runtime tells ${several || objects.length > 1 ? 'them' : 'the two'} apart. Wrap ${several ? 'each sort' : names[0]} in an object with a tag of its own, for example:\n${example}`,
    at,
    ctx.origin
  )
}

/** A derivation that has a name: the declaration, and the indices of the type parameters that it is over. */
interface Named {
  declared: Declared
  indices: string
  /** Whether a `@derive` directive gives the name: the name of the type, or the name after `as`. */
  directive: boolean
}

/** Returns a node's file, line and column for an error message. The path is relative to the working directory. */
function placeOf(node: Node): string {
  const sourceFile = node.getSourceFile()
  const { line, column } = sourceFile.getLineAndColumnAtPos(node.getStart())
  return `${path.relative(process.cwd(), sourceFile.getFilePath())}:${line}:${column}`
}

/**
 * Returns the error for two derivations whose exported functions would have the same names. `name` is the name that
 * both derivations would have. The error is located at `second`, and its text has the location of `first`.
 */
function sameName(name: string, first: Named, second: Named): DeriveError {
  const describe = ({ declared, directive }: Named): string => {
    const { name: typeName, decl, origin } = declared
    if (origin != null) return `${typeName}, which is a part of ${origin.where(decl)}`
    return directive && typeName !== name ? `${typeName}, which a directive names ${name} with "as"` : typeName
  }
  // A directive can rename its type with "as". The base functor and its parts are always named after their types.
  const renamable = [first, second].filter(({ declared, directive }) => directive && declared.origin == null)
  const [pick] = [...renamable.filter(({ declared }) => declared.name !== name), ...renamable]
  const advice =
    pick == null
      ? 'Rename one of the two types'
      : `Give ${pick.declared.name} another name with "as" in its directive, for example:\n    // @derive Covariant as My${pick.declared.name}`
  return new DeriveError(
    `Two types would export functions with the same names, such as map${name}. The first is ${describe(first)}, at ${placeOf(first.declared.decl)}. The second is ${describe(second)}. An exported name never gets a number to make it differ. ${advice}`,
    second.declared.decl
  )
}

/**
 * Analyses declarations into {@link Shape}s. It does not inline other types: a reference to another generic type
 * becomes an `App`. The emitter later resolves an `App` to an instance or to a derived helper.
 *
 * The analysis of one type is a fold over its {@link Type} with the generated `histoType`. The algebra of the fold is
 * {@link Analyzer.analyse}. It is called once for every node, children first, and returns an {@link Analysed} for the
 * node: the plain type of the node, the type parameters that the node mentions, and the shape of the node as a
 * function of the context.
 *
 * The shape is a function of the context, and not a `Shape`, for two reasons:
 *
 * - The context is not the same for every node of a type. A property that is inherited from a declaration with an
 *   `@allow-unlawful` directive is analysed with `allowUnlawful` on, and the properties next to it are not. A node
 *   gets its context from its parent, and the fold reaches the node before the parent.
 * - The function delays the analysis until the parent asks for the shape. So the errors are found from the top down:
 *   a union reports that its members cannot be told apart before a member reports an error of its own. A type that
 *   mentions no type parameter of the derivation is a `Const`, and nothing below it is asked for a shape, so
 *   unsupported syntax in it is no error.
 *
 * The fold is `histoType`, and not `cataType` or `paraType`, because two cases look further down than their direct
 * children. `cataType` gives the algebra only the results of the direct children. `paraType` adds the plain types of
 * the children, but the nodes below those have no results. `histoType` gives every node below with its result (see
 * {@link AnalysedNode}).
 *
 * The first case is a union with a union among its members. The outer union has two children, and three members to
 * tell apart. It asks each of the three for a shape, and two of them are below the parentheses:
 *
 *     type Tree<A> =
 *       | { kind: 'leaf'; value: A }
 *       | ({ kind: 'node'; left: Tree<A>; right: Tree<A> } | { kind: 'empty' })
 *
 * The second case is a union of object types without a tag. Its members are told apart by the types of their
 * properties, which are children of the members (see {@link Analyzer.untagged}). When such a type is a reference, as
 * `Id<A>` is here, the union asks that property for its shape to find out whether it stands for a type parameter:
 *
 *     type Result<A> =
 *       | { data: Id<A>; error?: never }
 *       | { error: string; data?: never }
 *
 * The analysis leaves the tree that is folded in two places, and both are marked in the code. A reference to another
 * of the user's types gets the derivation of that type from the memo table (`local` in {@link Analyzer.reference}).
 * The properties of a union member behind an alias or an interface are in another declaration, whose type is folded
 * with the same algebra ({@link Analyzer.analysedNodeOf}).
 */
export class Analyzer {
  /**
   * The derivations made so far, by declaration and then by the indices of the type parameters in each of their groups.
   */
  private readonly cache = new Map<Declared, Map<string, Derivation>>()
  /** Every derivation name that is in use, with the derivation that has it. No two derivations get the same name. */
  private readonly names = new Map<string, Named>()
  /**
   * The derivations whose name got a number because another derivation had the name already. The key is the name with
   * the number (`List_2`), and `first` is the derivation that has the name without it (`List`).
   */
  private readonly numbered = new Map<string, { base: string; first: Named; second: Named }>()
  /** The name of each derivation, by declaration and then by the indices of the type parameters it is over. */
  private readonly named = new Map<Declared, Map<string, string>>()
  /** Whether every type is treated as if it had an `@allow-unlawful` directive. */
  private readonly allowUnlawful: boolean

  constructor(allowUnlawful = false) {
    this.allowUnlawful = allowUnlawful
  }

  /**
   * Names the derivation of a type over the type parameters at `indices`, before anything asks for it. A directive
   * gives the name, and the exported functions are named after it (`mapList`). Throws when another derivation has the
   * name already, because an exported name never gets a number.
   */
  name(declared: Declared, indices: ReadonlyArray<number>, name: string): void {
    const second: Named = { declared, indices: indices.join(), directive: true }
    const first = this.names.get(name)
    if (first != null) {
      if (first.declared === declared && first.indices === second.indices) return
      throw sameName(name, first, second)
    }
    this.names.set(name, second)
    this.named.set(declared, (this.named.get(declared) ?? new Map()).set(second.indices, name))
  }

  /**
   * Returns the name of the derivation of a type over the type parameters at `indices`. The name is settled the first
   * time it is asked for.
   *
   * A derivation over the last type parameter alone has the name of the type. Any other has the name of the type,
   * `Over` and the names of the type parameters: `EitherOverL`, `BothOverAB`. A name that is taken already gets a
   * number after it: `List_2`. The number is for a function that the generated file keeps to itself. A function that
   * the file exports must not have one (see {@link Analyzer.checkExported}).
   */
  nameOf(declared: Declared, indices: ReadonlyArray<number>): string {
    const id = indices.join()
    const given = this.named.get(declared)?.get(id)
    if (given != null) return given
    const { params } = declared
    const last = indices.length === 1 && indices[0] === params.length - 1
    const base = last ? declared.name : `${declared.name}Over${indices.map(i => params[i]?.name).join('')}`
    let name = base
    for (let i = 2; this.names.has(name); i++) name = `${base}_${i}`
    const second: Named = { declared, indices: id, directive: false }
    const first = this.names.get(base)
    if (first != null) this.numbered.set(name, { base, first, second })
    this.names.set(name, second)
    this.named.set(declared, (this.named.get(declared) ?? new Map()).set(id, name))
    return name
  }

  /**
   * Throws when `name` is a derivation name that got a number (`EvenF_Odd_2`). Call it for the name of a derivation
   * whose functions are exported. A user imports an exported function by its name, so the name must follow from the
   * names of the types alone, and not from the order in which the functions are generated.
   */
  checkExported(name: string): void {
    const clash = this.numbered.get(name)
    if (clash != null) throw sameName(clash.base, clash.first, clash.second)
  }

  /** Returns the derivation of a type over the type parameters at `indices`, as one group. */
  derivation(declared: Declared, indices: ReadonlyArray<number>): Derivation {
    return this.grouped(declared, [indices])
  }

  /**
   * Returns the derivation of a type over groups of its type parameters. Each group is a list of indices of type
   * parameters. The function that is generated from the derivation takes one argument for each group.
   *
   * There is one derivation for a declaration and its groups: a second call with the same arguments returns the same
   * object.
   */
  grouped(declared: Declared, groups: ReadonlyArray<ReadonlyArray<number>>): Derivation {
    let byIndices = this.cache.get(declared)
    if (byIndices == null) {
      byIndices = new Map()
      this.cache.set(declared, byIndices)
    }
    const id = groups.map(indices => indices.join()).join(';')
    const cached = byIndices.get(id)
    if (cached != null) return cached

    const { decl, name: typeName, params: typeParams, origin } = declared
    if (origin == null && (decl.getSymbol()?.getDeclarations().length ?? 1) > 1) {
      throw new DeriveError(
        `${typeName} is declared more than once, and the declarations merge; write it as one declaration`,
        decl
      )
    }
    let start = 0
    const made = groups.map((indices): Group => {
      const over = indices.map(index => {
        const typeParam = typeParams[index]
        if (typeParam == null) throw new DeriveError(`${typeName} has no type parameter at index ${index}`, decl)
        return typeParam
      })
      const keys = over.length === 1 ? propertyKeys(over[0]) : null
      for (const typeParam of over) {
        if (typeParam.constraint != null && keys == null) throw constrained(declared, typeParam)
      }
      const names = keys ?? over.map(typeParam => typeParam.name)
      const kind = keys != null ? 'recordParam' : over.length > 1 ? 'several' : 'one'
      const group: Group = { kind, over, indices: [...indices], names, start }
      start += names.length
      return group
    })
    const over = made.flatMap(group => group.over)

    const derivation = new Derivation(declared, made, this.nameOf(declared, groups.flat()))
    // Register the derivation before analysing the body, so that a recursive reference finds it.
    byIndices.set(id, derivation)

    const ctx: Context = {
      declared,
      origin,
      groups: made,
      over,
      discriminator: declared.discriminator,
      discriminated: { some: false, not: undefined },
      allowUnlawful: this.allowUnlawful || declared.allowUnlawful
    }
    try {
      derivation.shape = histoType(declared.body, this.analyse).shape(ctx)
      const { some, not } = ctx.discriminated
      if (!some && not != null) {
        throw indistinct(`"${ctx.discriminator}" does not discriminate the members of this union`, not.node, ctx)
      }
    } catch (error) {
      // Remove a derivation that failed. A caller that goes on after the error would otherwise get it back without a
      // shape.
      byIndices.delete(id)
      throw error
    }
    return derivation
  }

  /**
   * Returns the index in {@link Derivation.names} of the type parameter that `type` is. For a record parameter, that is
   * one of its properties, written `P['Column']`. Returns `undefined` when `type` is not exactly one of the things that
   * the derivation is over.
   *
   * Throws when `type` indexes a record parameter with something that is not one of its properties.
   */
  private typeParamAt(type: Type, ctx: Context): number | undefined {
    type = withoutParens(type)
    for (const group of ctx.groups) {
      if (group.kind !== 'recordParam') {
        const index = type.kind === 'Param' ? group.over.indexOf(type.param) : -1
        if (index >= 0) return group.start + index
        continue
      }
      const object = type.kind === 'Indexed' ? withoutParens(type.object) : undefined
      if (type.kind !== 'Indexed' || object?.kind !== 'Param' || object.param !== group.over[0]) continue
      const key = withoutParens(type.index)
      const index = key.kind === 'Literal' && key.value != null ? group.names.indexOf(key.value) : -1
      if (index < 0) {
        const recordParam = group.over[0].name
        throw new DeriveError(
          `"${written(type, ctx.origin)}" is not a property of ${recordParam}. The properties of ${recordParam} are the properties of its constraint, each written with its name: ${group.names.map(name => `${recordParam}[${JSON.stringify(name)}]`).join(', ')}`,
          type.node,
          ctx.origin
        )
      }
      return group.start + index
    }
    return undefined
  }

  /**
   * The algebra that `histoType` folds a type with. It is called for one layer of the type, when the children of the
   * layer are analysed already, and returns the {@link Analysed} of the layer.
   *
   * It does no analysis itself. It builds the plain type, collects the type parameters that are mentioned, and
   * returns a `shape` function that analyses the layer when the parent calls it. For `A[]` in a derivation over `A`:
   *
   *     layer      { kind: 'Array', readonly: false, elem: <the AnalysedNode of A> }
   *     type       { kind: 'Array', readonly: false, elem: <the Type A> }
   *     mentioned  {A}
   *     shape(ctx) an App of Array, with elem.head.shape(ctx) as the shape of its argument
   *
   * `histoType` gives the algebra a copy of the layer and not the original node, so `type` is a new object that is
   * equal to the original node. Each of its children is the `type` of a child, so nothing is copied twice.
   */
  private readonly analyse = (layer: AnalysedLayer): Analysed => {
    const type: Type = mapTypeF<AnalysedNode, Type>(layer, typeOf)
    const mentioned = mentionedIn(layer)
    return {
      type,
      mentioned,
      shape: ctx => (mentionsAny(mentioned, ctx.over) ? this.shape(type, layer, ctx) : { kind: 'Const' })
    }
  }

  /**
   * Analyses a type that is not part of the type being folded, and returns its root as an {@link AnalysedNode}.
   * {@link Analyzer.propertiesOf} uses it for the type of another declaration, to read the properties of that type
   * with their shapes. This is one of the two places where the analysis leaves the tree (the other is `local` in
   * {@link Analyzer.reference}).
   *
   * The body is the definition of `histoType`, written with `cataType`. `histoType` returns only the `head` of the
   * root, and the properties of an object type are in the `tail`.
   */
  private analysedNodeOf(type: Type): AnalysedNode {
    return cataType<AnalysedNode>(type, tail => ({ head: this.analyse(tail), tail }))
  }

  /**
   * Returns the shape of a type that mentions a type parameter of the derivation. `type` is the plain type and `layer`
   * is the same node with its children analysed. Throws a `DeriveError` for a type that cannot be derived over.
   */
  private shape(type: Type, layer: AnalysedLayer, ctx: Context): Shape {
    if (layer.kind === 'Paren') return shapeOf(layer.type, ctx)
    const index = this.typeParamAt(type, ctx)
    if (index != null) return { kind: 'TypeParam', type, index }
    const names = (): string => overNames(ctx.origin, ...ctx.over)

    switch (layer.kind) {
      case 'Param': {
        // The type parameter is derived over, and `typeParamAt` did not find it. So it is a record parameter that is
        // used by itself, and not through one of its properties.
        const group = recordParamIn(mentionedIn(layer), ctx)
        if (group == null) throw new Error(`${layer.param.name} is derived over, and has no place among the groups`)
        throw new DeriveError(wholeRecord(group, 'it is used here as a type of its own'), type.node, ctx.origin)
      }
      case 'Ref':
        return this.reference(type, layer, ctx)
      case 'Object':
        return this.struct(type, layer, ctx)
      case 'Union':
        // The members of a union that is itself a member are below the direct children of this layer.
        return this.union(type, layer.types.flatMap(analysedUnionMembers), ctx)
      case 'Intersection':
        return this.intersection(type, layer, ctx)
      case 'Array':
        return this.builtin(type, layer.readonly ? 'ReadonlyArray' : 'Array', layer.elem, ctx)
      case 'Tuple': {
        const elems = layer.elems.map((elem): Elem => {
          if (elem.optional) {
            throw new DeriveError('Optional tuple elements are not supported', elem.node, ctx.origin)
          }
          return { type: typeOf(elem.type), rest: elem.rest, shape: shapeOf(elem.type, ctx) }
        })
        return { kind: 'Tuple', type, elems }
      }
      case 'Fn': {
        const named = layer.params.every(param => param.plain)
        for (const param of layer.params) {
          if (!mentionsAny(mentionedOf(param.type), ctx.over)) continue
          if (!named) {
            throw new DeriveError(
              `${names()} occurs in a parameter of a function whose parameters cannot be written out again; give each of them a plain name and a type, and leave out "this"`,
              param.node,
              ctx.origin
            )
          }
          if (param.optional) {
            throw new DeriveError(
              `${names()} occurs in an optional parameter; write it as "${param.name}: ${optionalText(typeOf(param.type), ctx.origin)} | undefined"`,
              param.node,
              ctx.origin
            )
          }
        }
        return {
          kind: 'Fn',
          type,
          params: named
            ? layer.params.map(param => ({ param: mapTypeF_FnParam(param, typeOf), shape: shapeOf(param.type, ctx) }))
            : null,
          ret: shapeOf(layer.ret, ctx)
        }
      }
    }

    if (Node.isFunctionTypeNode(type.node)) {
      throw new DeriveError('Generic function types are not supported', type.node, ctx.origin)
    }
    const group = recordParamIn(mentionedIn(layer), ctx)
    const recordParam = group?.over[0].name
    // No hint for a base functor: its record parameter is one that the generator made up, and the user has never seen
    // it.
    const hint =
      group == null || ctx.origin != null
        ? ''
        : `. ${recordParam} is a record parameter: only its properties (${recordParam}[${JSON.stringify(group.names[0])}]) are understood, and ${recordParam} itself as a type argument of another of your types`
    throw new DeriveError(
      `Unsupported type syntax (${type.node.getKindName()}): ${written(type, ctx.origin)}${hint}`,
      type.node,
      ctx.origin
    )
  }

  /**
   * Returns the `App` for a type of the standard library that is written with syntax of its own: `A[]` is `Array<A>`,
   * and `{ [key: string]: A }` is `Record<string, A>`.
   */
  private builtin(type: Type, typeName: string, arg: AnalysedNode, ctx: Context, paramIndex = 0, arity = 1): Shape {
    const target: Target = {
      typeName,
      paramIndex,
      paramName: undefined,
      isLastParam: paramIndex === arity - 1,
      external: true,
      package: undefined,
      declared: null,
      local: null
    }
    return {
      kind: 'App',
      type,
      args: [{ type: typeOf(arg), target, shape: shapeOf(arg, ctx) }],
      recordParams: [],
      together: null
    }
  }

  /**
   * Returns the `App` for a type that is referred to by name, such as `Option<A>` or `Both<A, B>`.
   *
   * `together` is set when the type is one of the user's, and either several of its type arguments mention type
   * parameters of the derivation, or one of them is a record parameter. It is the derivation of that type over all of
   * those parameters at once. The parameters of the type are put in groups that match the groups of this derivation.
   * Below, a "record" is a group whose argument is a record of functions: several type parameters that are derived over
   * at once, or the properties of a record parameter.
   *
   * - A parameter that receives a record parameter whole is a group by itself. In a derivation over the record
   *   parameter `P`, `Stmt<P>` gives the groups `[[0]]`.
   * - A parameter is a group by itself when its argument mentions only type parameters that each take a function. In a
   *   `bimap` over `A` and `B`, `Both<B, A[]>` gives `[[0], [1]]`.
   * - The parameters whose arguments mention type parameters of the same record form one group, for that record. In a
   *   derivation over `A, B` at once, `Both<A, B[]>` gives `[[0, 1]]`.
   * - In a derivation over a single type parameter, all the arguments that mention it form one group. `Pair<A, A>`
   *   gives `[[0, 1]]`.
   *
   * An argument that mentions type parameters of a record together with type parameters of another group fits none of
   * these. An example is `[A, X]` in `Both<[A, X], B>`, in a derivation over the record `A, B` and over `X`. `together`
   * is then `null`.
   */
  private reference(type: Type, layer: AnalysedLayer<'Ref'>, ctx: Context): Shape {
    const { decl, target } = layer
    const args = layer.args.map(typeOf)
    const mentioned = layer.args.map(mentionedOf)
    const fail = (reason: string): DeriveError => new DeriveError(reason, type.node, ctx.origin)
    const indices = mentioned.flatMap((params, i) => (mentionsAny(params, ctx.over) ? [i] : []))
    const recordParams = indices.flatMap(paramIndex => {
      const arg = withoutParens(args[paramIndex])
      const group = ctx.groups.find(
        candidate => candidate.kind === 'recordParam' && arg.kind === 'Param' && arg.param === candidate.over[0]
      )
      return group == null ? [] : [{ group, paramIndex }]
    })
    // A record parameter that is passed on whole must not be mentioned in another type argument as well:
    // `Stmt<P, P['Column']>`.
    const again = recordParams.find(({ group, paramIndex }) =>
      indices.some(i => i !== paramIndex && mentionsAny(mentioned[i], group.over))
    )
    const external = target?.external ?? (decl == null || isExternal(decl.getSourceFile()))
    const own = target != null && !external
    const alone = ctx.groups.length === 1 && ctx.groups[0].kind === 'one'
    if (indices.length === 0 || again != null || (indices.length > 1 && alone && !own)) {
      const group = again == null ? recordParamIn(mentionedIn(layer), ctx) : again.group
      if (group != null) {
        const how =
          again != null
            ? `"${written(type, ctx.origin)}" passes it on next to other type arguments that mention it`
            : 'it is used here as a type of its own'
        throw fail(wholeRecord(group, how))
      }
      throw fail(
        `${overNames(ctx.origin, ...ctx.over)} occurs in ${indices.length} type arguments of ${written(type, ctx.origin)}; only one is supported, except for a type of your own`
      )
    }

    const typeParams = target?.params ?? []
    const typeName = target?.name ?? layer.name.split('.').pop()!

    // `Partial`, `Pick`, `NonNullable` and the like compute their result. Where a type parameter ends up in it depends
    // on what they are applied to, so the syntax does not show it.
    const computed =
      Node.isTypeAliasDeclaration(decl) && external && computedKinds.has(decl.getTypeNodeOrThrow().getKind())
    if (computed && typeName !== 'Record') {
      throw fail(
        `Unsupported type: "${written(type, ctx.origin)}". ${typeName} computes a type from its arguments, so the positions of ${overNames(ctx.origin, ...ctx.over)} in it are not known from the syntax; write the type out`
      )
    }

    // The generated file can import a declaration only from the top level of its file.
    const nested = own && target.origin == null && !Node.isSourceFile(target.decl.getParent())
    if (recordParams.length > 0 && !own) {
      const { names, over } = recordParams[0].group
      const recordParam = over[0].name
      throw fail(
        `${recordParam} is a record parameter, and "${written(type, ctx.origin)}" hands it to ${typeName}, which is not one of your types that takes a record parameter with the same properties. Write one of its properties (${recordParam}[${JSON.stringify(names[0])}])`
      )
    }
    /**
     * Checks that record parameters match. A parameter of the type that is a record parameter has to receive a record
     * parameter with the same properties, and no other parameter may receive one. Returns the message of the error, or
     * `undefined` when they match.
     */
    const check = (d: Derivation): string | undefined => {
      for (const group of d.groups) {
        const handed = recordParams.find(recordParam => recordParam.paramIndex === group.indices[0])
        if (handed == null) {
          if (group.kind !== 'recordParam') continue
          return `The type parameter ${group.over[0].name} of ${typeName} is a record parameter, and "${written(args[group.indices[0]], ctx.origin)}" is not one: pass a type parameter that is constrained to the same object type`
        }
        const ours = handed.group
        if (group.kind === 'recordParam' && group.names.join() === ours.names.join()) continue
        return `"${written(type, ctx.origin)}" passes the record parameter ${ours.over[0].name} on to ${typeName}, whose type parameter ${group.over[0].name} is not constrained to an object type with the same properties (${ours.names.join(', ')})`
      }
      return undefined
    }
    /**
     * Returns a function that derives for the type over `groups`. That function throws when the type is not one of the
     * user's, and when it is declared inside a namespace.
     *
     * This is one of the two places where the analysis leaves the tree that is being folded (the other is
     * {@link Analyzer.analysedNodeOf}). The type that is referred to is another declaration, with a derivation of its
     * own. The function gets that derivation from the memo table of {@link Analyzer.grouped}, which analyses the
     * declaration the first time. It is a function, and not the derivation, so that a recursive type does not ask
     * for its own derivation while that derivation is being made.
     *
     * The emitter calls the function many times. The record parameters of a derivation are checked the first time
     * only, because the check compares every property name of each record parameter, and a family has one property
     * for each of its types. A derivation that fails the check is not remembered, so every call throws.
     */
    const local = (groups: ReadonlyArray<ReadonlyArray<number>>): (() => Derivation) => {
      let checked: Derivation | undefined
      return () => {
        if (!own) throw fail(`${typeName} is not declared in your sources`)
        if (nested) {
          throw fail(
            `${written(type, ctx.origin)} is declared inside a namespace, where the generated file cannot reach it. Move ${typeName} to the top level of its file, or supply an instance with @instance`
          )
        }
        const d = this.grouped(target, groups)
        if (d !== checked) {
          const wrong = check(d)
          if (wrong != null) throw fail(wrong)
          checked = d
        }
        return d
      }
    }

    const rest = indices.filter(i => !recordParams.some(recordParam => recordParam.paramIndex === i))
    const groups: Array<Array<number>> = recordParams.map(recordParam => [recordParam.paramIndex])
    const records = new Map<number, Array<number>>()
    let fits = own
    if (alone && rest.length > 1) groups.push(rest)
    else
      for (const i of rest) {
        const inGroups = ctx.groups.flatMap((group, k) => (mentionsAny(mentioned[i], group.over) ? [k] : []))
        if (inGroups.every(k => ctx.groups[k].kind === 'one')) groups.push([i])
        else if (inGroups.length > 1) fits = false
        else if (records.has(inGroups[0])) records.get(inGroups[0])!.push(i)
        else {
          const record = [i]
          records.set(inGroups[0], record)
          groups.push(record)
        }
      }
    groups.sort((a, b) => a[0] - b[0])
    if (recordParams.length > 0 && !fits) {
      throw fail(
        `"${written(type, ctx.origin)}" is given a record parameter whole, next to a type argument that mentions type parameters of the derivation which do not go together; write that type argument out as a type of its own`
      )
    }

    const targetOf = (paramIndex: number): Target => ({
      typeName,
      paramIndex,
      paramName: typeParams[paramIndex]?.name,
      isLastParam: paramIndex === (target == null ? args : typeParams).length - 1,
      external,
      package: decl == null ? undefined : packageOf(decl.getSourceFile()),
      declared: own && !nested ? target : null,
      local: !own ? null : local([[paramIndex]])
    })
    return {
      kind: 'App',
      type,
      args: rest.map(i => ({ type: args[i], target: targetOf(i), shape: shapeOf(layer.args[i], ctx) })),
      recordParams,
      together: fits && (recordParams.length > 0 || rest.length > 1) ? local(groups) : null
    }
  }

  /**
   * Returns the type parameter that a shape stands for, or `undefined` when it stands for none. A shape stands for a
   * type parameter when it is one, and also when it is one behind an alias such as `type Id<A> = A`: `Id<A>`.
   */
  private typeParamIn(shape: Shape, seen = new Set<Shape>()): TypeParam | undefined {
    if (shape.kind === 'TypeParam') return shape
    if (shape.kind !== 'App' || shape.args.length !== 1 || seen.has(shape)) return undefined
    const [{ target, shape: arg }] = shape.args
    if (target.local == null) return undefined
    seen.add(shape)
    const inner = this.typeParamIn(arg, seen)
    if (inner == null) return undefined
    // Only an alias that is declared as a type parameter, a reference or an indexed access can stand for a type
    // parameter. Return here for any other type, before its shape is asked for. Asking would analyse that type in the
    // middle of this one, and for types that refer to one another inside unions, each analysis would start the next.
    const { declared } = target
    const body = declared == null || declared.isInterface ? undefined : withoutParens(declared.raw).kind
    if (declared != null && body !== 'Param' && body !== 'Ref' && body !== 'Indexed') return undefined
    // `target.local()` leaves the type that is being folded: it returns the derivation of the alias, which is another
    // declaration (see `local` in `Analyzer.reference`).
    return this.typeParamIn(target.local().shape, seen) != null ? inner : undefined
  }

  /**
   * Returns the `Struct` of an object type. An object type that is nothing but an index signature is a `Record`
   * instead.
   */
  private struct(type: Type, layer: AnalysedLayer<'Object'>, ctx: Context): Shape {
    const fields: Array<Field> = []
    for (const member of layer.members) {
      if (!mentionsAny(mentionedInMember(member), ctx.over)) continue
      if (member.kind === 'IndexSignature' && layer.members.length === 1) {
        return this.builtin(type, 'Record', member.type, ctx, 1, 2)
      }
      if (member.kind !== 'Property') {
        throw new DeriveError(
          `Unsupported member (${member.node.getKindName()}); use a property with a plain name: ${written(plainMember(member), ctx.origin)}`,
          member.node,
          ctx.origin
        )
      }
      // An `@allow-unlawful` directive above the declaration that a property is inherited from also applies inside the
      // property.
      const allowUnlawful = ctx.allowUnlawful || member.allowed
      const shape = shapeOf(member.type, allowUnlawful === ctx.allowUnlawful ? ctx : { ...ctx, allowUnlawful })
      const lone = member.optional && !allowUnlawful ? this.typeParamIn(shape) : undefined
      if (lone != null) throw unlawful(written(plainMember(member), ctx.origin), member.node, ['undefined'], lone, ctx)
      fields.push({ name: member.name, optional: member.optional, type: typeOf(member.type), shape })
    }
    return { kind: 'Struct', type, fields }
  }

  /**
   * Returns one `Struct` for an intersection of object types, with the fields of all its members.
   *
   * A member that is a reference to another type, and mentions a type parameter, is not looked into: `Tied<A>` in
   * `intersection: Tied<A> & { extra: A }`. It becomes a field without a name, which the generated code rebuilds as a
   * whole. That field is always the first one, wherever the member is written, because the rebuilt object has to be
   * spread before the other fields are written:
   *
   *     intersection: {
   *       ...(self.intersection as Omit<typeof self.intersection, keyof Tied<A>>),
   *       ...mapTied<A, B>(self.intersection, f),
   *       extra: f(self.intersection.extra)
   *     }
   */
  private intersection(type: Type, layer: AnalysedLayer<'Intersection'>, ctx: Context): Shape {
    const fields: Array<Field> = []
    const names = new Map<string, boolean>()

    for (const node of layer.types) {
      const member = typeOf(node)
      const props = membersOf(member)
      if (props == null || props.some(prop => propertyName(prop) == null)) {
        throw new DeriveError(
          `Unsupported member of an intersection: "${written(member, ctx.origin)}"; only object types, interfaces and aliases of them, with plainly named properties, can be intersected`,
          member.node,
          ctx.origin
        )
      }

      // For an object type that is written out, each property is checked by itself, and `props` are its members in the
      // order written. For a reference to an object type, the whole reference is checked.
      const object = analysedWithoutParens(node).tail
      for (const [i, prop] of props.entries()) {
        const name = propertyName(prop)!
        const mentioned = mentionsAny(
          object.kind === 'Object' ? mentionedInMember(object.members[i]) : mentionedOf(node),
          ctx.over
        )
        if (names.has(name) && (mentioned || names.get(name))) {
          throw new DeriveError(
            `Property "${name}" is in more than one member of this intersection, and ${overNames(ctx.origin, ...ctx.over)} occurs in it; such an overlap is not supported`,
            member.node,
            ctx.origin
          )
        }
        names.set(name, mentioned)
      }

      const shape = shapeOf(node, ctx)
      if (shape.kind === 'Struct') fields.push(...shape.fields)
      else if (shape.kind !== 'Const') fields.unshift({ name: null, optional: false, type: member, shape })
    }

    if (fields.filter(field => field.name == null).length > 1) {
      throw new DeriveError(
        `More than one member of this intersection is a reference to a type that mentions ${overNames(ctx.origin, ...ctx.over)}; write all but one of them out as object types`,
        type.node,
        ctx.origin
      )
    }
    return { kind: 'Struct', type, fields }
  }

  /**
   * Returns the shape of a union. `type` is the union, and `members` are its members with nested unions flattened:
   * `A`, `B` and `null` for `A | (B | null)`. `null` and `undefined` are taken out first, as the one case of a
   * `Choice`. The other members are told apart by {@link Analyzer.discriminate}.
   */
  private union(type: Type, members: Array<AnalysedNode>, ctx: Context): Shape {
    const absent = members.map(member => nullish(typeOf(member)))
    const rest = members.filter((_, i) => absent[i] == null)
    const inner = rest.length === 1 ? shapeOf(rest[0], ctx) : this.discriminate(type, rest, ctx)
    if (rest.length === members.length) return inner
    const kinds = (['null', 'undefined'] as const).filter(kind => absent.includes(kind))
    const lone = ctx.allowUnlawful ? undefined : this.typeParamIn(inner)
    if (lone != null) throw unlawful(written(type, ctx.origin), type.node, kinds, lone, ctx)
    return { kind: 'Choice', type, cases: [{ kinds, shape: { kind: 'Const' } }], rest: inner }
  }

  /**
   * Returns the shape of a union, after finding a way to tell its members apart at runtime.
   *
   * When all the members are object types, a property tells them apart (see {@link Analyzer.taggedUnion}). Otherwise
   * they are told apart by what they are at runtime, as in `string | A[] | { value: A }`. Each member that is a
   * primitive or an array gets a test, and the object types are the `rest` that fails every test. With `allowUnlawful`,
   * the `rest` can be a type parameter instead, as in `A | string`.
   */
  private discriminate(type: Type, all: Array<AnalysedNode>, ctx: Context): Shape {
    const apart = 'Cannot tell the members of this union apart at runtime'
    const nodes = all.filter(node => this.typeParamAt(typeOf(node), ctx) == null)
    const members = nodes.map(typeOf)
    const lone = all.filter(node => !nodes.includes(node)).map(typeOf)
    const objectTypes = members.filter(member => kindsOf(member, new Set())?.[0] === 'object')
    if (
      lone.length > 0 &&
      lone.every(member => isChild(member, ctx.origin)) &&
      (lone.length > 1 || objectTypes.length > 0)
    ) {
      throw carriers(type, lone, objectTypes, ctx)
    }
    if (lone.length > 1) {
      throw indistinct(
        `${apart}: "${written(lone[0], ctx.origin)}" and "${written(lone[1], ctx.origin)}" can each be anything`,
        type.node,
        ctx
      )
    }
    const typeParam: TypeParam | undefined =
      lone.length === 0 ? undefined : { kind: 'TypeParam', type: lone[0], index: this.typeParamAt(lone[0], ctx)! }
    const kinds = members.map(member => {
      const result = kindsOf(member, new Set())
      if (result == null) {
        throw indistinct(
          `${apart}: "${written(member, ctx.origin)}" is not an object type, a primitive or an array`,
          member.node,
          ctx
        )
      }
      return result
    })
    const objects = nodes.filter((_, i) => kinds[i][0] === 'object')
    const array = members.find((_, i) => kinds[i].includes('array'))
    const fits = array == null ? undefined : objectTypes.find(member => arrayFits(member, new Set()))
    if (array != null && fits != null) {
      const [object, other] = [fits, array].map(member => `"${written(member, ctx.origin)}"`)
      throw indistinct(
        `${apart}: ${object} requires no property that an array lacks, so an array can be a value of it, and the test that recognises ${other} (isArray) would take such a value for the wrong member. Give ${object} a required property that arrays do not have (for example kind: "..."), or wrap the array in an object`,
        fits.node,
        ctx
      )
    }
    if (typeParam != null) {
      if (objects.length > 0) {
        const object = typeOf(objects[0])
        throw indistinct(
          `${apart}: ${overNames(ctx.origin, typeParam.type)} can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "${written(object, ctx.origin)}"`,
          object.node,
          ctx
        )
      }
    } else if (objects.length === nodes.length) return this.taggedUnion(type, nodes, ctx)

    const cases: Choice['cases'] = []
    const unchanged = new Set<RuntimeKind>()
    for (const [i, node] of nodes.entries()) {
      if (kinds[i][0] === 'object') continue
      const shape = shapeOf(node, ctx)
      if (shape.kind === 'Const') for (const kind of kinds[i]) unchanged.add(kind as RuntimeKind)
      else cases.push({ kinds: kinds[i] as Array<RuntimeKind>, shape })
    }
    const tested = cases.flatMap(c => c.kinds)
    const clash = tested.find((kind, i) => tested.indexOf(kind) !== i || unchanged.has(kind))
    if (clash != null) {
      throw indistinct(`${apart}: more than one of them can be ${kindNames[clash]}`, type.node, ctx)
    }

    if (typeParam != null && !ctx.allowUnlawful) {
      throw unlawful(written(type, ctx.origin), type.node, kinds.flat() as Array<RuntimeKind>, typeParam, ctx)
    }

    let rest: Shape = { kind: 'Const' }
    if (typeParam != null) rest = typeParam
    else if (objects.some(node => mentionsAny(mentionedOf(node), ctx.over))) {
      rest = objects.length === 1 ? shapeOf(objects[0], ctx) : this.taggedUnion(type, objects, ctx)
    }
    // The generated code rebuilds the `rest`. The members that mention no type parameter must not get there, so they
    // get a case of their own that returns them as they are.
    if (rest.kind !== 'Const' && unchanged.size > 0) cases.unshift({ kinds: [...unchanged], shape: { kind: 'Const' } })
    return { kind: 'Choice', type, cases, rest }
  }

  /**
   * Returns the `Union` of a union of object types. Its tag is a property that every member has with a literal type,
   * and with different values in every member. When several properties qualify, the one that `@discriminator` names is
   * chosen, then the first of {@link preferredTags}, then the first that was found. When none qualifies,
   * {@link Analyzer.untagged} is tried.
   */
  private taggedUnion(type: Type, members: Array<AnalysedNode>, ctx: Context): Shape {
    const apart = 'Cannot tell the members of this union apart at runtime'
    const tags = members.map(typeOf).map(member => {
      const result = tagsOf(member, new Set())
      if (result == null)
        throw indistinct(`${apart}: "${written(member, ctx.origin)}" is not an object type`, member.node, ctx)
      return result
    })

    const candidates = [...tags[0].keys()].filter(prop => {
      const seen = new Set<string>()
      return tags.every(memberTags => {
        const values = memberTags.get(prop)
        if (values == null || [...values.keys()].some(v => seen.has(v))) return false
        for (const v of values.keys()) seen.add(v)
        return true
      })
    })

    let tag = preferredTags.find(prop => candidates.includes(prop)) ?? candidates[0]
    if (ctx.discriminator != null) {
      // A type can have several unions. The `@discriminator` directive applies to the unions that have the property,
      // and at least one union has to have it.
      if (candidates.includes(ctx.discriminator)) {
        tag = ctx.discriminator
        ctx.discriminated.some = true
      } else ctx.discriminated.not ??= type
    }
    if (tag == null) {
      const untagged = this.untagged(type, members, ctx)
      if (untagged != null) return untagged
      const near = nearTag(members.map(typeOf), tags, ctx)
      if (near != null) throw indistinct(`${apart}: ${near.reason}`, near.node, ctx)
      throw indistinct(
        `${apart}: they share no literal-typed property with distinct values, and no property that has a value in one of them and is null, undefined or never in the others`,
        type.node,
        ctx
      )
    }

    const discriminator = tag
    const values = tags.map(memberTags => memberTags.get(discriminator)!)
    return {
      kind: 'Union',
      type,
      tag: discriminator,
      enums: [...new Set(values.flatMap(literals => [...literals.values()].flatMap(literal => literal.enum ?? [])))],
      cases: members.map((member, i) => ({
        values: [...values[i].values()].map(literal => literal.text),
        shape: shapeOf(member, ctx)
      }))
    }
  }

  /**
   * Classifies what a property holds in one member of a union without a tag:
   *
   * - a value that is never `null` or `undefined`
   * - a type parameter, which could be either for all that is known
   * - nothing but `null`, `undefined`, or both. A property that is declared `prop?: never` holds `undefined`.
   *
   * Returns `undefined` for a property that is none of these, such as `string | null`, and for a property that the
   * member does not declare.
   */
  private held(prop: AnalysedProperty | undefined, ctx: Context): Held | undefined {
    if (prop == null) return undefined
    const type = typeOf(analysedWithoutParens(prop.type))
    if (type.kind === 'Keyword' && type.text === 'never') {
      return prop.optional ? { kind: 'absent', kinds: ['undefined'] } : undefined
    }
    const members = analysedUnionMembers(prop.type)
    const kinds = members
      .map(typeOf)
      .map(member => (isValue(member) ? ['object' as const] : kindsOf(member, new Set())))
    if (kinds.includes(undefined)) {
      if (prop.optional) return undefined
      const typeParam = members.map(member => this.asTypeParam(member, ctx)).find(found => found != null)
      return typeParam == null ? undefined : { kind: 'typeParam', typeParam }
    }
    const all = kinds.flatMap(known => known ?? [])
    const absent = (['null', 'undefined'] as const).filter(
      kind => all.includes(kind) || (prop.optional && kind !== 'null')
    )
    if (absent.length === 0) return { kind: 'value' }
    return all.every(kind => kind === 'null' || kind === 'undefined') ? { kind: 'absent', kinds: absent } : undefined
  }

  /** Returns the type parameter that a node is, directly or behind an alias, or `undefined` when it is none. */
  private asTypeParam(node: AnalysedNode, ctx: Context): TypeParam | undefined {
    const type = typeOf(node)
    const index = this.typeParamAt(type, ctx)
    if (index != null) return { kind: 'TypeParam', type, index }
    const reference = withoutParens(type).kind === 'Ref' && mentionsAny(mentionedOf(node), ctx.over)
    return reference ? this.typeParamIn(shapeOf(node, ctx)) : undefined
  }

  /**
   * Returns the properties of an object type, with their types analysed. Aliases and intersections are followed. The
   * properties that an interface inherits come after its own, so the first property of a given name is the one that
   * applies. Returns `undefined` when some part of the type is not an object type.
   *
   * A property that is written in the type itself is below `node`, so the fold has analysed it already. A property
   * behind an alias or an interface is written in another declaration, and {@link Analyzer.analysedNodeOf} analyses
   * the type of that declaration here. In this example, `data` comes from the fold and `error` from the declaration
   * of `Failed`:
   *
   *     interface Failed { error: string; data?: never }
   *     type Result<A> = { data: A; error?: never } | Failed
   */
  private propertiesOf(node: AnalysedNode, visited: ReadonlySet<Declared>): Array<AnalysedProperty> | undefined {
    const layer = analysedWithoutParens(node).tail
    if (layer.kind === 'Object') return layer.members.filter(member => member.kind === 'Property')
    if (layer.kind === 'Intersection') {
      const parts = layer.types.map(member => this.propertiesOf(member, visited))
      return parts.includes(undefined) ? undefined : parts.flatMap(part => part ?? [])
    }
    if (layer.kind !== 'Ref' || layer.target == null || visited.has(layer.target)) return undefined
    const { target } = layer
    const next = new Set(visited).add(target)
    const out = this.propertiesOf(this.analysedNodeOf(target.raw), next)
    for (const base of target.bases) {
      const more = this.propertiesOf(this.analysedNodeOf(base), next)
      if (out == null || more == null) return undefined
      out.push(...more)
    }
    return out
  }

  /**
   * Returns the `Union` of object types that have no tag, or `undefined` when nothing tells them apart. Such members
   * are told apart by properties that have a value in one member, and are `null`, `undefined` or `never` in the others:
   *
   *     { data: A; error?: never } | { error: string; data?: never }
   *
   * The members are found one at a time. Each round looks at the members that are not found yet, in the order written,
   * and at the properties of each in the order written. It takes the first property that does one of these:
   *
   * - It has a value in its member, and is `null` or `undefined` in every other member.
   * - It is `null` in its member and never `null` in the others, or the same with `undefined`.
   *
   * A property that is a type parameter in its member is the last resort, taken only when no other property works. It
   * needs `allowUnlawful`, because the type parameter can be `undefined` as well.
   *
   * When one property finds every member, it is the `tag` of the result, and the generated code switches on it as on a
   * literal tag. The member in which the property has a value is the last case, and has no values.
   */
  private untagged(type: Type, members: Array<AnalysedNode>, ctx: Context): Shape | undefined {
    const props = members.map(member => this.propertiesOf(member, new Set()) ?? [])
    const known = new Map<AnalysedProperty, Held | undefined>()
    const held = (member: number, name: string): Held | undefined => {
      const prop = props[member].find(candidate => candidate.name === name)
      if (prop != null && !known.has(prop)) known.set(prop, this.held(prop, ctx))
      return prop == null ? undefined : known.get(prop)
    }

    interface Step {
      member: number
      prop: AnalysedProperty
      when: Presence
      typeParam: TypeParam | undefined
    }
    const steps: Array<Step> = []
    if (members.length < 2) return undefined
    let left = members.map((_, i) => i)
    while (left.length > 1) {
      const candidates = left.flatMap(member =>
        props[member].flatMap((prop): Array<Step> => {
          const { name } = prop
          const mine = held(member, name)
          if (mine == null) return []
          const others = left.filter(other => other !== member).map(other => held(other, name))
          if (mine.kind !== 'absent') {
            const absent = others.flatMap(other => (other?.kind === 'absent' ? [other.kinds] : []))
            if (absent.length < others.length) return []
            const kinds = (['null', 'undefined'] as const).filter(kind => absent.some(theirs => theirs.includes(kind)))
            const typeParam = mine.kind === 'typeParam' ? mine.typeParam : undefined
            return [{ member, prop, when: { prop: name, kinds, present: true }, typeParam }]
          }
          const [unit] = mine.kinds
          const never = others.every(
            other => other?.kind === 'value' || (other?.kind === 'absent' && !other.kinds.includes(unit))
          )
          if (mine.kinds.length > 1 || !never) return []
          return [{ member, prop, when: { prop: name, kinds: [unit], present: false }, typeParam: undefined }]
        })
      )
      const step = candidates.find(candidate => candidate.typeParam == null) ?? candidates[0]
      if (step == null) return undefined
      if (step.typeParam != null && !ctx.allowUnlawful) {
        throw ambiguous(plainMember(step.prop), step.when.kinds, step.typeParam, ctx)
      }
      steps.push(step)
      left = left.filter(member => member !== step.member)
    }

    // TypeScript does not narrow a union by a test of a property whose type is a type parameter: `A` could be
    // `undefined` itself. So the case with such a test, and every case after it, keeps the type of its member in
    // `cast`, and the generated code casts the value to that type. For `{ x1: A; b?: never } | { b: A; x1?: never }`:
    //
    //     self.v.x1 === undefined
    //       ? (x1 => ({ ...x1, b: f(x1.b) }))(self.v as { b: A; x1?: never })
    //       : (x2 => ({ ...x2, x1: f(x2.x1) }))(self.v as { x1: A; b?: never })
    const unsure = steps.findIndex(step => step.typeParam != null)
    const found = [...steps.map(step => step.member), left[0]].map((member, at) => {
      const c: Case = { values: [], shape: shapeOf(members[member], ctx) }
      if (at < steps.length) c.when = steps[at].when
      if (unsure >= 0 && at >= unsure) c.cast = typeOf(members[member])
      return { member, c }
    })

    const tag = steps[0].when.prop
    if (steps.some(step => step.when.prop !== tag)) {
      return { kind: 'Union', type, tag: null, enums: [], cases: found.map(({ c }) => c) }
    }
    for (const { member, c } of found) {
      const mine = held(member, tag)
      c.values = mine?.kind === 'absent' ? [...mine.kinds] : []
      delete c.when
    }
    found.sort((a, b) => Number(a.c.values.length === 0) - Number(b.c.values.length === 0) || a.member - b.member)
    return { kind: 'Union', type, tag, enums: [], cases: found.map(({ c }) => c) }
  }
}
