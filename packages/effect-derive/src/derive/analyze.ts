import {
  type EntityName,
  type EnumDeclaration,
  type Identifier,
  type InterfaceDeclaration,
  type IntersectionTypeNode,
  Node,
  type SourceFile,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeElementTypes,
  type TypeNode,
  type TypeParameterDeclaration,
  type TypeReferenceNode
} from 'ts-morph'

import type { Choice, Decl, Derivation, Elem, Field, RuntimeKind, Shape, Target } from './Shape.ts'

/**
 * A scratch source file that a base functor is analysed in, where the recursive references of the user's type are a
 * type parameter. An error raised there is reported in the user's terms.
 */
export interface Origin {
  /** The type the base functor is of. */
  typeName: string
  /** What the type parameter stands in for, as the user wrote it: `Expr<Ann>`. */
  recursion: string
  /** The node of the user's source that a node of the scratch file was made from. */
  original(node: Node): Node
}

export const origins = new WeakMap<SourceFile, Origin>()

/**
 * The interface that a scratch source file holds the flattened members of: its own and those it inherits. An error
 * raised there is reported at the interface.
 */
export const flattened = new WeakMap<SourceFile, InterfaceDeclaration>()

function original(node: Node): Node {
  return origins.get(node.getSourceFile())?.original(node) ?? node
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
  /** Counted from 1, as is `column`. */
  readonly line: number | undefined
  readonly column: number | undefined

  constructor(reason: string, at?: Place) {
    let file: string | undefined
    let position: { line: number; column: number } | undefined
    if (at != null) {
      const origin = Node.isNode(at) ? origins.get(at.getSourceFile()) : undefined
      if (Node.isNode(at) && origin != null) {
        at = origin.original(at)
        reason = `In the base functor of ${origin.typeName}${fieldPath(at)}: ${reason}`
      }
      if (Node.isNode(at)) at = flattened.get(at.getSourceFile()) ?? at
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
 * The values a tag can take, by their source text: `"Cons"`, `1`, `Kind.Leaf`, `null`, `undefined`. A member of an
 * enum comes with the enum, which the generated file has to import to compare with it.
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

interface Context {
  hole: TypeParameterDeclaration
  discriminator: string | undefined
  /** The hole may share a position with null, undefined, primitives and arrays. */
  allowUnlawful: boolean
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

/** The hole as the user wrote it: its name, or for a base functor the recursive reference it stands in for. */
export function holeName(hole: TypeParameterDeclaration): string {
  return origins.get(hole.getSourceFile())?.recursion ?? hole.getName()
}

/** The hole shares a position with values of `kinds`, which only the `allowUnlawful` option accepts. */
function unlawful(node: Node, kinds: Array<RuntimeKind>, ctx: Context): DeriveError {
  const hole = holeName(ctx.hole)
  const value = origins.has(node.getSourceFile()) ? `what stands in for ${hole}` : hole
  const what = [...new Set(kinds)].map(kind => kindNames[kind]).join(' or ')
  return new DeriveError(
    `"${written(node)}" is not a lawful functor position: when ${value} is itself ${what}, or f returns ${what}, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function. Wrap ${hole} in an object (for example Option), or accept this with a line "// @allow-unlawful" above the type (--allow-unlawful does so for every type of a run)`,
    node
  )
}

/**
 * The members of the union at `node`, or the one member that is, cannot be told apart. The message names the type and
 * the field the union is in, as one about a base functor does (which {@link DeriveError} sees to itself).
 */
function indistinct(reason: string, node: Node): DeriveError {
  const sourceFile = node.getSourceFile()
  if (origins.has(sourceFile)) return new DeriveError(reason, node)
  const decl =
    flattened.get(sourceFile) ??
    node.getFirstAncestor(n => Node.isTypeAliasDeclaration(n) || Node.isInterfaceDeclaration(n))
  return new DeriveError(decl == null ? reason : `In ${decl.getName()}${fieldPath(node)}: ${reason}`, node)
}

/**
 * Turns declarations into {@link Shape}s. Nothing is inlined or substituted: a reference to another generic type
 * becomes an {@link App}, to be resolved to an instance or a derived helper when code is generated.
 */
export class Analyzer {
  private readonly cache = new Map<Decl, Map<number, Derivation>>()
  private readonly names = new Set<string>()
  private readonly preset = new Map<Decl, Map<number, string>>()
  private readonly allowUnlawful: boolean
  /**
   * Writes an interface that has an `extends` clause as one object type with the inherited members in it, in a
   * scratch source file. The emitter supplies it, since the scratch file needs the imports of what it names.
   */
  flatten: ((decl: InterfaceDeclaration) => TypeAliasDeclaration) | undefined

  /** With `allowUnlawful`, every type is treated as one that has an `@allow-unlawful` directive. */
  constructor(allowUnlawful = false) {
    this.allowUnlawful = allowUnlawful
  }

  /** Give the derivation of `decl` over one of its type parameters a name, before anything asks for it. */
  name(decl: Decl, holeIndex: number, name: string): void {
    if (this.names.has(name)) return
    this.names.add(name)
    this.preset.set(decl, (this.preset.get(decl) ?? new Map()).set(holeIndex, name))
  }

  /** What a declaration is analysed as: itself, or the flattened form of an interface with an `extends` clause. */
  body(decl: Decl): Decl {
    if (!Node.isInterfaceDeclaration(decl) || decl.getExtends().length === 0) return decl
    if (this.flatten == null) {
      throw new DeriveError(`${decl.getName()}: interfaces with an extends clause are not supported here`, decl)
    }
    return this.flatten(decl)
  }

  derivation(decl: Decl, holeIndex: number): Derivation {
    let byHole = this.cache.get(decl)
    if (byHole == null) {
      byHole = new Map()
      this.cache.set(decl, byHole)
    }
    const cached = byHole.get(holeIndex)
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
    const hole = typeParams[holeIndex]
    if (hole == null) throw new DeriveError(`${typeName} has no type parameter at index ${holeIndex}`, decl)
    if (hole.getConstraint() != null) {
      throw new DeriveError(
        `${typeName}: the type parameter ${hole.getName()} is constrained (${written(hole)}), so the type is not a functor over it: map would have to accept a function to any type. Only the other type parameters may have constraints`,
        decl.getTypeParameters()[holeIndex]
      )
    }

    const preset = this.preset.get(decl)?.get(holeIndex)
    let name = preset ?? (holeIndex === typeParams.length - 1 ? typeName : `${typeName}Over${hole.getName()}`)
    for (let i = 2; preset == null && this.names.has(name); i++) name = `${name.replace(/_\d+$/, '')}_${i}`
    this.names.add(name)

    const derivation: Derivation = {
      decl,
      holeIndex,
      hole,
      name,
      typeName,
      typeParams,
      params: typeParams.map(p => p.getName()),
      shape: { kind: 'Const' }
    }
    // Register before analysing the body, so that recursive references find this entry.
    byHole.set(holeIndex, derivation)

    const ctx: Context = {
      hole,
      discriminator: readDirectives(decl, 'discriminator')[0],
      allowUnlawful: this.allowUnlawful || readDirectives(decl, 'allow-unlawful').length > 0
    }
    derivation.shape = Node.isInterfaceDeclaration(body)
      ? this.struct(body, body.getMembers(), ctx)
      : this.shape(body.getTypeNodeOrThrow(), ctx)
    return derivation
  }

  private shape(node: TypeNode, ctx: Context): Shape {
    if (!mentions(node, ctx.hole)) return { kind: 'Const' }

    if (Node.isParenthesizedTypeNode(node)) return this.shape(node.getTypeNode(), ctx)
    if (Node.isTypeReference(node)) return this.reference(node, ctx)
    if (Node.isTypeLiteral(node)) return this.struct(node, node.getMembers(), ctx)
    if (Node.isUnionTypeNode(node)) return this.union(node, ctx)
    if (Node.isIntersectionTypeNode(node)) return this.intersection(node, ctx)
    if (Node.isTupleTypeNode(node)) return this.tuple(node, node.getElements(), ctx)

    if (Node.isArrayTypeNode(node)) {
      return {
        kind: 'App',
        node,
        target: builtin('Array'),
        arg: this.shape(node.getElementTypeNode(), ctx)
      }
    }

    if (Node.isTypeOperatorTypeNode(node) && node.getOperator() === SyntaxKind.ReadonlyKeyword) {
      const inner = node.getTypeNode()
      if (Node.isArrayTypeNode(inner)) {
        return {
          kind: 'App',
          node,
          target: builtin('ReadonlyArray'),
          arg: this.shape(inner.getElementTypeNode(), ctx)
        }
      }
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
        if (!mentions(param, ctx.hole)) continue
        if (!named) {
          throw new DeriveError(
            `${holeName(ctx.hole)} occurs in a parameter of a function whose parameters cannot be written out again; give each of them a plain name and a type, and leave out "this"`,
            param
          )
        }
        if (param.hasQuestionToken()) {
          throw new DeriveError(
            `${holeName(ctx.hole)} occurs in an optional parameter; write it as "${param.getName()}: ${written(param.getTypeNodeOrThrow())} | undefined"`,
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
        thunk: declared.length === 0,
        ret: this.shape(node.getReturnTypeNodeOrThrow(), ctx)
      }
    }

    throw new DeriveError(`Unsupported type syntax (${node.getKindName()}): ${written(node)}`, node)
  }

  private reference(node: TypeReferenceNode, ctx: Context): Shape {
    if (isReferenceTo(node, ctx.hole)) return { kind: 'Hole', node }

    const args = node.getTypeArguments()
    const indices = args.flatMap((arg, i) => (mentions(arg, ctx.hole) ? [i] : []))
    if (indices.length !== 1) {
      throw new DeriveError(
        `${holeName(ctx.hole)} occurs in ${indices.length} type arguments of ${written(node)}; only one is supported`,
        node
      )
    }
    const paramIndex = indices[0]

    const decl = resolveDeclaration(node.getTypeName())
    const isDecl = decl != null && (Node.isTypeAliasDeclaration(decl) || Node.isInterfaceDeclaration(decl))
    const typeParams = isDecl ? decl.getTypeParameters() : []
    const external = decl == null || isExternal(decl.getSourceFile())
    const typeName = isDecl ? decl.getName() : node.getTypeName().getText().split('.').pop()!

    // Partial, Pick, NonNullable and the like: where the hole ends up depends on what they are applied to.
    const computed =
      Node.isTypeAliasDeclaration(decl) && external && computedKinds.has(decl.getTypeNodeOrThrow().getKind())
    if (computed && typeName !== 'Record') {
      throw new DeriveError(
        `Unsupported type: "${written(node)}". ${typeName} computes a type from its arguments, so the positions of ${holeName(ctx.hole)} in it are not known from the syntax; write the type out`,
        node
      )
    }

    const own = isDecl && !external
    // The generated file can import a declaration only from the top level of its file.
    const nested = own && !Node.isSourceFile(decl.getParent())
    const target: Target = {
      typeName,
      paramIndex,
      paramName: typeParams[paramIndex]?.getName(),
      isLastParam: isDecl ? paramIndex === typeParams.length - 1 : paramIndex === args.length - 1,
      external,
      sourcePath: decl?.getSourceFile().getFilePath(),
      decl: own && !nested ? decl : null,
      local: !own
        ? null
        : () => {
            if (!nested) return this.derivation(decl, paramIndex)
            throw new DeriveError(
              `${written(node)} is declared inside a namespace, where the generated file cannot reach it. Move ${typeName} to the top level of its file, or supply an instance with @instance`,
              node
            )
          }
    }

    return { kind: 'App', node, target, arg: this.shape(args[paramIndex], ctx) }
  }

  /** Whether a shape is the hole itself, also when it is written through an alias such as `type Id<A> = A`. */
  private isHole(shape: Shape, seen = new Set<Shape>()): boolean {
    if (shape.kind === 'Hole') return true
    if (shape.kind !== 'App' || shape.target.local == null || seen.has(shape)) return false
    seen.add(shape)
    return this.isHole(shape.arg, seen) && this.isHole(shape.target.local().shape, seen)
  }

  private struct(node: Node, members: Array<TypeElementTypes>, ctx: Context): Shape {
    const fields: Array<Field> = []

    for (const member of members) {
      if (!mentions(member, ctx.hole)) continue

      if (Node.isIndexSignatureDeclaration(member) && members.length === 1 && Node.isTypeNode(node)) {
        return {
          kind: 'App',
          node,
          target: builtin('Record', 1, 2),
          arg: this.shape(member.getReturnTypeNodeOrThrow(), ctx)
        }
      }

      const name = propertyName(member)
      if (!Node.isPropertySignature(member) || name == null) {
        throw new DeriveError(
          `Unsupported member (${member.getKindName()}); use a property with a plain name: ${written(member)}`,
          member
        )
      }

      const typeNode = member.getTypeNodeOrThrow()
      const shape = this.shape(typeNode, ctx)
      if (member.hasQuestionToken() && this.isHole(shape) && !ctx.allowUnlawful) {
        throw unlawful(member, ['undefined'], ctx)
      }
      fields.push({ name, optional: member.hasQuestionToken(), node: typeNode, shape })
    }

    return { kind: 'Struct', node, fields }
  }

  /**
   * An intersection of object types is one Struct with the fields of them all. A member that is a reference to
   * another type that mentions the hole is not looked into: it becomes a field without a name, rebuilt as a whole.
   * It is the first field wherever it is written, because the rebuilt object has to be spread before the others.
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
        const holey = mentions(literal ? prop : member, ctx.hole)
        if (names.has(name) && (holey || names.get(name))) {
          throw new DeriveError(
            `Property "${name}" is in more than one member of this intersection, and ${holeName(ctx.hole)} occurs in it; such an overlap is not supported`,
            member
          )
        }
        names.set(name, holey)
      }

      const shape = this.shape(member, ctx)
      if (shape.kind === 'Struct') fields.push(...shape.fields)
      else if (shape.kind !== 'Const') fields.unshift({ name: null, optional: false, node: member, shape })
    }

    if (fields.filter(field => field.name == null).length > 1) {
      throw new DeriveError(
        `More than one member of this intersection is a reference to a type that mentions ${holeName(ctx.hole)}; write all but one of them out as object types`,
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
    if (this.isHole(inner) && !ctx.allowUnlawful) throw unlawful(node, kinds, ctx)
    return { kind: 'Choice', node, cases: [{ kinds, shape: { kind: 'Const' } }], rest: inner }
  }

  /**
   * Tell the members of a union apart: by a literal-typed property when they are all objects, and otherwise by what
   * they are at runtime, with the objects among them as what is left. With `allowUnlawful` the hole itself may be what is left.
   */
  private discriminate(node: TypeNode, all: Array<TypeNode>, ctx: Context): Shape {
    const members = all.filter(member => !isReferenceTo(member, ctx.hole))
    const bare = members.length < all.length
    if (members.length === 0) return { kind: 'Hole', node: all[0] }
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
    if (bare) {
      if (objects.length > 0) {
        throw indistinct(
          `Cannot tell the members of this union apart at runtime: ${holeName(ctx.hole)} can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "${written(objects[0])}"`,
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

    if (bare && !ctx.allowUnlawful) throw unlawful(node, kinds.flat() as Array<RuntimeKind>, ctx)

    let rest: Shape = { kind: 'Const' }
    if (bare) rest = { kind: 'Hole', node: all.find(member => isReferenceTo(member, ctx.hole))! }
    else if (objects.some(member => mentions(member, ctx.hole))) {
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

    let tag: string | undefined
    if (ctx.discriminator != null) {
      if (!candidates.includes(ctx.discriminator)) {
        throw indistinct(`"${ctx.discriminator}" does not discriminate the members of this union`, node)
      }
      tag = ctx.discriminator
    } else {
      tag = preferredTags.find(prop => candidates.includes(prop)) ?? candidates[0]
    }
    if (tag == null) {
      const nullable = this.nullTagged(node, members, ctx)
      if (nullable != null) return nullable
      throw indistinct(
        'Cannot tell the members of this union apart at runtime: they share no literal-typed property with distinct values',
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
   * Members without a tag, told apart by a property that is `null` or `undefined` in all of them but one, where it
   * is not a literal: `{ error: null; data: A } | { error: string; data: null }`. That one is the last case, with no
   * values.
   */
  private nullTagged(node: TypeNode, members: Array<TypeNode>, ctx: Context): Shape | undefined {
    const props = members.map(member => membersOf(member)?.filter(Node.isPropertySignature))
    for (const first of props[0] ?? []) {
      const name = propertyName(first)
      const values: Array<string | undefined> = []
      for (const memberProps of props) {
        const prop = memberProps?.find(candidate => propertyName(candidate) === name)
        const typeNode = prop?.getTypeNode()
        if (prop == null || typeNode == null || prop.hasQuestionToken()) break
        const kinds = kindsOf(typeNode, new Set())
        if (kinds == null) break
        const unit = kinds.length === 1 && (kinds[0] === 'null' || kinds[0] === 'undefined') ? kinds[0] : undefined
        if (unit == null && kinds.some(kind => kind === 'null' || kind === 'undefined')) break
        values.push(unit)
      }
      const units = values.filter(value => value != null)
      if (name == null || values.length < members.length || new Set(units).size < units.length) continue
      if (units.length < members.length - 1) continue

      const cases = members.map((member, i) => ({
        values: values[i] == null ? [] : [values[i]],
        shape: this.shape(member, ctx)
      }))
      return {
        kind: 'Union',
        node,
        tag: name,
        enums: [],
        cases: cases.sort((a, b) => b.values.length - a.values.length)
      }
    }
    return undefined
  }
}

function builtin(typeName: string, paramIndex = 0, arity = 1): Target {
  return {
    typeName,
    paramIndex,
    paramName: undefined,
    isLastParam: paramIndex === arity - 1,
    external: true,
    sourcePath: undefined,
    decl: null,
    local: null
  }
}
