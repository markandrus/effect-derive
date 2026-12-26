import {
  type EntityName,
  type Identifier,
  type IntersectionTypeNode,
  Node,
  type SourceFile,
  SyntaxKind,
  type TypeElementTypes,
  type TypeNode,
  type TypeParameterDeclaration,
  type TypeReferenceNode
} from 'ts-morph'

import type { Choice, Decl, Derivation, Elem, Field, RuntimeKind, Shape, Target } from './Shape.ts'

/** Scratch source files, mapped to the declaration they were made from. Errors point there instead. */
export const origins = new WeakMap<SourceFile, Node>()

export class DeriveError extends Error {
  constructor(message: string, node?: Node) {
    const at = node && (origins.get(node.getSourceFile()) ?? node)
    super(at == null ? message : `${message}\n    at ${at.getSourceFile().getFilePath()}:${at.getStartLineNumber()}`)
    this.name = 'DeriveError'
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
  const id = Node.isQualifiedName(name) ? name.getRight() : name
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

/**
 * Read `// @tag rest of line` directives from the block of comment lines directly above a declaration. A blank line
 * ends the block; JSDoc and other block comments inside it are skipped.
 */
export function readTags(decl: Decl, tag: string): Array<string> {
  const out: Array<string> = []
  const text = decl.getSourceFile().getFullText()
  const re = new RegExp(`^//\\s*@${tag}\\s+(.*?)\\s*$`)
  let next = decl.getStart()
  for (const range of decl.getLeadingCommentRanges().toReversed()) {
    if (text.slice(range.getEnd(), next).split('\n').length > 2) break
    next = range.getPos()
    const match = re.exec(range.getText())
    if (match != null) out.unshift(match[1])
  }
  return out
}

function propertyName(member: TypeElementTypes): string | undefined {
  if (!Node.isPropertySignature(member) && !Node.isMethodSignature(member)) return undefined
  const name = member.getNameNode()
  if (Node.isIdentifier(name) || Node.isNumericLiteral(name)) return name.getText()
  if (Node.isStringLiteral(name)) return name.getLiteralValue()
  return undefined
}

function literalText(node: TypeNode): string | undefined {
  if (!Node.isLiteralTypeNode(node)) return undefined
  const literal = node.getLiteral()
  if (Node.isStringLiteral(literal)) return JSON.stringify(literal.getLiteralValue())
  if (Node.isNullLiteral(literal)) return undefined
  return literal.getText()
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

const preferredTags = ['_tag', 'type', 'kind', 'tag', 'case', '__typename']

type Tags = Map<string, Set<string>>

/** The literal-typed properties of an object type, or of every member of a union, looking through type aliases. */
function tagsOf(node: TypeNode, seen: Set<Node>): Tags | undefined {
  node = unparenthesize(node)

  if (Node.isTypeLiteral(node)) return tagsOfMembers(node.getMembers())

  if (Node.isTypeReference(node)) {
    const decl = resolveDeclaration(node.getTypeName())
    if (decl == null || seen.has(decl)) return undefined
    if (Node.isInterfaceDeclaration(decl)) return tagsOfMembers(decl.getMembers())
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
        if (more == null || [...more].some(v => values.has(v))) out.delete(prop)
        else for (const v of more) values.add(v)
      }
    }
    return out
  }

  return undefined
}

function tagsOfMembers(members: Array<TypeElementTypes>): Tags {
  const out: Tags = new Map()
  for (const member of members) {
    if (!Node.isPropertySignature(member) || member.hasQuestionToken()) continue
    const name = propertyName(member)
    const typeNode = member.getTypeNode()
    const literal = typeNode == null ? undefined : literalText(unparenthesize(typeNode))
    if (name != null && literal != null) out.set(name, new Set([literal]))
  }
  return out
}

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
      if (name === 'Record') return ['object']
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
}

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

/** The hole shares a position with values of `kinds`, which only the `allowUnlawful` option accepts. */
function unlawful(node: Node, kinds: Array<RuntimeKind>, ctx: Context): DeriveError {
  const hole = ctx.hole.getName()
  const what = [...new Set(kinds)].map(kind => kindNames[kind]).join(' or ')
  return new DeriveError(
    `"${node.getText()}" is not a lawful functor position: when ${hole} is itself ${what}, or f returns ${what}, the value is mistaken for the other member and a later map leaves it alone, so mapping twice differs from mapping once with the composed function. Wrap ${hole} in an object (for example Option), or run with --allow-unlawful to accept this`,
    node
  )
}

/**
 * Turns declarations into {@link Shape}s. Nothing is inlined or substituted: a reference to another generic type
 * becomes an {@link App}, to be resolved to an instance or a derived helper when code is generated.
 */
export class Analyzer {
  private readonly cache = new Map<Decl, Map<number, Derivation>>()
  private readonly names = new Set<string>()
  private readonly allowUnlawful: boolean

  /** With `allowUnlawful`, the hole may share a position with null, undefined, primitives and arrays. */
  constructor(allowUnlawful = false) {
    this.allowUnlawful = allowUnlawful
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
    const typeParams = decl.getTypeParameters()
    const hole = typeParams[holeIndex]
    if (hole == null) throw new DeriveError(`${typeName} has no type parameter at index ${holeIndex}`, decl)
    for (const typeParam of typeParams) {
      if (typeParam.getConstraint() != null) {
        throw new DeriveError(
          `${typeName}: constrained type parameters are not supported (${typeParam.getText()})`,
          typeParam
        )
      }
    }
    if (Node.isInterfaceDeclaration(decl) && decl.getExtends().length > 0) {
      throw new DeriveError(`${typeName}: interfaces with an extends clause are not supported`, decl)
    }

    let name = holeIndex === typeParams.length - 1 ? typeName : `${typeName}Over${hole.getName()}`
    for (let i = 2; this.names.has(name); i++) name = `${name.replace(/_\d+$/, '')}_${i}`
    this.names.add(name)

    const derivation: Derivation = {
      decl,
      holeIndex,
      hole,
      name,
      typeName,
      params: typeParams.map(p => p.getName()),
      shape: { kind: 'Const' }
    }
    // Register before analysing the body, so that recursive references find this entry.
    byHole.set(holeIndex, derivation)

    const ctx: Context = { hole, discriminator: readTags(decl, 'discriminator')[0] }
    derivation.shape = Node.isInterfaceDeclaration(decl)
      ? this.struct(decl, decl.getMembers(), ctx)
      : this.shape(decl.getTypeNodeOrThrow(), ctx)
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
      for (const param of node.getParameters()) {
        if (mentions(param, ctx.hole)) {
          throw new DeriveError(
            `${ctx.hole.getName()} occurs in a function parameter (a contravariant position); no Covariant, Foldable or Traversable instance exists`,
            param
          )
        }
      }
      return {
        kind: 'Fn',
        node,
        thunk: node.getParameters().length === 0,
        ret: this.shape(node.getReturnTypeNodeOrThrow(), ctx)
      }
    }

    throw new DeriveError(`Unsupported type syntax (${node.getKindName()}): ${node.getText()}`, node)
  }

  private reference(node: TypeReferenceNode, ctx: Context): Shape {
    if (isReferenceTo(node, ctx.hole)) return { kind: 'Hole' }

    const args = node.getTypeArguments()
    const indices = args.flatMap((arg, i) => (mentions(arg, ctx.hole) ? [i] : []))
    if (indices.length !== 1) {
      throw new DeriveError(
        `${ctx.hole.getName()} occurs in ${indices.length} type arguments of ${node.getText()}; only one is supported`,
        node
      )
    }
    const paramIndex = indices[0]

    const decl = resolveDeclaration(node.getTypeName())
    const isDecl = decl != null && (Node.isTypeAliasDeclaration(decl) || Node.isInterfaceDeclaration(decl))
    const typeParams = isDecl ? decl.getTypeParameters() : []
    const external = decl == null || isExternal(decl.getSourceFile())

    const target: Target = {
      typeName: isDecl ? decl.getName() : node.getTypeName().getText().split('.').pop()!,
      paramIndex,
      paramName: typeParams[paramIndex]?.getName(),
      isLastParam: isDecl ? paramIndex === typeParams.length - 1 : paramIndex === args.length - 1,
      external,
      sourcePath: decl?.getSourceFile().getFilePath(),
      decl: isDecl && !external ? decl : null,
      local: isDecl && !external ? () => this.derivation(decl, paramIndex) : null
    }

    return { kind: 'App', node, target, arg: this.shape(args[paramIndex], ctx) }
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
          `Unsupported member (${member.getKindName()}); use a property with a plain name: ${member.getText()}`,
          member
        )
      }

      const typeNode = member.getTypeNodeOrThrow()
      const shape = this.shape(typeNode, ctx)
      if (member.hasQuestionToken() && shape.kind === 'Hole' && !this.allowUnlawful)
        throw unlawful(member, ['undefined'], ctx)
      fields.push({ name, optional: member.hasQuestionToken(), node: typeNode, shape })
    }

    return { kind: 'Struct', node, fields }
  }

  /**
   * An intersection of object types is one Struct with the fields of them all. A member that is a reference to
   * another type that mentions the hole is not looked into: it becomes a field without a name, rebuilt as a whole.
   */
  private intersection(node: IntersectionTypeNode, ctx: Context): Shape {
    const fields: Array<Field> = []
    const names = new Map<string, boolean>()

    for (const member of node.getTypeNodes()) {
      const props = membersOf(member)
      if (props == null || props.some(prop => propertyName(prop) == null)) {
        throw new DeriveError(
          `Unsupported member of an intersection: "${member.getText()}"; only object types, interfaces and aliases of them, with plainly named properties, can be intersected`,
          member
        )
      }

      const written = Node.isTypeLiteral(unparenthesize(member))
      for (const prop of props) {
        const name = propertyName(prop)!
        const holey = mentions(written ? prop : member, ctx.hole)
        if (names.has(name) && (holey || names.get(name))) {
          throw new DeriveError(
            `Property "${name}" is in more than one member of this intersection, and ${ctx.hole.getName()} occurs in it; such an overlap is not supported`,
            member
          )
        }
        names.set(name, holey)
      }

      const shape = this.shape(member, ctx)
      if (shape.kind === 'Struct') fields.push(...shape.fields)
      else if (shape.kind !== 'Const') fields.push({ name: null, optional: false, node: member, shape })
    }

    if (fields.filter(field => field.name == null).length > 1) {
      throw new DeriveError(
        `More than one member of this intersection is a reference to a type that mentions ${ctx.hole.getName()}; write all but one of them out as object types`,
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
    if (inner.kind === 'Hole' && !this.allowUnlawful) throw unlawful(node, kinds, ctx)
    return { kind: 'Choice', node, cases: [{ kinds, shape: { kind: 'Const' } }], rest: inner }
  }

  /**
   * Tell the members of a union apart: by a literal-typed property when they are all objects, and otherwise by what
   * they are at runtime, with the objects among them as what is left. With `allowUnlawful` the hole itself may be what is left.
   */
  private discriminate(node: TypeNode, all: Array<TypeNode>, ctx: Context): Shape {
    const members = all.filter(member => !isReferenceTo(member, ctx.hole))
    const bare = members.length < all.length
    if (members.length === 0) return { kind: 'Hole' }
    const kinds = members.map(member => {
      const result = kindsOf(member, new Set())
      if (result == null) {
        throw new DeriveError(
          `Cannot tell the members of this union apart at runtime: "${member.getText()}" is not an object type, a primitive or an array`,
          member
        )
      }
      return result
    })
    const objects = members.filter((_, i) => kinds[i][0] === 'object')
    if (bare) {
      if (objects.length > 0) {
        throw new DeriveError(
          `Cannot tell the members of this union apart at runtime: ${ctx.hole.getName()} can be anything, and so can only stand next to null, undefined, primitives and arrays, not next to the object type "${objects[0].getText()}"`,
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
      throw new DeriveError(
        `Cannot tell the members of this union apart at runtime: more than one of them can be ${kindNames[clash]}`,
        node
      )
    }

    if (bare && !this.allowUnlawful) throw unlawful(node, kinds.flat() as Array<RuntimeKind>, ctx)

    let rest: Shape = { kind: 'Const' }
    if (bare) rest = { kind: 'Hole' }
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
        throw new DeriveError(
          `Cannot tell the members of this union apart at runtime: "${member.getText()}" is not an object type`,
          member
        )
      }
      return result
    })

    const candidates = [...tags[0].keys()].filter(prop => {
      const seen = new Set<string>()
      return tags.every(memberTags => {
        const values = memberTags.get(prop)
        if (values == null || [...values].some(v => seen.has(v))) return false
        for (const v of values) seen.add(v)
        return true
      })
    })

    let tag: string | undefined
    if (ctx.discriminator != null) {
      if (!candidates.includes(ctx.discriminator)) {
        throw new DeriveError(`"${ctx.discriminator}" does not discriminate the members of this union`, node)
      }
      tag = ctx.discriminator
    } else {
      tag = preferredTags.find(prop => candidates.includes(prop)) ?? candidates[0]
    }
    if (tag == null) {
      throw new DeriveError(
        'Cannot tell the members of this union apart at runtime: they share no literal-typed property with distinct values',
        node
      )
    }

    const discriminator = tag
    return {
      kind: 'Union',
      node,
      tag: discriminator,
      cases: members.map((member, i) => ({
        values: [...tags[i].get(discriminator)!],
        shape: this.shape(member, ctx)
      }))
    }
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
