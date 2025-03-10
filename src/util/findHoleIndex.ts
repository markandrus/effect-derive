import { Node, SyntaxKind, type TypeNode, type TypeReferenceNode } from 'ts-morph'

export type FindHoleIndexResult =
  | { type: 'none' }
  | { type: 'one'; holeIndex: number }
  | { type: 'many'; holeIndices: number[] }

/**
 * Given a type argument, like "T" (`tyArg`), and a type, like "Foo<S, Bar<T>, U>" (`tyNode`), find the index of the
 * type parameter containing "T".
 */
export function findHoleIndex(tyNode: TypeReferenceNode, tyArg: string): FindHoleIndexResult {
  let holeIndex = -1

  const tyArgs = tyNode.getTypeArguments()
  for (let i = 0; i < tyArgs.length; i++) {
    if (checkTypeArgument(tyArgs[i], tyArg)) {
      if (holeIndex !== -1) {
        return { type: 'many', holeIndices: [holeIndex, i] }
      }
      holeIndex = i
    }
  }

  return holeIndex === -1 ? { type: 'none' } : { type: 'one', holeIndex }
}

function checkTypeArgument(tyNode: TypeNode, tyArg: string): boolean {
  if (Node.isArrayTypeNode(tyNode)) {
    return checkTypeArgument(tyNode.getElementTypeNode(), tyArg)
  }

  if (Node.isTypeOperatorTypeNode(tyNode)) {
    if (tyNode.getOperator() === SyntaxKind.ReadonlyKeyword) {
      return checkTypeArgument(tyNode.getTypeNode(), tyArg)
    }
  }

  if (Node.isTypeReference(tyNode)) {
    if (tyNode.getTypeName().getText() === tyArg) {
      return true
    }

    return findHoleIndex(tyNode, tyArg).type === 'one'
  }

  return false
}
