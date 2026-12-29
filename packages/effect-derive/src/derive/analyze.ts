import {
  type EntityName,
  type EnumDeclaration,
  type Identifier,
  type InterfaceDeclaration,
  type IntersectionTypeNode,
  Node,
  type PropertySignature,
  type SourceFile,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeElementTypes,
  type TypeNode,
  type TypeParameterDeclaration,
  type TypeReferenceNode
} from 'ts-morph'

import type {
  Case,
  Choice,
  Decl,
  Derivation,
  Elem,
  Field,
  Group,
  Presence,
  RuntimeKind,
  Shape,
  Target,
  TypeParam
} from './Shape.ts'

/**
 * A scratch source file that a base functor, or the base functors of a family, are analysed in, where the recursive
 * references of the user's types are a type parameter. An error raised there is reported in the user's terms.
 */
export interface Origin {
  /** What a node of the user's source is part of: `the base functor of Expr`, or `the family Syntax, in Stmt`. */
  where(at: Node): string
  /** What a type parameter of the scratch file stands in for, as the user wrote it: `Expr<Ann>`. */
  recursion(node: Node): string
  /** The node of the user's source that a node of the scratch file was made from. */
  original(node: Node): Node
  /** The type of the user's that the scratch file was made for. */
  owner: Decl
  /**
   * How an error message names the place of the owner's `@allow-unlawful` directive: `the type`, or the family by its
   * name.
   */
  directive: string
  /** What is said of one that is not in a covariant position: `such a type has no base functor`. */
  lacks: string
}

export const origins = new WeakMap<SourceFile, Origin>()

/**
 * The interface that a scratch source file holds the flattened members of: its own and those it inherits. An error
 * raised there is reported at the property it is about, as it is declared ({@link scratchMembers}), or at the interface.
 */
export const flattened = new WeakMap<SourceFile, InterfaceDeclaration>()

/**
 * For a scratch source file that holds a type alias with what it leaves out written into it ({@link leavesOut}): the
 * node of the user's source that a node of it was made from.
 */
export const expanded = new WeakMap<SourceFile, (node: Node) => Node>()

/**
 * The node of `source` that is where `node` is in `copy`, which has the same syntax tree but for some nodes that were
 * replaced; for one inside of those, the node that was replaced.
 */
export function counterpart(node: Node, copy: Node, source: Node): Node {
  const path: Array<number> = []
  for (let n = node; n !== copy; n = n.getParentOrThrow()) {
    path.unshift(n.getParentOrThrow().forEachChildAsArray().indexOf(n))
  }
  let cur = source
  for (const i of path) {
    const next = (Node.isInterfaceDeclaration(cur) ? cur.getMembers() : cur.forEachChildAsArray())[i]
    if (next == null) break
    cur = next
  }
  return cur
}

/**
 * What is known of a member of an object type in a scratch source file, by the file and by where the member starts:
 * the property of the user's that it was made from, when the scratch file is a flattened interface, and whether an
 * `@allow-unlawful` directive above the declaration of that property accepts what is in it.
 */
export interface ScratchMember {
  declared: Node | undefined
  allowed: boolean
}

export const scratchMembers = new WeakMap<SourceFile, Map<number, ScratchMember>>()

/** The entry of {@link scratchMembers} for the member that `node` is, or is inside. */
function memberOf(node: Node): ScratchMember | undefined {
  const known = scratchMembers.get(node.getSourceFile())
  if (known == null) return undefined
  for (const n of [node, ...node.getAncestors()]) {
    const found = known.get(n.getStart())
    if (found != null) return found
  }
  return undefined
}

/** The type alias or interface that a node is declared in. */
function ownerOf(node: Node): Decl | undefined {
  return [node, ...node.getAncestors()].find(n => Node.isTypeAliasDeclaration(n) || Node.isInterfaceDeclaration(n))
}

function original(node: Node): Node {
  const from = origins.get(node.getSourceFile())?.original(node) ?? node
  return expanded.get(from.getSourceFile())?.(from) ?? from
}

/** The text of a node as the user wrote it, for a message. */
function written(node: Node): string {
  return original(node).getText()
}

/** `, field "a.b"` for a node that is, or is inside, the field `b` of the field `a`; nothing outside of any field. */
function fieldPath(node: Node): string {
  const fields = [node, ...node.getAncestors()].filter(Node.isPropertySignature).reverse()
  return fields.length === 0 ? '' : `, field "${fields.map(field => propertyName(field) ?? field.getName()).join('.')}"`
}

/** A place in a source file: a node, or a position, for what is not a node, such as a comment. */
export type Place = Node | { sourceFile: SourceFile; pos: number }

export class DeriveError extends Error {
  /** The message without the location that `message` ends with. */
  readonly reason: string
  /** The absolute path of the source file the error is in, when it is about a place in one. */
  readonly file: string | undefined
  /** The line the error is at, counted from 1. */
  readonly line: number | undefined
  /** The column the error is at, counted from 1. */
  readonly column: number | undefined

  constructor(reason: string, at?: Place) {
    let file: string | undefined
    let position: { line: number; column: number } | undefined
    if (at != null) {
      const origin = Node.isNode(at) ? origins.get(at.getSourceFile()) : undefined
      if (Node.isNode(at) && origin != null) {
        at = original(at)
        reason = `In ${origin.where(flattened.get(at.getSourceFile()) ?? at)}${fieldPath(at)}: ${reason}`
      }
      // In a flattened interface, the property as it is declared, which may be in an interface that it inherits from.
      if (Node.isNode(at)) at = original(at)
      if (Node.isNode(at)) at = memberOf(at)?.declared ?? flattened.get(at.getSourceFile()) ?? at
      const sourceFile = Node.isNode(at) ? at.getSourceFile() : at.sourceFile
      file = sourceFile.getFilePath()
      position = sourceFile.getLineAndColumnAtPos(Node.isNode(at) ? at.getStart() : at.pos)
    }
    super(position == null ? reason : `${reason}\n    at ${file}:${position.line}:${position.column}`)
    this.name = 'DeriveError'
    this.reason = reason
    this.file = file
    this.line = position?.line
    this.column = position?.column
  }
}

/** What a run throws: every error found in the files given, which is also what its message lists. */
export class DeriveErrors extends Error {
  readonly errors: ReadonlyArray<DeriveError>

  constructor(errors: ReadonlyArray<DeriveError>) {
    super(errors.map(error => error.message).join('\n'))
    this.name = 'DeriveErrors'
    this.errors = errors
  }
}

/** The type has a legal shape, but the requested class cannot be derived for it. */
export class Unsupported extends DeriveError {}

export function isExternal(sourceFile: SourceFile): boolean {
  return sourceFile.isInNodeModules() || sourceFile.isFromExternalLibrary() || sourceFile.isDeclarationFile()
}

export function leftmost(name: Node): Identifier | undefined {
  let cur = name
  while (Node.isQualifiedName(cur)) cur = cur.getLeft()
  return Node.isIdentifier(cur) ? cur : undefined
}

/** Resolve a type name to its declaration, following imports. */
export function resolveDeclaration(name: EntityName): Node | undefined {
  return declarationOf(Node.isQualifiedName(name) ? name.getRight() : name)
}

/** The declaration that a name stands for: of a type where there is one, following imports. */
export function declarationOf(name: Node): Node | undefined {
  const id = Node.isPropertyAccessExpression(name) ? name.getNameNode() : name
  let symbol = id.getSymbol()
  if (symbol?.isAlias()) symbol = symbol.getAliasedSymbol() ?? symbol
  const decls = symbol?.getDeclarations() ?? []
  return (
    decls.find(
      d => Node.isTypeAliasDeclaration(d) || Node.isInterfaceDeclaration(d) || Node.isTypeParameterDeclaration(d)
    ) ?? decls[0]
  )
}

export function isReferenceTo(node: Node, param: TypeParameterDeclaration): boolean {
  if (!Node.isTypeReference(node)) return false
  const name = node.getTypeName()
  return Node.isIdentifier(name) && name.getText() === param.getName() && resolveDeclaration(name) === param
}

export function mentions(node: Node, param: TypeParameterDeclaration): boolean {
  return (
    isReferenceTo(node, param) || node.getDescendantsOfKind(SyntaxKind.TypeReference).some(n => isReferenceTo(n, param))
  )
}

/** Whether a type mentions a type parameter, `this`, or a type of the user's, which a base functor may replace. */
function isOpen(node: Node): boolean {
  return [node, ...node.getDescendants()].some(n => {
    if (Node.isThisTypeNode(n)) return true
    const decl = Node.isTypeReference(n) ? resolveDeclaration(n.getTypeName()) : undefined
    if (Node.isTypeParameterDeclaration(decl)) return true
    return (Node.isTypeAliasDeclaration(decl) || Node.isInterfaceDeclaration(decl)) && !isExternal(decl.getSourceFile())
  })
}

/**
 * Whether a type reference leaves out type arguments that hold something of those it has: `Pair<A>`, for a
 * `Pair<X, Y = X>` of the user's. It says less than it means, so it is analysed as `Pair<A, A>`.
 */
export function leavesOut(node: Node): node is TypeReferenceNode {
  if (!Node.isTypeReference(node)) return false
  const args = node.getTypeArguments()
  if (args.length === 0) return false
  const decl = resolveDeclaration(node.getTypeName())
  if (!Node.isTypeAliasDeclaration(decl) && !Node.isInterfaceDeclaration(decl)) return false
  const typeParams = decl.getTypeParameters()
  if (args.length >= typeParams.length || isExternal(decl.getSourceFile())) return false
  const open = args.map(isOpen)
  for (const typeParam of typeParams.slice(args.length)) {
    const fallback = typeParam.getDefault()
    open.push(fallback != null && typeParams.some((other, i) => open[i] && mentions(fallback, other)))
  }
  return open.slice(args.length).includes(true)
}

/** The comments directly above a declaration, last first. A blank line ends the block. */
export function commentsAbove(decl: Decl): Array<{ pos: number; text: string }> {
  const out: Array<{ pos: number; text: string }> = []
  const text = decl.getSourceFile().getFullText()
  let next = decl.getStart()
  for (const range of decl.getLeadingCommentRanges().toReversed()) {
    if (text.slice(range.getEnd(), next).split('\n').length > 2) break
    next = range.getPos()
    out.push({ pos: next, text: range.getText() })
  }
  return out
}

/**
 * What follows `// @tag` in each such line of the comments directly above a declaration, in order. JSDoc and other
 * block comments among them are skipped.
 */
export function readDirectives(decl: Decl, tag: string): Array<string> {
  const re = new RegExp(`^//\\s*@${tag}\\b(.*)$`)
  return commentsAbove(decl)
    .flatMap(comment => re.exec(comment.text)?.[1].trim() ?? [])
    .reverse()
}

function propertyName(member: TypeElementTypes): string | undefined {
  if (!Node.isPropertySignature(member) && !Node.isMethodSignature(member)) return undefined
  const name = member.getNameNode()
  if (Node.isIdentifier(name) || Node.isNumericLiteral(name)) return name.getText()
  if (Node.isStringLiteral(name)) return name.getLiteralValue()
  return undefined
}

function isNullish(node: TypeNode): boolean {
  if (node.getKind() === SyntaxKind.UndefinedKeyword) return true
  return Node.isLiteralTypeNode(node) && Node.isNullLiteral(node.getLiteral())
}

function unparenthesize(node: TypeNode): TypeNode {
  while (Node.isParenthesizedTypeNode(node)) node = node.getTypeNode()
  return node
}

function flattenUnion(node: TypeNode): Array<TypeNode> {
  node = unparenthesize(node)
  return Node.isUnionTypeNode(node) ? node.getTypeNodes().flatMap(flattenUnion) : [node]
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
function literalsOf(node: TypeNode, seen: Set<Node>): Literals | undefined {
  node = unparenthesize(node)

  if (node.getKind() === SyntaxKind.UndefinedKeyword) return new Map([['undefined', undefined]])
  if (Node.isLiteralTypeNode(node)) {
    const literal = node.getLiteral()
    // `null`, a number (`-1` too), a bigint and a boolean are compared as they are written.
    return new Map([
      [Node.isStringLiteral(literal) ? JSON.stringify(literal.getLiteralValue()) : literal.getText(), undefined]
    ])
  }

  if (Node.isUnionTypeNode(node)) {
    const out: Literals = new Map()
    for (const member of node.getTypeNodes()) {
      const more = literalsOf(member, seen)
      if (more == null) return undefined
      for (const literal of more) out.set(...literal)
    }
    return out
  }

  if (Node.isTypeReference(node) && node.getTypeArguments().length === 0) {
    const decl = resolveDeclaration(node.getTypeName())
    if (decl == null || seen.has(decl) || isExternal(decl.getSourceFile())) return undefined
    if (Node.isEnumMember(decl)) {
      const parent = decl.getParent()
      return new Map([[`${parent.getName()}.${decl.getName()}`, parent]])
    }
    if (Node.isEnumDeclaration(decl)) {
      return new Map(decl.getMembers().map(member => [`${decl.getName()}.${member.getName()}`, decl]))
    }
    if (Node.isTypeAliasDeclaration(decl) && decl.getTypeParameters().length === 0) {
      return literalsOf(decl.getTypeNodeOrThrow(), new Set(seen).add(decl))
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
function tagsOf(node: TypeNode, seen: Set<Node>): Tags | undefined {
  node = unparenthesize(node)

  if (Node.isTypeLiteral(node)) return tagsOfMembers(node.getMembers())

  if (Node.isTypeReference(node)) {
    const decl = resolveDeclaration(node.getTypeName())
    if (decl == null || seen.has(decl)) return undefined
    if (Node.isInterfaceDeclaration(decl)) return tagsOfInterface(decl, new Set(seen).add(decl))
    if (Node.isTypeAliasDeclaration(decl)) return tagsOf(decl.getTypeNodeOrThrow(), new Set(seen).add(decl))
    return undefined
  }

  if (Node.isIntersectionTypeNode(node)) {
    const out: Tags = new Map()
    for (const member of node.getTypeNodes()) for (const tag of tagsOf(member, seen) ?? []) out.set(...tag)
    return out
  }

  if (Node.isUnionTypeNode(node)) {
    let out: Tags | undefined
    for (const member of flattenUnion(node)) {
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

/** A tag is a literal whatever the interface is applied to, so the inherited ones are read as they are declared. */
function tagsOfInterface(decl: InterfaceDeclaration, seen: Set<Node>): Tags {
  const out: Tags = new Map()
  for (const base of decl.getExtends()) {
    const name = base.getExpression()
    const inherited = Node.isIdentifier(name) || Node.isPropertyAccessExpression(name) ? declarationOf(name) : undefined
    if (inherited == null || seen.has(inherited)) continue
    const tags = Node.isInterfaceDeclaration(inherited)
      ? tagsOfInterface(inherited, new Set(seen).add(inherited))
      : Node.isTypeAliasDeclaration(inherited)
        ? tagsOf(inherited.getTypeNodeOrThrow(), new Set(seen).add(inherited))
        : undefined
    for (const tag of tags ?? []) out.set(...tag)
  }
  for (const tag of tagsOfMembers(decl.getMembers())) out.set(...tag)
  return out
}

function tagsOfMembers(members: Array<TypeElementTypes>): Tags {
  const out: Tags = new Map()
  for (const member of members) {
    if (!Node.isPropertySignature(member)) continue
    const name = propertyName(member)
    const typeNode = member.getTypeNode()
    const literals = typeNode == null ? undefined : literalsOf(typeNode, new Set())
    // An optional property is read as `undefined` when it is absent.
    if (member.hasQuestionToken()) literals?.set('undefined', undefined)
    if (name != null && literals != null) out.set(name, literals)
  }
  return out
}

/** Types of the standard library whose values are objects that are not arrays. */
const objects = new Set(['Record', 'Map', 'ReadonlyMap', 'Set', 'ReadonlySet', 'Promise'])

const keywordKinds: Partial<Record<SyntaxKind, RuntimeKind>> = {
  [SyntaxKind.UndefinedKeyword]: 'undefined',
  [SyntaxKind.StringKeyword]: 'string',
  [SyntaxKind.NumberKeyword]: 'number',
  [SyntaxKind.BooleanKeyword]: 'boolean',
  [SyntaxKind.BigIntKeyword]: 'bigint',
  [SyntaxKind.SymbolKeyword]: 'symbol'
}

/**
 * What the values of a type are at runtime, looking through type aliases: some {@link RuntimeKind}s, or `object` for
 * an object that is not an array. `undefined` when the syntax does not say, as for a type parameter.
 */
function kindsOf(node: TypeNode, seen: Set<Node>): Array<RuntimeKind | 'object'> | undefined {
  node = unparenthesize(node)
  const keyword = keywordKinds[node.getKind()]
  if (keyword != null) return [keyword]

  if (Node.isLiteralTypeNode(node)) {
    const literal = node.getLiteral()
    if (Node.isNullLiteral(literal)) return ['null']
    if (Node.isStringLiteral(literal)) return ['string']
    if (Node.isTrueLiteral(literal) || Node.isFalseLiteral(literal)) return ['boolean']
    return [literal.getText().endsWith('n') ? 'bigint' : 'number']
  }

  if (Node.isArrayTypeNode(node) || Node.isTupleTypeNode(node)) return ['array']
  if (Node.isTypeOperatorTypeNode(node) && node.getOperator() === SyntaxKind.ReadonlyKeyword) {
    return kindsOf(node.getTypeNode(), seen)
  }
  if (Node.isTypeLiteral(node)) return ['object']
  if (Node.isIntersectionTypeNode(node)) {
    return node.getTypeNodes().every(member => kindsOf(member, seen)?.join() === 'object') ? ['object'] : undefined
  }

  if (Node.isUnionTypeNode(node)) {
    const kinds = new Set<RuntimeKind | 'object'>()
    for (const member of node.getTypeNodes()) {
      const more = kindsOf(member, seen)
      if (more == null) return undefined
      for (const kind of more) kinds.add(kind)
    }
    // An object has no test of its own: it is what is left, so it cannot share a member with anything else.
    return kinds.has('object') && kinds.size > 1 ? undefined : [...kinds]
  }

  if (Node.isTypeReference(node)) {
    const name = node.getTypeName().getText()
    const decl = resolveDeclaration(node.getTypeName())
    if (decl == null || isExternal(decl.getSourceFile())) {
      if (name === 'Array' || name === 'ReadonlyArray') return ['array']
      if (objects.has(name)) return ['object']
    }
    if (decl == null || seen.has(decl)) return undefined
    if (Node.isInterfaceDeclaration(decl) || Node.isClassDeclaration(decl)) return ['object']
    if (Node.isTypeAliasDeclaration(decl)) return kindsOf(decl.getTypeNodeOrThrow(), new Set(seen).add(decl))
  }

  return undefined
}

/** The members of an object type written out, or named by an interface or an alias; `undefined` for anything else. */
function membersOf(node: TypeNode): Array<TypeElementTypes> | undefined {
  node = unparenthesize(node)
  if (Node.isTypeLiteral(node)) return node.getMembers()
  if (!Node.isTypeReference(node)) return undefined
  const decl = resolveDeclaration(node.getTypeName())
  if (Node.isInterfaceDeclaration(decl)) return decl.getExtends().length > 0 ? undefined : decl.getMembers()
  return Node.isTypeAliasDeclaration(decl) ? membersOf(decl.getTypeNodeOrThrow()) : undefined
}

/** What a declaration is analysed for: the type parameters and the keys of a {@link Derivation}, and its directives. */
interface Context {
  groups: Array<Group>
  /** The type parameters of every group. */
  over: Array<TypeParameterDeclaration>
  discriminator: string | undefined
  /** The unions that the discriminator tells the members of apart, and those that it does not. */
  discriminated: { some: boolean; not: TypeNode | undefined }
  /** A type parameter may share a position with null, undefined, primitives and arrays. */
  allowUnlawful: boolean
}

function has(node: Node, ctx: Context): boolean {
  return ctx.over.some(param => mentions(node, param))
}

/**
 * The properties of the object type that a type parameter is constrained to, when that is an object type of the
 * user's: `P extends Phase`. The parameter is then a record parameter, and they are its properties.
 */
function propertyKeys(param: TypeParameterDeclaration): Array<string> | null {
  const constraint = param.getConstraint()
  if (constraint == null || kindsOf(constraint, new Set())?.join() !== 'object') return null
  const node = unparenthesize(constraint)
  const decl = Node.isTypeReference(node) ? resolveDeclaration(node.getTypeName()) : undefined
  if (Node.isTypeReference(node) && (decl == null || isExternal(decl.getSourceFile()))) return null
  const keys = constraint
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
 * or for a base functor the recursive reference that its type parameter stands in for.
 */
export function overNames(...over: ReadonlyArray<Node>): string {
  const names = over.map(node => (Node.isTypeParameterDeclaration(node) ? node.getName() : node.getText()))
  return origins.get(over[0].getSourceFile())?.recursion(over[0]) ?? names.join(' or ')
}

/**
 * What an `@allow-unlawful` directive goes above to accept the position at `node`: the declaration that the position
 * is written in. For a property that an interface inherits that is the one that declares it, and the property is
 * accepted wherever it is inherited; a directive above an interface also accepts what that interface inherits.
 */
function directivePlace(node: Node): string {
  const origin = origins.get(node.getSourceFile())
  const at = original(node)
  const inheriting = flattened.get(at.getSourceFile())
  const owner = ownerOf(memberOf(at)?.declared ?? inheriting ?? at)
  if (origin != null) {
    return owner == null || owner === origin.owner
      ? origin.directive
      : `${owner.getName()}, which declares it, or above ${origin.directive}`
  }
  if (owner == null) return 'the type'
  return inheriting == null || owner === inheriting
    ? owner.getName()
    : `${owner.getName()}, which declares the property, or above a type that inherits it`
}

/** The group of the record parameter that the type at `node` mentions, when it mentions one. */
function recordParamIn(node: Node, ctx: Context): Group | undefined {
  return ctx.groups.find(group => group.kind === 'recordParam' && mentions(node, group.over[0]))
}

/** A type parameter that is derived over has a constraint, and is no record parameter. `at` is where the user declares it. */
export function constrained(typeName: string, typeParam: TypeParameterDeclaration, at: Node): DeriveError {
  return new DeriveError(
    `${typeName}: the type parameter ${typeParam.getName()} is constrained (${written(typeParam)}), so the type is not a functor over it: map would have to accept a function to any type. Only the other type parameters may have constraints. (A type parameter that is derived over on its own may be constrained to an object type of yours: it is then a record parameter, and the derivation is over its properties, written ${typeParam.getName()}["..."])`,
    at
  )
}

/** A type parameter shares a position with values of `kinds`, which only the `allowUnlawful` option accepts. */
function unlawful(node: Node, kinds: Array<RuntimeKind>, at: TypeParam): DeriveError {
  const name = overNames(at.node)
  const origin = origins.get(node.getSourceFile())
  const value = origin != null ? `what stands in for ${name}` : name
  const what = [...new Set(kinds)].map(kind => kindNames[kind]).join(' or ')
  return new DeriveError(
    `"${written(node).replace(/[;,]$/, '')}" is not a lawful functor position: when ${value} is itself ${what}, or f returns ${what}, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function. Wrap ${name} in an object (for example Option), or accept this with a line "// @allow-unlawful" above ${directivePlace(node)} (--allow-unlawful does so for every type of a run)`,
    node
  )
}

/**
 * Types that {@link kindsOf} has no test for, and whose values are never `null` or `undefined`: a function, `object`,
 * a template literal, an enum or a member of one.
 */
function isValue(node: TypeNode): boolean {
  if (Node.isFunctionTypeNode(node) || Node.isConstructorTypeNode(node) || Node.isTemplateLiteralTypeNode(node)) {
    return true
  }
  if (node.getKind() === SyntaxKind.ObjectKeyword) return true
  if (!Node.isTypeReference(node) || node.getTypeArguments().length > 0) return false
  const decl = resolveDeclaration(node.getTypeName())
  return Node.isEnumDeclaration(decl) || Node.isEnumMember(decl)
}

/**
 * The properties of an object type, looking through aliases and intersections, with those that an interface inherits
 * after its own, so that the first of a name is the one that counts. `undefined` when some part of it is not such a
 * type.
 */
function propertiesOf(node: TypeNode, seen: Set<Node>): Array<PropertySignature> | undefined {
  node = unparenthesize(node)
  if (Node.isTypeLiteral(node)) return node.getMembers().filter(Node.isPropertySignature)
  if (Node.isIntersectionTypeNode(node)) {
    const parts = node.getTypeNodes().map(member => propertiesOf(member, seen))
    return parts.includes(undefined) ? undefined : parts.flatMap(part => part ?? [])
  }
  if (!Node.isTypeReference(node)) return undefined
  const decl = resolveDeclaration(node.getTypeName())
  if (decl == null || seen.has(decl)) return undefined
  if (Node.isTypeAliasDeclaration(decl)) return propertiesOf(decl.getTypeNodeOrThrow(), new Set(seen).add(decl))
  return Node.isInterfaceDeclaration(decl) ? propertiesOfInterface(decl, new Set(seen).add(decl)) : undefined
}

function propertiesOfInterface(decl: InterfaceDeclaration, seen: Set<Node>): Array<PropertySignature> | undefined {
  const out = decl.getMembers().filter(Node.isPropertySignature)
  for (const base of decl.getExtends()) {
    const name = base.getExpression()
    const inherited = Node.isIdentifier(name) || Node.isPropertyAccessExpression(name) ? declarationOf(name) : undefined
    if (inherited == null || seen.has(inherited)) return undefined
    const more = Node.isInterfaceDeclaration(inherited)
      ? propertiesOfInterface(inherited, new Set(seen).add(inherited))
      : Node.isTypeAliasDeclaration(inherited)
        ? propertiesOf(inherited.getTypeNodeOrThrow(), new Set(seen).add(inherited))
        : undefined
    if (more == null) return undefined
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
function indistinct(reason: string, node: Node): DeriveError {
  const sourceFile = node.getSourceFile()
  if (origins.has(sourceFile)) return new DeriveError(reason, node)
  // The declaration that the union is written in: for an inherited property, the one it is inherited from.
  const decl = ownerOf(memberOf(node)?.declared ?? flattened.get(sourceFile) ?? original(node))
  return new DeriveError(decl == null ? reason : `In ${decl.getName()}${fieldPath(node)}: ${reason}`, node)
}

/**
 * The property at `node` is all that tells its member of a union from the others, which have `kinds` there, and it
 * is a type parameter, which only the `allowUnlawful` option accepts.
 */
function ambiguous(node: Node, kinds: Array<RuntimeKind>, at: TypeParam): DeriveError {
  const name = overNames(at.node)
  const origin = origins.get(node.getSourceFile())
  const value = origin != null ? `what stands in for ${name}` : name
  const what = kinds.map(kind => kindNames[kind]).join(' or ')
  return indistinct(
    `"${written(node).replace(/[;,]$/, '')}" is all that tells this member of the union from the others, in which the property is ${what}. That is not a lawful functor position: when ${value} is itself ${what}, or f returns ${what}, the value is mistaken for another member, so mapping twice differs from mapping once with the composed function. Give the members a tag (for example kind: "..."), or accept this with a line "// @allow-unlawful" above ${directivePlace(node)} (--allow-unlawful does so for every type of a run)`,
    node
  )
}

/**
 * Whether a type in a scratch source file is what stands in there for a recursive reference: the type parameter that
 * {@link origins} is about, which is the last one of its declaration, or a property of it, for a sort of a family.
 */
function isChild(node: TypeNode): boolean {
  node = unparenthesize(node)
  if (!origins.has(node.getSourceFile())) return false
  const param = ownerOf(node)?.getTypeParameters().at(-1)
  return param != null && isReferenceTo(Node.isIndexedAccessTypeNode(node) ? node.getObjectTypeNode() : node, param)
}

/**
 * A union in a base functor that has children in it, directly, next to each other or next to object types. As the
 * user wrote it, its members are types of theirs, which a tag may well tell apart; in a fold the children are
 * carriers, which nothing does. The error is at the property that the union is in, and shows the members wrapped.
 */
function carriers(node: TypeNode, children: Array<TypeNode>, others: Array<TypeNode>): DeriveError {
  const names = children.map(child => overNames(child))
  const family = children.some(child => Node.isIndexedAccessTypeNode(unparenthesize(child)))
  const several = children.length > 1
  const objects = others.map(other => `"${written(other)}"`)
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
  const at = [node, ...node.getAncestors()].find(Node.isPropertySignature) ?? node
  const around = original(at).getParent()
  const tags = [
    ...others.map(other => tagsOf(other, new Set())),
    Node.isTypeLiteral(around) || Node.isInterfaceDeclaration(around) ? tagsOfMembers(around.getMembers()) : undefined
  ].flatMap(found => (found == null || found.size === 0 ? [] : [[...found.keys()]]))[0]
  const tag = preferredTags.find(prop => tags?.includes(prop)) ?? tags?.[0] ?? 'type'
  const wrapped = names.map(name => {
    const type = /[\w$]+(?=<|$)/.exec(name)?.[0] ?? 'Child'
    return `{ ${tag}: '${type}'; ${type[0].toLowerCase()}${type.slice(1)}: ${name} }`
  })
  const example = [...wrapped, ...others.map(other => written(other))].map(member => `    | ${member}`).join('\n')
  return new DeriveError(
    `This position holds ${holds}. In a fold ${replaced}, so nothing at runtime tells ${several || objects.length > 1 ? 'them' : 'the two'} apart. Wrap ${several ? 'each sort' : names[0]} in an object with a tag of its own, for example:\n${example}`,
    at
  )
}

/**
 * Turns declarations into {@link Shape}s. Nothing is inlined or substituted: a reference to another generic type
 * becomes an {@link App}, to be resolved to an instance or a derived helper when code is generated.
 */
export class Analyzer {
  /** The derivations made so far, by declaration and then by the type parameters they are over. */
  private readonly cache = new Map<Decl, Map<string, Derivation>>()
  /** Every derivation name in use, so that no two derivations get the same one. */
  private readonly names = new Set<string>()
  /** The name of each derivation, by declaration and then by the indices of the type parameters it is over. */
  private readonly named = new Map<Decl, Map<string, string>>()
  /** Whether every type is treated as if it had an `@allow-unlawful` directive. */
  private readonly allowUnlawful: boolean
  /**
   * Writes a declaration as a type alias in a scratch source file, with what it leaves out written into it: the
   * members that an interface inherits, what `this` stands for, and type arguments left to their defaults. The
   * emitter supplies it, since the scratch file needs the imports of what it names.
   */
  flatten: ((decl: Decl) => TypeAliasDeclaration) | undefined
  /** What {@link body} gives for each declaration it was asked about. */
  private readonly bodies = new Map<Decl, Decl>()

  /** With `allowUnlawful`, every type is treated as one that has an `@allow-unlawful` directive. */
  constructor(allowUnlawful = false) {
    this.allowUnlawful = allowUnlawful
  }

  /** Give the derivation of `decl` over some of its type parameters a name, before anything asks for it. */
  name(decl: Decl, indices: ReadonlyArray<number>, name: string): void {
    if (this.names.has(name)) return
    this.names.add(name)
    this.named.set(decl, (this.named.get(decl) ?? new Map()).set(indices.join(), name))
  }

  /** The name of the derivation of `decl` over some of its type parameters. It is settled when first asked for. */
  nameOf(decl: Decl, indices: ReadonlyArray<number>): string {
    const given = this.named.get(decl)?.get(indices.join())
    if (given != null) return given
    const typeParams = decl.getTypeParameters()
    const last = indices.length === 1 && indices[0] === typeParams.length - 1
    const base = last ? decl.getName() : `${decl.getName()}Over${indices.map(i => typeParams[i]?.getName()).join('')}`
    let name = base
    for (let i = 2; this.names.has(name); i++) name = `${base}_${i}`
    this.name(decl, indices, name)
    return name
  }

  /** What a declaration is analysed as: itself, or where it leaves something out, what {@link flatten} makes of it. */
  body(decl: Decl): Decl {
    const known = this.bodies.get(decl)
    if (known != null) return known
    // A base functor is made from what is complete already.
    const complete =
      origins.has(decl.getSourceFile()) ||
      ((Node.isTypeAliasDeclaration(decl) || decl.getExtends().length === 0) &&
        !decl.getDescendants().some(node => Node.isThisTypeNode(node) || leavesOut(node)))
    if (!complete && this.flatten == null) {
      throw new DeriveError(`${decl.getName()} needs to be written out, which is not supported here`, decl)
    }
    const body = complete ? decl : this.flatten!(decl)
    this.bodies.set(decl, body)
    return body
  }

  /** The derivation of `decl` over the type parameters at `indices`, as one group. */
  derivation(decl: Decl, indices: ReadonlyArray<number>): Derivation {
    return this.grouped(decl, [indices])
  }

  /**
   * The derivation of `decl` over groups of its type parameters, each given by where they are. The function that is
   * generated from it takes an argument for each group.
   */
  grouped(decl: Decl, groups: ReadonlyArray<ReadonlyArray<number>>): Derivation {
    let byIndices = this.cache.get(decl)
    if (byIndices == null) {
      byIndices = new Map()
      this.cache.set(decl, byIndices)
    }
    const id = groups.map(indices => indices.join()).join(';')
    const cached = byIndices.get(id)
    if (cached != null) return cached

    const typeName = decl.getName()
    if ((decl.getSymbol()?.getDeclarations().length ?? 1) > 1) {
      throw new DeriveError(
        `${typeName} is declared more than once, and the declarations merge; write it as one declaration`,
        decl
      )
    }
    const body = this.body(decl)
    const typeParams = body.getTypeParameters()
    let start = 0
    const made = groups.map((indices): Group => {
      const over = indices.map(index => {
        const typeParam = typeParams[index]
        if (typeParam == null) throw new DeriveError(`${typeName} has no type parameter at index ${index}`, decl)
        return typeParam
      })
      const keys = over.length === 1 ? propertyKeys(over[0]) : null
      for (const [i, typeParam] of over.entries()) {
        if (typeParam.getConstraint() != null && keys == null) {
          throw constrained(typeName, typeParam, decl.getTypeParameters()[indices[i]])
        }
      }
      const names = keys ?? over.map(typeParam => typeParam.getName())
      const kind = keys != null ? 'recordParam' : over.length > 1 ? 'several' : 'one'
      const group: Group = { kind, over, indices: [...indices], names, start }
      start += names.length
      return group
    })
    const over = made.flatMap(group => group.over)

    const derivation: Derivation = {
      decl,
      groups: made,
      over,
      indices: groups.flat(),
      names: made.flatMap(group => group.names),
      name: this.nameOf(decl, groups.flat()),
      typeName,
      typeParams,
      params: typeParams.map(p => p.getName()),
      shape: { kind: 'Const' }
    }
    // Register before analysing the body, so that recursive references find this entry.
    byIndices.set(id, derivation)

    const ctx: Context = {
      groups: made,
      over,
      discriminator: readDirectives(decl, 'discriminator')[0],
      discriminated: { some: false, not: undefined },
      allowUnlawful: this.allowUnlawful || readDirectives(decl, 'allow-unlawful').length > 0
    }
    try {
      derivation.shape = Node.isInterfaceDeclaration(body)
        ? this.struct(body, body.getMembers(), ctx)
        : this.shape(body.getTypeNodeOrThrow(), ctx)
      const { some, not } = ctx.discriminated
      if (!some && not != null) {
        throw indistinct(`"${ctx.discriminator}" does not discriminate the members of this union`, not)
      }
    } catch (error) {
      // One that failed is not kept: a caller that goes on after the error would be handed it without a shape.
      byIndices.delete(id)
      throw error
    }
    return derivation
  }

  /**
   * Which of the things that the derivation is over a type is, when it is one: a type parameter, or an extension
   * field of the record parameter, `P['Column']`.
   */
  private typeParamAt(node: TypeNode, ctx: Context): number | undefined {
    node = unparenthesize(node)
    for (const group of ctx.groups) {
      if (group.kind !== 'recordParam') {
        const index = group.over.findIndex(typeParam => isReferenceTo(node, typeParam))
        if (index >= 0) return group.start + index
        continue
      }
      if (!Node.isIndexedAccessTypeNode(node) || !isReferenceTo(node.getObjectTypeNode(), group.over[0])) continue
      const key = node.getIndexTypeNode()
      const literal = Node.isLiteralTypeNode(key) ? key.getLiteral() : undefined
      const index = Node.isStringLiteral(literal) ? group.names.indexOf(literal.getLiteralValue()) : -1
      if (index < 0) {
        const recordParam = group.over[0].getName()
        throw new DeriveError(
          `"${written(node)}" is not one of the properties of ${recordParam}. They are those of what ${recordParam} is constrained to, each written with its name: ${group.names.map(name => `${recordParam}[${JSON.stringify(name)}]`).join(', ')}`,
          node
        )
      }
      return group.start + index
    }
    return undefined
  }

  private shape(node: TypeNode, ctx: Context): Shape {
    if (!has(node, ctx)) return { kind: 'Const' }

    if (Node.isParenthesizedTypeNode(node)) return this.shape(node.getTypeNode(), ctx)
    const index = this.typeParamAt(node, ctx)
    if (index != null) return { kind: 'TypeParam', node, index }
    if (Node.isTypeReference(node)) return this.reference(node, ctx)
    if (Node.isTypeLiteral(node)) return this.struct(node, node.getMembers(), ctx)
    if (Node.isUnionTypeNode(node)) return this.union(node, ctx)
    if (Node.isIntersectionTypeNode(node)) return this.intersection(node, ctx)
    if (Node.isTupleTypeNode(node)) return this.tuple(node, node.getElements(), ctx)

    if (Node.isArrayTypeNode(node)) return this.builtin(node, 'Array', node.getElementTypeNode(), ctx)

    if (Node.isTypeOperatorTypeNode(node) && node.getOperator() === SyntaxKind.ReadonlyKeyword) {
      const inner = node.getTypeNode()
      if (Node.isArrayTypeNode(inner)) return this.builtin(node, 'ReadonlyArray', inner.getElementTypeNode(), ctx)
      if (Node.isTupleTypeNode(inner)) return this.tuple(node, inner.getElements(), ctx)
    }

    if (Node.isFunctionTypeNode(node)) {
      if (node.getTypeParameters().length > 0) {
        throw new DeriveError('Generic function types are not supported', node)
      }
      const declared = node.getParameters()
      const named = declared.every(
        param => Node.isIdentifier(param.getNameNode()) && param.getName() !== 'this' && param.getTypeNode() != null
      )
      for (const param of declared) {
        if (!has(param, ctx)) continue
        if (!named) {
          throw new DeriveError(
            `${overNames(...ctx.over)} occurs in a parameter of a function whose parameters cannot be written out again; give each of them a plain name and a type, and leave out "this"`,
            param
          )
        }
        if (param.hasQuestionToken()) {
          throw new DeriveError(
            `${overNames(...ctx.over)} occurs in an optional parameter; write it as "${param.getName()}: ${written(param.getTypeNodeOrThrow())} | undefined"`,
            param
          )
        }
      }
      return {
        kind: 'Fn',
        node,
        params: !named
          ? null
          : declared.map(param => {
              const type = param.getTypeNodeOrThrow()
              return { name: param.getName(), node: param, type, shape: this.shape(type, ctx) }
            }),
        ret: this.shape(node.getReturnTypeNodeOrThrow(), ctx)
      }
    }

    const group = recordParamIn(node, ctx)
    const recordParam = group?.over[0].getName()
    // The hint is only for the user's own source. In a scratch file the record parameter is one that the generator
    // made up, so advice about it would mean nothing to the user.
    const hint =
      group == null || origins.has(node.getSourceFile())
        ? ''
        : `. ${recordParam} is a record parameter: only its properties (${recordParam}[${JSON.stringify(group.names[0])}]) are understood, and ${recordParam} itself as a type argument of another of your types`
    throw new DeriveError(`Unsupported type syntax (${node.getKindName()}): ${written(node)}${hint}`, node)
  }

  /** An App through a type of the standard library that has syntax of its own: `A[]`, `{ [key: string]: A }`. */
  private builtin(node: TypeNode, typeName: string, arg: TypeNode, ctx: Context, paramIndex = 0, arity = 1): Shape {
    const target: Target = {
      typeName,
      paramIndex,
      paramName: undefined,
      isLastParam: paramIndex === arity - 1,
      external: true,
      decl: null,
      local: null
    }
    return {
      kind: 'App',
      node,
      args: [{ node: arg, target, shape: this.shape(arg, ctx) }],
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
  private reference(node: TypeReferenceNode, ctx: Context): Shape {
    const args = node.getTypeArguments()
    const indices = args.flatMap((arg, i) => (has(arg, ctx) ? [i] : []))
    const recordParams = indices.flatMap(paramIndex => {
      const arg = unparenthesize(args[paramIndex])
      const group = ctx.groups.find(
        candidate => candidate.kind === 'recordParam' && isReferenceTo(arg, candidate.over[0])
      )
      return group == null ? [] : [{ group, paramIndex }]
    })
    // A record parameter that is handed on whole is in no other type argument.
    const again = recordParams.find(({ group, paramIndex }) =>
      indices.some(i => i !== paramIndex && mentions(args[i], group.over[0]))
    )
    const decl = resolveDeclaration(node.getTypeName())
    const isDecl = decl != null && (Node.isTypeAliasDeclaration(decl) || Node.isInterfaceDeclaration(decl))
    const external = decl == null || isExternal(decl.getSourceFile())
    const own = isDecl && !external
    const alone = ctx.groups.length === 1 && ctx.groups[0].kind === 'one'
    if (indices.length === 0 || again != null || (indices.length > 1 && alone && !own)) {
      const group = again == null ? recordParamIn(node, ctx) : again.group
      if (group != null) {
        const name = group.over[0].getName()
        const how =
          again != null
            ? `"${written(node)}" passes it on next to other type arguments that mention it`
            : 'it is used here as a type of its own'
        throw new DeriveError(
          `${name} is a record parameter, and ${how}. Write one of its properties (${name}[${JSON.stringify(group.names[0])}]), or pass ${name} on, alone, to another of your types that takes a record parameter with the same properties`,
          node
        )
      }
      throw new DeriveError(
        `${overNames(...ctx.over)} occurs in ${indices.length} type arguments of ${written(node)}; only one is supported, except for a type of your own`,
        node
      )
    }

    const typeParams = isDecl ? decl.getTypeParameters() : []
    const typeName = isDecl ? decl.getName() : node.getTypeName().getText().split('.').pop()!

    // Partial, Pick, NonNullable and the like: where a type parameter ends up depends on what they are applied to.
    const computed =
      Node.isTypeAliasDeclaration(decl) && external && computedKinds.has(decl.getTypeNodeOrThrow().getKind())
    if (computed && typeName !== 'Record') {
      throw new DeriveError(
        `Unsupported type: "${written(node)}". ${typeName} computes a type from its arguments, so the positions of ${overNames(...ctx.over)} in it are not known from the syntax; write the type out`,
        node
      )
    }

    // The generated file can import a declaration only from the top level of its file.
    const nested = own && !Node.isSourceFile(decl.getParent())
    if (recordParams.length > 0 && !own) {
      const { names, over } = recordParams[0].group
      const recordParam = over[0].getName()
      throw new DeriveError(
        `${recordParam} is a record parameter, and "${written(node)}" hands it to ${typeName}, which is not one of your types that takes a record parameter with the same properties. Write one of its properties (${recordParam}[${JSON.stringify(names[0])}])`,
        node
      )
    }
    /** What is wrong with a parameter of the type being a record parameter, or not being one, given what it is handed. */
    const check = (d: Derivation): string | undefined => {
      for (const group of d.groups) {
        const handed = recordParams.find(recordParam => recordParam.paramIndex === group.indices[0])
        if (handed == null) {
          if (group.kind !== 'recordParam') continue
          return `${typeName} takes a record parameter, its type parameter ${group.over[0].getName()}, which "${written(args[group.indices[0]])}" is not: give it a type parameter that is constrained to the same object type`
        }
        const ours = handed.group
        if (group.kind === 'recordParam' && group.names.join() === ours.names.join()) continue
        return `"${written(node)}" passes the record parameter ${ours.over[0].getName()} on to ${typeName}, whose type parameter ${group.over[0].getName()} is not constrained to an object type with the same properties (${ours.names.join(', ')})`
      }
      return undefined
    }
    /** Derive for the type, when it is one of the user's. */
    const local = (groups: ReadonlyArray<ReadonlyArray<number>>) => (): Derivation => {
      if (!own) throw new DeriveError(`${typeName} is not declared in your sources`, node)
      if (nested) {
        throw new DeriveError(
          `${written(node)} is declared inside a namespace, where the generated file cannot reach it. Move ${typeName} to the top level of its file, or supply an instance with @instance`,
          node
        )
      }
      const d = this.grouped(decl, groups)
      const wrong = check(d)
      if (wrong != null) throw new DeriveError(wrong, node)
      return d
    }

    const rest = indices.filter(i => !recordParams.some(recordParam => recordParam.paramIndex === i))
    const groups: Array<Array<number>> = recordParams.map(recordParam => [recordParam.paramIndex])
    const records = new Map<number, Array<number>>()
    let fits = own
    if (alone && rest.length > 1) groups.push(rest)
    else
      for (const i of rest) {
        const mentioned = ctx.groups.flatMap((group, k) =>
          group.over.some(param => mentions(args[i], param)) ? [k] : []
        )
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
      throw new DeriveError(
        `"${written(node)}" is given a record parameter whole, next to a type argument that mentions type parameters of the derivation which do not go together; write that type argument out as a type of its own`,
        node
      )
    }

    const target = (paramIndex: number): Target => ({
      typeName,
      paramIndex,
      paramName: typeParams[paramIndex]?.getName(),
      isLastParam: isDecl ? paramIndex === typeParams.length - 1 : paramIndex === args.length - 1,
      external,
      decl: own && !nested ? decl : null,
      local: !own ? null : local([[paramIndex]])
    })
    return {
      kind: 'App',
      node,
      args: rest.map(i => ({ node: args[i], target: target(i), shape: this.shape(args[i], ctx) })),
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
    const { decl } = target
    const body =
      decl != null && Node.isTypeAliasDeclaration(decl) ? unparenthesize(decl.getTypeNodeOrThrow()) : undefined
    if (decl != null && !Node.isTypeReference(body) && !Node.isIndexedAccessTypeNode(body)) return undefined
    return this.typeParamIn(target.local().shape, seen) != null ? inner : undefined
  }

  private struct(node: Node, members: Array<TypeElementTypes>, ctx: Context): Shape {
    const fields: Array<Field> = []

    for (const member of members) {
      if (!has(member, ctx)) continue

      if (Node.isIndexSignatureDeclaration(member) && members.length === 1 && Node.isTypeNode(node)) {
        return this.builtin(node, 'Record', member.getReturnTypeNodeOrThrow(), ctx, 1, 2)
      }

      const name = propertyName(member)
      if (!Node.isPropertySignature(member) || name == null) {
        throw new DeriveError(
          `Unsupported member (${member.getKindName()}); use a property with a plain name: ${written(member)}`,
          member
        )
      }

      const typeNode = member.getTypeNodeOrThrow()
      // A directive above the declaration that a property is inherited from accepts what is in the property.
      const allowUnlawful =
        ctx.allowUnlawful || scratchMembers.get(member.getSourceFile())?.get(member.getStart())?.allowed
      const inner = allowUnlawful && !ctx.allowUnlawful ? { ...ctx, allowUnlawful } : ctx
      const shape = this.shape(typeNode, inner)
      const bare = member.hasQuestionToken() && !allowUnlawful ? this.typeParamIn(shape) : undefined
      if (bare != null) throw unlawful(member, ['undefined'], bare)
      fields.push({ name, optional: member.hasQuestionToken(), node: typeNode, shape })
    }

    return { kind: 'Struct', node, fields }
  }

  /**
   * An intersection of object types is one Struct with the fields of them all. A member that is a reference to
   * another type that mentions a type parameter is not looked into: it becomes a field without a name, rebuilt as
   * a whole. It is the first field wherever it is written, because the rebuilt object has to be spread before the others.
   */
  private intersection(node: IntersectionTypeNode, ctx: Context): Shape {
    const fields: Array<Field> = []
    const names = new Map<string, boolean>()

    for (const member of node.getTypeNodes()) {
      const props = membersOf(member)
      if (props == null || props.some(prop => propertyName(prop) == null)) {
        throw new DeriveError(
          `Unsupported member of an intersection: "${written(member)}"; only object types, interfaces and aliases of them, with plainly named properties, can be intersected`,
          member
        )
      }

      const literal = Node.isTypeLiteral(unparenthesize(member))
      for (const prop of props) {
        const name = propertyName(prop)!
        const mentioned = has(literal ? prop : member, ctx)
        if (names.has(name) && (mentioned || names.get(name))) {
          throw new DeriveError(
            `Property "${name}" is in more than one member of this intersection, and ${overNames(...ctx.over)} occurs in it; such an overlap is not supported`,
            member
          )
        }
        names.set(name, mentioned)
      }

      const shape = this.shape(member, ctx)
      if (shape.kind === 'Struct') fields.push(...shape.fields)
      else if (shape.kind !== 'Const') fields.unshift({ name: null, optional: false, node: member, shape })
    }

    if (fields.filter(field => field.name == null).length > 1) {
      throw new DeriveError(
        `More than one member of this intersection is a reference to a type that mentions ${overNames(...ctx.over)}; write all but one of them out as object types`,
        node
      )
    }
    return { kind: 'Struct', node, fields }
  }

  private tuple(node: TypeNode, elements: Array<TypeNode>, ctx: Context): Shape {
    const elems = elements.map((element): Elem => {
      let inner = element
      let rest = false
      if (Node.isNamedTupleMember(inner)) {
        if (inner.hasQuestionToken()) throw new DeriveError('Optional tuple elements are not supported', element)
        rest = inner.getDotDotDotToken() != null
        inner = inner.getTypeNode()
      }
      if (inner.getKind() === SyntaxKind.OptionalType) {
        throw new DeriveError('Optional tuple elements are not supported', element)
      }
      if (Node.isRestTypeNode(inner)) {
        rest = true
        inner = inner.getTypeNode()
      }
      return { node: inner, rest, shape: this.shape(inner, ctx) }
    })
    return { kind: 'Tuple', node, elems }
  }

  private union(node: TypeNode, ctx: Context): Shape {
    const members = flattenUnion(node)
    const rest = members.filter(member => !isNullish(member))
    const inner = rest.length === 1 ? this.shape(rest[0], ctx) : this.discriminate(node, rest, ctx)
    if (rest.length === members.length) return inner
    const kinds = (['null', 'undefined'] as const).filter(text =>
      members.some(m => isNullish(m) && m.getText() === text)
    )
    const bare = ctx.allowUnlawful ? undefined : this.typeParamIn(inner)
    if (bare != null) throw unlawful(node, kinds, bare)
    return { kind: 'Choice', node, cases: [{ kinds, shape: { kind: 'Const' } }], rest: inner }
  }

  /**
   * Tell the members of a union apart: by a literal-typed property when they are all objects, and otherwise by what
   * they are at runtime, with the objects among them as what is left. With `allowUnlawful` a type
   * parameter itself may be what is left.
   */
  private discriminate(node: TypeNode, all: Array<TypeNode>, ctx: Context): Shape {
    const members = all.filter(member => this.typeParamAt(member, ctx) == null)
    const bares = all.filter(member => !members.includes(member))
    const objectTypes = members.filter(member => kindsOf(member, new Set())?.[0] === 'object')
    if (bares.length > 0 && bares.every(isChild) && (bares.length > 1 || objectTypes.length > 0)) {
      throw carriers(node, bares, objectTypes)
    }
    if (bares.length > 1) {
      throw indistinct(
        `Cannot tell the members of this union apart at runtime: "${written(bares[0])}" and "${written(bares[1])}" can each be anything`,
        node
      )
    }
    const bare: TypeParam | undefined =
      bares.length === 0 ? undefined : { kind: 'TypeParam', node: bares[0], index: this.typeParamAt(bares[0], ctx)! }
    const kinds = members.map(member => {
      const result = kindsOf(member, new Set())
      if (result == null) {
        throw indistinct(
          `Cannot tell the members of this union apart at runtime: "${written(member)}" is not an object type, a primitive or an array`,
          member
        )
      }
      return result
    })
    const objects = members.filter((_, i) => kinds[i][0] === 'object')
    if (bare != null) {
      if (objects.length > 0) {
        throw indistinct(
          `Cannot tell the members of this union apart at runtime: ${overNames(bare.node)} can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "${written(objects[0])}"`,
          objects[0]
        )
      }
    } else if (objects.length === members.length) return this.taggedUnion(node, members, ctx)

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
      throw indistinct(
        `Cannot tell the members of this union apart at runtime: more than one of them can be ${kindNames[clash]}`,
        node
      )
    }

    if (bare != null && !ctx.allowUnlawful) throw unlawful(node, kinds.flat() as Array<RuntimeKind>, bare)

    let rest: Shape = { kind: 'Const' }
    if (bare != null) rest = bare
    else if (objects.some(member => has(member, ctx))) {
      rest = objects.length === 1 ? this.shape(objects[0], ctx) : this.taggedUnion(node, objects, ctx)
    }
    // What is left is rebuilt, so the members that stay as they are must be kept out of it.
    if (rest.kind !== 'Const' && unchanged.size > 0) cases.unshift({ kinds: [...unchanged], shape: { kind: 'Const' } })
    return { kind: 'Choice', node, cases, rest }
  }

  private taggedUnion(node: TypeNode, members: Array<TypeNode>, ctx: Context): Shape {
    const tags = members.map(member => {
      const result = tagsOf(member, new Set())
      if (result == null) {
        throw indistinct(
          `Cannot tell the members of this union apart at runtime: "${written(member)}" is not an object type`,
          member
        )
      }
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
      } else ctx.discriminated.not ??= node
    }
    if (tag == null) {
      const untagged = this.untagged(node, members, ctx)
      if (untagged != null) return untagged
      throw indistinct(
        'Cannot tell the members of this union apart at runtime: they share no literal-typed property with distinct values, and no property that has a value in one of them and is null, undefined or never in the others',
        node
      )
    }

    const discriminator = tag
    const values = tags.map(memberTags => memberTags.get(discriminator)!)
    return {
      kind: 'Union',
      node,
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
  private held(prop: PropertySignature | undefined, ctx: Context): Held | undefined {
    const typeNode = prop?.getTypeNode()
    if (prop == null || typeNode == null) return undefined
    const optional = prop.hasQuestionToken()
    if (unparenthesize(typeNode).getKind() === SyntaxKind.NeverKeyword) {
      return optional ? { kind: 'absent', kinds: ['undefined'] } : undefined
    }
    const members = flattenUnion(typeNode)
    const kinds = members.map(member => (isValue(member) ? ['object' as const] : kindsOf(member, new Set())))
    if (kinds.includes(undefined)) {
      if (optional) return undefined
      const typeParam = members.map(member => this.asTypeParam(member, ctx)).find(found => found != null)
      return typeParam == null ? undefined : { kind: 'typeParam', typeParam }
    }
    const all = kinds.flatMap(known => known ?? [])
    const absent = (['null', 'undefined'] as const).filter(kind => all.includes(kind) || (optional && kind !== 'null'))
    if (absent.length === 0) return { kind: 'value' }
    return all.every(kind => kind === 'null' || kind === 'undefined') ? { kind: 'absent', kinds: absent } : undefined
  }

  private asTypeParam(node: TypeNode, ctx: Context): TypeParam | undefined {
    const index = this.typeParamAt(node, ctx)
    if (index != null) return { kind: 'TypeParam', node, index }
    return Node.isTypeReference(unparenthesize(node)) && has(node, ctx)
      ? this.typeParamIn(this.shape(node, ctx))
      : undefined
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
  private untagged(node: TypeNode, members: Array<TypeNode>, ctx: Context): Shape | undefined {
    const props = members.map(member => propertiesOf(member, new Set()) ?? [])
    const known = new Map<PropertySignature, Held | undefined>()
    const held = (member: number, name: string): Held | undefined => {
      const prop = props[member].find(candidate => propertyName(candidate) === name)
      if (prop != null && !known.has(prop)) known.set(prop, this.held(prop, ctx))
      return prop == null ? undefined : known.get(prop)
    }

    interface Step {
      member: number
      prop: PropertySignature
      when: Presence
      typeParam: TypeParam | undefined
    }
    const steps: Array<Step> = []
    if (members.length < 2) return undefined
    let left = members.map((_, i) => i)
    while (left.length > 1) {
      const candidates = left.flatMap(member =>
        props[member].flatMap((prop): Array<Step> => {
          const name = propertyName(prop)
          const mine = name == null ? undefined : held(member, name)
          if (name == null || mine == null) return []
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
      if (step.typeParam != null && !ctx.allowUnlawful) throw ambiguous(step.prop, step.when.kinds, step.typeParam)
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
      return { kind: 'Union', node, tag: null, enums: [], cases: found.map(({ c }) => c) }
    }
    for (const { member, c } of found) {
      const mine = held(member, tag)
      c.values = mine?.kind === 'absent' ? [...mine.kinds] : []
      delete c.when
    }
    found.sort((a, b) => Number(a.c.values.length === 0) - Number(b.c.values.length === 0) || a.member - b.member)
    return { kind: 'Union', node, tag, enums: [], cases: found.map(({ c }) => c) }
  }
}
