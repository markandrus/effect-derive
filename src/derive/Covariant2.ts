import { dirname, relative } from 'node:path'
import type { TypeAliasDeclaration } from 'ts-morph'

import { OutFile } from '../util/OutFile.ts'
import type { Registries } from '../util/Registry.ts'
import type { SumOfProducts } from '../util/toSumsOfProducts.ts'
import deriveTypeLambda from './TypeLambda.ts'

export default function (
  outFilePath: string,
  registries: Pick<Registries, 'covariant' | 'typeLambda'>,
  sumsOfProducts: Map<TypeAliasDeclaration, SumOfProducts>,
  node: TypeAliasDeclaration,
  prefix?: string
): OutFile {
  const outFile = new OutFile()

  outFile
    .addPackageAsteriskImport('@effect/typeclass/Covariant', 'covariant')
    .addPackageImport('effect/Function', 'dual')

  for (const [tyAliasDecl, sumOfProducts] of sumsOfProducts) {
    const forType = tyAliasDecl.getName()
    const prefix = tyAliasDecl.getName() === node.getName() ? '' : forType
    registries.covariant.set(forType, [sumOfProducts.holeIndex, `${prefix}Covariant`])

    if (!registries.typeLambda.has(forType)) {
      // FIXME(mroberts): `inFilePath` cannot always be used.
      const inFilePath = relative(dirname(outFilePath), tyAliasDecl.getSourceFile().getFilePath())
      outFile.merge(
        deriveTypeLambda(
          inFilePath.startsWith('.') ? inFilePath : `./${inFilePath}`,
          forType,
          sumOfProducts.holeIndex,
          registries.typeLambda,
          tyAliasDecl,
          prefix !== ''
        )
      )
    }
  }

  for (const [tyAliasDecl, sumOfProducts] of sumsOfProducts) {
    const forType = tyAliasDecl.getName()
    const prefix = tyAliasDecl.getName() === node.getName() ? '' : forType

    // FIXME
    // FIXME(mroberts): `inFilePath` cannot always be used.
    const inFilePath = relative(dirname(outFilePath), tyAliasDecl.getSourceFile().getFilePath())
    outFile.addLocalImport(inFilePath.startsWith('.') ? inFilePath : `./${inFilePath}`, forType, true)

    const tyParamArray = tyAliasDecl.getTypeParameters()
    const freeTyParamArray = tyParamArray.flatMap((_, i) => (i === sumOfProducts.holeIndex ? [] : [`X${i}`]))
    const freeTyParams = freeTyParamArray.length === 0 ? '' : `<${freeTyParamArray.join(', ')}>`
    const tyParamsA = tyParamArray.map((_, i) => (i === sumOfProducts.holeIndex ? 'A' : `X${i}`)).join(', ')
    const tyParamsB = tyParamArray.map((_, i) => (i === sumOfProducts.holeIndex ? 'B' : `X${i}`)).join(', ')

    outFile.addDeclarations(`\
${prefix ? '' : 'export '}const ${prefix ? `${prefix}$` : ''}map: {
  <A, B>(f: (a: A) => B): ${freeTyParams}(self: ${forType}<${tyParamsA}>) => ${forType}<${tyParamsB}>
  <${tyParamsA}, B>(self: ${forType}<${tyParamsA}>, f: (a: A) => B): ${forType}<${tyParamsB}>
} = dual(
  2,
  <${tyParamsA}, B>(self: ${forType}<${tyParamsA}>, f: (a: A) => B): ${forType}<${tyParamsB}> => {
${(() => {
  if (Array.isArray(sumOfProducts.products)) {
    const [discriminator, cases] = sumOfProducts.products
    return `    switch (self[${JSON.stringify(discriminator)}]) {
${[...cases.entries()]
  .map(([value, map]) => {
    return `      case ${value}:
${(() => {
  if (map.kind === 'TypeLiteral') {
    return `        return {
          ...self,
${[...map.compositions.entries()]
  .map(([prop, tyNames], i, array) => {
    return `          ${JSON.stringify(prop)}: ${buildMapFunction(registries, tyNames, `self[${JSON.stringify(prop)}]`)}${i < array.length - 1 ? ',' : ''}`
  })
  .join('\n')}
        }`
  }
  return `        return ${buildMapFunction(registries, map.composition, 'self')}`
})()}`
  })
  .join('\n')}
      default:
        return self
    }`
  }

  if (sumOfProducts.products.kind === 'TypeLiteral') {
    return `    return {
      ...self,
${[...sumOfProducts.products.compositions.entries()]
  .map(([prop, tyNames], i, array) => {
    return `      ${JSON.stringify(prop)}: ${buildMapFunction(registries, tyNames, `self[${JSON.stringify(prop)}]`)}${i < array.length - 1 ? ',' : ''}`
  })
  .join('\n')}
    }`
  }

  if (sumOfProducts.products.kind === 'TypeReference') {
    return `    return ${buildMapFunction(registries, sumOfProducts.products.composition, 'self')}`
  }

  return `
  `
})()}
  }
)

${prefix ? '' : 'export '}const ${prefix ? `${prefix}$` : ''}imap = covariant.imap<${getTypeLambda(registries, forType)}>(${prefix ? `${prefix}$` : ''}map)

${prefix ? '' : 'export '}const ${prefix}Covariant: covariant.Covariant<${getTypeLambda(registries, forType)}> = {
  imap${prefix ? `: ${prefix}$imap` : ''},
  map${prefix ? `: ${prefix}$map` : ''}
}

`)
  }

  return outFile
}

function getTypeLambda(registry: Pick<Registries, 'typeLambda'>, forType: string): string {
  const result = registry.typeLambda.get(forType)
  if (!result) throw new Error(`Missing TypeLambda instance for type ${forType}`)
  return result[1]
}

/**
 * @visibleForTesting
 */
export function buildMapFunction(registry: Pick<Registries, 'covariant'>, tyNames: string[], x: string): string {
  const mapFunctions = tyNames.map(tyName => {
    const result = registry.covariant.get(tyName)
    if (!result) throw new Error(`Missing Covariant instance for type ${tyName}`)
    return result[1] + '.map'
  })

  if (mapFunctions.length === 0) {
    return `f(${x})`
  }

  let out = ''

  let i = 0
  let suffix = ''
  for (const mapFunction of mapFunctions) {
    if (i++ === 0) {
      out += `${mapFunction}(${x}, `
      suffix += 'f)'
    } else {
      out += `_ => ${mapFunction}(_, `
      suffix += ')'
    }
  }

  out += suffix

  return out
}
