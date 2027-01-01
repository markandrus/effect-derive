/**
 * Writes the recursion schemes of one recursive type or of one family of types, and the Recursive and Corecursive
 * instances. Each scheme is the scheme of the same name in the runtime, applied to an instance. The generated function
 * fixes the types, so a call needs no type arguments.
 *
 * A scheme of a single type takes the value first:
 *
 *     export function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B {
 *       return cata(ExprInstances.Recursive<Ann>())<B>(alg)(self)
 *     }
 *
 *     export function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann> {
 *       return ana(ExprInstances.Corecursive<Ann>())<S>(coalg)(seed)
 *     }
 *
 * A scheme of a family takes a record with one function for each sort, and returns a record with one function for
 * each sort (see `familySchemes.ts`):
 *
 *     export function cataSyntax<R extends SyntaxSorts>(algs: {
 *       Expr: (layer: SyntaxExprF<R>) => R["Expr"]
 *       Stmt: (layer: SyntaxStmtF<R>) => R["Stmt"]
 *     }): {
 *       Expr: (self: Expr) => R["Expr"]
 *       Stmt: (self: Stmt) => R["Stmt"]
 *     } {
 *       return cataFamily(SyntaxInstances.Recursive)<R>(algs)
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

/** The base functor that the schemes of a single type are written for. */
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

/** A parameter of a generated scheme that is an algebra or a coalgebra: its name and its type. */
type Parameter = [name: string, type: Doc]

/**
 * The type or the family that schemes are written for, and how the types of its schemes are written. The schemes of a
 * single type and of a family differ only in these members. The comments give the values for `Expr<Ann>` and then for
 * the family `Syntax`.
 */
export interface Target {
  /** The recursive type (`Expr`), or the record that declares the family (`Syntax`). */
  declared: Declared
  /**
   * The text that the names of the runtime have after the names for a single type. It is empty for a single type, and
   * `'Family'` for a family: `typeclass/RecursiveFamily`, `RecursiveFamily`, `CofreeFamily`.
   */
  family: '' | 'Family'
  /** The TypeLambda of the base functor: `ExprFTypeLambda`, or `SyntaxFTypeLambda`. */
  lambda: Lambda
  /** An expression for the Covariant instance: `ExprFInstances.Covariant`, or `SyntaxFInstances.Covariant`. */
  covariant: string
  /**
   * Writes the expression for `project` and `embed` from the name of the runtime's `identity`: `identity`, or
   * `{ Expr: identity, Stmt: identity }`.
   */
  identities: (identity: Doc) => Doc
  /**
   * The names of the type parameters that the schemes declare. A fold returns `result`, an unfold starts from `seed`,
   * `zygo` has `helper` for its first fold, and `hylo` goes from `seed` to `refolded`. They are `B`, `S`, `H` and `B`
   * for a single type. For a family they are the records of carriers `R`, `R`, `H` and `R2`.
   */
  carriers: { result: string; seed: string; helper: string; refolded: string }
  /** The constraint of each of those type parameters: empty, or ` extends SyntaxSorts`. */
  constraint: string
  /** The type arguments that the runtime's `CofreeFamily` and `FreeFamily` take for the sorts: `keyof SyntaxSorts`. */
  sorts: ReadonlyArray<string>
  /** Writes the children that `para` gives an algebra: `[Expr<Ann>, B]`, or the record of such pairs for a family. */
  pair: (result: string) => Doc
  /** Writes the children that `zygo` gives `main`: `readonly [H, B]`, or `Zipped<keyof SyntaxSorts, H, R>`. */
  both: (helper: string, result: string) => Doc
  /**
   * Writes the children that a coalgebra of `apo` returns: `{ seed: S } | { done: Expr<Ann> }`, or the record of them.
   */
  step: (seed: string) => Doc
  /**
   * Writes the parameter for an algebra, or for the algebras of a family, from a layer with the children `child` to
   * `result`: `alg: (layer: ExprF<Ann, child>) => B`.
   */
  alg: (child: Doc, result: string, as?: string) => Parameter
  /**
   * Writes the parameter for a coalgebra, or for the coalgebras of a family: `coalg: (seed: S) => ExprF<Ann, child>`.
   */
  coalg: (child: Doc, seed: string) => Parameter
  /**
   * True when the generated function takes the value to fold, or the seed to unfold, as its first parameter. A scheme
   * of a family returns a record of functions instead.
   */
  applied: boolean
  /**
   * Writes the signature of a scheme, from its type parameters to the `{` that opens its body. The scheme goes from a
   * `from` to a `to`, and `x` is the name of the parameter for the `from`. Each of `from` and `to` is one of the
   * `carriers`, or the type itself.
   */
  head: (
    typeParams: ReadonlyArray<string>,
    functions: ReadonlyArray<Parameter>,
    x: string,
    from: string,
    to: string
  ) => Doc
}

/** Writes the schemes of a single type, and the instances that `wants` asks for. */
export function schemes(emitter: Emitter, base: BaseFunctor, wants: Wants): void {
  const { declared, name, functor, covariant, used } = base
  const params = declared.params.map(p => p.name)
  const self = generic(declared.name, params)
  const B = fresh('B', [...params, ...used])
  /** Writes the base functor with `child` in place of its children: `ExprF<Ann, child>`. */
  const layer = (child: Doc): Doc => [`${name}<`, join(', ', [...params, child]), '>']
  if (wants.recursive || wants.corecursive) emitter.importDecl(declared)
  declareSchemes(
    emitter,
    {
      declared,
      family: '',
      lambda: emitter.typeLambda(functor, name),
      covariant,
      identities: identity => identity,
      carriers: {
        result: B,
        seed: fresh('S', [...params, ...used, B]),
        helper: fresh('H', [...params, ...used, B]),
        refolded: B
      },
      constraint: '',
      sorts: [],
      pair: result => `[${self}, ${result}]`,
      both: (helper, result) => `readonly [${helper}, ${result}]`,
      step: seed => `{ seed: ${seed} } | { done: ${self} }`,
      alg: (child, result, as = 'alg') => [as, ['(layer: ', layer(child), `) => ${result}`]],
      coalg: (child, seed) => ['coalg', [`(seed: ${seed}) => `, layer(child)]],
      applied: true,
      head: (typeParams, functions, x, from, to) =>
        signature(
          typeParams,
          [[x, from], ...functions].map(([as, type]) => [`${as}: `, type]),
          to
        )
    },
    wants
  )
}

/**
 * Writes the schemes of `target`, and the instances that `wants` asks for. Every scheme is one row below: its name, the
 * algebras or coalgebras that it takes, and the type of the children in their layers.
 */
export function declareSchemes(emitter: Emitter, target: Target, wants: Wants): void {
  const { declared, family, lambda, covariant, constraint, sorts, alg, coalg } = target
  const { result: B, seed: S, helper: H, refolded: B2 } = target.carriers
  const typeName = declared.name
  const params = declared.params.map(p => p.name)
  const typeParams = emitter.declared(declared.params)
  const self = generic(typeName, params)
  /**
   * Declares the function of one scheme. Its body is one call of the scheme of the runtime:
   * `return zygo(ExprInstances.Recursive<Ann>())<H, B>(helper, main)(self)`. A family imports the scheme under another
   * name (`zygoFamily`), because the same file can have the schemes of a single type.
   */
  const declare = (
    scheme: string,
    cls: 'Recursive' | 'Corecursive',
    instance: string,
    carriers: ReadonlyArray<string>,
    functions: ReadonlyArray<Parameter>,
    [x, from, to]: [string, string, string],
    typeArgs = carriers
  ): void => {
    const module = emitter.runtime(`typeclass/${cls}${family}`)
    const run = emitter.out.addRuntime(module, scheme, false, `${scheme}${family}`)
    const declared = [...typeParams, ...carriers.map(carrier => `${carrier}${constraint}`)]
    emitter.declareFunction(`${scheme}${typeName}`, target.head(declared, functions, x, from, to), [
      [
        'return ',
        run,
        `(${instance})`,
        list('<', typeArgs, '>'),
        list(
          '(',
          functions.map(([as]) => as),
          ')'
        ),
        target.applied ? `(${x})` : ''
      ]
    ])
  }
  /** Writes an expression for the Recursive or Corecursive instance at the type parameters of the type. */
  const instanceOf = (cls: string): string =>
    `${typeName}Instances.${cls}${params.length === 0 ? '' : `<${params.join(', ')}>()`}`
  const fold = (scheme: string, functions: ReadonlyArray<Parameter>, carriers = [B]): void =>
    declare(scheme, 'Recursive', instanceOf('Recursive'), carriers, functions, ['self', self, B])
  const unfold = (scheme: string, child: Doc): void =>
    declare(scheme, 'Corecursive', instanceOf('Corecursive'), [S], [coalg(child, S)], ['seed', S, self])
  /**
   * Declares an alias for the runtime's `Cofree` or `Free` at the base functor. The alias takes the type parameters of
   * the type and then the carrier:
   *
   *     export type ExprCofree<Ann, B> = Cofree<ExprFTypeLambda, never, never, Ann, B>
   *
   *     export type SyntaxCofree<R extends SyntaxSorts> =
   *       CofreeFamily<SyntaxFTypeLambda, never, never, never, keyof SyntaxSorts, R>
   *
   * Returns the alias at those type parameters: `ExprCofree<Ann, B>`.
   */
  const alias = (of: 'Cofree' | 'Free', carrier: string): string => {
    const name = `${typeName}${of}`
    emitter.out.declare(name, 'type')
    emitter.out.chunks.push([
      `export type ${name}`,
      list('<', [...typeParams, `${carrier}${constraint}`], '>'),
      ' =',
      group(
        indent([
          line,
          emitter.runtimeType(`data/${of}`, `${of}${family}`),
          list('<', [lambda.ref, ...filled(params), ...sorts, carrier], '>')
        ])
      )
    ])
    return generic(name, [...params, carrier])
  }

  /**
   * Adds the Recursive or Corecursive instance to the instances of the type. The instance is a constant of the file,
   * and the object of instances refers to it:
   *
   *     const PeanoRecursive: Recursive<Peano, PeanoFTypeLambda> = /*#__PURE__*\/ (() => ({
   *       F: PeanoFInstances.Covariant,
   *       project: identity
   *     }))()
   *
   *     export const PeanoInstances = {
   *       Recursive: PeanoRecursive
   *     }
   *
   * `project` takes a value of the type to one layer of it, and `embed` goes back. Both are the runtime's `identity`,
   * because a value of the type is already such a layer.
   *
   * For a type with type parameters, the member is a function of them that returns the instance. `identity` has every
   * type that `project` and `embed` can have, so the function returns the same constant at every type argument, and a
   * scheme that calls it allocates nothing:
   *
   *     const ExprRecursive = /*#__PURE__*\/ (() => ({ F: ExprFInstances.Covariant, project: identity }))()
   *
   *     export const ExprInstances = {
   *       Recursive: <Ann>(): Recursive<Expr<Ann>, ExprFTypeLambda, never, never, Ann> => ExprRecursive
   *     }
   *
   * The constant reads `ExprFInstances.Covariant` when the module is loaded. esbuild keeps a statement at the top of a
   * module that reads a property, and with it the whole of `ExprFInstances`, even when nothing uses the constant. So
   * the read is inside a function that is called at once, and the `/*#__PURE__*\/` annotation lets a bundler drop the
   * call.
   */
  const fixpoint = (cls: 'Recursive' | 'Corecursive'): void => {
    const fill = params.length === 0 ? '' : `, ${filled(params).join(', ')}`
    const type = [
      emitter.runtimeType(`typeclass/${cls}${family}`, `${cls}${family}`),
      `<${self}, ${lambda.ref}${fill}>`
    ]
    const identity = emitter.out.addRuntime(emitter.runtime('Function'), 'identity', false)
    const instance = list(
      '{',
      [
        ['F: ', covariant],
        [cls === 'Recursive' ? 'project: ' : 'embed: ', target.identities(identity)]
      ],
      '}',
      line
    )
    const constant = `${typeName}${cls}`
    emitter.out.declare(constant, 'value', false)
    const parameterised = typeParams.length > 0
    emitter.addInstance(`${typeName}Instances`, declared, {
      cls,
      value: parameterised ? [`<${typeParams.join(', ')}>(): `, type, ' => ', constant] : constant,
      constant: ['const ', constant, parameterised ? '' : [': ', type], ' = /*#__PURE__*/ (() => (', instance, '))()']
    })
  }

  if (wants.recursive) {
    fixpoint('Recursive')
    fold('cata', [alg(B, B)])
    fold('para', [alg(target.pair(B), B)])
    fold('zygo', [alg(H, H, 'helper'), alg(target.both(H, B), B, 'main')], [H, B])
    // In `histo`, each child is its result together with the layer that the result was computed from.
    fold('histo', [alg(alias('Cofree', B), B)])
  }
  if (wants.corecursive) {
    fixpoint('Corecursive')
    unfold('ana', S)
    unfold('apo', target.step(S))
    // In `futu`, each child is a seed or another layer, whose children are of the same form.
    unfold('futu', alias('Free', S))
  }
  // The scheme `hylo` never builds a value of the type, so it takes the Covariant instance of the base functor and
  // neither of the instances of the type. The scheme of the runtime cannot infer the type parameters of the type from
  // that instance, so they are passed as type arguments:
  // `hylo(ExprFInstances.Covariant)<S, B, never, never, Ann>(alg, coalg)(seed)`.
  declare(
    'hylo',
    'Recursive',
    covariant,
    [S, B2],
    [alg(B2, B2), coalg(S, S)],
    ['seed', S, B2],
    [S, B2, ...filled(params)]
  )
}
