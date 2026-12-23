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

  products: Array<UnmergedTypeReference | UnmergedTypeLiteral>
}

export interface UnmergedTypeReference {
  kind: 'TypeReference'
  originalTyNode: TypeReferenceNode
  /** Map from property to value. */
  discriminators: Map<string, string>
  /** Composition of types. */
  composition: string[] | null
}

export interface UnmergedTypeLiteral {
  kind: 'TypeLiteral'
  originalTyNode: TypeLiteralNode
  /** Map from property to value. */
  discriminators: Map<string, string>
  /** Map from property to composition of types. */
  compositions: Map<string, string[]> | null
}

/**
 * State tracked by the {@link expand} function.
 */
export class State {
  /**
   * The names of any preconfigured {@link TypeReferenceNode}s that do not need to be expanded; for example, built-in
   * types like "Array" and "ReadonlyArray", or user-supplied types.
   */
  private readonly preconfigured: Set<string>

  /** Detects cycles by keeping track of {@link TypeAliasDeclaration}s that are being expanded. */
  private readonly expanding: Set<TypeAliasDeclaration>

  /** Caches already expanded {@link TypeAliasDeclaration}s. */
  private readonly expanded: Map<TypeAliasDeclaration, UnmergedSumOfProducts>

  /** Caches the results of {@link findHoleIndex}. */
  private readonly holeIndices: Map<string | TypeAliasDeclaration, FindHoleIndexResult>

  constructor (preconfigured?: Set<string>) {
    this.preconfigured = preconfigured ? new Set(preconfigured) : new Set()
    this.expanding = new Set()
    this.expanded = new Map()
    this.holeIndices = new Map()
  }

  get (decl: TypeAliasDeclaration): UnmergedSumOfProducts | undefined {
    let result = this.expanded.get(decl)
    if (result != null) {
      return result
    }

    if (this.expanding.has(decl)) {
      throw new Error('Programming error (cycle)')
    }
    this.expanding.add(decl)
  }

  set (decl: TypeAliasDeclaration, result: UnmergedSumOfProducts): void {
    this.expanded.set(decl, result)
  }

  toMap (): Map<TypeAliasDeclaration, UnmergedSumOfProducts> {
    return new Map(this.expanded)
  }

  isPreconfigured (name: string): boolean {
    return this.preconfigured.has(name)
  }

  findHoleIndex (tyNode: TypeReferenceNode, tyArgStr: string): FindHoleIndexResult {
    return findHoleIndex(tyNode, tyArgStr, this.holeIndices)
  }

  cacheHoleIndex (decl: TypeAliasDeclaration, holeIndex: number | null): void {
    this.holeIndices.set(decl, holeIndex != null ? { type: 'one', holeIndex } : { type: 'none' })
  }
}

export interface ExpandResult {
  unmergedSumOfProducts: UnmergedSumOfProducts
  tyAliasDeclsToExpand: Set<TypeAliasDeclaration>
}

export function expand(
  state: State,
  decl: TypeAliasDeclaration,
  holeIndex: number | null
): ExpandResult {
  const cachedUnmergedSumOfProducts = state.get(decl)
  if (cachedUnmergedSumOfProducts != null) {
    return {
      unmergedSumOfProducts: cachedUnmergedSumOfProducts,
      tyAliasDeclsToExpand: new Set()
    }
  }

  state.cacheHoleIndex(decl, holeIndex)

  const tyArgStr = holeIndex != null
    ? getTyArgStrAtHoleIndex(decl, holeIndex)
    : null

  const expandTypeNodeResult = expandTypeNode(state, decl.getTypeNodeOrThrow(), tyArgStr)

  const unmergedSumOfProducts = {
    holeIndex,
    products: expandTypeNodeResult.products
  }

  state.set(decl, unmergedSumOfProducts)

  return {
    unmergedSumOfProducts,
    tyAliasDeclsToExpand: expandTypeNodeResult.tyAliasDeclsToExpand
  }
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
      const recursiveResult = expandTypeReference(state, tyNodeToExpand, tyArgStr, true)
      result.products.push(...recursiveResult.products ?? [])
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
      // TODO(mroberts): If we want to support anonymous types in TypeLiteralNodes, we should extract them into their
      //   own TypeAliasDeclarations here.

      if (Node.isTypeReference(tyNodeToExpand)) {
        // NOTE(mroberts): We don't care about `result.products` here.
        const result = expandTypeReference(state, tyNodeToExpand, tyArgStr, false)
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

interface ExpandTypeReferenceResult {
  composition?: string[] | null
  products?: UnmergedTypeReference[]
  tyAliasDeclsToExpand?: Set<TypeAliasDeclaration>
}

function expandTypeReference(
  state: State,
  tyNode: TypeReferenceNode,
  tyArgStr: string | null,
  eagerlyExpand: boolean
): ExpandTypeReferenceResult {
  // If we got a type parameter, then we can return early.
  const ty = tyNode.getType().getTargetType() ?? tyNode.getType()
  if (ty.isTypeParameter()) {
    if (ty.getText() !== tyArgStr) {
      return {}
    }

    return { composition: [] }
  }

  let holeIndex: number | null = null
  const findHoleIndexResult = tyArgStr == null ? null : state.findHoleIndex(tyNode, tyArgStr)
  if (findHoleIndexResult?.type === 'many') {
    throw new Error(
      `Multiple holes (${[...findHoleIndexResult.holeIndices].join(', ')}) found for type ${tyNode.getText()}`
    )
  } else if (findHoleIndexResult?.type === 'one') {
    holeIndex = findHoleIndexResult.holeIndex
  }

  const typeNodeName = tyNode.getTypeName().getText()
  const products: UnmergedTypeReference[] = []
  const tyAliasDeclsToExpand = new Set<TypeAliasDeclaration>()
  let composition: string[] | null = []

  if (holeIndex == null) {
    composition = null
  } else {
    composition.push(typeNodeName)

    const tyArg = tyNode.getTypeArguments()[holeIndex]
    if (tyArg == null) {
      throw new Error(`Missing type argument at hole index ${holeIndex}`)
    }

    // TODO(mroberts): If we want to support anonymous types in TypeLiteralNodes, we should extract them into their
    //   own TypeAliasDeclarations here.
    if (!Node.isTypeReference(tyArg)) {
      throw new Error(`Only TypeReferenceNodes are supported here; got ${tyArg.getKindName()}`)
    }

    const expandTypeReferenceResult = expandTypeReference(state, tyArg, tyArgStr, false)
    mergeSet(tyAliasDeclsToExpand, expandTypeReferenceResult.tyAliasDeclsToExpand)
    if (expandTypeReferenceResult.composition == null) {
      composition = null
    } else {
      composition?.push(...expandTypeReferenceResult.composition)
    }
  }

  if (state.isPreconfigured(typeNodeName)) {
    // TODO(mroberts): Preconfigured types really need discriminators, too.
    products.push({
      kind: 'TypeReference',
      originalTyNode: tyNode,
      discriminators: new Map(),
      composition
    })
  } else {
    const decl = ty.getAliasSymbol()?.getDeclarations()[0]
    if (!Node.isTypeAliasDeclaration(decl)) {
      throw new Error(`Failed to find type alias declaration for ${typeNodeName}`)
    }

    if (!eagerlyExpand) {
      tyAliasDeclsToExpand.add(decl)
    } else {
      const expandResult = expand(state, decl, holeIndex)

      for (const product of expandResult.unmergedSumOfProducts.products) {
        products.push({
          kind: 'TypeReference',
          originalTyNode: tyNode,
          discriminators: product.discriminators,
          composition
        })
      }

      mergeSet(tyAliasDeclsToExpand, expandResult.tyAliasDeclsToExpand)
    }
  }

  return {
    composition,
    products,
    tyAliasDeclsToExpand,
  }
}

export function mergeSet<X>(left: Set<X>, right: Set<X> | undefined): void {
  if (right != null) {
    for (const x of right) {
      if (!left.has(x)) {
        left.add(x)
      }
    }
  }
}
