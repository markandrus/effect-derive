/**
 * Writes the recursion schemes of one recursive type or of one family of types, and the Recursive and Corecursive
 * instances. Each generated scheme has its own recursion, and calls the generated `map` of the base functor by name.
 * It computes what the scheme of the same name in the runtime computes for the instances of the type.
 *
 * A scheme of a single type takes the value to fold, or the seed to unfold, and then its algebra or coalgebra:
 *
 *     export function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B {
 *       return alg(mapExprF<Ann, Expr<Ann>, B>(self, child => cataExpr<Ann, B>(child, alg)))
 *     }
 *
 *     export function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann> {
 *       return mapExprF<Ann, S, Expr<Ann>>(coalg(seed), next => anaExpr<Ann, S>(next, coalg))
 *     }
 *
 * A scheme of a family takes a record with one function for each sort, and returns a record with one function for
 * each sort (see `familySchemes.ts`):
 *
 *     export function anaSyntax<R extends SyntaxSorts>(coalgs: {
 *       Expr: (seed: R["Expr"]) => SyntaxExprF<R>
 *       Stmt: (seed: R["Stmt"]) => SyntaxStmtF<R>
 *     }): {
 *       Expr: (seed: R["Expr"]) => Expr
 *       Stmt: (seed: R["Stmt"]) => Stmt
 *     } {
 *       const go = {
 *         Expr: (seed: R["Expr"]): Expr => mapSyntaxExprF<R, Syntax>(coalgs.Expr(seed), go),
 *         Stmt: (seed: R["Stmt"]): Stmt => mapSyntaxStmtF<R, Syntax>(coalgs.Stmt(seed), go)
 *       }
 *       return go
 *     }
 *
 * `// @derive Recursive` asks for the folds (`cata`, `para`, `zygo`, `histo`), and `// @derive Corecursive` for the
 * unfolds (`ana`, `apo`, `futu`). Every scheme calls the `map` of the base functor, so both need
 * `// @derive Covariant for ExprF`. `hylo` needs nothing else, so it is written whenever Covariant is derived.
 *
 * {@link declareSchemes} has one row for each scheme, which gives its name, its type parameters and the types of its
 * parameters. The schemes of a single type and of a family are written from the same rows. The two differ in their
 * bodies, which this module writes for a single type and `familySchemes.ts` for a family.
 */

import {
  arrayOf,
  block,
  type Code,
  call,
  code,
  conditional,
  declare,
  entry,
  lambda,
  member,
  objectOf,
  op,
  raw,
  returns,
  statements,
  variable
} from '../Code.ts'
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

/** The schemes that are generated, by the name that each has in the runtime. */
export type Scheme = 'cata' | 'para' | 'zygo' | 'histo' | 'ana' | 'apo' | 'futu' | 'hylo'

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
   * Writes the signature of a scheme, from its type parameters to the `{` that opens its body. The scheme goes from a
   * `from` to a `to`, and `x` is the name of the parameter for the `from`. Each of `from` and `to` is one of the
   * `carriers`, or the type itself. A scheme of a single type takes the `from` as its first parameter and returns the
   * `to`. A scheme of a family returns a record of functions from a `from` to a `to`.
   */
  head: (
    typeParams: ReadonlyArray<string>,
    functions: ReadonlyArray<Parameter>,
    x: string,
    from: string,
    to: string
  ) => Doc
  /**
   * Writes the statements of the body of a scheme. `children` is the type that the children of a layer have in the
   * scheme: the results for `cata`, `[Expr<Ann>, B]` for `para`, or the record of such types for a family.
   */
  body: (scheme: Scheme, children: Doc) => ReadonlyArray<Code>
}

/** Writes the schemes of a single type, and the instances that `wants` asks for. */
export function schemes(emitter: Emitter, base: BaseFunctor, wants: Wants): void {
  const { declared, name, functor, covariant, used } = base
  const params = declared.params.map(p => p.name)
  const self = generic(declared.name, params)
  const B = fresh('B', [...params, ...used])
  const S = fresh('S', [...params, ...used, B])
  const H = fresh('H', [...params, ...used, B])
  /** Writes the base functor with `child` in place of its children: `ExprF<Ann, child>`. */
  const layer = (child: Doc): Doc => [`${name}<`, join(', ', [...params, child]), '>']
  if (wants.recursive || wants.corecursive) emitter.importDecl(declared)
  const mapF = emitter.ensureFunction('map', functor, true)
  /** Writes a generated function at the type parameters of the type and then `args`: `mapExprF<Ann, S, B>`. */
  const at = (fn: string, ...args: ReadonlyArray<Doc>): Code => raw([fn, '<', join(', ', [...params, ...args]), '>'])
  const [value, alg, coalg, seed, child, next, go, tail, free] = [
    'self',
    'alg',
    'coalg',
    'seed',
    'child',
    'next',
    'go',
    'tail',
    'free'
  ].map(local => variable(local))
  /**
   * Writes the call of a scheme by itself, on a child: `cataExpr<Ann, B>(child, alg)`. The call is inside a function
   * that is written where it is passed to `map`:
   *
   *     return alg(mapExprF<Ann, Expr<Ann>, B>(self, child => cataExpr<Ann, B>(child, alg)))
   *
   * A scheme could instead declare one local function that passes itself to `map`. On Node.js 23 that form is faster
   * while `mapExprF` has been called by one scheme only. Once five schemes of the type have run, V8 no longer inlines
   * the call of the function that `mapExprF` is given, unless the function is written at the call of `mapExprF`: a
   * fold of `Peano` then takes 20 ns for each node in place of 15 ns, and overflows the stack at half the depth.
   */
  const again = (scheme: Scheme, carriers: ReadonlyArray<Doc>, ...args: ReadonlyArray<Code>): Code =>
    call(at(`${scheme}${declared.name}`, ...carriers), args)
  const body = (scheme: Scheme, children: Doc): Array<Code> => {
    switch (scheme) {
      case 'cata':
        return [returns(call(alg, [call(at(mapF, self, B), [value, lambda('child', again(scheme, [B], child, alg))])]))]
      // `para` is `cata` with each child paired with its result.
      case 'para': {
        const pair = arrayOf([child, again(scheme, [B], child, alg)])
        return [returns(call(alg, [call(at(mapF, self, children), [value, lambda('child', pair)])]))]
      }
      // `zygo` is a `cata` to the pair of the helper's result and the main result. The helper algebra is given only the
      // helper results of the children, and the main algebra is given the pairs.
      case 'zygo': {
        const pairs = variable('layer')
        const firsts = call(at(mapF, children, H), [pairs, lambda('pair', member(variable('pair'), 0))])
        const both = arrayOf([call(variable('helper'), [firsts]), call(variable('main'), [pairs])])
        return [returns(member(again('cata', [children], value, lambda('layer', both)), 1))]
      }
      // `histo` returns each result (`head`) together with the layer that it was made from (`tail`), which is a
      // `Cofree`. The algebra is given a layer of those.
      case 'histo': {
        const cofree = objectOf([entry('head', call(alg, [tail])), tail])
        const step = block([declare('tail', call(at(mapF, self, children), [child, go])), returns(cofree)])
        return [
          declare('go', lambda([`(child: ${self}): `, children], step)),
          returns(member(call(go, [value]), 'head'))
        ]
      }
      case 'ana':
        return [
          returns(call(at(mapF, S, self), [call(coalg, [seed]), lambda('next', again(scheme, [S], next, coalg))]))
        ]
      // In `apo`, each child of a layer is a seed to go on from (`{ seed }`) or a finished value (`{ done }`).
      case 'apo': {
        const more = again(scheme, [S], member(next, 'seed'), coalg)
        const step = conditional([code`"seed" in ${next}`], [more], member(next, 'done'))
        return [returns(call(at(mapF, children, self), [call(coalg, [seed]), lambda('next', step)]))]
      }
      // In `futu`, each child of a layer is a seed or a further layer, whose children are again one or the other (a
      // `Free`). One call of the coalgebra can therefore make several layers.
      case 'futu': {
        const layerOf = op`${free}.type === "Pure" ? ${call(coalg, [member(free, 'value')])} : ${member(free, 'layer')}`
        const built = call(at(mapF, children, self), [variable('layer'), lambda('free', call(go, [layerOf]))])
        return [
          declare('go', lambda(['(layer: ', layer(children), `): ${self}`], built)),
          returns(call(go, [call(coalg, [seed])]))
        ]
      }
      // `hylo` unfolds and folds one layer at a time. It never builds a value of the type.
      case 'hylo':
        return [
          returns(
            call(alg, [
              call(at(mapF, S, B), [call(coalg, [seed]), lambda('next', again(scheme, [S, B], next, alg, coalg))])
            ])
          )
        ]
    }
  }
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
        seed: S,
        helper: H,
        refolded: B
      },
      constraint: '',
      sorts: [],
      pair: result => `[${self}, ${result}]`,
      both: (helper, result) => `readonly [${helper}, ${result}]`,
      step: seed => `{ seed: ${seed} } | { done: ${self} }`,
      alg: (child, result, as = 'alg') => [as, ['(layer: ', layer(child), `) => ${result}`]],
      coalg: (child, seed) => ['coalg', [`(seed: ${seed}) => `, layer(child)]],
      head: (typeParams, functions, x, from, to) =>
        signature(
          typeParams,
          [[x, from], ...functions].map(([as, type]) => [`${as}: `, type]),
          to
        ),
      body
    },
    wants
  )
}

/**
 * Writes the schemes of `target`, and the instances that `wants` asks for. Every scheme is one row below: its name, the
 * type of the children in the layers of its algebras or coalgebras, and those algebras or coalgebras where the scheme
 * takes more than one.
 */
export function declareSchemes(emitter: Emitter, target: Target, wants: Wants): void {
  const { declared, family, lambda, covariant, constraint, sorts, alg, coalg } = target
  const { result: B, seed: S, helper: H, refolded: B2 } = target.carriers
  const typeName = declared.name
  const params = declared.params.map(p => p.name)
  const typeParams = emitter.declared(declared.params)
  const self = generic(typeName, params)
  /**
   * Declares the function of one scheme. `carriers` are the type parameters that it declares after those of the type,
   * `functions` are its algebras or coalgebras, and `children` is the type of the children in their layers.
   */
  const declare = (
    scheme: Scheme,
    carriers: ReadonlyArray<string>,
    functions: ReadonlyArray<Parameter>,
    [x, from, to]: [string, string, string],
    children: Doc
  ): void => {
    const declared = [...typeParams, ...carriers.map(carrier => `${carrier}${constraint}`)]
    emitter.declareFunction(
      `${scheme}${typeName}`,
      target.head(declared, functions, x, from, to),
      statements(target.body(scheme, children))
    )
  }
  const fold = (scheme: Scheme, children: Doc, functions = [alg(children, B)], carriers = [B]): void =>
    declare(scheme, carriers, functions, ['self', self, B], children)
  const unfold = (scheme: Scheme, children: Doc): void =>
    declare(scheme, [S], [coalg(children, S)], ['seed', S, self], children)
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
    fold('cata', B)
    fold('para', target.pair(B))
    const both = target.both(H, B)
    fold('zygo', both, [alg(H, H, 'helper'), alg(both, B, 'main')], [H, B])
    fold('histo', alias('Cofree', B))
  }
  if (wants.corecursive) {
    fixpoint('Corecursive')
    unfold('ana', S)
    unfold('apo', target.step(S))
    unfold('futu', alias('Free', S))
  }
  // `hylo` never builds a value of the type, so it needs neither instance of the type.
  declare('hylo', [S, B2], [alg(B2, B2), coalg(S, S)], ['seed', S, B2], S)
}
