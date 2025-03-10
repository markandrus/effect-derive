import { Node, type TypeAliasDeclaration, type TypeLiteralNode, type TypeNode, type TypeReferenceNode } from 'ts-morph'

export type GuessDiscriminatorResult =
  | { type: 'necessary'; chosen: string; choices: string[] }
  | { type: 'unnecessary' }
  | { type: 'error' }

export function guessDiscriminator(tyAliasDecl: TypeAliasDeclaration): GuessDiscriminatorResult {
  const tyNode = tyAliasDecl.getTypeNodeOrThrow()
  if (!Node.isUnionTypeNode(tyNode)) {
    return { type: 'unnecessary' }
  }

  const tyNodes = tyNode.getTypeNodes()
  const tyAliasDecls = new Set([tyAliasDecl])
  const candidates = new Map<string, Map<string, TypeNode>>()

  for (const tyNode of tyNodes) {
    if (Node.isTypeLiteral(tyNode)) {
      const error = handleTypeLiteral(candidates, tyNode)
      if (error != null) {
        return error
      }
    } else if (Node.isTypeReference(tyNode)) {
      tyNodes.push(...handleTypeReference(tyAliasDecls, tyNode))
    } else {
      throw new Error(`Expected a TypeLiteral or TypeReference; got ${tyNode.getKindName()}`)
    }
  }

  const choices = Array.from(candidates.keys())

  return choices.length === 0 ? { type: 'error' } : { type: 'necessary', chosen: choices[0], choices }
}

function handleTypeLiteral(
  candidates: Map<string, Map<string, TypeNode>>,
  tyNode: TypeLiteralNode
): GuessDiscriminatorResult | undefined {
  // The first `tyNode` properties we process determine all subsequent properties.
  const propNames = candidates.size === 0 ? tyNode.getProperties().map(prop => prop.getName()) : candidates.keys()

  for (const propName of propNames) {
    const error = handleTypeLiteralProperty(candidates, tyNode, propName)
    if (error != null) {
      return error
    }
  }

  return undefined
}

function handleTypeLiteralProperty(
  candidates: Map<string, Map<string, TypeNode>>,
  tyNode: TypeLiteralNode,
  propName: string
): GuessDiscriminatorResult | undefined {
  const prop = tyNode.getProperty(propName)
  if (prop == null) {
    candidates.delete(propName)
    if (candidates.size === 0) {
      return { type: 'error' }
    }
    return undefined
  }

  if (prop.getQuestionTokenNode() != null) {
    candidates.delete(propName)
    if (candidates.size === 0) {
      return { type: 'error' }
    }
    return undefined
  }

  const propValue = prop.getTypeNodeOrThrow()
  if (!Node.isLiteralTypeNode(propValue)) {
    candidates.delete(propName)
    if (candidates.size === 0) {
      return { type: 'error' }
    }
    return undefined
  }

  let litToTyNode = candidates.get(propName)
  if (litToTyNode == null) {
    litToTyNode = new Map<string, TypeNode>()
    candidates.set(propName, litToTyNode)
  }

  const lit = propValue.getLiteral().getText()

  if (litToTyNode.has(lit)) {
    candidates.delete(propName)
    if (candidates.size === 0) {
      return { type: 'error' }
    }
    return undefined
  }

  litToTyNode.set(lit, tyNode)

  return undefined
}

function handleTypeReference(tyAliasDecls: Set<TypeAliasDeclaration>, tyNode: TypeReferenceNode): TypeNode[] {
  const aliasSymbol = tyNode.getType().getAliasSymbol()
  if (aliasSymbol == null) {
    throw new Error(`Failed to get type alias declaration for ${tyNode.getText()}`)
  }

  const tyAliasDecl = aliasSymbol.getDeclarations()[0]
  if (!Node.isTypeAliasDeclaration(tyAliasDecl)) {
    throw new Error(`Failed to get type alias declaration for ${tyNode.getText()}`)
  }

  if (tyAliasDecls.has(tyAliasDecl)) {
    return []
  }
  tyAliasDecls.add(tyAliasDecl)

  const newTyNode = tyAliasDecl.getTypeNodeOrThrow()

  return Node.isUnionTypeNode(newTyNode) ? newTyNode.getTypeNodes() : [newTyNode]
}
