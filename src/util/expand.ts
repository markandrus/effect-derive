import {
  Node,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeLiteralNode,
  type TypeNode,
  type TypeReferenceNode,
  type UnionTypeNode
} from 'ts-morph'
import { type FindHoleIndexResult, findHoleIndex } from './findHoleIndex.ts'
import { getTyArgStrAtHoleIndex } from './getTyArgStrAtHoleIndex.ts'
import { notNull } from './notNull.ts'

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

  /**
   * An "unmerged" version of `objects` from {@link SumOfProducts}. At merge-time, if the map contains a single entry,
   * its discriminators can be discarded.
   */
  // FIXME(mroberts): Description
  typeReferences: Map<
    TypeReferenceNode,
    [
      originalTyNode: TypeReferenceNode,
      {
        /** Map from property to value. */
        discriminators: Map<string, string>
        /** Composition of types. */
        composition: string[] | null
      }
    ]
  >

  // FIXME(mroberts): Description
  typeLiterals: Map<
    TypeLiteralNode,
    [
      originalTyNode: TypeLiteralNode | TypeReferenceNode,
      {
        /** Map from property to value. */
        discriminators: Map<string, string>
        /** Map from property to composition of types. */
        compositions: Map<string, string[]> | null
      }
    ]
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

  /** Tracks {@link TypeAliasDeclaration}s to expand. */
  tyAliasDeclsToExpand: Set<TypeAliasDeclaration>

  /**
   * Tracks {@link TypeNode}s to expand for the current {@link TypeAliasDeclaration}, maintaining their association to
   * some original {@link TypeLiteralNode} or {@link TypeReferenceNode}, if any.
   *
   * For example, when expanding the union type `Foo<A>` in the following code block, we want to expand
   * `{ case: 1, x: X }` and `{ case: 2, y: Y }` while maintaining their associations to `Case1<A>` and `Case2<A>`. This
   * split structure allows us to (1) expand types and discover discriminators, while also (2) remembering the original
   * type so that we can reuse its type instances.
   *
   * ```
   * type Foo<A> = Case1<A> | Case2<A>
   * type Case1<X> = { case: 1, x: X }
   * type Case2<Y> = { case: 2, y: Y }
   * ```
   */
  tyNodesToExpand: Array<[originalTyNode: TypeLiteralNode | TypeReferenceNode | null, tyNodeToExpand: TypeNode]>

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
  decl?: TypeAliasDeclaration,
  preconfigured?: Set<string>
): State {
  return {
    preconfigured: preconfigured ? new Set(preconfigured) : new Set(),
    expanding: new Set(),
    expanded,
    tyAliasDeclsToExpand: new Set(decl == null ? [] : [decl]),
    tyNodesToExpand: [],
    holeIndices: new Map()
  }
}

/**
 * Reset `tyNodesToExpand` in the {@link State}.
 */
// TODO(mroberts): What the hell is this?
export function reset(state: State): State {
  return { ...state, tyNodesToExpand: [] }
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
export function expand(state: State, decl: TypeAliasDeclaration, holeIndex: number | null): UnmergedSumOfProducts {
  let result = state.expanded.get(decl)
  if (result != null) {
    return result
  }

  if (state.expanding.has(decl)) {
    throw new Error('Programming error (cycle)')
  }
  state.expanding.add(decl)

  if (holeIndex == null) {
    state.holeIndices.set(decl, { type: 'none' })
  } else {
    state.holeIndices.set(decl, { type: 'one', holeIndex })
  }

  state.tyNodesToExpand.push([null, decl.getTypeNodeOrThrow()])

  const typeReferences: UnmergedSumOfProducts['typeReferences'] = new Map()
  const typeLiterals: UnmergedSumOfProducts['typeLiterals'] = new Map()
  const tyArgStr = holeIndex != null ? getTyArgStrAtHoleIndex(decl, holeIndex) : null

  for (const [originalTyNode, tyNodeToExpand] of state.tyNodesToExpand) {
    // NOTE(mroberts): Converting `T[]` to `Array<T>` this way feels expensive. Can we do better?
    if (Node.isArrayTypeNode(tyNodeToExpand)) {
      const newTyNodeToExpand = tyNodeToExpand
        .replaceWithText(`Array<${tyNodeToExpand.getElementTypeNode().getText()}>`)
        .asKindOrThrow(SyntaxKind.TypeReference)

      if (originalTyNode != null && !Node.isTypeReference(originalTyNode)) {
        throw new Error(
          `If the type to expand is an ArrayTypeNode, then the original type node must have been a TypeReferenceNode; got ${originalTyNode?.getKindName() ?? null}`
        )
      }

      expandTypeReference(state, typeReferences, typeLiterals, originalTyNode, newTyNodeToExpand, tyArgStr)
      continue
    }

    if (Node.isTypeLiteral(tyNodeToExpand)) {
      expandTypeLiteral(state, typeReferences, typeLiterals, originalTyNode, tyNodeToExpand, tyArgStr)
      continue
    }

    if (Node.isTypeReference(tyNodeToExpand)) {
      if (originalTyNode != null && !Node.isTypeReference(originalTyNode)) {
        throw new Error(
          `If the type to expand is a TypeReferenceNode, then the original type node must have been a TypeReferenceNode, too; got ${originalTyNode?.getKindName() ?? null}`
        )
      }

      expandTypeReference(state, typeReferences, typeLiterals, originalTyNode, tyNodeToExpand, tyArgStr)
      continue
    }

    // NOTE(mroberts): Converting `readonly T[]` to `ReadonlyArray<T>` this way feels expensive. Can we do better?
    if (Node.isTypeOperatorTypeNode(tyNodeToExpand)) {
      const childTyNodeToExpand = tyNodeToExpand.getTypeNode()
      if (Node.isArrayTypeNode(childTyNodeToExpand)) {
        const newTyNodeToExpand = childTyNodeToExpand
          .replaceWithText(`ReadonlyArray<${childTyNodeToExpand.getElementTypeNode().getText()}>`)
          .asKindOrThrow(SyntaxKind.TypeReference)

        if (originalTyNode != null && !Node.isTypeReference(originalTyNode)) {
          throw new Error(
            `If the type to expand is \`readonly\` applied to an ArrayTypeNode, then the original type node must have been a TypeReferenceNode; got ${originalTyNode?.getKindName() ?? null}`
          )
        }

        expandTypeReference(state, typeReferences, typeLiterals, originalTyNode, newTyNodeToExpand, tyArgStr)
        continue
      }
    }

    if (Node.isUnionTypeNode(tyNodeToExpand)) {
      expandUnionType(state, originalTyNode, tyNodeToExpand)
      continue
    }

    throw new Error(`Unable to handle type of kind ${tyNodeToExpand.getKindName()}`)
  }

  result = { holeIndex, typeReferences, typeLiterals }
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
  typeReferences: UnmergedSumOfProducts['typeReferences'],
  typeLiterals: UnmergedSumOfProducts['typeLiterals'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode | null,
  tyNode: TypeLiteralNode,
  tyArgStr: string | null
): void {
  const discriminators = new Map<string, string>()
  const compositions = new Map<string, string[]>()

  for (const prop of tyNode.getProperties()) {
    const propName = prop.getName()
    const propValue = prop.getTypeNodeOrThrow()

    if (Node.isArrayTypeNode(propValue) && tyArgStr != null) {
      const newTyNodeToExpand = propValue
        .replaceWithText(`Array<${propValue.getElementTypeNode().getText()}>`)
        .asKindOrThrow(SyntaxKind.TypeReference)
      const types = expandTypeReferenceInTypeLiteral(state, newTyNodeToExpand, tyArgStr)
      if (types != null) {
        if (compositions.has(propName)) {
          throw new Error(`Duplicate property: ${propName}`)
        }
        compositions.set(propName, types)
      }
      continue
    }

    // Type Arguments
    if (Node.isTypeReference(propValue) && tyArgStr != null) {
      const types = expandTypeReferenceInTypeLiteral(state, propValue, tyArgStr)
      if (types != null) {
        if (compositions.has(propName)) {
          throw new Error(`Duplicate property: ${propName}`)
        }
        compositions.set(propName, types)
      }
      continue
    }

    if (Node.isTypeOperatorTypeNode(propValue) && tyArgStr != null) {
      const childTyNodeToExpand = propValue.getTypeNode()
      if (Node.isArrayTypeNode(childTyNodeToExpand)) {
        const newTyNodeToExpand = propValue
          .replaceWithText(`ReadonlyArray<${childTyNodeToExpand.getElementTypeNode().getText()}>`)
          .asKindOrThrow(SyntaxKind.TypeReference)
        const types = expandTypeReferenceInTypeLiteral(state, newTyNodeToExpand, tyArgStr)
        if (types != null) {
          if (compositions.has(propName)) {
            throw new Error(`Duplicate property: ${propName}`)
          }
          compositions.set(propName, types)
        }
      }
      continue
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

    if (discriminators.has(propName)) {
      throw new Error(`Duplicate property: ${propName}`)
    }
    discriminators.set(propName, value)
  }

  if (typeLiterals.has(tyNode)) {
    throw new Error('Programming error')
  }
  typeLiterals.set(tyNode, [notNull(pickTyNode(originalTyNode, tyNode)), { discriminators, compositions }])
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

    const findHoleIndexResult = findHoleIndex(tyNode, tyArgStr, state.holeIndices)
    if (findHoleIndexResult.type === 'none') {
      return null
    } else if (findHoleIndexResult.type === 'many') {
      throw new Error(
        `Multiple holes (${[...findHoleIndexResult.holeIndices].join(', ')}) found for type ${tyNode.getText()}`
      )
    }
    holeIndex = findHoleIndexResult.holeIndex

    if (!state.preconfigured.has(typeNodeName)) {
      const decl = ty.getAliasSymbol()?.getDeclarations()[0]
      if (!Node.isTypeAliasDeclaration(decl)) {
        throw new Error(`Failed to find type alias declaration for ${typeNodeName}`)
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
export function expandTypeReference(
  state: State,
  typeReferences: UnmergedSumOfProducts['typeReferences'],
  typeLiterals: UnmergedSumOfProducts['typeLiterals'],
  originalTyNode: TypeReferenceNode | null,
  tyNode: TypeReferenceNode,
  tyArgStr: string | null
): string[] | null {
  let composition: string[] | null = []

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
        return composition
      }
    }

    const typeNodeName = tyNode.getTypeName().getText()

    let holeIndex: number | null = null

    // FIXME!!!
    const findHoleIndexResult =
      tyArgStr == null ? ({ type: 'none' } as const) : findHoleIndex(tyNode, tyArgStr, state.holeIndices)
    if (findHoleIndexResult.type === 'one') {
      holeIndex = findHoleIndexResult.holeIndex
      composition?.push(typeNodeName)
    } else if (findHoleIndexResult.type === 'many') {
      throw new Error(
        `Multiple holes (${[...findHoleIndexResult.holeIndices].join(', ')}) found for type ${tyNode.getText()}`
      )
    } else {
      composition = null
    }

    if (state.preconfigured.has(typeNodeName)) {
      if (tyNodes.length === 1) {
        // FIXME
        typeReferences.set(tyNode, [originalTyNode ?? tyNode, { discriminators: new Map(), composition }])
      }
    } else {
      const decl = ty.getAliasSymbol()?.getDeclarations()[0]
      if (!Node.isTypeAliasDeclaration(decl)) {
        throw new Error(`Failed to find type alias declaration for ${typeNodeName}`)
      }

      const result = expand(reset(state), decl, holeIndex)
      if (tyNodes.length === 1) {
        combineTypeReferences(typeReferences, originalTyNode ?? tyNode, result.typeReferences)
        combineTypeLiterals(typeLiterals, notNull(pickTyNode(originalTyNode, tyNode)), result.typeLiterals)
      }
    }

    if (holeIndex != null) {
      const tyArg = tyNode.getTypeArguments()[holeIndex]
      if (tyArg == null) {
        throw new Error(`Missing type argument at hole index ${holeIndex}`)
      }
      tyNodes.push(tyArg)
    }
  }

  return composition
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

function combineTypeReferences(
  left: UnmergedSumOfProducts['typeReferences'],
  originalTyNode: TypeReferenceNode,
  right: UnmergedSumOfProducts['typeReferences']
): void {
  for (const [tyLiteralNode, [_, discriminators]] of right) {
    if (left.has(tyLiteralNode)) {
      throw new Error(`Type is already present: ${tyLiteralNode.getText()}`)
    }
    left.set(tyLiteralNode, [originalTyNode, discriminators])
  }
}

function combineTypeLiterals(
  left: UnmergedSumOfProducts['typeLiterals'],
  originalTyNode: TypeLiteralNode | TypeReferenceNode,
  right: UnmergedSumOfProducts['typeLiterals']
): void {
  for (const [tyLiteralNode, [_, discriminators]] of right) {
    if (left.has(tyLiteralNode)) {
      throw new Error(`Type is already present: ${tyLiteralNode.getText()}`)
    }
    left.set(tyLiteralNode, [originalTyNode, discriminators])
  }
}
