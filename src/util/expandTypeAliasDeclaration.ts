import { Node, SyntaxKind, type TypeAliasDeclaration, type TypeNode, type TypeReferenceNode } from 'ts-morph'
import { findHoleIndex } from './findHoleIndex.ts'

/**
 * Given a type alias declaration (`tyAliasDecl`), expand its definition, returning all type alias declarations which
 * participate in deriving Covariant, Foldable, etc.
 */
export function expandTypeAliasDeclaration(
  tyAliasDecl: TypeAliasDeclaration,
  holeIndex?: number,
  deps: Map<TypeAliasDeclaration, number> = new Map()
): Map<TypeAliasDeclaration, number> {
  // In Haskell-style, we take the rightmost type parameter to be the "hole".
  holeIndex ??= tyAliasDecl.getTypeParameters().length - 1

  const existingHoleIndex = deps.get(tyAliasDecl)
  if (existingHoleIndex != null) {
    if (existingHoleIndex === holeIndex) {
      return deps
    }
    throw new Error(`Hole appears at index ${existingHoleIndex} and ${holeIndex} for type ${tyAliasDecl.getName()}`)
  }
  deps.set(tyAliasDecl, holeIndex)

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
  return function go(deps: Map<TypeAliasDeclaration, number>, tyNode: TypeNode): Map<TypeAliasDeclaration, number> {
    const tyNodes = [tyNode]

    for (const tyNode of tyNodes) {
      if (Node.isLiteralTypeNode(tyNode)) {
        // TODO
      } else if (Node.isTypeLiteral(tyNode)) {
        for (const prop of tyNode.getProperties()) {
          tyNodes.push(prop.getTypeNodeOrThrow())
        }
      } else if (Node.isTypeReference(tyNode)) {
        if (tyNode.getType().isTypeParameter()) {
          continue
        }

        const tyName = tyNode.getTypeName().getText()
        if (tyName === 'Array' || tyName === 'ReadonlyArray') {
          tyNodes.push(...tyNode.getTypeArguments())
          continue
        }

        const decl = tyNode.getType().getAliasSymbol()?.getDeclarations()[0]
        if (Node.isTypeAliasDeclaration(decl)) {
          const result = findHoleIndex(tyNode, tyParam)

          if (result.type === 'many') {
            throw new Error(`Type parameter appears too many times in ${tyNode.getText()}`)
          }

          if (result.type === 'one') {
            expandTypeAliasDeclaration(decl, result.holeIndex, deps)

            const tyArg = tyNode.getTypeArguments()[result.holeIndex]
            tyNodes.push(tyArg)
          }

          continue
        }

        if (decl != null) {
          throw new Error(`Expected a TypeAliasDeclaration; got ${decl?.getKindName()}`)
        }

        throw new Error(
          `Expected a TypeAliasDeclaration; got ${tyNode.getType().getSymbol()?.getDeclarations()[0]?.getKindName()}`
        )
      } else if (Node.isUnionTypeNode(tyNode)) {
        tyNodes.push(...tyNode.getTypeNodes())
      } else {
        throw new Error(`Unexpected ${tyNode.getKindName()}`)
      }
    }

    return deps
  }
}
