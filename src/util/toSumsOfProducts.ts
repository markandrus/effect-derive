import { Node, type TypeAliasDeclaration, type TypeLiteralNode, type TypeReferenceNode } from 'ts-morph'
import { type State, type UnmergedSumOfProducts, expand, expandTypeReference, init, reset } from './expand.ts'
import { getTyArgStrAtHoleIndex } from './getTyArgStrAtHoleIndex.ts'
import { notNull } from './notNull.ts'

/**
 * A "sum of products"-style representation for a {@link TypeAliasDeclaration} with at least one type parameter.
 */
export interface SumOfProducts {
  /**
   * The index of the type parameter that we'll use for deriving Covariant, Foldable, etc.
   */
  holeIndex: number

  /**
   * In our "sum of products"-style representation, a {@link TypeAliasDeclaration} will be a sum of
   *
   *   - one {@link TypeLiteralWithCompositions},
   *   - one {@link TypeReferenceWithComposition}, or
   *   - multiple {@link TypeLiteralWithCompositions}s or {@link TypeReferenceWithComposition}s and a discriminator for
   *     distinguishing between them.
   *
   */
  objects:
    | TypeLiteralWithCompositions
    | TypeReferenceWithComposition
    | [discriminator: string, tyNodes: Map<string, TypeLiteralWithCompositions | TypeReferenceWithComposition>]
}

export interface TypeLiteralWithCompositions {
  kind: 'TypeLiteral'

  /**
   * The original {@link TypeLiteralNode} that this {@link TypeLiteralWithCompositions} represents.
   */
  tyNode: TypeLiteralNode

  /**
   * For each property of the {@link TypeLiteralNode} containing a "hole" we care about, this array contains an entry
   * for the property and an array of type constructor names representing the "path" to the "hole".
   *
   * For example, if our hole is `A`, then a {@link TypeLiteralNode} like
   *
   * ```json
   * {
   *   "foo": A,
   *   "bar": Bar<A>,
   *   "baz", Foo<Bar<A>>,
   *   "qux": "ignored",
   * }
   * ```
   *
   * would produce
   *
   * ```js
   * new Map([["foo", []], ["bar", ["Bar"]], ["baz", ["Foo", "Bar"]]])
   * ```
   */
  compositions: Map<string, string[]>
}

export interface TypeReferenceWithComposition {
  kind: 'TypeReference'

  /**
   * The original {@link TypeReferenceNode} that this {@link TypeReferenceWithComposition} represents.
   */
  tyNode: TypeReferenceNode

  /**
   * An array of type constructor names representing the "path" to the "hole" we care about.
   *
   * For example, if our hole is `A`, then a {@link TypeReferenceNode} like
   *
   * ```
   * Foo<Bar<A>>
   * ```
   *
   * would produce
   *
   * ```js
   * ["Foo", "Bar"]
   * ```
   */
  composition: string[]
}

type TypeReferenceWithNullableComposition = Omit<TypeReferenceWithComposition, 'composition'> & {
  composition: string[] | null
}

/**
 * Convert a {@link TypeAliasDeclaration} and all of the {@link TypeAliasDeclaration}s it depends on to a "sum of
 * products"-style representation.
 *
 * @param decl the {@link TypeAliasDeclaration} to convert
 * @param holeIndex the index of the "hole" we care about; this should be a valid index into `decl.getTypeParameters()`
 * @param preconfigured the names of any preconfigured {@link TypeReferenceNode}s that do not need to be expanded; for
 *   example, built-in types like "Array" and "ReadonlyArray", or user-supplied types
 */
export function toSumsOfProducts(
  decl: TypeAliasDeclaration,
  holeIndex: number,
  preconfigured?: Set<string>
): Map<TypeAliasDeclaration, SumOfProducts> {
  const unmerged = new Map<TypeAliasDeclaration, UnmergedSumOfProducts>()

  let state = init(unmerged, decl, preconfigured)
  for (const decl of state.tyAliasDeclsToExpand) {
    expand(state, decl, holeIndex)
    state = reset(state)
  }

  return merge(state, unmerged)
}

function merge(
  state: State,
  input: Map<TypeAliasDeclaration, UnmergedSumOfProducts>
): Map<TypeAliasDeclaration, SumOfProducts> {
  const output = new Map<TypeAliasDeclaration, SumOfProducts>()

  for (const [decl, sumOfProducts] of input) {
    // We can throw this away because (1) it lacks `holeIndex` and (2) we only expanded it for tracking discriminators.
    if (!holeIndexIsNotNull(sumOfProducts)) {
      continue
    }

    const tyArgStr = getTyArgStrAtHoleIndex(decl, sumOfProducts.holeIndex)
    const objects = mergeCases(state, sumOfProducts, tyArgStr)

    output.set(decl, { ...sumOfProducts, objects })
  }

  return output
}

function holeIndexIsNotNull(
  sumOfProducts: UnmergedSumOfProducts
): sumOfProducts is UnmergedSumOfProducts & { holeIndex: number } {
  return sumOfProducts.holeIndex != null
}

function mergeCases(
  state: State,
  unmergedSumOfProducts: UnmergedSumOfProducts,
  tyArgStr: string
): SumOfProducts['objects'] {
  const { products } = unmergedSumOfProducts

  // Zero Type Literals
  if (products.length === 0) {
    throw new Error('No type references or type literals?')
  }

  // Singular Type Literal
  if (products.length === 1) {
    const product = products[0]
    if (Node.isTypeLiteral(product.originalTyNode)) {
      if (!('compositions' in product)) {
        throw new Error('Expected `compositions` to be a Map')
      }
      return {
        kind: 'TypeLiteral',
        tyNode: product.originalTyNode,
        compositions: notNull(product.compositions)
      }
    } else {
      return {
        kind: 'TypeReference',
        tyNode: product.originalTyNode,
        composition: notNull('composition' in product ? product.composition : null)
      }
    }
  }

  // Multiple Type Literals
  const discriminatorToValuesToOriginalTyNodes = new Map<
    string,
    Map<string, Array<TypeLiteralWithCompositions | TypeReferenceWithNullableComposition>>
  >()
  for (const product of products) {
    for (const [discriminator, discriminatorValue] of product.discriminators) {
      let discriminatorValuesToTyNodes = discriminatorToValuesToOriginalTyNodes.get(discriminator)
      if (discriminatorValuesToTyNodes == null) {
        discriminatorValuesToTyNodes = new Map()
        discriminatorToValuesToOriginalTyNodes.set(discriminator, discriminatorValuesToTyNodes)
      }

      let tyNodes = discriminatorValuesToTyNodes.get(discriminatorValue)
      if (tyNodes == null) {
        tyNodes = []
        discriminatorValuesToTyNodes.set(discriminatorValue, tyNodes)
      }

      if (Node.isTypeLiteral(product.originalTyNode)) {
        if (!('compositions' in product)) {
          throw new Error('Expected `compositions` to be a Map')
        }
        tyNodes.push({
          kind: 'TypeLiteral',
          tyNode: product.originalTyNode,
          compositions: notNull(product.compositions)
        })
      } else {
        tyNodes.push({
          kind: 'TypeReference',
          tyNode: product.originalTyNode,
          composition: 'composition' in product ? product.composition : null
        })
      }
    }
  }

  searchForDiscriminator: for (const [
    discriminator,
    discriminatorValuesToTyNodes
  ] of discriminatorToValuesToOriginalTyNodes) {
    // FIXME(mroberts): Types are weird.
    const valueToOriginalTyNodes = new Map<string, TypeLiteralWithCompositions | TypeReferenceWithNullableComposition>()

    for (const [value, tyNodeArray] of discriminatorValuesToTyNodes) {
      // The (potential) discriminator has a value that maps to multiple type nodes; therefore, we cannot use it.
      if (tyNodeArray.length !== 1) {
        continue searchForDiscriminator
      }

      valueToOriginalTyNodes.set(value, tyNodeArray[0])
    }

    // If our discriminator has values covering all of the objects we c
    if (valueToOriginalTyNodes.size === products.length) {
      const filteredTyNodes = new Map<string, TypeLiteralWithCompositions | TypeReferenceWithComposition>()
      for (const [value, tyNodeWithCompositions] of valueToOriginalTyNodes) {
        if (tyNodeWithCompositions.kind === 'TypeLiteral' && tyNodeWithCompositions.compositions != null) {
          filteredTyNodes.set(value, tyNodeWithCompositions)
        } else if (tyNodeWithCompositions.kind === 'TypeReference' && tyNodeWithCompositions.composition != null) {
          filteredTyNodes.set(value, { ...tyNodeWithCompositions, composition: tyNodeWithCompositions.composition })
        }
      }

      return [discriminator, filteredTyNodes]
    }
  }

  throw new Error('Cannot deduce discriminator')
}
