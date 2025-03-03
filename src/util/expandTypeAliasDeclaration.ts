import { Node, SyntaxKind, type TypeAliasDeclaration, type TypeNode, type TypeReferenceNode } from 'ts-morph'

/**
 * Given a type alias declaration (`tyAliasDecl`), expand its definition, returning all type alias declarations which
 * participate in deriving Covariant, Foldable, etc.
 */
export function expandTypeAliasDeclaration(
  tyAliasDecl: TypeAliasDeclaration,
  holeIndex?: number,
  deps: Set<TypeAliasDeclaration> = new Set()
): Set<TypeAliasDeclaration> {
  if (deps.has(tyAliasDecl)) {
    return deps
  }

  deps.add(tyAliasDecl)

  // In Haskell-style, we take the rightmost type parameter to be the "hole".
  holeIndex ??= tyAliasDecl.getTypeParameters().length - 1

  const tyNode = tyAliasDecl.getTypeNodeOrThrow()
  let tyNodes = [tyNode]

  if (Node.isUnionTypeNode(tyNode)) {
    tyNodes = tyNode.getTypeNodes()
  } else if (!Node.isTypeLiteral(tyNode)) {
    throw new Error(`Type alias "${tyAliasDecl.getName()}" must be a union or type literal`)
  }

  if (holeIndex === -1) {
    return deps
  }

  const tyParam = tyAliasDecl.getTypeParameters()[holeIndex]
  if (tyParam == null) {
    throw new Error(`Missing type parameter at index ${holeIndex} for type ${tyAliasDecl.getName()}`)
  }

  return tyNodes.reduce(expandTypeNode(tyParam.getName()), deps)
}

function expandTypeNode(tyParam: string) {
  return function go(deps: Set<TypeAliasDeclaration>, tyNode: TypeNode): Set<TypeAliasDeclaration> {
    if (Node.isLiteralTypeNode(tyNode)) {
      return deps
    }

    if (Node.isTypeLiteral(tyNode)) {
      for (const member of tyNode.getMembers()) {
        if (!Node.isPropertySignature(member)) {
          throw new Error(`Expected a PropertySignature; got ${member.getKindName()}`)
        }

        const memberValue = member.getTypeNodeOrThrow()
        go(deps, memberValue)
      }

      return deps
    }

    if (Node.isTypeReference(tyNode)) {
      if (tyNode.getType().isTypeParameter()) {
        return deps
      }

      const tyName = tyNode.getTypeName().getText()
      if (tyName === 'Array' || tyName === 'ReadonlyArray') {
        return tyNode.getTypeArguments().reduce(go, deps)
      }

      const decl = tyNode.getType().getAliasSymbol()?.getDeclarations()[0]
      if (Node.isTypeAliasDeclaration(decl)) {
        const holeIndex = findHoleIndex(tyNode, tyParam)
        if (holeIndex !== -1) {
          const tyArg = tyNode.getTypeArguments()[holeIndex]
          deps = expandTypeAliasDeclaration(decl, holeIndex, deps)
          return go(deps, tyArg)
        }

        return deps
      }

      if (decl != null) {
        throw new Error(`Expected a TypeAliasDeclaration; got ${decl?.getKindName()}`)
      }

      throw new Error(
        `Expected a TypeAliasDeclaration; got ${tyNode.getType().getSymbol()?.getDeclarations()[0]?.getKindName()}`
      )
    }

    if (Node.isUnionTypeNode(tyNode)) {
      return tyNode.getTypeNodes().reduce(go, deps)
    }

    throw new Error(`Unexpected ${tyNode.getKindName()}`)
  }
}

/**
 * Given a type argument, like "T" (`tyArg`), and a type, like "Foo<S, Bar<T>, U>" (`tyNode`), find the index of the
 * type parameter containing "T".
 *
 * @visibleForTesting
 */
export function findHoleIndex(tyNode: TypeReferenceNode, tyArg: string): number {
  let holeIndex = -1

  const tyArgs = tyNode.getTypeArguments()
  for (let i = 0; i < tyArgs.length; i++) {
    if (checkTypeArgument(tyArgs[i], tyArg)) {
      if (holeIndex !== -1) {
        throw new Error(`Type parameter appears too many times in ${tyNode.getText()}`)
      }
      holeIndex = i
    }
  }

  return holeIndex
}

function checkTypeArgument(tyNode: TypeNode, tyArg: string): boolean {
  // TODO(mroberts): Handle more cases.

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

    return findHoleIndex(tyNode, tyArg) !== -1
  }

  return false
}
