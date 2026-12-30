import { type EnumDeclaration, Node, type SourceFile, SyntaxKind } from 'ts-morph'
import { DeriveError, fieldPath } from './errors.ts'
import {
  bare,
  type Decl,
  type Declared,
  declaredOf,
  holding,
  isExternal,
  lower,
  memberText,
  mentions,
  type Origin,
  paramText,
  type Ref,
  TParam,
  typeText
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
import type { Member, Type } from './Type.ts'

type Property = Extract<Member, { kind: 'Property' }>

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

/** Returns the name of a member, or `undefined` for an index signature and for a member without a plain name. */
function propertyName(member: Member): string | undefined {
  return member.kind === 'IndexSignature' ? undefined : member.name
}

/** Returns which of `null` and `undefined` a type is, or `undefined` when it is neither. */
function nullish(type: Type): 'null' | 'undefined' | undefined {
  if (type.kind === 'Keyword' && type.text === 'undefined') return 'undefined'
  return type.kind === 'Literal' && type.text === 'null' ? 'null' : undefined
}

/**
 * Returns the members of a union, with the unions among them flattened: `A | (B | C)` gives `A`, `B` and `C`. A type
 * that is not a union is returned as its own single member.
 */
function flattenUnion(type: Type): Array<Type> {
  type = bare(type)
  return type.kind === 'Union' ? type.types.flatMap(flattenUnion) : [type]
}

/**
 * The values that a tag can have, keyed by their source text. Examples of keys are a string literal `"a"`, a number
 * `1`, an enum member `Color.Red`, `null` and `undefined`. An enum member maps to its enum, because the generated file
 * has to import the enum to compare with the member. Every other key maps to `undefined`.
 */
type Literals = Map<string, EnumDeclaration | undefined>

/**
 * Returns the literal values of a type that consists of literals only: a literal, a union of literals, a member of an
 * enum, or a whole enum. Type aliases are followed. Returns `undefined` for any other type.
 */
function literalsOf(type: Type, seen: ReadonlySet<Declared>): Literals | undefined {
  type = bare(type)
  if (type.kind === 'Keyword') return type.text === 'undefined' ? new Map([['undefined', undefined]]) : undefined
  // A string is keyed by its JSON form. `null`, a number (also `-1`), a bigint and a boolean are keyed by their source
  // text, which is also how the generated code compares with them.
  if (type.kind === 'Literal')
    return new Map([[type.value == null ? type.text : JSON.stringify(type.value), undefined]])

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
    if (Node.isEnumMember(decl)) {
      const parent = decl.getParent()
      return new Map([[`${parent.getName()}.${decl.getName()}`, parent]])
    }
    if (Node.isEnumDeclaration(decl)) {
      return new Map(decl.getMembers().map(member => [`${decl.getName()}.${member.getName()}`, decl]))
    }
    if (target != null && !target.isInterface && target.params.length === 0 && !seen.has(target)) {
      return literalsOf(target.raw, new Set(seen).add(target))
    }
  }
  return undefined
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
  type = bare(type)
  if (type.kind === 'Object') return tagsOfMembers(type.members)

  if (type.kind === 'Ref') return type.target == null ? undefined : tagsOfDeclared(type.target, seen)

  if (type.kind === 'Intersection') {
    const out: Tags = new Map()
    for (const member of type.types) for (const tag of tagsOf(member, seen) ?? []) out.set(...tag)
    return out
  }

  if (type.kind === 'Union') {
    let out: Tags | undefined
    for (const member of flattenUnion(type)) {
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
    if (member.optional) literals?.set('undefined', undefined)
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
  type = bare(type)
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
 * Returns the members of an object type, whether it is written out or named through an alias or an interface. Returns
 * `undefined` for any other type, and for an interface that extends another.
 */
function membersOf(type: Type): ReadonlyArray<Member> | undefined {
  type = bare(type)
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

/** Returns whether a type mentions a type parameter that the derivation is over. */
function has(type: Type, ctx: Context): boolean {
  return mentions(type, ctx.over)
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
  const type = bare(constraint)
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
    const type = item instanceof TParam ? undefined : bare(item)
    const object = type?.kind === 'Indexed' ? bare(type.object) : type
    const param = item instanceof TParam ? item : object?.kind === 'Param' ? object.param : undefined
    if (origin == null || (param != null && param !== origin.param)) {
      return item instanceof TParam ? item.name : typeText(item)
    }
    const key = type?.kind === 'Indexed' ? bare(type.index) : undefined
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

/** Returns the group of the record parameter that a type mentions, or `undefined` when it mentions none. */
function recordParamIn(type: Type, ctx: Context): Group | undefined {
  return ctx.groups.find(group => group.kind === 'recordParam' && mentions(type, group.over))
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

/**
 * Returns the properties of an object type. Aliases and intersections are followed. The properties that an interface
 * inherits come after its own, so the first property of a given name is the one that applies. Returns `undefined` when
 * some part of the type is not an object type.
 */
function propertiesOf(type: Type, seen: ReadonlySet<Declared>): Array<Property> | undefined {
  type = bare(type)
  if (type.kind === 'Object') return type.members.filter(member => member.kind === 'Property')
  if (type.kind === 'Intersection') {
    const parts = type.types.map(member => propertiesOf(member, seen))
    return parts.includes(undefined) ? undefined : parts.flatMap(part => part ?? [])
  }
  if (type.kind !== 'Ref' || type.target == null || seen.has(type.target)) return undefined
  const { target } = type
  const next = new Set(seen).add(target)
  const out = propertiesOf(target.raw, next)
  for (const base of target.bases) {
    const more = propertiesOf(base, next)
    if (out == null || more == null) return undefined
    out.push(...more)
  }
  return out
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
  type = bare(type)
  const param = type.kind === 'Indexed' ? bare(type.object) : type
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
  const family = children.some(child => bare(child).kind === 'Indexed')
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

/**
 * Analyses declarations into {@link Shape}s. It does not inline other types: a reference to another generic type
 * becomes an `App`. The emitter later resolves an `App` to an instance or to a derived helper.
 */
export class Analyzer {
  /**
   * The derivations made so far, by declaration and then by the indices of the type parameters in each of their groups.
   */
  private readonly cache = new Map<Declared, Map<string, Derivation>>()
  /** Every derivation name that is in use. No two derivations get the same name. */
  private readonly names = new Set<string>()
  /** The name of each derivation, by declaration and then by the indices of the type parameters it is over. */
  private readonly named = new Map<Declared, Map<string, string>>()
  /** Whether every type is treated as if it had an `@allow-unlawful` directive. */
  private readonly allowUnlawful: boolean

  constructor(allowUnlawful = false) {
    this.allowUnlawful = allowUnlawful
  }

  /**
   * Names the derivation of a type over the type parameters at `indices`, before anything asks for it. Does nothing
   * when the name is taken already.
   */
  name(declared: Declared, indices: ReadonlyArray<number>, name: string): void {
    if (this.names.has(name)) return
    this.names.add(name)
    this.named.set(declared, (this.named.get(declared) ?? new Map()).set(indices.join(), name))
  }

  /**
   * Returns the name of the derivation of a type over the type parameters at `indices`. The name is settled the first
   * time it is asked for.
   *
   * A derivation over the last type parameter alone has the name of the type. Any other has the name of the type,
   * `Over` and the names of the type parameters: `EitherOverL`, `BothOverAB`. A name that is taken already gets a
   * number after it: `List_2`.
   */
  nameOf(declared: Declared, indices: ReadonlyArray<number>): string {
    const given = this.named.get(declared)?.get(indices.join())
    if (given != null) return given
    const { params } = declared
    const last = indices.length === 1 && indices[0] === params.length - 1
    const base = last ? declared.name : `${declared.name}Over${indices.map(i => params[i]?.name).join('')}`
    let name = base
    for (let i = 2; this.names.has(name); i++) name = `${base}_${i}`
    this.name(declared, indices, name)
    return name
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
      derivation.shape = this.shape(declared.body, ctx)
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
    type = bare(type)
    for (const group of ctx.groups) {
      if (group.kind !== 'recordParam') {
        const index = type.kind === 'Param' ? group.over.indexOf(type.param) : -1
        if (index >= 0) return group.start + index
        continue
      }
      const object = type.kind === 'Indexed' ? bare(type.object) : undefined
      if (type.kind !== 'Indexed' || object?.kind !== 'Param' || object.param !== group.over[0]) continue
      const key = bare(type.index)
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

  /** Returns the shape of a type. Throws a `DeriveError` for a type that cannot be derived over. */
  private shape(type: Type, ctx: Context): Shape {
    if (!has(type, ctx)) return { kind: 'Const' }
    if (type.kind === 'Paren') return this.shape(type.type, ctx)
    const index = this.typeParamAt(type, ctx)
    if (index != null) return { kind: 'TypeParam', type, index }
    const names = (): string => overNames(ctx.origin, ...ctx.over)

    switch (type.kind) {
      case 'Param': {
        // The type parameter is derived over, and `typeParamAt` did not find it. So it is a record parameter that is
        // used by itself, and not through one of its properties.
        const group = recordParamIn(type, ctx)
        if (group == null) throw new Error(`${type.param.name} is derived over, and has no place among the groups`)
        throw new DeriveError(wholeRecord(group, 'it is used here as a type of its own'), type.node, ctx.origin)
      }
      case 'Ref':
        return this.reference(type, ctx)
      case 'Object':
        return this.struct(type, ctx)
      case 'Union':
        return this.union(type, ctx)
      case 'Intersection':
        return this.intersection(type, ctx)
      case 'Array':
        return this.builtin(type, type.readonly ? 'ReadonlyArray' : 'Array', type.elem, ctx)
      case 'Tuple': {
        const elems = type.elems.map((elem): Elem => {
          if (elem.optional) {
            throw new DeriveError('Optional tuple elements are not supported', elem.node, ctx.origin)
          }
          return { type: elem.type, rest: elem.rest, shape: this.shape(elem.type, ctx) }
        })
        return { kind: 'Tuple', type, elems }
      }
      case 'Fn': {
        const named = type.params.every(param => param.plain)
        for (const param of type.params) {
          if (!has(param.type, ctx)) continue
          if (!named) {
            throw new DeriveError(
              `${names()} occurs in a parameter of a function whose parameters cannot be written out again; give each of them a plain name and a type, and leave out "this"`,
              param.node,
              ctx.origin
            )
          }
          if (param.optional) {
            throw new DeriveError(
              `${names()} occurs in an optional parameter; write it as "${param.name}: ${written(param.type, ctx.origin)} | undefined"`,
              param.node,
              ctx.origin
            )
          }
        }
        return {
          kind: 'Fn',
          type,
          params: named ? type.params.map(param => ({ param, shape: this.shape(param.type, ctx) })) : null,
          ret: this.shape(type.ret, ctx)
        }
      }
    }

    if (Node.isFunctionTypeNode(type.node)) {
      throw new DeriveError('Generic function types are not supported', type.node, ctx.origin)
    }
    const group = recordParamIn(type, ctx)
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
  private builtin(type: Type, typeName: string, arg: Type, ctx: Context, paramIndex = 0, arity = 1): Shape {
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
      args: [{ type: arg, target, shape: this.shape(arg, ctx) }],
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
  private reference(type: Ref, ctx: Context): Shape {
    const { args, decl, target } = type
    const fail = (reason: string): DeriveError => new DeriveError(reason, type.node, ctx.origin)
    const indices = args.flatMap((arg, i) => (has(arg, ctx) ? [i] : []))
    const recordParams = indices.flatMap(paramIndex => {
      const arg = bare(args[paramIndex])
      const group = ctx.groups.find(
        candidate => candidate.kind === 'recordParam' && arg.kind === 'Param' && arg.param === candidate.over[0]
      )
      return group == null ? [] : [{ group, paramIndex }]
    })
    // A record parameter that is passed on whole must not be mentioned in another type argument as well:
    // `Stmt<P, P['Column']>`.
    const again = recordParams.find(({ group, paramIndex }) =>
      indices.some(i => i !== paramIndex && mentions(args[i], group.over))
    )
    const external = target?.external ?? (decl == null || isExternal(decl.getSourceFile()))
    const own = target != null && !external
    const alone = ctx.groups.length === 1 && ctx.groups[0].kind === 'one'
    if (indices.length === 0 || again != null || (indices.length > 1 && alone && !own)) {
      const group = again == null ? recordParamIn(type, ctx) : again.group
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
    const typeName = target?.name ?? type.name.split('.').pop()!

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
     */
    const local = (groups: ReadonlyArray<ReadonlyArray<number>>) => (): Derivation => {
      if (!own) throw fail(`${typeName} is not declared in your sources`)
      if (nested) {
        throw fail(
          `${written(type, ctx.origin)} is declared inside a namespace, where the generated file cannot reach it. Move ${typeName} to the top level of its file, or supply an instance with @instance`
        )
      }
      const d = this.grouped(target, groups)
      const wrong = check(d)
      if (wrong != null) throw fail(wrong)
      return d
    }

    const rest = indices.filter(i => !recordParams.some(recordParam => recordParam.paramIndex === i))
    const groups: Array<Array<number>> = recordParams.map(recordParam => [recordParam.paramIndex])
    const records = new Map<number, Array<number>>()
    let fits = own
    if (alone && rest.length > 1) groups.push(rest)
    else
      for (const i of rest) {
        const mentioned = ctx.groups.flatMap((group, k) => (mentions(args[i], group.over) ? [k] : []))
        if (mentioned.every(k => ctx.groups[k].kind === 'one')) groups.push([i])
        else if (mentioned.length > 1) fits = false
        else if (records.has(mentioned[0])) records.get(mentioned[0])!.push(i)
        else {
          const record = [i]
          records.set(mentioned[0], record)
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
      args: rest.map(i => ({ type: args[i], target: targetOf(i), shape: this.shape(args[i], ctx) })),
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
    const body = declared == null || declared.isInterface ? undefined : bare(declared.raw).kind
    if (declared != null && body !== 'Param' && body !== 'Ref' && body !== 'Indexed') return undefined
    return this.typeParamIn(target.local().shape, seen) != null ? inner : undefined
  }

  /**
   * Returns the `Struct` of an object type. An object type that is nothing but an index signature is a `Record`
   * instead.
   */
  private struct(type: Extract<Type, { kind: 'Object' }>, ctx: Context): Shape {
    const fields: Array<Field> = []
    for (const member of type.members) {
      if (!has(holding(member), ctx)) continue
      if (member.kind === 'IndexSignature' && type.members.length === 1) {
        return this.builtin(type, 'Record', member.type, ctx, 1, 2)
      }
      if (member.kind !== 'Property') {
        throw new DeriveError(
          `Unsupported member (${member.node.getKindName()}); use a property with a plain name: ${written(member, ctx.origin)}`,
          member.node,
          ctx.origin
        )
      }
      // An `@allow-unlawful` directive above the declaration that a property is inherited from also applies inside the
      // property.
      const allowUnlawful = ctx.allowUnlawful || member.allowed
      const shape = this.shape(member.type, allowUnlawful === ctx.allowUnlawful ? ctx : { ...ctx, allowUnlawful })
      const lone = member.optional && !allowUnlawful ? this.typeParamIn(shape) : undefined
      if (lone != null) throw unlawful(written(member, ctx.origin), member.node, ['undefined'], lone, ctx)
      fields.push({ name: member.name, optional: member.optional, type: member.type, shape })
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
  private intersection(type: Extract<Type, { kind: 'Intersection' }>, ctx: Context): Shape {
    const fields: Array<Field> = []
    const names = new Map<string, boolean>()

    for (const member of type.types) {
      const props = membersOf(member)
      if (props == null || props.some(prop => propertyName(prop) == null)) {
        throw new DeriveError(
          `Unsupported member of an intersection: "${written(member, ctx.origin)}"; only object types, interfaces and aliases of them, with plainly named properties, can be intersected`,
          member.node,
          ctx.origin
        )
      }

      const literal = bare(member).kind === 'Object'
      for (const prop of props) {
        const name = propertyName(prop)!
        const mentioned = has(literal ? holding(prop) : member, ctx)
        if (names.has(name) && (mentioned || names.get(name))) {
          throw new DeriveError(
            `Property "${name}" is in more than one member of this intersection, and ${overNames(ctx.origin, ...ctx.over)} occurs in it; such an overlap is not supported`,
            member.node,
            ctx.origin
          )
        }
        names.set(name, mentioned)
      }

      const shape = this.shape(member, ctx)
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
   * Returns the shape of a union. `null` and `undefined` are taken out first, as the one case of a `Choice`. The other
   * members are told apart by {@link Analyzer.discriminate}.
   */
  private union(type: Type, ctx: Context): Shape {
    const members = flattenUnion(type)
    const rest = members.filter(member => nullish(member) == null)
    const inner = rest.length === 1 ? this.shape(rest[0], ctx) : this.discriminate(type, rest, ctx)
    if (rest.length === members.length) return inner
    const kinds = (['null', 'undefined'] as const).filter(kind => members.some(member => nullish(member) === kind))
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
  private discriminate(type: Type, all: Array<Type>, ctx: Context): Shape {
    const apart = 'Cannot tell the members of this union apart at runtime'
    const members = all.filter(member => this.typeParamAt(member, ctx) == null)
    const lone = all.filter(member => !members.includes(member))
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
    const objects = members.filter((_, i) => kinds[i][0] === 'object')
    if (typeParam != null) {
      if (objects.length > 0) {
        throw indistinct(
          `${apart}: ${overNames(ctx.origin, typeParam.type)} can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "${written(objects[0], ctx.origin)}"`,
          objects[0].node,
          ctx
        )
      }
    } else if (objects.length === members.length) return this.taggedUnion(type, members, ctx)

    const cases: Choice['cases'] = []
    const unchanged = new Set<RuntimeKind>()
    for (const [i, member] of members.entries()) {
      if (kinds[i][0] === 'object') continue
      const shape = this.shape(member, ctx)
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
    else if (objects.some(member => has(member, ctx))) {
      rest = objects.length === 1 ? this.shape(objects[0], ctx) : this.taggedUnion(type, objects, ctx)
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
  private taggedUnion(type: Type, members: Array<Type>, ctx: Context): Shape {
    const apart = 'Cannot tell the members of this union apart at runtime'
    const tags = members.map(member => {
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
      enums: [...new Set(values.flatMap(literals => [...literals.values()].flatMap(e => e ?? [])))],
      cases: members.map((member, i) => ({ values: [...values[i].keys()], shape: this.shape(member, ctx) }))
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
  private held(prop: Property | undefined, ctx: Context): Held | undefined {
    if (prop == null) return undefined
    const type = bare(prop.type)
    if (type.kind === 'Keyword' && type.text === 'never') {
      return prop.optional ? { kind: 'absent', kinds: ['undefined'] } : undefined
    }
    const members = flattenUnion(type)
    const kinds = members.map(member => (isValue(member) ? ['object' as const] : kindsOf(member, new Set())))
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

  /** Returns the type parameter that `type` is, directly or behind an alias, or `undefined` when it is none. */
  private asTypeParam(type: Type, ctx: Context): TypeParam | undefined {
    const index = this.typeParamAt(type, ctx)
    if (index != null) return { kind: 'TypeParam', type, index }
    return bare(type).kind === 'Ref' && has(type, ctx) ? this.typeParamIn(this.shape(type, ctx)) : undefined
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
  private untagged(type: Type, members: Array<Type>, ctx: Context): Shape | undefined {
    const props = members.map(member => propertiesOf(member, new Set()) ?? [])
    const known = new Map<Property, Held | undefined>()
    const held = (member: number, name: string): Held | undefined => {
      const prop = props[member].find(candidate => candidate.name === name)
      if (prop != null && !known.has(prop)) known.set(prop, this.held(prop, ctx))
      return prop == null ? undefined : known.get(prop)
    }

    interface Step {
      member: number
      prop: Property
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
        throw ambiguous(step.prop, step.when.kinds, step.typeParam, ctx)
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
      const c: Case = { values: [], shape: this.shape(members[member], ctx) }
      if (at < steps.length) c.when = steps[at].when
      if (unsure >= 0 && at >= unsure) c.cast = members[member]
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
