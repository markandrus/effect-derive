/**
 * Writes the recursion schemes of one recursive type, and its Recursive and Corecursive instances. Each scheme is the
 * scheme of the same name in the runtime, applied to an instance of the type. The generated function takes the value
 * first, and it fixes the types, so a call needs no type arguments:
 *
 *     export function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B {
 *       return cata(ExprInstances.Recursive<Ann>())<B>(alg)(self)
 *     }
 *
 *     export function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann> {
 *       return ana(ExprInstances.Corecursive<Ann>())<S>(coalg)(seed)
 *     }
 *
 * `// @derive Recursive` asks for the folds (`cata`, `para`, `zygo`, `histo`), and `// @derive Corecursive` for the
 * unfolds (`ana`, `apo`, `futu`). Both instances hold the Covariant instance of the base functor, so both need
 * `// @derive Covariant for ExprF`. `hylo` takes that Covariant instance alone, so it is written whenever Covariant is
 * derived.
 */

import { type Doc, group, indent, join, line, list, signature } from '../Doc.ts'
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

/** One generated scheme. The comments give the values for `zygoExpr`. */
interface Scheme {
  /** The name of the scheme in the runtime: `zygo`. The generated function is named after it and the type. */
  scheme: string
  /** The module of the runtime that exports the scheme: `typeclass/Recursive`. */
  module: string
  /** An expression for the instance that the scheme of the runtime takes: `ExprInstances.Recursive<Ann>()`. */
  instance: string
  /** The type parameters that the function declares after those of the type: `H` and `B`. */
  carriers: ReadonlyArray<string>
  /** The type arguments of the scheme of the runtime. They are `carriers` unless this is set. */
  typeArgs?: ReadonlyArray<string>
  /** The first parameter of the function, which is the value to fold or the seed to unfold: `self: Expr<Ann>`. */
  subject: [name: string, type: string]
  /** The algebras and coalgebras that the function takes after the subject, with their types: `helper` and `main`. */
  functions: ReadonlyArray<[name: string, type: Doc]>
  /** The type of the result: `B`. */
  result: string
}

/** Writes the schemes of a type, and the instances that `wants` asks for. */
export function schemes(emitter: Emitter, base: BaseFunctor, wants: Wants): void {
  const { declared, name, functor: d, covariant, used } = base
  const typeName = declared.name
  const params = declared.params.map(p => p.name)
  const typeParams = emitter.declared(declared.params)
  const self = generic(typeName, params)
  const B = fresh('B', [...params, ...used])
  const S = fresh('S', [...params, ...used, B])
  const H = fresh('H', [...params, ...used, B])
  /** Writes the base functor with `child` in place of its children: `ExprF<Ann, child>`. */
  const layer = (child: Doc): Doc => [`${name}<`, join(', ', [...params, child]), '>']
  /** Writes an algebra as a parameter: `alg: (layer: ExprF<Ann, child>) => B`. */
  const alg = (child: Doc, as = 'alg', result = B): [string, Doc] => [as, ['(layer: ', layer(child), `) => ${result}`]]
  /** Writes a coalgebra as a parameter: `coalg: (seed: S) => ExprF<Ann, child>`. */
  const coalg = (child: Doc): [string, Doc] => ['coalg', [`(seed: ${S}) => `, layer(child)]]

  /**
   * Declares the function of one scheme. Its body is one call of the scheme of the runtime:
   * `return zygo(ExprInstances.Recursive<Ann>())<H, B>(helper, main)(self)`.
   */
  const declare = ({ scheme, module, instance, carriers, typeArgs, subject, functions, result }: Scheme): void => {
    const run = emitter.out.addRuntime(emitter.runtime(module), scheme, false)
    const args = [subject, ...functions].map(([as, type]) => [`${as}: `, type])
    const names = functions.map(([as]) => as)
    emitter.declareFunction(`${scheme}${typeName}`, signature([...typeParams, ...carriers], args, result), [
      ['return ', run, `(${instance})`, list('<', typeArgs ?? carriers, '>'), list('(', names, ')'), `(${subject[0]})`]
    ])
  }
  /** Writes an expression for the Recursive or Corecursive instance of the type at its own type parameters. */
  const instanceOf = (cls: string): string =>
    `${typeName}Instances.${cls}${params.length === 0 ? '' : `<${params.join(', ')}>()`}`
  const fold = (scheme: string, functions: Scheme['functions'], carriers = [B]): void =>
    declare({
      scheme,
      module: 'typeclass/Recursive',
      instance: instanceOf('Recursive'),
      carriers,
      subject: ['self', self],
      functions,
      result: B
    })
  const unfold = (scheme: string, child: Doc): void =>
    declare({
      scheme,
      module: 'typeclass/Corecursive',
      instance: instanceOf('Corecursive'),
      carriers: [S],
      subject: ['seed', S],
      functions: [coalg(child)],
      result: self
    })

  if (wants.recursive || wants.corecursive) emitter.importDecl(declared)
  const lambda = wants.recursive || wants.corecursive ? emitter.typeLambda(d, name) : undefined
  if (wants.recursive && lambda != null) {
    fixpointInstance(emitter, 'Recursive', declared, lambda, covariant, 't => t')
    fold('cata', [alg(B)])
    // In `para`, each child is the pair of the child and its result.
    fold('para', [alg(`[${self}, ${B}]`)])
    // In `zygo`, each child that `main` receives is the pair of the result of `helper` and the result of `main`.
    fold('zygo', [alg(H, 'helper', H), alg(`readonly [${H}, ${B}]`, 'main')], [H, B])
    // In `histo`, each child is its result together with the layer that the result was computed from.
    fold('histo', [alg(alias(emitter, base, lambda, 'Cofree', B))])
  }
  if (wants.corecursive && lambda != null) {
    fixpointInstance(emitter, 'Corecursive', declared, lambda, covariant, 't => t')
    unfold('ana', S)
    // In `apo`, each child is a seed to continue from, or a finished value of the type.
    unfold('apo', `{ seed: ${S} } | { done: ${self} }`)
    // In `futu`, each child is a seed or another layer, whose children are of the same form.
    unfold('futu', alias(emitter, base, lambda, 'Free', S))
  }
  // `hylo` never builds a value of the type, so it takes the Covariant instance of the base functor and neither of the
  // instances of the type. The scheme of the runtime cannot infer the type parameters of the type from that instance,
  // so they are passed as type arguments: `hylo(ExprFInstances.Covariant)<S, B, never, never, Ann>(alg, coalg)(seed)`.
  declare({
    scheme: 'hylo',
    module: 'typeclass/Recursive',
    instance: covariant,
    carriers: [S, B],
    typeArgs: [S, B, ...filled(params)],
    subject: ['seed', S],
    functions: [alg(B), coalg(S)],
    result: B
  })
}

/**
 * Declares an alias for the runtime's `Cofree` or `Free` at the base functor of the type. The alias takes the type's
 * own type parameters and then the carrier:
 *
 *     export type ExprCofree<Ann, B> = Cofree<ExprFTypeLambda, never, never, Ann, B>
 *
 * Returns the alias at the type's own type parameters and `carrier`: `ExprCofree<Ann, B>`.
 */
function alias(emitter: Emitter, base: BaseFunctor, lambda: Lambda, of: 'Cofree' | 'Free', carrier: string): string {
  const params = base.declared.params.map(p => p.name)
  const name = `${base.declared.name}${of}`
  emitter.out.declare(name, 'type')
  emitter.out.chunks.push([
    `export type ${name}`,
    list('<', [...emitter.declared(base.declared.params), carrier], '>'),
    ' = ',
    emitter.runtimeType(`data/${of}`, of),
    list('<', [lambda.ref, ...filled(params), carrier], '>')
  ])
  return generic(name, [...params, carrier])
}

/**
 * Adds a Recursive or Corecursive instance to the instances of a type:
 *
 *     export const ExprInstances = {
 *       Recursive: <Ann>(): Recursive<Expr<Ann>, ExprFTypeLambda, never, never, Ann> =>
 *         ({ F: ExprFInstances.Covariant, project: t => t })
 *     }
 *
 * `F` is an expression for the Covariant instance of the base functor. `identity` is the expression for `project`,
 * which takes a value of the type to one layer of it, or for `embed`, which goes back. Both return their argument at
 * runtime. For a type with type parameters, the member is a function of them that returns the instance. `family` is
 * `'Family'` for the instance of a family.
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
  const fill = params.length === 0 ? '' : `, ${filled(params).join(', ')}`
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
