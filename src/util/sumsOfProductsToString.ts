import type { TypeAliasDeclaration } from 'ts-morph'
import type { SumOfProducts } from './toSumsOfProducts.ts'

/**
 * Serializes a Map from {@link TypeAliasDeclaration}s to their "sum of products"-style representations using a
 * YAML-like syntax.
 */
export function sumsOfProductsToString(sumsOfProducts: Map<TypeAliasDeclaration, SumOfProducts>): string {
  let out = ''

  for (const [decl, sumOfProducts] of sumsOfProducts) {
    if (out !== '') {
      out += '\n'
    }
    out += sumOfProductsToString(decl, sumOfProducts)
  }

  return out
}

function sumOfProductsToString(decl: TypeAliasDeclaration, sumOfProducts: SumOfProducts): string {
  let out = ''

  out += `- name: ${decl.getType().getText()}\n`
  out += `  hole: ${sumOfProducts.holeIndex}\n`

  if (Array.isArray(sumOfProducts.products)) {
    const [discriminator, tyNodes] = sumOfProducts.products
    out += `  discriminator: ${discriminator}\n`
    out += '  products:\n'
    for (const [value, tyNodeWithCompositions] of tyNodes) {
      if (tyNodeWithCompositions.kind === 'TypeLiteral') {
        out += `  - type: ${tyNodeWithCompositions.tyNode.getText()}\n`
        out += `    value: ${value}\n`
        if (tyNodeWithCompositions.compositions.size > 0) {
          out += '    compositions:\n'
          for (const [property, types] of tyNodeWithCompositions.compositions) {
            out += `    - property: ${property}\n`
            out += `      types: [${types.join(', ')}]\n`
          }
        }
      } else {
        out += `  - type: ${tyNodeWithCompositions.tyNode.getText()}\n`
        out += `    value: ${value}\n`
        if (tyNodeWithCompositions.composition != null) {
          out += `    composition: [${tyNodeWithCompositions.composition.join(', ')}]\n`
        }
      }
    }
  } else {
    out += `  type: ${sumOfProducts.products.tyNode.getText()}\n`
    if (sumOfProducts.products.kind === 'TypeLiteral') {
      if (sumOfProducts.products.compositions.size > 0) {
        out += '  compositions:\n'
        for (const [property, types] of sumOfProducts.products.compositions) {
          out += `  - property: ${property}\n`
          out += `    types: [${types.join(', ')}]\n`
        }
      }
    } else {
      if (sumOfProducts.products.composition != null) {
        out += `  composition: [${sumOfProducts.products.composition.join(', ')}]\n`
      }
    }
  }

  return out
}
