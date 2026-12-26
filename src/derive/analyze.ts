import {
  type EntityName,
  type Identifier,
  Node,
  type SourceFile,
  SyntaxKind,
  type TypeElementTypes,
  type TypeNode,
  type TypeParameterDeclaration,
  type TypeReferenceNode
} from 'ts-morph'

import type { Decl, Derivation, Field, Shape, Target } from './Shape.ts'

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

interface Context {
  hole: TypeParameterDeclaration
  discriminator: string | undefined
}

/**
 * Turns declarations into {@link Shape}s. Nothing is inlined or substituted: a reference to another generic type
 * becomes an {@link App}, to be resolved to an instance or a derived helper when code is generated.
 */
export class Analyzer {
  private readonly cache = new Map<Decl, Map<number, Derivation>>()
  private readonly names = new Set<string>()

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
      return { kind: 'Fn', node, ret: this.shape(node.getReturnTypeNodeOrThrow(), ctx) }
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
      fields.push({ name, optional: member.hasQuestionToken(), node: typeNode, shape: this.shape(typeNode, ctx) })
    }

    return { kind: 'Struct', node, fields }
  }

  private tuple(node: TypeNode, elements: Array<TypeNode>, ctx: Context): Shape {
    const elems = elements.map(element => {
      let inner = element
      if (Node.isNamedTupleMember(inner)) {
        if (inner.hasQuestionToken() || inner.getDotDotDotToken() != null) {
          throw new DeriveError('Optional and rest tuple elements are not supported', element)
        }
        inner = inner.getTypeNode()
      }
      if (inner.getKind() === SyntaxKind.OptionalType || inner.getKind() === SyntaxKind.RestType) {
        throw new DeriveError('Optional and rest tuple elements are not supported', element)
      }
      return this.shape(inner, ctx)
    })
    return { kind: 'Tuple', node, elems }
  }

  private union(node: TypeNode, ctx: Context): Shape {
    const members = flattenUnion(node)
    const rest = members.filter(member => !isNullish(member))
    const inner = rest.length === 1 ? this.shape(rest[0], ctx) : this.taggedUnion(node, rest, ctx)
    if (rest.length === members.length) return inner
    const nulls = (['null', 'undefined'] as const).filter(text =>
      members.some(m => isNullish(m) && m.getText() === text)
    )
    return { kind: 'Nullable', node, nulls, inner }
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
    local: null
  }
}
