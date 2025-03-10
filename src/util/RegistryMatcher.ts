import { Node, SyntaxKind, type Type } from 'ts-morph'

import type { Registry } from './Registry.ts'

export type RegistryMatcher = (holeName: string, ty: Type) => string[] | undefined

export function createRegistryMatcher(registry: Registry): RegistryMatcher {
  return function registryMatcher(holeName, ty): string[] | undefined {
    if (ty.isTypeParameter()) {
      return ty.getText() === holeName ? [] : undefined
    }

    const aliasSymbol = ty.getAliasSymbol()
    if (aliasSymbol != null) {
      const holeIndexAndMapFunction = registry.get(aliasSymbol.getName())
      if (holeIndexAndMapFunction == null) return undefined
      const [holeIndex, mapFunction] = holeIndexAndMapFunction

      const tyArg = ty.getAliasTypeArguments()[holeIndex]
      if (tyArg == null) return undefined

      const tail = registryMatcher(holeName, tyArg)
      if (tail == null) return undefined

      return [mapFunction].concat(tail)
    }

    if (ty.isArray()) {
      const holeIndexAndMapFunction = registry.get(ty.isReadonlyArray() ? 'ReadonlyArray' : 'Array')
      if (holeIndexAndMapFunction == null) return undefined
      const mapFunction = holeIndexAndMapFunction[1]

      const elemTyNode = ty.getArrayElementType()!
      const tail = registryMatcher(holeName, elemTyNode)
      if (tail == null) return undefined
      return [mapFunction].concat(tail)
    }

    return undefined
  }
}
