import type { TypeAliasDeclaration } from 'ts-morph'

export function getTyArgStrAtHoleIndex(decl: TypeAliasDeclaration, holeIndex: number): string {
  const tyParamDecl = decl.getTypeParameters()[holeIndex]
  if (tyParamDecl == null) {
    throw new Error(`No type parameter at hole index ${holeIndex} in ${decl.getText()}`)
  }
  return tyParamDecl.getText()
}
