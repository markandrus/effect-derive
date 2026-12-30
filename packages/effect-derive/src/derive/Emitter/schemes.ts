/**
 * Writes the recursion schemes of one recursive type as plain functions, and its Recursive and Corecursive
 * instances. Each function does what the scheme of the same name in the runtime does when it is given the instances
 * of the type, but it calls the `map` of the base functor directly:
 *
 *     export function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B {
 *       return alg(mapExprF<Ann, Expr<Ann>, B>(self, child => cataExpr<Ann, B>(child, alg)))
 *     }
 *
 *     export function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann> {
 *       return mapExprF<Ann, S, Expr<Ann>>(coalg(seed), next => anaExpr<Ann, S>(next, coalg))
 *     }
 *
 * `// @derive Recursive` asks for the folds (`cata`, `para`, `zygo`, `histo`), and `// @derive Corecursive` for the
 * unfolds (`ana`, `apo`, `futu`). `hylo` needs only the base functor, so it is always written.
 *
 * The text of each scheme is a template with the names of the type filled in. Nothing here is recursive, so nothing
 * here is a fold.
 */

import { block, call, type Doc, group, indent, join, line, list, signature } from '../Doc.ts'
import type { Emitter, Lambda } from '../Emitter.ts'
import type { Declared } from '../lower.ts'
import { fresh } from '../Printer.ts'
import type { Derivation } from '../Shape.ts'
import type { Wants } from './baseFunctor.ts'
import { filled, generic } from './common.ts'

/** The base functor that the schemes are written for. */
interface BaseFunctor {
  /** The recursive type: `Expr`. */
  declared: Declared
  /** The name of its base functor: `ExprF`. */
  name: string
  /** The derivation of the base functor over its children. */
  functor: Derivation
  /** An expression for the Covariant instance of the base functor: `ExprFInstances.Covariant`. */
  covariant: string
  /** Names that the type already uses, which a new type parameter must avoid. */
  used: ReadonlyArray<string>
}

/** The names that every scheme of one type is written with. */
interface Names {
  /** `Expr` */
  typeName: string
  /** `ExprF` */
  name: string
  /** The names of the type's own type parameters: `Ann`. */
  params: ReadonlyArray<string>
  /** The same type parameters as a signature declares them, with their constraints. */
  typeParams: ReadonlyArray<string>
  /** The type at its own type parameters: `Expr<Ann>`. */
  self: string
  /** The `map` of the base functor: `mapExprF`. */
  mapF: string
  /** The type parameter for the result of a fold. */
  B: string
  /** The type parameter for the seed of an unfold. */
  S: string
  used: ReadonlyArray<string>
  /** The base functor with `child` in place of its children: `ExprF<Ann, child>`. */
  functor: (child: Doc) => Doc
  /** `mapF` with its type arguments, for a call that maps the children from `from` to `to`. */
  map: (from: Doc, to: Doc) => Doc
}

/** Writes the schemes of a type, and the instances that `wants` asks for. */
export function schemes(emitter: Emitter, base: BaseFunctor, wants: Wants): void {
  const { declared, name, functor: d, covariant, used } = base
  const typeName = declared.name
  const params = declared.params.map(p => p.name)
  const typeParams = emitter.declared(declared.params)
  const mapF = emitter.ensureFunction('map', d, true)
  const B = fresh('B', [...params, ...used])
  const S = fresh('S', [...params, ...used, B])
  const names: Names = {
    typeName,
    name,
    params,
    typeParams,
    self: generic(typeName, params),
    mapF,
    B,
    S,
    used,
    functor: child => [`${name}<`, join(', ', [...params, child]), '>'],
    map: (from, to) => [`${mapF}<`, join(', ', [...params, from, to]), '>']
  }

  if (wants.recursive || wants.corecursive) emitter.importDecl(declared)
  const lambda = wants.recursive || wants.corecursive ? emitter.typeLambda(d, name) : undefined
  if (wants.recursive && lambda != null) {
    fixpointInstance(emitter, 'Recursive', declared, lambda, covariant, 't => t')
    folds(emitter, names, lambda)
  }
  if (wants.corecursive && lambda != null) {
    fixpointInstance(emitter, 'Corecursive', declared, lambda, covariant, 't => t')
    unfolds(emitter, names, lambda)
  }
  refold(emitter, names)
}

/** Writes `cataFoo`, `paraFoo`, `zygoFoo` and `histoFoo`. */
function folds(emitter: Emitter, names: Names, lambda: Lambda): void {
  const { typeName, name, params, typeParams, self, mapF, B, used, functor, map } = names
  const again = `cata${typeName}<${[...params, B].join(', ')}>`
  const children = call(`${mapF}<${[...params, self, B].join(', ')}>`, [
    'self',
    ['child => ', call(again, ['child', 'alg'])]
  ])
  const args = [`self: ${self}`, `alg: (layer: ${generic(name, [...params, B])}) => ${B}`]
  emitter.declareFunction(`cata${typeName}`, signature([...typeParams, B], args, B), [
    ['return ', call('alg', [children])]
  ])
  // The same, with each child paired with its result.
  const pair = `[${self}, ${B}]`
  const paired = call(`${mapF}<${[...params, self, pair].join(', ')}>`, [
    'self',
    ['child => ', list('[', ['child', call(`para${typeName}<${[...params, B].join(', ')}>`, ['child', 'alg'])], ']')]
  ])
  const paraArgs = [`self: ${self}`, `alg: (layer: ${generic(name, [...params, pair])}) => ${B}`]
  emitter.declareFunction(`para${typeName}`, signature([...typeParams, B], paraArgs, B), [
    ['return ', call('alg', [paired])]
  ])
  // A fold to the pair of the helper's result and the main one's, of which the helper sees the first only.
  const H = fresh('H', [...params, ...used, B])
  const both = `readonly [${H}, ${B}]`
  const zygoArgs = [
    `self: ${self}`,
    ['helper: (layer: ', functor(H), `) => ${H}`],
    ['main: (layer: ', functor(both), `) => ${B}`]
  ]
  const step = list('[', [call('helper', [call(map(both, H), ['layer', 'pair => pair[0]'])]), 'main(layer)'], ']')
  emitter.declareFunction(`zygo${typeName}`, signature([...typeParams, H, B], zygoArgs, B), [
    ['return ', call(`cata${typeName}<${[...params, both].join(', ')}>`, ['self', ['layer => ', step]]), '[1]']
  ])
  // A fold to each result together with the layer of results it was made from, which is what a step is handed.
  const cofree = [emitter.runtimeType('data/Cofree', 'Cofree'), `<${lambda.ref}, ${filled(params)}, ${B}>`]
  const histoArgs = [`self: ${self}`, ['alg: (layer: ', functor(cofree), `) => ${B}`]]
  emitter.declareFunction(`histo${typeName}`, signature([...typeParams, B], histoArgs, B), [
    block(
      [`const go = (child: ${self}): `, cofree, ' => {'],
      [['const layer = ', call(map(self, cofree), ['child', 'go'])], 'return [alg(layer), layer]']
    ),
    'return go(self)[0]'
  ])
}

/** Writes `anaFoo`, `apoFoo` and `futuFoo`. */
function unfolds(emitter: Emitter, names: Names, lambda: Lambda): void {
  const { typeName, name, params, typeParams, self, mapF, S, functor, map } = names
  const again = `ana${typeName}<${[...params, S].join(', ')}>`
  const layer = call(`${mapF}<${[...params, S, self].join(', ')}>`, [
    'coalg(seed)',
    ['next => ', call(again, ['next', 'coalg'])]
  ])
  const args = [`seed: ${S}`, `coalg: (seed: ${S}) => ${generic(name, [...params, S])}`]
  emitter.declareFunction(`ana${typeName}`, signature([...typeParams, S], args, self), [['return ', layer]])
  // The same, where a position of a layer may also be a finished substructure.
  const step = `{ seed: ${S} } | { done: ${self} }`
  const more = call(`apo${typeName}<${[...params, S].join(', ')}>`, ['next.seed', 'coalg'])
  const stepped = call(`${mapF}<${[...params, step, self].join(', ')}>`, [
    'coalg(seed)',
    ['next => ("seed" in next ? ', more, ' : next.done)']
  ])
  const apoArgs = [`seed: ${S}`, `coalg: (seed: ${S}) => ${generic(name, [...params, step])}`]
  emitter.declareFunction(`apo${typeName}`, signature([...typeParams, S], apoArgs, self), [['return ', stepped]])
  // The same, where a position of a layer may also be a further layer, whose positions are again one or the other.
  const free = [emitter.runtimeType('data/Free', 'Free'), `<${lambda.ref}, ${filled(params)}, ${S}>`]
  const futuArgs = [`seed: ${S}`, [`coalg: (seed: ${S}) => `, functor(free)]]
  const built = call(map(free, self), ['fa', 'free => layer(free.type === "Pure" ? coalg(free.a) : free.fa)'])
  emitter.declareFunction(`futu${typeName}`, signature([...typeParams, S], futuArgs, self), [
    ['const layer = (fa: ', functor(free), `): ${self} =>`, group(indent([line, built]))],
    'return layer(coalg(seed))'
  ])
}

/** Writes `hyloFoo`. */
function refold(emitter: Emitter, names: Names): void {
  const { typeName, name, params, typeParams, B, S, map } = names
  // An unfold and then a fold, a layer at a time: it never has a value of the type, so the base functor is enough.
  const refold = call(`hylo${typeName}<${[...params, S, B].join(', ')}>`, ['next', 'alg', 'coalg'])
  const hyloArgs = [
    `seed: ${S}`,
    `alg: (layer: ${generic(name, [...params, B])}) => ${B}`,
    `coalg: (seed: ${S}) => ${generic(name, [...params, S])}`
  ]
  emitter.declareFunction(`hylo${typeName}`, signature([...typeParams, S, B], hyloArgs, B), [
    ['return ', call('alg', [call(map(S, B), ['coalg(seed)', ['next => ', refold]])])]
  ])
}

/**
 * Adds a Recursive or Corecursive instance to the instances of a type:
 *
 *     export const ExprInstances = {
 *       Recursive: <Ann>(): Recursive<Expr<Ann>, ExprFTypeLambda, never, never, Ann> =>
 *         ({ F: ExprFInstances.Covariant, project: t => t })
 *     }
 *
 * `F` is an expression for the Covariant instance of the base functor. `identity` is the function from the type to
 * one layer of it, or back, which does nothing at runtime. For a type with type parameters, the member is a function
 * of them that returns the instance. `family` is `'Family'` for the instance of a family.
 */
export function fixpointInstance(
  emitter: Emitter,
  cls: 'Recursive' | 'Corecursive',
  owner: Declared,
  lambda: Lambda,
  F: Doc,
  identity: Doc,
  family = ''
): void {
  const params = owner.params.map(p => p.name)
  const declared = emitter.declared(owner.params)
  const fill = params.length === 0 ? '' : `, ${filled(params)}`
  const type = [
    emitter.runtimeType(`typeclass/${cls}${family}`, `${cls}${family}`),
    `<${generic(owner.name, params)}, ${lambda.ref}${fill}>`
  ]
  const instance = list(
    '{',
    [
      ['F: ', F],
      [cls === 'Recursive' ? 'project: ' : 'embed: ', identity]
    ],
    '}',
    line
  )
  const value =
    declared.length === 0
      ? [instance, ' satisfies ', type, ' as ', type]
      : [`<${declared.join(', ')}>(): `, type, ' =>', group(indent([line, '(', instance, ')']))]
  emitter.addInstance(`${owner.name}Instances`, owner, { cls, value })
}
