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
    | TypeLiteralWithCompositions
    | TypeReferenceWithCompositions
    | [discriminator: string, tyNodes: Map<string, TypeLiteralWithCompositions | TypeReferenceWithCompositions>]
}

export interface TypeLiteralWithCompositions {
  kind: 'TypeLiteral'
  tyNode: TypeLiteralNode
  compositions: Array<[prop: string, types: string[]]>
}

export interface TypeReferenceWithCompositions {
  kind: 'TypeReference'
  tyNode: TypeReferenceNode
  compositions: string[]
}

export function toSumsOfProducts(decl: TypeAliasDeclaration): Map<TypeAliasDeclaration, SumOfProducts> {
  const unmerged = new Map<TypeAliasDeclaration, UnmergedSumOfProducts>()
  expand(decl, new Set(), unmerged)
  return merge(unmerged)
}

interface UnmergedSumOfProducts {
  objects: Map<
    TypeLiteralNode,
    [
      originalTyNode: TypeLiteralNode | TypeReferenceNode,
      {
        discriminators: Array<[discriminator: string, value: string]>
        compositions: Array<[prop: string, types: string[]]> | string[]
      }
    ]
  >
}

function expand(
  decl: TypeAliasDeclaration,
  expanding: Set<TypeAliasDeclaration>,
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>
): UnmergedSumOfProducts {
  let result = expanded.get(decl)
  if (result != null) {
    return result
  }
  if (expanding.has(decl)) {
    throw new Error('Programming error (cycle)')
  }
  expanding.add(decl)

  const objects: UnmergedSumOfProducts['objects'] = new Map()

  const tyNodeAndOriginalTyNodes: Array<[TypeLiteralNode | TypeReferenceNode | null, TypeNode]> = [
    [null, decl.getTypeNodeOrThrow()]
  ]

  for (const [originalTyNode, tyNode] of tyNodeAndOriginalTyNodes) {
    if (Node.isTypeLiteral(tyNode)) {
      expandTypeLiteral(expanding, expanded, objects, originalTyNode, tyNode)
      continue
    }

    if (Node.isTypeReference(tyNode)) {
      expandTypeReference(expanding, expanded, objects, originalTyNode, tyNode)
      continue
    }

    if (Node.isUnionTypeNode(tyNode)) {
      expandUnionType(tyNodeAndOriginalTyNodes, originalTyNode, tyNode)
      continue
    }

    throw new Error(`Unable to handle type of kind ${tyNode.getKindName()}`)
  }

  result = { objects }
  expanded.set(decl, result)
  return result
}

function expandTypeLiteral(
  expanding: Set<TypeAliasDeclaration>,
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>,
  objects: UnmergedSumOfProducts['objects'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeLiteralNode
): void {
  const discriminators: Array<[discriminator: string, value: string]> = []
  const compositions: Array<[prop: string, types: string[]]> = []

  for (const prop of tyNode.getProperties()) {
    const propName = prop.getName()
    const propValue = prop.getTypeNodeOrThrow()

    // Type Arguments
    if (Node.isTypeReference(propValue)) {
      const types = expandTypeReference(expanding, expanded, new Map(), null, propValue)
      compositions.push([propName, types])
    }

    // Discriminator
    if (!Node.isLiteralTypeNode(propValue)) {
      continue
    }

    // TODO(mroberts): Support this.
    if (prop.getQuestionTokenNode() != null) {
      continue
    }

    const value = propValue.getLiteral().getText()

    discriminators.push([propName, value])
  }

  objects.set(tyNode, [pickTyNode(originalTyNode, tyNode)!, { discriminators, compositions }])
}

function expandTypeReference(
  expanding: Set<TypeAliasDeclaration>,
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>,
  objects: UnmergedSumOfProducts['objects'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeReferenceNode
): string[] {
  if (tyNode.getType().isTypeParameter()) {
    return []
  }

  const decl = tyNode.getType().getAliasSymbol()?.getDeclarations()[0]
  if (!Node.isTypeAliasDeclaration(decl)) {
    throw new Error(`Failed to find type alias declaration for ${tyNode.getText()}`)
  }

  const compositions: string[] = [tyNode.getTypeName().getText()]

  if (!expanding.has(decl)) {
    const result = expand(decl, expanding, expanded)
    combine(objects, pickTyNode(originalTyNode, tyNode)!, result.objects)
  }

  // TODO(mroberts): Check only a specific hole?
  for (const tyArg of tyNode.getTypeArguments()) {
    const tyArgs = [tyArg]
    for (const tyArg of tyArgs) {
      if (!Node.isTypeReference(tyArg)) {
        throw new Error(`Unsupported ${tyArg.getKindName()}`)
      }

      if (tyArg.getType().isTypeParameter()) {
        continue
      }

      compositions.push(tyArg.getTypeName().getText())

      for (const tyNode of tyArg.getTypeArguments()) {
        tyArgs.push(tyNode)
      }

      const decl = tyArg.getType().getAliasSymbol()?.getDeclarations()[0]
      if (Node.isTypeAliasDeclaration(decl)) {
        if (!expanding.has(decl)) {
          expand(decl, expanding, expanded)
        }
        continue
      }

      throw new Error(`Failed to find type alias declaration for ${tyArg.getText()}`)
    }
  }

  return compositions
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
    const [tyNode, [_, { compositions }]] = [...objects][0]
    if (Node.isTypeLiteral(tyNode)) {
      return { kind: 'TypeLiteral', tyNode, compositions: compositions as Array<[prop: string, types: string[]]> }
    } else {
      // FIXME
      // return { kind: 'TypeReference', tyNode, compositions: compositions as string[] }
      return {
        kind: 'TypeReference',
        tyNode,
        compositions: expandTypeReference(new Set(), new Map(), new Map(), null, tyNode)
      }
    }
  }

  // Multiple Type Literals
  const discriminatorToValuesToOriginalTyNodes = new Map<
    string,
    Map<string, Array<TypeLiteralWithCompositions | TypeReferenceWithCompositions>>
  >()
  for (const [_, [originalTyNode, { discriminators, compositions }]] of objects) {
    for (const [discriminator, value] of discriminators) {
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

      if (Node.isTypeLiteral(originalTyNode)) {
        tyNodes.push({
          kind: 'TypeLiteral',
          tyNode: originalTyNode,
          compositions: compositions as Array<[prop: string, types: string[]]>
        })
      } else {
        // FIXME
        // tyNodes.push({ kind: 'TypeReference', tyNode: originalTyNode, compositions: compositions as string[] })
        tyNodes.push({
          kind: 'TypeReference',
          tyNode: originalTyNode,
          compositions: expandTypeReference(new Set(), new Map(), new Map(), null, originalTyNode)
        })
      }
    }
  }

  inner: for (const [discriminator, valuesToTyNodes] of discriminatorToValuesToOriginalTyNodes) {
    const originalTyNodes = new Map<string, TypeLiteralWithCompositions | TypeReferenceWithCompositions>()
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
