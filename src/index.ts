import * as fs from 'node:fs'
import * as path from 'node:path'
import * as url from 'node:url'
import * as util from 'node:util'

import { Project, type TypeAliasDeclaration } from 'ts-morph'

import deriveBaseFunctor from './derive/BaseFunctor.ts'
import deriveCovariant from './derive/Covariant.ts'
import deriveCovariant2 from './derive/Covariant2.ts'
import deriveFoldable from './derive/Foldable.ts'
import deriveTraversable from './derive/Traversable.ts'
import deriveTypeLambda from './derive/TypeLambda.ts'
import { parseRegistryFlags } from './util/Registry.ts'
import { expandTypeAliasDeclaration } from './util/expandTypeAliasDeclaration.ts'
import { guessDiscriminator } from './util/guessDiscriminator.ts'
import { toSumsOfProducts } from './util/toSumsOfProducts.ts'

export function main() {
  const { positionals, values: flags } = util.parseArgs({
    allowPositionals: true,
    options: {
      'for-type': { type: 'string' },
      'hole-index': { type: 'string' },
      discriminator: { type: 'string' },
      'in-file': { type: 'string' },
      'out-file': { type: 'string' },
      covariant: { type: 'string', multiple: true },
      foldable: { type: 'string', multiple: true },
      traversable: { type: 'string', multiple: true },
      'type-lambda': { type: 'string', multiple: true }
    }
  })

  const derivations = new Set(positionals)
  if (derivations.size === 0) {
    throw new Error(
      `At least one positional argument is required ("Covariant", "BaseFunctor", "Foldable", "Traversable" or "TypeLambda")`
    )
  }

  if ((derivations.has('Recursive') || derivations.has('Corecursive')) && !derivations.has('BaseFunctor')) {
    throw new Error(
      'Deriving "Recursive" or "Corecursive" requires deriving "BaseFunctor"; ensure you pass the positional argument "BaseFunctor"'
    )
  }

  const extrasToDerive = new Set<string>()
  if (derivations.has('BaseFunctor')) {
    for (const derivation of derivations) {
      if (derivation === 'BaseFunctor') continue
      derivations.delete(derivation)
      extrasToDerive.add(derivation)
    }
  }

  let inFilePath = flags['in-file']
  if (inFilePath == null) {
    throw new Error('--in-file is required')
  }

  const forType = flags['for-type']
  if (forType == null) {
    throw new Error('--for-type is required')
  }

  let holeIndex: number | undefined
  const holeIndexString = flags['hole-index']
  if (holeIndexString != null) {
    holeIndex = Number.parseInt(holeIndexString)
    if (!Number.isFinite(holeIndex)) {
      throw new Error('--hole-index requires an integer argument')
    }
  }

  const outFilePath = flags['out-file']
  if (outFilePath == null) {
    throw new Error('--out-file is required')
  }

  const [registries, outFile] = parseRegistryFlags(process.cwd(), inFilePath, outFilePath, {
    covariant: flags.covariant ?? [],
    foldable: flags.foldable ?? [],
    traversable: flags.traversable ?? [],
    typeLambda: flags['type-lambda'] ?? []
  })

  const project = new Project()
  const inFile = project.addSourceFileAtPath(inFilePath)

  inFilePath = './' + path.relative(path.dirname(outFilePath), inFilePath)

  const tyAliasDecl = inFile.getTypeAliasOrThrow(forType)
  const tyAliasDecls = expandTypeAliasDeclaration(tyAliasDecl, holeIndex)
  holeIndex ??= tyAliasDecls.get(tyAliasDecl)!
  tyAliasDecls.delete(tyAliasDecl)

  const extraCovariants = new Map<TypeAliasDeclaration, number>()
  const extraFoldables = new Map<TypeAliasDeclaration, number>()
  const extraTraversables = new Map<TypeAliasDeclaration, number>()
  const extraTypeLambdas = new Map<TypeAliasDeclaration, number>()

  registries.covariant.set(forType, [holeIndex, 'map'])
  registries.foldable.set(forType, [holeIndex, 'reduce'])
  registries.traversable.set(forType, [holeIndex, 'traverse'])
  // registries.typeLambda.set(forType, [holeIndex, ''])

  for (const [tyAliasDecl, holeIndex] of tyAliasDecls) {
    const name = tyAliasDecl.getName()

    if (!registries.covariant.has(name)) {
      extraCovariants.set(tyAliasDecl, holeIndex)
      registries.covariant.set(name, [holeIndex, `${name}Covariant.map`])
    }

    if (!registries.foldable.has(name)) {
      extraFoldables.set(tyAliasDecl, holeIndex)
      registries.foldable.set(name, [holeIndex, `${name}Foldable.reduce`])
    }

    if (!registries.traversable.has(name)) {
      extraTraversables.set(tyAliasDecl, holeIndex)
      registries.traversable.set(name, [holeIndex, `${name}Traversable.traverse`])
    }

    if (!registries.typeLambda.has(name)) {
      extraTypeLambdas.set(tyAliasDecl, holeIndex)
      registries.typeLambda.set(name, [holeIndex, `${name}TypeLambda`])
    }
  }

  let discriminator = flags.discriminator
  if (discriminator == null) {
    const result = guessDiscriminator(tyAliasDecl)
    if (result.type === 'error') {
      throw new Error('Failed to guess a discriminator; explicitly set one via --discriminator')
    }

    if (result.type === 'necessary') {
      discriminator = result.chosen
    }
  }

  for (const derivation of derivations) {
    switch (derivation) {
      case 'Covariant2': {
        registries.typeLambda.clear()
        // TODO: Populate preconfigured?
        const sumsOfProducts = toSumsOfProducts(tyAliasDecl, holeIndex)
        outFile.merge(deriveCovariant2(outFilePath, registries, sumsOfProducts, tyAliasDecl))
        break
      }
      case 'Covariant':
        for (const [tyAliasDecl, holeIndex] of extraCovariants) {
          const forType = tyAliasDecl.getName()
          if (extraTypeLambdas.has(tyAliasDecl)) {
            outFile.merge(deriveTypeLambda(inFilePath, forType, holeIndex, registries.typeLambda, tyAliasDecl, true))
            extraTypeLambdas.delete(tyAliasDecl)
          }
          outFile.merge(deriveCovariant(inFilePath, forType, holeIndex, undefined, registries, tyAliasDecl, forType))
          extraCovariants.delete(tyAliasDecl)
        }
        outFile.merge(deriveCovariant(inFilePath, forType, holeIndex, discriminator, registries, tyAliasDecl))
        break
      case 'BaseFunctor':
        outFile.merge(deriveBaseFunctor(inFilePath, forType, discriminator, registries, tyAliasDecl, extrasToDerive))
        break
      case 'Foldable':
        outFile.merge(deriveFoldable(inFilePath, forType, holeIndex, discriminator, registries, tyAliasDecl))
        break
      case 'Traversable':
        outFile.merge(deriveTraversable(inFilePath, forType, holeIndex, discriminator, registries, tyAliasDecl))
        break
      case 'TypeLambda':
        outFile.merge(deriveTypeLambda(inFilePath, forType, holeIndex, registries.typeLambda, tyAliasDecl))
        break
      case 'Recursive':
      case 'Corecursive':
        break
      default:
        throw new Error(`I don\'t know how to derive "${derivation}"`)
    }
  }

  fs.writeFileSync(outFilePath, outFile.toString())
}

if (import.meta.url.startsWith('file:')) {
  const modulePath = url.fileURLToPath(import.meta.url)
  if (process.argv[1] === modulePath) {
    main()
  }
}
