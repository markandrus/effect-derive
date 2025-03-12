import {
  Node,
  type TypeAliasDeclaration,
  type TypeLiteralNode,
  type TypeNode,
  type TypeReferenceNode,
  type UnionTypeNode
} from 'ts-morph'

export interface SumOfProducts {
  objects:
    | TypeLiteralNode
    | TypeReferenceNode
    | [discriminator: string, tyNodes: Map<string, TypeLiteralNode | TypeReferenceNode>]
}

export function toSumsOfProducts(decl: TypeAliasDeclaration): Map<TypeAliasDeclaration, SumOfProducts> {
  const unmerged = new Map<TypeAliasDeclaration, UnmergedSumOfProducts>()
  expand(decl, unmerged)
  return merge(unmerged)
}

interface UnmergedSumOfProducts {
  objects: Map<
    TypeLiteralNode,
    [originalTyNode: TypeLiteralNode | TypeReferenceNode, discriminators: Array<[discriminator: string, value: string]>]
  >
}

function expand(
  decl: TypeAliasDeclaration,
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>
): UnmergedSumOfProducts {
  const objects: UnmergedSumOfProducts['objects'] = new Map()

  const tyNodeAndOriginalTyNodes: Array<[TypeLiteralNode | TypeReferenceNode | null, TypeNode]> = [
    [null, decl.getTypeNodeOrThrow()]
  ]

  for (const [originalTyNode, tyNode] of tyNodeAndOriginalTyNodes) {
    if (Node.isTypeLiteral(tyNode)) {
      expandTypeLiteral(objects, originalTyNode, tyNode)
      continue
    }

    if (Node.isTypeReference(tyNode)) {
      if (expandTypeReference(expanded, objects, originalTyNode, tyNode)) {
        continue
      }
    }

    if (Node.isUnionTypeNode(tyNode)) {
      expandUnionType(tyNodeAndOriginalTyNodes, originalTyNode, tyNode)
      continue
    }

    throw new Error(`Unable to handle type of kind ${tyNode.getKindName()}`)
  }

  const result = { objects }
  expanded.set(decl, result)
  return result
}

function expandTypeLiteral(
  objects: UnmergedSumOfProducts['objects'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeLiteralNode
): void {
  const discriminators: Array<[discriminator: string, value: string]> = []
  for (const prop of tyNode.getProperties()) {
    if (prop.getQuestionTokenNode() != null) {
      continue
    }

    const propValue = prop.getTypeNodeOrThrow()
    if (!Node.isLiteralTypeNode(propValue)) {
      continue
    }

    const value = propValue.getLiteral().getText()

    discriminators.push([prop.getName(), value])
  }

  objects.set(tyNode, [pickTyNode(originalTyNode, tyNode)!, discriminators])
}

function expandTypeReference(
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>,
  objects: UnmergedSumOfProducts['objects'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeReferenceNode
): boolean {
  const decl = tyNode.getType().getAliasSymbol()?.getDeclarations()[0]
  if (!Node.isTypeAliasDeclaration(decl)) {
    return false
  }

  let result = expanded.get(decl)
  if (result == null) {
    result = expand(decl, expanded)
  }

  combine(objects, pickTyNode(originalTyNode, tyNode)!, result.objects)

  return true
}

function expandUnionType(
  tyNodeAndOriginalTyNodes: Array<[TypeLiteralNode | TypeReferenceNode | null, TypeNode]>,
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: UnionTypeNode
): void {
  for (const unionTyNode of tyNode.getTypeNodes()) {
    tyNodeAndOriginalTyNodes.push([pickTyNode(originalTyNode, unionTyNode), unionTyNode])
  }
}

function pickTyNode(
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeNode
): TypeLiteralNode | TypeReferenceNode | null {
  if (originalTyNode != null) {
    return originalTyNode
  }

  if (Node.isTypeLiteral(tyNode) || Node.isTypeReference(tyNode)) {
    return tyNode
  }

  return null
}

function combine(
  left: UnmergedSumOfProducts['objects'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode,
  right: UnmergedSumOfProducts['objects']
): void {
  for (const [tyLiteralNode, [_, discriminators]] of right) {
    if (left.has(tyLiteralNode)) {
      throw new Error(`Type is already present: ${tyLiteralNode.getText()}`)
    }
    left.set(tyLiteralNode, [originalTyNode, discriminators])
  }
}

function merge(input: Map<TypeAliasDeclaration, UnmergedSumOfProducts>): Map<TypeAliasDeclaration, SumOfProducts> {
  const output = new Map<TypeAliasDeclaration, SumOfProducts>()

  for (const [decl, sumOfProducts] of input) {
    const objects = mergeCases(sumOfProducts.objects)
    output.set(decl, { ...sumOfProducts, objects })
  }

  return output
}

function mergeCases(objects: UnmergedSumOfProducts['objects']): SumOfProducts['objects'] {
  // Zero Type Literals
  if (objects.size === 0) {
    throw new Error('No type literals?')
  }

  // Singular Type Literal
  if (objects.size === 1) {
    return [...objects.keys()][0]
  }

  // Multiple Type Literals
  const discriminatorToValuesToOriginalTyNodes = new Map<
    string,
    Map<string, Array<TypeLiteralNode | TypeReferenceNode>>
  >()
  for (const [_, [originalTyNode, discriminatorsAndValues]] of objects) {
    for (const [discriminator, value] of discriminatorsAndValues) {
      let valuesToTyNodes = discriminatorToValuesToOriginalTyNodes.get(discriminator)
      if (valuesToTyNodes == null) {
        valuesToTyNodes = new Map()
        discriminatorToValuesToOriginalTyNodes.set(discriminator, valuesToTyNodes)
      }

      let tyNodes = valuesToTyNodes.get(value)
      if (tyNodes == null) {
        tyNodes = []
        valuesToTyNodes.set(value, tyNodes)
      }

      tyNodes.push(originalTyNode)
    }
  }

  inner: for (const [discriminator, valuesToTyNodes] of discriminatorToValuesToOriginalTyNodes) {
    const originalTyNodes = new Map<string, TypeLiteralNode | TypeReferenceNode>()
    for (const [value, tyNodeArray] of valuesToTyNodes) {
      if (tyNodeArray.length !== 1) {
        continue inner
      }

      originalTyNodes.set(value, tyNodeArray[0])
    }

    if (originalTyNodes.size === objects.size) {
      return [discriminator, originalTyNodes]
    }
  }

  throw new Error('Cannot deduce discriminator')
}
