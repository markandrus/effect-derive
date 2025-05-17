import {
  LiteralTypeNode,
  Node, PropertySignature,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeLiteralNode,
  type TypeNode,
  type TypeReferenceNode,
  type UnionTypeNode
} from 'ts-morph'
import { type FindHoleIndexResult, findHoleIndex } from './findHoleIndex.ts'
import { getTyArgStrAtHoleIndex } from './getTyArgStrAtHoleIndex.ts'

/**
 * An "unmerged" version of {@link SumOfProducts}. This representation is convenient to work with, because it allows us
 * to defer pruning {@link TypeLiteralNode}s that we need to keep around for their discriminators until merging.
 */
export interface UnmergedSumOfProducts {
  /**
   * Here, unlike in {@link SumOfProducts}, {@link holeIndex} can be `null`, because we may be carrying a
   * {@link TypeLiteralNode} or {@link TypeReferenceNode} that (1) does not have a "hole" we care about, but (2) is part
   * of a sum type that we need to discover a discriminator for. Entries will `null` a {@link holeIndex} will be
   * filtered at merge-time.
   */
  holeIndex: number | null

  products: Array<
    | {
        kind: 'TypeReference'
        originalTyNode: TypeReferenceNode
        /** Map from property to value. */
        discriminators: Map<string, string>
        /** Composition of types. */
        composition: string[] | null
      }
    | {
        kind: 'TypeLiteral'
        originalTyNode: TypeLiteralNode
        /** Map from property to value. */
        discriminators: Map<string, string>
        /** Map from property to composition of types. */
        compositions: Map<string, string[]> | null
      }
  >
}

/**
 * State tracked by the {@link expand} function.
 */
export interface State {
  /**
   * The names of any preconfigured {@link TypeReferenceNode}s that do not need to be expanded; for example, built-in
   * types like "Array" and "ReadonlyArray", or user-supplied types.
   */
  preconfigured: Set<string>

  /** Detects cycles by keeping track of {@link TypeAliasDeclaration}s that are being expanded. */
  expanding: Set<TypeAliasDeclaration>

  /** Caches already expanded {@link TypeAliasDeclaration}s. */
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>

  /** Caches the results of {@link findHoleIndex}. */
  holeIndices: Map<string | TypeAliasDeclaration, FindHoleIndexResult>
}

/**
 * Construct an initial {@link State}.
 *
 * @param expanded already expanded {@link TypeAliasDeclaration}s
 * @param decl seeds `tyAliasDeclsToExpand` with an initial {@link TypeAliasDeclaration}
 * @param preconfigured the names of any preconfigured {@link TypeReferenceNode}s that do not need to be expanded; for
 *   example, built-in types like "Array" and "ReadonlyArray", or user-supplied types.
 */
export function init(
  expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts> = new Map(),
  preconfigured?: Set<string>
): State {
  return {
    preconfigured: preconfigured ? new Set(preconfigured) : new Set(),
    expanding: new Set(),
    expanded,
    holeIndices: new Map()
  }
}

export function expand(
  state: State,
  decl: TypeAliasDeclaration,
  holeIndex: number | null
): [UnmergedSumOfProducts, Set<TypeAliasDeclaration>] {
  const tyAliasDeclsToExpand = new Set<TypeAliasDeclaration>()

  // Cache hit.
  let result = state.expanded.get(decl)
  if (result != null) {
    return [result, tyAliasDeclsToExpand]
  }

  // Cycle detection.
  if (state.expanding.has(decl)) {
    throw new Error('Programming error (cycle)')
  }
  state.expanding.add(decl)

  // Cache the hole index and record the type argument's name.
  let tyArgStr: string | null
  if (holeIndex == null) {
    state.holeIndices.set(decl, { type: 'none' })
    tyArgStr = null
  } else {
    state.holeIndices.set(decl, { type: 'one', holeIndex })
    tyArgStr = getTyArgStrAtHoleIndex(decl, holeIndex)
  }

  const recursiveResult = expandTypeNode(state, decl.getTypeNodeOrThrow(), tyArgStr)
  const { products } = recursiveResult
  mergeSet(tyAliasDeclsToExpand, recursiveResult.tyAliasDeclsToExpand)

  // Cache the result.
  result = { holeIndex, products }
  state.expanded.set(decl, result)
  return [result, tyAliasDeclsToExpand]
}

interface ExpandTypeNodeResult {
  products: UnmergedSumOfProducts['products']
  tyAliasDeclsToExpand: Set<TypeAliasDeclaration>
}

export function expandTypeNode(
  state: State,
  tyNode: TypeNode,
  tyArgStr: string | null
): ExpandTypeNodeResult {
  const result: ExpandTypeNodeResult = {
    products: [],
    tyAliasDeclsToExpand: new Set()
  }

  for (const tyNodeToExpand of flattenTypeNode(tyNode)) {
    if (Node.isTypeLiteral(tyNodeToExpand)) {
      const recursiveResult = typeLiteralToProduct(state, tyNodeToExpand, tyArgStr)
      result.products.push(recursiveResult.product);
      mergeSet(result.tyAliasDeclsToExpand, recursiveResult.tyAliasDeclsToExpand)
    } else {
      const recursiveResult = expandTypeReference2(state, tyNodeToExpand, tyArgStr, true)
      result.products.push(...recursiveResult.products)
      mergeSet(result.tyAliasDeclsToExpand, recursiveResult.tyAliasDeclsToExpand)
    }
  }

  return result
}

function flattenTypeNode(tyNode: TypeNode): Array<TypeLiteralNode | TypeReferenceNode> {
  if (Node.isArrayTypeNode(tyNode)) {
    // NOTE(mroberts): Converting `T[]` to `Array<T>` this way feels expensive. Can we do better?
    const newTyNode = tyNode
      .replaceWithText(`Array<${tyNode.getElementTypeNode().getText()}>`)
      .asKindOrThrow(SyntaxKind.TypeReference);

    return [newTyNode];
  }

  if (Node.isParenthesizedTypeNode(tyNode)) {
    return flattenTypeNode(tyNode.getTypeNode());
  }

  if (Node.isTypeLiteral(tyNode)) {
    return [tyNode];
  }

  if (Node.isTypeOperatorTypeNode(tyNode)) {
    const childTyNode = tyNode.getTypeNode()

    if (Node.isArrayTypeNode(childTyNode)) {
      // NOTE(mroberts): Converting `readonly T[]` to `ReadonlyArray<T>` this way feels expensive. Can we do better?
      const newTyNode = tyNode
        .replaceWithText(`ReadonlyArray<${childTyNode.getElementTypeNode().getText()}>`)
        .asKindOrThrow(SyntaxKind.TypeReference)

      return [newTyNode];
    }
  }

  if (Node.isTypeReference(tyNode)) {
    return [tyNode];
  }

  if (Node.isUnionTypeNode(tyNode)) {
    return tyNode.getTypeNodes().flatMap(flattenTypeNode);
  }

  throw new Error(`Unable to handle type of kind ${tyNode.getKindName()}`)
}

interface TypeLiteralToProductResult {
  product: UnmergedSumOfProducts['products'][number]
  tyAliasDeclsToExpand: Set<TypeAliasDeclaration>
}

function typeLiteralToProduct(
  state: State,
  tyNode: TypeLiteralNode,
  tyArgStr: string | null
): TypeLiteralToProductResult {
  const discriminators = new Map<string, string>()
  const compositions = new Map<string, string[]>()
  const tyAliasDeclsToExpand = new Set<TypeAliasDeclaration>()

  for (const prop of tyNode.getProperties()) {
    const propValue = prop.getTypeNodeOrThrow()

    if (Node.isLiteralTypeNode(propValue)) {
      recordPotentialDiscriminator(discriminators, prop, propValue)
      continue
    }

    for (const tyNodeToExpand of flattenTypeNode(propValue)) {
      if (Node.isTypeReference(tyNodeToExpand)) {
        // NOTE(mroberts): We don't care about `result.products` here.
        const result = expandTypeReference2(state, tyNodeToExpand, tyArgStr, false)
        mergeSet(tyAliasDeclsToExpand, result.tyAliasDeclsToExpand)

        if (result.composition != null) {
          const propName = prop.getName()

          if (compositions.has(propName)) {
            throw new Error(`Duplicate property: ${propName}`)
          }

          compositions.set(propName, result.composition)
        }
      }
    }
  }

  return {
    product: {
      kind: 'TypeLiteral',
      originalTyNode: tyNode,
      discriminators,
      compositions
    },
    tyAliasDeclsToExpand
  }
}

function recordPotentialDiscriminator(discriminators: Map<string, string>, prop: PropertySignature, value: LiteralTypeNode): void {
  // TODO(mroberts): Support this.
  if (prop.getQuestionTokenNode() != null) {
    return
  }

  const literalValue = value.getLiteral().getText()

  const propName = prop.getName()
  if (discriminators.has(propName)) {
    throw new Error(`Duplicate property: ${propName}`)
  }
  discriminators.set(propName, literalValue)
}

interface Res {
  composition: string[] | null
  // FIXME
  products: Array<{
    kind: 'TypeReference'
    originalTyNode: TypeReferenceNode
    discriminators: Map<string, string>
    composition: string[] | null
  }>
  tyAliasDeclsToExpand: Set<TypeAliasDeclaration>
}

function expandTypeReference2(
  state: State,
  tyNode: TypeReferenceNode,
  tyArgStr: string | null,
  eagerlyExpand: boolean
): Res {
  const result: Res = {
    composition: [],
    products: [],
    tyAliasDeclsToExpand: new Set()
  }

  // If we got a type parameter, then we can return early.
  const ty = tyNode.getType().getTargetType() ?? tyNode.getType()
  if (ty.isTypeParameter()) {
    if (ty.getText() !== tyArgStr) {
      result.composition = null
    }
    return result
  }

  const typeNodeName = tyNode.getTypeName().getText()

  let holeIndex: number | null = null

  const findHoleIndexResult = tyArgStr != null
    ? findHoleIndex(tyNode, tyArgStr, state.holeIndices)
    : null

  if (findHoleIndexResult?.type === 'many') {
    throw new Error(
      `Multiple holes (${[...findHoleIndexResult.holeIndices].join(', ')}) found for type ${tyNode.getText()}`
    )
  } else if (findHoleIndexResult?.type === 'one') {
    holeIndex = findHoleIndexResult.holeIndex
    result.composition?.push(typeNodeName)
  } else {
    result.composition = null
  }

  if (state.preconfigured.has(typeNodeName)) {
    result.products.push({
      kind: 'TypeReference',
      originalTyNode: tyNode,
      discriminators: new Map(),
      composition: result.composition
    })
  } else {
    const decl = ty.getAliasSymbol()?.getDeclarations()[0]
    if (!Node.isTypeAliasDeclaration(decl)) {
      throw new Error(`Failed to find type alias declaration for ${typeNodeName}`)
    }

    if (eagerlyExpand) {
      const [{ products }, tyAliasDeclsToExpand] = expand(state, decl, holeIndex)

      result.products.push(...products.map(product => {
        return {
          kind: 'TypeReference',
          originalTyNode: tyNode,
          discriminators: product.discriminators,
          composition: result.composition
        } as const
      }))

      mergeSet(result.tyAliasDeclsToExpand, tyAliasDeclsToExpand)
    } else {
      result.tyAliasDeclsToExpand.add(decl)
    }
  }

  if (holeIndex != null) {
    const tyArg = tyNode.getTypeArguments()[holeIndex]
    if (tyArg == null) {
      throw new Error(`Missing type argument at hole index ${holeIndex}`)
    }

    if (!Node.isTypeReference(tyArg)) {
      throw new Error(`Only TypeReferenceNodes are supported here; got ${tyArg.getKindName()}`)
    }

    const recursiveResult = expandTypeReference2(state, tyArg, tyArgStr, false)
    mergeSet(result.tyAliasDeclsToExpand, recursiveResult.tyAliasDeclsToExpand)
    if (recursiveResult.composition == null) {
      result.composition = null
    } else {
      result.composition?.push(...recursiveResult.composition)
    }
  }

  result.products.forEach(product => {
    product.composition = result.composition
  })

  return result
}

export function mergeSet<X>(left: Set<X>, right: Set<X>): void {
  for (const x of right) {
    if (!left.has(x)) {
      left.add(x)
    }
  }
}
