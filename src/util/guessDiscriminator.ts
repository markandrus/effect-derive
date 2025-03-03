import { Node, type TypeAliasDeclaration, type TypeNode } from 'ts-morph'

export type GuessDiscriminatorResult =
  | { type: 'necessary'; chosen: string; choices: string[] }
  | { type: 'unnecessary' }
  | { type: 'error' }

export function guessDiscriminator(tyAliasDecl: TypeAliasDeclaration): GuessDiscriminatorResult {
  const tyNode = tyAliasDecl.getTypeNodeOrThrow()

  if (!Node.isUnionTypeNode(tyNode)) {
    return { type: 'unnecessary' }
  }

  const tyNodes = tyNode.getTypeNodes()
  const visitedTyNodes = new Set<TypeNode>()

  const candidates = new Map<string, Map<string, Set<TypeNode>>>()

  for (const tyNode of tyNodes) {
    if (visitedTyNodes.has(tyNode)) {
      continue
    }
    visitedTyNodes.add(tyNode)

    if (Node.isTypeLiteral(tyNode)) {
      for (const member of tyNode.getMembers()) {
        if (!Node.isPropertySignature(member)) {
          throw new Error(`Expected a PropertySignature; got ${member.getKindName()}`)
        }

        if (member.getQuestionTokenNode()) {
          continue
        }

        const memberValue = member.getTypeNodeOrThrow()
        if (!Node.isLiteralTypeNode(memberValue)) {
          continue
        }

        const memberName = member.getName()
        const lit = memberValue.getLiteral().getText()

        const litToTyNodes = candidates.get(memberName) ?? new Map<string, Set<TypeNode>>()
        candidates.set(memberName, litToTyNodes)

        const tyNodes = litToTyNodes.get(lit) ?? new Set<TypeNode>()
        litToTyNodes.set(lit, tyNodes)
        tyNodes.add(tyNode)
      }

      continue
    }

    if (Node.isTypeReference(tyNode)) {
      const aliasSymbol = tyNode.getType().getAliasSymbol()
      if (aliasSymbol == null) {
        throw new Error(`Failed to get type alias declaration for ${tyNode.getText()}`)
      }

      const tyAliasDecl = aliasSymbol.getDeclarations()[0]
      if (!Node.isTypeAliasDeclaration(tyAliasDecl)) {
        throw new Error(`Failed to get type alias declaration for ${tyNode.getText()}`)
      }

      const newTyNode = tyAliasDecl.getTypeNodeOrThrow()
      let newTyNodes = [newTyNode]
      if (Node.isUnionTypeNode(newTyNode)) {
        newTyNodes = newTyNode.getTypeNodes()
      }

      for (const newTyNode of newTyNodes) {
        if (!visitedTyNodes.has(newTyNode)) {
          tyNodes.push(newTyNode)
        }
      }

      continue
    }

    throw new Error(`Expected a TypeLiteral; got ${tyNode.getKindName()}`)
  }

  const choices: string[] = []

  for (const [memberName, litToTyNodes] of candidates) {
    let ok = true

    for (const [_, tyNodes] of litToTyNodes) {
      if (tyNodes.size !== 1) {
        ok = false
        break
      }
    }

    if (ok) {
      choices.push(memberName)
    }
  }

  if (choices.length === 0) {
    return { type: 'error' }
  }

  return { type: 'necessary', chosen: choices[0], choices }
}
