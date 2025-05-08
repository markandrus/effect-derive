import { Node, SyntaxKind, type TypeAliasDeclaration, type TypeNode, type TypeReferenceNode } from 'ts-morph'

export type FindHoleIndexResult =
  | { type: 'none' }
  | { type: 'one'; holeIndex: number }
  | { type: 'many'; holeIndices: Set<number> }

/**
 * Given a type argument, like "T" (`tyArg`), and a type, like "Foo<S, Bar<T>, U>" (`tyNode`), find the index of the
 * type parameter containing "T".
 */
// TODO(mroberts): More caching?
export function findHoleIndex(
  tyNode: TypeReferenceNode,
  tyArg: string,
  cache: Map<string | TypeAliasDeclaration, FindHoleIndexResult> = new Map()
): FindHoleIndexResult {
  let result: FindHoleIndexResult = { type: 'none' }

  const tyArgs = tyNode.getTypeArguments()
  for (let i = 0; i < tyArgs.length; i++) {
    const tyNodes = [tyArgs[i]]
    for (const tyNode of tyNodes) {
      if (Node.isArrayTypeNode(tyNode)) {
        tyNodes.push(tyNode.getElementTypeNode())
        continue
      }

      if (Node.isTypeOperatorTypeNode(tyNode)) {
        if (tyNode.getOperator() === SyntaxKind.ReadonlyKeyword) {
          tyNodes.push(tyNode.getTypeNode())
          continue
        }
      }

      if (Node.isTypeReference(tyNode)) {
        if (tyNode.getTypeName().getText() === tyArg) {
          result = combine(result, { type: 'one', holeIndex: i })
          continue
        }

        if (findHoleIndex(tyNode, tyArg, cache).type === 'one') {
          result = combine(result, { type: 'one', holeIndex: i })
        }
      }
    }
  }

  const ty = tyNode.getType().getTargetType() ?? tyNode.getType()
  const decl = ty.getAliasSymbol()?.getDeclarations()[0]
  if (Node.isTypeAliasDeclaration(decl)) {
    const existing = cache.get(decl)
    if (existing != null) {
      result = combine(result, existing)
    }
    cache.set(decl, result)
  }

  return result
}

function combine(left: FindHoleIndexResult, right: FindHoleIndexResult): FindHoleIndexResult {
  switch (left.type) {
    case 'none':
      return right
    case 'one':
      switch (right.type) {
        case 'none':
          return left
        case 'one':
          if (left.holeIndex === right.holeIndex) {
            return left
          } else {
            return { type: 'many', holeIndices: new Set([left.holeIndex, right.holeIndex]) }
          }
        default: // case: 'many'
          return { type: 'many', holeIndices: new Set(right.holeIndices).add(left.holeIndex) }
      }
    case 'many':
      switch (right.type) {
        case 'none':
          return left
        case 'one':
          return { type: 'many', holeIndices: new Set(left.holeIndices).add(right.holeIndex) }
        case 'many':
          return { type: 'many', holeIndices: new Set([...left.holeIndices].concat([...right.holeIndices])) }
      }
  }
}
