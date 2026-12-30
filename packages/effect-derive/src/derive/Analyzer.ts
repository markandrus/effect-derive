import { type EnumDeclaration, Node, SyntaxKind } from 'ts-morph'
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

/** The type alias or interface that a node is declared in. */
function ownerOf(node: Node): Decl | undefined {
  return [node, ...node.getAncestors()].find(n => Node.isTypeAliasDeclaration(n) || Node.isInterfaceDeclaration(n))
}

/**
 * A type or a member of an object type as text, for a message. In a base functor that is what the user wrote: the copy
 * has the new type parameter where the user's type refers to itself.
 */
function written(of: Type | Member, origin: Origin | undefined): string {
  if (origin != null) return of.node.getText().replace(/[;,]$/, '')
  return of.kind === 'Property' || of.kind === 'IndexSignature' || of.kind === 'Other' ? memberText(of) : typeText(of)
}

function propertyName(member: Member): string | undefined {
  return member.kind === 'IndexSignature' ? undefined : member.name
}

function nullish(type: Type): 'null' | 'undefined' | undefined {
  if (type.kind === 'Keyword' && type.text === 'undefined') return 'undefined'
  return type.kind === 'Literal' && type.text === 'null' ? 'null' : undefined
}

/** The members of a union, and of the unions among them; a type that is not a union is its own one member. */
function flattenUnion(type: Type): Array<Type> {
  type = bare(type)
  return type.kind === 'Union' ? type.types.flatMap(flattenUnion) : [type]
}

/**
 * The values a tag can take, keyed by their source text. Examples of keys: a string literal `"a"`, a number `1`, an
 * enum member `Color.Red`, `null`, `undefined`. An enum member maps to its enum, which the generated file has to
 * import to compare with it.
 */
type Literals = Map<string, EnumDeclaration | undefined>

/**
 * The literal values of a type that is nothing but literals: one, a union of them, a member of an enum or a whole
 * enum, looking through aliases. `undefined` for any other type.
 */
function literalsOf(type: Type, seen: ReadonlySet<Declared>): Literals | undefined {
  type = bare(type)
  if (type.kind === 'Keyword') return type.text === 'undefined' ? new Map([['undefined', undefined]]) : undefined
  // `null`, a number (`-1` too), a bigint and a boolean are compared as they are written.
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
 * Property names that are tried first, in this order, when a union has several properties that could be its tag.
 * They are the common conventions: `_tag` is Effect's, `type` and `kind` are usual in TypeScript (`kind` is the
 * compiler's own), `tag` and `case` come from other languages' sum types, and `__typename` is GraphQL's.
 */
const preferredTags = ['_tag', 'type', 'kind', 'tag', 'case', '__typename']

type Tags = Map<string, Literals>

/** The literal-typed properties of an object type, or of every member of a union, looking through type aliases. */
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

/** A tag is a literal whatever an interface is applied to, so the inherited ones are read as they are declared. */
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

function tagsOfMembers(members: ReadonlyArray<Member>): Tags {
  const out: Tags = new Map()
  for (const member of members) {
    if (member.kind !== 'Property') continue
    const literals = literalsOf(member.type, new Set())
    // An optional property is read as `undefined` when it is absent.
    if (member.optional) literals?.set('undefined', undefined)
    if (literals != null) out.set(member.name, literals)
  }
  return out
}

/** Types of the standard library whose values are objects that are not arrays. */
const objects = new Set(['Record', 'Map', 'ReadonlyMap', 'Set', 'ReadonlySet', 'Promise'])

const keywordKinds: Partial<Record<string, RuntimeKind>> = {
  undefined: 'undefined',
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  bigint: 'bigint',
  symbol: 'symbol'
}

/**
 * What the values of a type are at runtime, looking through type aliases: some {@link RuntimeKind}s, or `object` for
 * an object that is not an array. `undefined` when the syntax does not say, as for a type parameter.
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
      // An object has no test of its own: it is what is left, so it cannot share a member with anything else.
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

/** The members of an object type written out, or named by an interface or an alias; `undefined` for anything else. */
function membersOf(type: Type): ReadonlyArray<Member> | undefined {
  type = bare(type)
  if (type.kind === 'Object') return type.members
  if (type.kind !== 'Ref' || type.target == null) return undefined
  const { target } = type
  return target.isInterface && target.bases.length > 0 ? undefined : membersOf(target.raw)
}

/** What a declaration is analysed for: the type parameters and the keys of a {@link Derivation}, and its directives. */
interface Context {
  declared: Declared
  origin: Origin | undefined
  groups: Array<Group>
  /** The type parameters of every group. */
  over: Array<TParam>
  discriminator: string | undefined
  /** The unions that the discriminator tells the members of apart, and those that it does not. */
  discriminated: { some: boolean; not: Type | undefined }
  /** A type parameter may share a position with null, undefined, primitives and arrays. */
  allowUnlawful: boolean
}

function has(type: Type, ctx: Context): boolean {
  return mentions(type, ctx.over)
}

/**
 * The properties of the object type that a type parameter is constrained to, when that is an object type of the
 * user's: `P extends Phase`. The parameter is then a record parameter, and they are its properties.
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

const computedKinds = new Set([
  SyntaxKind.MappedType,
  SyntaxKind.ConditionalType,
  SyntaxKind.IndexedAccessType,
  SyntaxKind.TypeOperator,
  SyntaxKind.IntrinsicKeyword,
  // NonNullable<T> is T & {}.
  SyntaxKind.IntersectionType
])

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
 * What a derivation is over, as the user wrote it: a type parameter by its name and a property by its text,
 * or for the new type parameter of a base functor the recursive reference that it stands in for. A base functor
 * keeps the type's own parameters, which are named as they are.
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
 * What an `@allow-unlawful` directive goes above to accept the position at `node`: the declaration that the position
 * is written in. For a property that an interface inherits that is the one that declares it, and the property is
 * accepted wherever it is inherited; a directive above an interface also accepts what that interface inherits.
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

/** The group of the record parameter that a type mentions, when it mentions one. */
function recordParamIn(type: Type, ctx: Context): Group | undefined {
  return ctx.groups.find(group => group.kind === 'recordParam' && mentions(type, group.over))
}

/** A record parameter is somewhere that neither one of its properties nor a type that takes it whole is. */
function wholeRecord(group: Group, how: string): string {
  const name = group.over[0].name
  return `${name} is a record parameter, and ${how}. Write one of its properties (${name}[${JSON.stringify(group.names[0])}]), or pass ${name} on, alone, to another of your types that takes a record parameter with the same properties`
}

/** A type parameter that is derived over has a constraint, and is no record parameter. */
export function constrained(d: Declared, typeParam: TParam): DeriveError {
  return new DeriveError(
    `${d.name}: the type parameter ${typeParam.name} is constrained (${typeParam.node?.getText() ?? paramText(typeParam)}), so the type is not a functor over it: map would have to accept a function to any type. Only the other type parameters may have constraints. (A type parameter may be constrained to an object type of yours when the derivation is over that type parameter alone: it is then a record parameter, and the derivation is over its properties, written ${typeParam.name}["..."])`,
    typeParam.node ?? d.decl,
    d.origin
  )
}

/** The type parameter at `at` shares the position `text` with values of `kinds`, which only `allowUnlawful` accepts. */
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
 * Types that {@link kindsOf} has no test for, and whose values are never `null` or `undefined`: a function, `object`,
 * a template literal, an enum or a member of one.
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
 * The properties of an object type, looking through aliases and intersections, with those that an interface inherits
 * after its own, so that the first of a name is the one that counts. `undefined` when some part of it is not such a
 * type.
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

/** What a property is in one member of a union without a tag; see {@link Analyzer.held}. */
type Held =
  | { kind: 'value' }
  | { kind: 'typeParam'; typeParam: TypeParam }
  | { kind: 'absent'; kinds: Array<'null' | 'undefined'> }

/**
 * The members of the union at `node`, or the one member that is, cannot be told apart. The message names the type and
 * the field the union is in, as one about a base functor does (which {@link DeriveError} sees to itself).
 */
function indistinct(reason: string, node: Node, ctx: Context): DeriveError {
  if (ctx.origin != null) return new DeriveError(reason, node, ctx.origin)
  // The declaration that the union is written in: for an inherited property, the one it is inherited from.
  const decl = ownerOf(node)
  return new DeriveError(decl == null ? reason : `In ${decl.getName()}${fieldPath(node)}: ${reason}`, node)
}

/**
 * The property `prop` is all that tells its member of a union from the others, which have `kinds` there, and it
 * is a type parameter, which only the `allowUnlawful` option accepts.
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

/** Whether a type is what stands in a base functor for a recursive reference: its new type parameter, or a property of it. */
function isChild(type: Type, origin: Origin | undefined): boolean {
  type = bare(type)
  const param = type.kind === 'Indexed' ? bare(type.object) : type
  return origin != null && param.kind === 'Param' && param.param === origin.param
}

/**
 * A union in a base functor that has children in it, directly, next to each other or next to object types. As the
 * user wrote it, its members are types of theirs, which a tag may well tell apart; in a fold the children are
 * carriers, which nothing does. The error is at the property that the union is in, and shows the members wrapped.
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

  // The example has a tag under the name that the user's types have theirs: of the other members, or of the object
  // type that the union is a property of.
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
 * Turns declarations into {@link Shape}s. Nothing is inlined: a reference to another generic type becomes an
 * {@link App}, to be resolved to an instance or a derived helper when code is generated.
 */
export class Analyzer {
  /** The derivations made so far, by declaration and then by the type parameters they are over. */
  private readonly cache = new Map<Declared, Map<string, Derivation>>()
  /** Every derivation name in use, so that no two derivations get the same one. */
  private readonly names = new Set<string>()
  /** The name of each derivation, by declaration and then by the indices of the type parameters it is over. */
  private readonly named = new Map<Declared, Map<string, string>>()
  /** Whether every type is treated as if it had an `@allow-unlawful` directive. */
  private readonly allowUnlawful: boolean

  constructor(allowUnlawful = false) {
    this.allowUnlawful = allowUnlawful
  }

  /** Give the derivation of a type over some of its type parameters a name, before anything asks for it. */
  name(declared: Declared, indices: ReadonlyArray<number>, name: string): void {
    if (this.names.has(name)) return
    this.names.add(name)
    this.named.set(declared, (this.named.get(declared) ?? new Map()).set(indices.join(), name))
  }

  /** The name of the derivation of a type over some of its type parameters. It is settled when first asked for. */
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

  /** The derivation of a type over the type parameters at `indices`, as one group. */
  derivation(declared: Declared, indices: ReadonlyArray<number>): Derivation {
    return this.grouped(declared, [indices])
  }

  /**
   * The derivation of a type over groups of its type parameters, each given by where they are. The function that is
   * generated from it takes an argument for each group.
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
    // Register before analysing the body, so that recursive references find this entry.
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
      // One that failed is not kept: a caller that goes on after the error would be handed it without a shape.
      byIndices.delete(id)
      throw error
    }
    return derivation
  }

  /**
   * Which of the things that the derivation is over a type is, when it is one: a type parameter, or a property of
   * the record parameter, `P['Column']`.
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

  private shape(type: Type, ctx: Context): Shape {
    if (!has(type, ctx)) return { kind: 'Const' }
    if (type.kind === 'Paren') return this.shape(type.type, ctx)
    const index = this.typeParamAt(type, ctx)
    if (index != null) return { kind: 'TypeParam', type, index }
    const names = (): string => overNames(ctx.origin, ...ctx.over)

    switch (type.kind) {
      case 'Param': {
        // It is mentioned by the derivation and is not one of the type parameters it is over.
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
    // The record parameter of a base functor is one that the generator made up, so advice about it would mean
    // nothing to the user.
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

  /** An App through a type of the standard library that has syntax of its own: `A[]`, `{ [key: string]: A }`. */
  private builtin(type: Type, typeName: string, arg: Type, ctx: Context, paramIndex = 0, arity = 1): Shape {
    const target: Target = {
      typeName,
      paramIndex,
      paramName: undefined,
      isLastParam: paramIndex === arity - 1,
      external: true,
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
   * An App through a type that is referred to by name.
   *
   * When several type arguments mention type parameters of the derivation, and the type is one of the user's,
   * `together` is that type's derivation over all of those parameters at once. Its parameters are grouped to match
   * the groups of this derivation:
   *
   * - A parameter that is given a record parameter whole is a group by itself.
   * - A parameter whose argument mentions only type parameters that take a function is a group by itself.
   * - The parameters whose arguments mention the type parameters of one record form one group, for that record.
   * - In a derivation over one type parameter, all the arguments that mention it are one group: `Pair<A, A>`.
   *
   * An argument that mentions the type parameters of a record together with others fits none of these groups. In
   * that case `together` is null.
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
    // A record parameter that is handed on whole is in no other type argument.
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

    // Partial, Pick, NonNullable and the like: where a type parameter ends up depends on what they are applied to.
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
    /** What is wrong with a parameter of the type being a record parameter, or not being one, given what it is handed. */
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
    /** Derive for the type, when it is one of the user's. */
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

  /** The type parameter that a shape is, also when it is written through an alias such as `type Id<A> = A`. */
  private typeParamIn(shape: Shape, seen = new Set<Shape>()): TypeParam | undefined {
    if (shape.kind === 'TypeParam') return shape
    if (shape.kind !== 'App' || shape.args.length !== 1 || seen.has(shape)) return undefined
    const [{ target, shape: arg }] = shape.args
    if (target.local == null) return undefined
    seen.add(shape)
    const inner = this.typeParamIn(arg, seen)
    if (inner == null) return undefined
    // Only an alias of a reference can be its type parameter. The shape of any other type is not asked for here:
    // that would analyse a chain of types that refer to one another in unions one inside the other.
    const { declared } = target
    const body = declared == null || declared.isInterface ? undefined : bare(declared.raw).kind
    if (declared != null && body !== 'Param' && body !== 'Ref' && body !== 'Indexed') return undefined
    return this.typeParamIn(target.local().shape, seen) != null ? inner : undefined
  }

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
      // A directive above the declaration that a property is inherited from accepts what is in the property.
      const allowUnlawful = ctx.allowUnlawful || member.allowed
      const shape = this.shape(member.type, allowUnlawful === ctx.allowUnlawful ? ctx : { ...ctx, allowUnlawful })
      const lone = member.optional && !allowUnlawful ? this.typeParamIn(shape) : undefined
      if (lone != null) throw unlawful(written(member, ctx.origin), member.node, ['undefined'], lone, ctx)
      fields.push({ name: member.name, optional: member.optional, type: member.type, shape })
    }
    return { kind: 'Struct', type, fields }
  }

  /**
   * An intersection of object types is one Struct with the fields of them all. A member that is a reference to
   * another type that mentions a type parameter is not looked into: it becomes a field without a name, rebuilt as
   * a whole. It is the first field wherever it is written, because the rebuilt object has to be spread before the others.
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
   * Tell the members of a union apart: by a literal-typed property when they are all objects, and otherwise by what
   * they are at runtime, with the objects among them as what is left. With `allowUnlawful` a type
   * parameter itself may be what is left.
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
    // What is left is rebuilt, so the members that stay as they are must be kept out of it.
    if (rest.kind !== 'Const' && unchanged.size > 0) cases.unshift({ kinds: [...unchanged], shape: { kind: 'Const' } })
    return { kind: 'Choice', type, cases, rest }
  }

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
      // A type may have several unions. The directive is about those that have the property, and one at least has to.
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
   * What a property is in one member of a union without a tag: a value that is never `null` or `undefined`, a type
   * parameter (which may be either, for all that is known), or nothing but some of those two. `undefined` for a property that
   * is none of these, such as `string | null`, or that is not declared.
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

  private asTypeParam(type: Type, ctx: Context): TypeParam | undefined {
    const index = this.typeParamAt(type, ctx)
    if (index != null) return { kind: 'TypeParam', type, index }
    return bare(type).kind === 'Ref' && has(type, ctx) ? this.typeParamIn(this.shape(type, ctx)) : undefined
  }

  /**
   * Members without a tag, told apart by the properties that have a value in one of them and are `null`,
   * `undefined` or `never` in the others: `{ data: A; error?: never } | { error: string; data?: never }`. One member
   * is found at a time, among those not found yet: the first, in the order written, that has a property, the first
   * of its own in the order written, which either has a value in it and none in the others, or is `null` or
   * `undefined` in it and cannot be that in the others. A property that is a type parameter in its member is
   * the last resort, and needs `allowUnlawful`: it can be `undefined` too.
   *
   * When one property finds every member, it is the tag of a `switch`, as a literal one is, with the member that
   * has the value as the last case, without values.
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

    // TypeScript does not narrow by a property whose type is a type parameter, so from such a test on it is told.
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
