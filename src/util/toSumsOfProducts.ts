import {
  Node,
  type TypeAliasDeclaration,
  type TypeLiteralNode,
  type TypeNode,
  type TypeReferenceNode,
  type UnionTypeNode
} from 'ts-morph'
import { type FindHoleIndexResult, findHoleIndex } from './findHoleIndex.ts'

export interface SumOfProducts {
  holeIndex: number
  // array: [TypeReferenceNode, string[] | null] | null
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
  compositions: string[] | null
}

export function toSumsOfProducts(
  decl: TypeAliasDeclaration,
  holeIndex: number
): Map<TypeAliasDeclaration, SumOfProducts> {
  const unmerged = new Map<TypeAliasDeclaration, UnmergedSumOfProducts>()

  let state = init(unmerged, decl)
  for (const decl of state.tyAliasDeclsToExpand) {
    expand(state, decl, holeIndex)
    state = reset(state)
  }

  return merge(state, unmerged)
}

interface UnmergedSumOfProducts {
  holeIndex: number
  // array: [TypeReferenceNode, string[] | null] | null
  objects: Map<
    TypeLiteralNode | TypeReferenceNode,
    [
      originalTyNode: TypeLiteralNode | TypeReferenceNode,
      {
        discriminators: Array<[discriminator: string, value: string]>
        compositions: Array<[prop: string, types: string[]]> | string[]
      }
    ]
  >
}

interface State {
  /** Detects cycles by keeping track of {@link TypeAliasDeclaration}s that are being expanded. */
  expanding: Set<TypeAliasDeclaration>

  /** Caches already expanded {@link TypeAliasDeclaration}s. */
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>

  /** Tracks {@link TypeAliasDeclaration}s to expand. */
  tyAliasDeclsToExpand: Set<TypeAliasDeclaration>

  /**
   * Tracks {@link TypeNode}s to expand for the current {@link TypeAliasDeclaration}, maintaining their association to
   * some original {@link TypeLiteralNode} or {@link TypeReferenceNode}, if any.
   *
   * For example, when expanding the union type `Foo<A>` in the following code block, we want to expand
   * `{ case: 1, a: A }` and `{ case: 2, a: A }` while maintaining their associations to `Case1<A>` and `Case2<A>`. This
   * split structure allows us to (1) expand types and discover discriminators, while also (2) remembering the original
   * type so that we can reuse its type instances.
   *
   * ```
   * type Foo<A> = Case1<A> | Case2<A>
   * type Case1<A> = { case: 1, a: A }
   * type Case2<A> = { case: 2, a: A }
   * ```
   */
  tyNodesToExpand: Array<[originalTyNode: TypeLiteralNode | TypeReferenceNode | null, tyNodeToExpand: TypeNode]>

  /** Caches the results of {@link findHoleIndex}. */
  holeIndices: Map<TypeAliasDeclaration, FindHoleIndexResult>
}

function init(
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts> = new Map(),
  decl?: TypeAliasDeclaration
): State {
  return {
    expanding: new Set(),
    expanded,
    tyAliasDeclsToExpand: new Set(decl == null ? [] : [decl]),
    tyNodesToExpand: [],
    holeIndices: new Map()
  }
}

function reset(state: State): State {
  return { ...state, tyNodesToExpand: [] }
}

function getTyArgStrAtHoleIndex(decl: TypeAliasDeclaration, holeIndex: number): string {
  const tyParamDecl = decl.getTypeParameters()[holeIndex]
  if (tyParamDecl == null) {
    throw new Error(`No type parameter at hole index ${holeIndex} in ${decl.getText()}`)
  }
  return tyParamDecl.getText()
}

/**
 * Expand a {@link TypeAliasDeclaration}. This means we
 *
 *   1. visit each constituent {@link TypeNode} of the {@link TypeAliasDeclaration}.
 *   2. expand each {@link TypeLiteralNode}, {@link TypeReferenceNode}, and {@link UnionTypeNode}.
 *   3. update {@link State} to include not just the {@link TypeAliasDeclaration} but any of its dependencies.
 *   4. return the expanded `decl` as an {@link UnmergedSumOfProducts}.
 *
 */
function expand(state: State, decl: TypeAliasDeclaration, holeIndex: number): UnmergedSumOfProducts {
  let result = state.expanded.get(decl)
  if (result != null) {
    return result
  }

  if (state.expanding.has(decl)) {
    throw new Error('Programming error (cycle)')
  }
  state.expanding.add(decl)

  state.holeIndices.set(decl, { type: 'one', holeIndex })
  state.tyNodesToExpand.push([null, decl.getTypeNodeOrThrow()])

  const objects: UnmergedSumOfProducts['objects'] = new Map()
  const tyArgStr = getTyArgStrAtHoleIndex(decl, holeIndex)

  for (const [originalTyNode, tyNodeToExpand] of state.tyNodesToExpand) {
    if (Node.isTypeLiteral(tyNodeToExpand)) {
      expandTypeLiteral(state, objects, originalTyNode, tyNodeToExpand, tyArgStr)
      continue
    }

    if (Node.isTypeReference(tyNodeToExpand)) {
      expandTypeReference(state, objects, originalTyNode, tyNodeToExpand, tyArgStr)
      continue
    }

    if (Node.isUnionTypeNode(tyNodeToExpand)) {
      expandUnionType(state, originalTyNode, tyNodeToExpand)
      continue
    }

    throw new Error(`Unable to handle type of kind ${tyNodeToExpand.getKindName()}`)
  }

  result = { holeIndex, objects }
  state.expanded.set(decl, result)
  return result
}

/**
 * Expand a {@link TypeLiteralNode}. This means we
 *
 *   1. visit each property.
 *   2. recursively expand any {@link TypeReference}s.
 *   3. collect {@link LiteralTypeNode}s (potential discriminators).
 *   4. save the info in `objects` for the {@link TypeAliasDeclaration} we're working on.
 *
 */
function expandTypeLiteral(
  state: State,
  objects: UnmergedSumOfProducts['objects'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeLiteralNode,
  tyArgStr: string
): void {
  const discriminators: Array<[discriminator: string, value: string]> = []
  const compositions: Array<[prop: string, types: string[]]> = []

  for (const prop of tyNode.getProperties()) {
    const propName = prop.getName()
    const propValue = prop.getTypeNodeOrThrow()

    // Type Arguments
    if (Node.isTypeReference(propValue)) {
      const types = expandTypeReferenceInTypeLiteral(state, propValue, tyArgStr)
      if (types != null) {
        compositions.push([propName, types])
      }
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

  if (objects.has(tyNode)) {
    throw new Error('Programming error')
  }
  objects.set(tyNode, [pickTyNode(originalTyNode, tyNode)!, { discriminators, compositions }])
}

function expandTypeReferenceInTypeLiteral(state: State, tyNode: TypeReferenceNode, tyArgStr: string): string[] | null {
  const compositions: string[] = []

  const tyNodes: TypeNode[] = [tyNode]
  for (const tyNode of tyNodes) {
    if (!Node.isTypeReference(tyNode)) {
      throw new Error(`Unsupported ${tyNode.getKindName()}`)
    }

    const ty = tyNode.getType().getTargetType() ?? tyNode.getType()

    if (ty.isTypeParameter()) {
      if (ty.getText() !== tyArgStr) {
        return null
      } else {
        return compositions
      }
    }

    const typeNodeName = tyNode.getTypeName().getText()
    compositions.push(typeNodeName)

    let holeIndex = -1

    // TODO(mroberts): Here, we need to look up in state what we've already created.
    if (typeNodeName === 'Array' || typeNodeName === 'ReadonlyArray') {
      holeIndex = 0
    } else if (Node.isTypeReference(tyNode)) {
      const findHoleIndexResult = findHoleIndex(tyNode, tyArgStr, state.holeIndices)
      if (findHoleIndexResult.type === 'none') {
        return null
      } else if (findHoleIndexResult.type === 'many') {
        throw new Error(
          `Multiple holes (${[...findHoleIndexResult.holeIndices].join(', ')}) found for type ${tyNode.getText()}`
        )
      }
      holeIndex = findHoleIndexResult.holeIndex

      const decl = ty.getAliasSymbol()?.getDeclarations()[0]
      if (!Node.isTypeAliasDeclaration(decl)) {
        throw new Error(`Failed to find type alias declaration for ${tyNode.getText()}`)
      }

      state.tyAliasDeclsToExpand.add(decl)
    }

    const tyArg = tyNode.getTypeArguments()[holeIndex]
    if (tyArg == null) {
      throw new Error(`Missing type argument at hole index ${holeIndex}`)
    }
    tyNodes.push(tyArg)
  }

  return compositions
}

/**
 * Expand a {@link TypeReferenceNode}. This means we
 *
 *   1. recursively unwrap the {@link TypeReferenceNode} and its type arguments.
 *   2. recursively {@link expand} {@link TypeAliasDeclaration}s referred to by type arguments.
 *   3. terminate as soon as we encounter a type parameter.
 *   4. save the info in `objects` for the {@link TypeAliasDeclaration} we're working on.
 *
 */
function expandTypeReference(
  state: State,
  objects: UnmergedSumOfProducts['objects'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeReferenceNode,
  tyArgStr: string
): string[] | null {
  const compositions: string[] = []

  const tyNodes: TypeNode[] = [tyNode]
  for (const tyNode of tyNodes) {
    if (!Node.isTypeReference(tyNode)) {
      throw new Error(`Unsupported ${tyNode.getKindName()}`)
    }

    const ty = tyNode.getType().getTargetType() ?? tyNode.getType()

    if (ty.isTypeParameter()) {
      if (ty.getText() !== tyArgStr) {
        return null
      } else {
        return compositions
      }
    }

    const typeNodeName = tyNode.getTypeName().getText()
    compositions.push(typeNodeName)

    let holeIndex = -1

    // TODO(mroberts): Here, we need to look up in state what we've already created.
    if (typeNodeName === 'Array' || typeNodeName === 'ReadonlyArray') {
      holeIndex = 0

      if (tyNodes.length === 1) {
        // FIXME
        objects.set(tyNode, [pickTyNode(originalTyNode, tyNode)!, { discriminators: [], compositions }])
      }
    } else if (Node.isTypeReference(tyNode)) {
      const findHoleIndexResult = findHoleIndex(tyNode, tyArgStr, state.holeIndices)
      if (findHoleIndexResult.type === 'none') {
        return null
      } else if (findHoleIndexResult.type === 'many') {
        throw new Error(
          `Multiple holes (${[...findHoleIndexResult.holeIndices].join(', ')}) found for type ${tyNode.getText()}`
        )
      }
      holeIndex = findHoleIndexResult.holeIndex

      const decl = ty.getAliasSymbol()?.getDeclarations()[0]
      if (!Node.isTypeAliasDeclaration(decl)) {
        throw new Error(`Failed to find type alias declaration for ${tyNode.getText()}`)
      }

      const result = expand(reset(state), decl, holeIndex)
      if (tyNodes.length === 1) {
        combine(objects, pickTyNode(originalTyNode, tyNode)!, result.objects)
      }
    }

    const tyArg = tyNode.getTypeArguments()[holeIndex]
    if (tyArg == null) {
      throw new Error(`Missing type argument at hole index ${holeIndex}`)
    }
    tyNodes.push(tyArg)
  }

  return compositions
}

/**
 * Expand a {@link UnionTypeNode}. This means we enqueue each constituent {@link TypeNode} to be expanded.
 */
function expandUnionType(
  state: State,
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: UnionTypeNode
): void {
  for (const unionTyNode of tyNode.getTypeNodes()) {
    state.tyNodesToExpand.push([pickTyNode(originalTyNode, unionTyNode), unionTyNode])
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

function merge(
  state: State,
  input: Map<TypeAliasDeclaration, UnmergedSumOfProducts>
): Map<TypeAliasDeclaration, SumOfProducts> {
  const output = new Map<TypeAliasDeclaration, SumOfProducts>()

  for (const [decl, sumOfProducts] of input) {
    const holeIndex = state.holeIndices.get(decl)
    if (holeIndex?.type !== 'one') {
      throw new Error(`Failed to get hole index for type ${decl.getText()}`)
    }

    const tyArgStr = getTyArgStrAtHoleIndex(decl, holeIndex.holeIndex)
    const objects = mergeCases(sumOfProducts.objects, tyArgStr)

    output.set(decl, { ...sumOfProducts, objects })
  }

  return output
}

function mergeCases(objects: UnmergedSumOfProducts['objects'], tyArgStr: string): SumOfProducts['objects'] {
  // Zero Type Literals
  if (objects.size === 0) {
    throw new Error('No type literals?')
  }

  // Singular Type Literal
  if (objects.size === 1) {
    const [_, [originalTyNode, { compositions }]] = [...objects][0]
    if (Node.isTypeLiteral(originalTyNode)) {
      return {
        kind: 'TypeLiteral',
        tyNode: originalTyNode,
        compositions: compositions as Array<[prop: string, types: string[]]>
      }
    } else {
      return {
        kind: 'TypeReference',
        tyNode: originalTyNode,
        // FIXME(mroberts): Feels wasteful.
        compositions: expandTypeReference(init(), new Map(), null, originalTyNode, tyArgStr)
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
        tyNodes.push({
          kind: 'TypeReference',
          tyNode: originalTyNode,
          // FIXME(mroberts): Feels wasteful.
          compositions: expandTypeReference(init(), new Map(), null, originalTyNode, tyArgStr)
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
