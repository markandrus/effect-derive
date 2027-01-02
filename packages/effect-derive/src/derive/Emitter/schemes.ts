/**
 * Writes the recursion schemes of one recursive type or of one family of types, and the Recursive and Corecursive
 * instances. Each generated scheme has its own recursion. It computes what the scheme of the same name in the runtime
 * computes for the type.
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
 * The directives decide which schemes are written:
 *
 * - `// @derive BaseFunctor` alone gives the seven Mendler-style schemes (`mcata`, `mpara`, `mhisto`, `mzygo`, `mana`,
 *   `mapo`, `mfutu`). They call no `map` and use no instance. In recursion-schemes they have no class constraint.
 * - `// @derive Covariant for ExprF` adds `hylo`, `elgot`, `coelgot` and `chrono`, which call the `map` of the base
 *   functor and never build a value of the type.
 * - `// @derive Recursive` adds the folds (`cata`, `para`, `zygo`, `histo`), and `// @derive Corecursive` the unfolds
 *   (`ana`, `apo`, `futu`). They call the `map` of the base functor, so both need `// @derive Covariant for ExprF`.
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
  /**
   * An expression for the Covariant instance of the base functor: `ExprFInstances.Covariant`. It is undefined when the
   * directives do not derive Covariant for the base functor. Only the Mendler-style schemes are written then.
   */
  covariant: string | undefined
  /** Names that the type already uses, which a new type parameter must avoid. */
  used: ReadonlyArray<string>
}

/** A parameter of a generated scheme that is an algebra or a coalgebra: its name and its type. */
type Parameter = [name: string, type: Doc]

/** Writes a parameter: `alg: (layer: ExprF<Ann, B>) => B`. */
export const named = ([name, type]: readonly [string, Doc]): Doc => [`${name}: `, type]

/** The schemes that are generated, by the name that each has in the runtime. */
export type Scheme =
  | 'cata'
  | 'para'
  | 'zygo'
  | 'histo'
  | 'ana'
  | 'apo'
  | 'futu'
  | 'hylo'
  | 'elgot'
  | 'coelgot'
  | 'chrono'
  | `m${'cata' | 'para' | 'histo' | 'zygo' | 'ana' | 'apo' | 'futu'}`

/**
 * One side of a function that a Mendler-style scheme passes to an algebra or a coalgebra. It is the name of a type
 * parameter, the type itself, or {@link hiddenLayer}.
 */
export type Side = string | typeof hiddenLayer

/** Stands for a layer whose children have the hidden type of a Mendler-style scheme: `ExprF<Ann, Y>`. */
export const hiddenLayer = Symbol('hiddenLayer')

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
  /**
   * An expression for the Covariant instance: `ExprFInstances.Covariant`, or `SyntaxFInstances.Covariant`. It is
   * undefined when Covariant is not derived for the base functor. Only the Mendler-style schemes are written then,
   * and `body` is asked for no other scheme.
   */
  covariant: string | undefined
  /**
   * Writes the expression for `project` and `embed` from the name of the runtime's `identity`: `identity`, or
   * `{ Expr: identity, Stmt: identity }`.
   */
  identities: (identity: Doc) => Doc
  /**
   * The names of the type parameters that the schemes declare. A fold returns `result`, an unfold starts from `seed`,
   * `zygo` has `helper` for its first fold, and `hylo` goes from `seed` to `refolded`. They are `B`, `S`, `H` and `B`
   * for a single type. For a family they are the records of carriers `R`, `R`, `H` and `R2`. `hidden` is the type
   * that the children of a layer have in an algebra of a Mendler-style scheme. It is the type parameter `Y` that the
   * algebra declares. For a family, `Y` is the record of the types of the children of each sort.
   */
  carriers: { result: string; seed: string; helper: string; refolded: string; hidden: string }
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
   * Writes the parameter for the coalgebra of `elgot`, which returns a result or a layer of seeds:
   * `coalg: (seed: S) => { done: B } | { layer: ExprF<Ann, S> }`.
   */
  elgotCoalg: (seed: string, result: string) => Parameter
  /**
   * Writes the parameter for the algebra of `coelgot`, which takes a seed with the layer that was made from it:
   * `alg: (pair: [S, ExprF<Ann, B>]) => B`.
   */
  coelgotAlg: (seed: string, result: string) => Parameter
  /**
   * Writes the type of a function that a Mendler-style scheme passes to an algebra or a coalgebra, with the parameter
   * `x`: `(child: Y) => B`. For a family it is the record of those functions,
   * `{ [K in keyof SyntaxSorts]: (child: Y[K]) => R[K] }`.
   */
  passed: (x: string, from: Side, to: Side) => Doc
  /**
   * Writes the parameter for an algebra of a Mendler-style fold. The algebra is generic in the type of the children
   * of its layer. It takes the functions `passed` and returns the function of a layer:
   * `alg: <Y>(recur: (child: Y) => B) => (layer: ExprF<Ann, Y>) => B`. For a family it returns the record of those
   * functions, one for each sort.
   */
  mendlerAlg: (passed: ReadonlyArray<Parameter>, result: string, as?: string) => Parameter
  /**
   * Writes the parameter for a coalgebra of a Mendler-style unfold:
   * `coalg: <Y>(recur: (seed: S) => Y) => (seed: S) => ExprF<Ann, Y>`.
   */
  mendlerCoalg: (passed: ReadonlyArray<Parameter>, seed: string) => Parameter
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
   * scheme: the results for `cata`, `[Expr<Ann>, B]` for `para`, or the record of such types for a family. `chrono`
   * has two such types: `children` for its algebra, and `unfolded` for its coalgebra.
   */
  body: (scheme: Scheme, children: Doc, unfolded: Doc) => ReadonlyArray<Code>
}

/** Writes the schemes of a single type, and the instances that `wants` asks for. */
export function schemes(emitter: Emitter, base: BaseFunctor, wants: Wants): void {
  const { declared, name, functor, covariant, used } = base
  const params = declared.params.map(p => p.name)
  const self = generic(declared.name, params)
  const B = fresh('B', [...params, ...used])
  const S = fresh('S', [...params, ...used, B])
  const H = fresh('H', [...params, ...used, B])
  const Y = fresh('Y', [...params, ...used, B, S, H])
  /** Writes the base functor with `child` in place of its children: `ExprF<Ann, child>`. */
  const layer = (child: Doc): Doc => [`${name}<`, join(', ', [...params, child]), '>']
  emitter.importDecl(declared)
  // Only the schemes that need Covariant call `map`, so the name is not used when `covariant` is undefined.
  const mapF = covariant == null ? '' : emitter.ensureFunction('map', functor, true)
  /** Writes a generated function at the type parameters of the type and then `args`: `mapExprF<Ann, S, B>`. */
  const at = (fn: string, ...args: ReadonlyArray<Doc>): Code => raw([fn, '<', join(', ', [...params, ...args]), '>'])
  const [value, alg, coalg, seed, child, next, go, tail, free, help] = [
    'self',
    'alg',
    'coalg',
    'seed',
    'child',
    'next',
    'go',
    'tail',
    'free',
    'help'
  ].map(local => variable(local))
  const runtime = (fn: string): Code => raw(emitter.out.addRuntime(emitter.runtime('Function'), fn, false))
  /**
   * Writes the call that makes the recursive function of a Mendler-style scheme. It calls `fn` once, at the type
   * itself in the place of the hidden type, and `fn` returns the function of a layer: `alg<Expr<Ann>>(...args)`. A
   * value of the type is a layer of its own base functor, so nothing is mapped or copied.
   */
  const staged = (fn: string, ...args: ReadonlyArray<Code>): Code => call(raw(`${fn}<${self}>`), args)
  /**
   * Writes the function that a Mendler-style scheme passes as `recur`, which calls the recursive function `fn`:
   * `(child: Expr<Ann>): B => go(child)`. The recursive function is the result of the call that `recur` is passed to,
   * so it cannot be passed itself. The function has its types written out, because the compiler cannot infer the
   * type of a constant from a function that refers to the constant.
   */
  const recur = (x: string, from: string, to: string, fn: Code = go): Code =>
    lambda(`(${x}: ${from}): ${to}`, call(fn, [variable(x)]))
  const fold = (of: Code): Array<Code> => [declare('go', of), returns(call(go, [value]))]
  const unfold = (...passed: ReadonlyArray<Code>): Array<Code> => [
    declare('go', staged('coalg', ...passed)),
    returns(call(go, [seed]))
  ]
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
  const side = (of: Side): Doc => (of === hiddenLayer ? layer(Y) : of)
  const body = (scheme: Scheme, children: Doc, unfolded: Doc): Array<Code> => {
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
      // `elgot` is `hylo` with a coalgebra that can return the result for a seed, which ends the unfold there.
      case 'elgot': {
        const made = variable('step')
        const more = lambda('next', again(scheme, [S, B], next, alg, coalg))
        const folded = call(alg, [call(at(mapF, S, B), [member(made, 'layer'), more])])
        return [
          declare('step', call(coalg, [seed])),
          returns(conditional([code`"done" in ${made}`], [member(made, 'done')], folded))
        ]
      }
      // `coelgot` is `hylo` with an algebra that is also given the seed that the layer was made from.
      case 'coelgot': {
        const more = lambda('next', again(scheme, [S, B], next, alg, coalg))
        return [returns(call(alg, [arrayOf([seed, call(at(mapF, S, B), [call(coalg, [seed]), more])])]))]
      }
      // `chrono` is `futu` and then `histo`, in one pass. It folds each layer that the coalgebra makes as soon as the
      // layer is complete, so the algebra runs once for each node and the coalgebra once for each seed.
      case 'chrono': {
        const layerOf = op`${free}.type === "Pure" ? ${call(coalg, [member(free, 'value')])} : ${member(free, 'layer')}`
        const folded = call(at(mapF, unfolded, children), [variable('layer'), lambda('free', call(go, [layerOf]))])
        const cofree = objectOf([entry('head', call(alg, [tail])), tail])
        return [
          declare(
            'go',
            lambda(['(layer: ', layer(unfolded), '): ', children], block([declare('tail', folded), returns(cofree)]))
          ),
          returns(member(call(go, [call(coalg, [seed])]), 'head'))
        ]
      }
      case 'mcata':
        return fold(staged('alg', recur('child', self, B)))
      // The second function of `mpara` gives the child itself, and that of `mhisto` gives the layer of the child.
      // Both are the identity, because a child is a value of the type. The two schemes therefore have the same body,
      // as `mpara psi = psi c id . unFix` and `mhisto psi = psi c unFix . unFix` have in recursion-schemes once
      // `unFix` is the identity.
      case 'mpara':
      case 'mhisto':
        return fold(staged('alg', recur('child', self, B), runtime('identity')))
      // `mzygo` gives the main algebra the whole helper fold, which is an `mcata`. Each call of that function folds
      // its child from the start.
      case 'mzygo':
        return [
          declare('help', staged('helper', recur('child', self, H, help))),
          ...fold(staged('main', recur('child', self, B), help))
        ]
      case 'mana':
        return unfold(recur('next', S, self))
      // The first function of `mapo` takes a finished value, and that of `mfutu` takes a layer. Both are the identity.
      case 'mapo':
      case 'mfutu':
        return unfold(runtime('identity'), recur('next', S, self))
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
        refolded: B,
        hidden: Y
      },
      constraint: '',
      sorts: [],
      pair: result => `[${self}, ${result}]`,
      both: (helper, result) => `readonly [${helper}, ${result}]`,
      step: seed => `{ seed: ${seed} } | { done: ${self} }`,
      alg: (child, result, as = 'alg') => [as, ['(layer: ', layer(child), `) => ${result}`]],
      coalg: (child, seed) => ['coalg', [`(seed: ${seed}) => `, layer(child)]],
      elgotCoalg: (seed, result) => [
        'coalg',
        [`(seed: ${seed}) => { done: ${result} } | { layer: `, layer(seed), ' }']
      ],
      coelgotAlg: (seed, result) => ['alg', [`(pair: [${seed}, `, layer(result), `]) => ${result}`]],
      passed: (x, from, to) => [`(${x}: `, side(from), ') => ', side(to)],
      mendlerAlg: (passed, result, as = 'alg') => [
        as,
        [`<${Y}>`, list('(', passed.map(named), ')'), ' => (layer: ', layer(Y), `) => ${result}`]
      ],
      mendlerCoalg: (passed, seed) => [
        'coalg',
        [`<${Y}>`, list('(', passed.map(named), ')'), ` => (seed: ${seed}) => `, layer(Y)]
      ],
      head: (typeParams, functions, x, from, to) =>
        signature(typeParams, [[x, from] as const, ...functions].map(named), to),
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
  const { result: B, seed: S, helper: H, refolded: B2, hidden: Y } = target.carriers
  const { passed, mendlerAlg, mendlerCoalg } = target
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
    children: Doc,
    unfolded: Doc = children
  ): void => {
    const declared = [...typeParams, ...carriers.map(carrier => `${carrier}${constraint}`)]
    emitter.declareFunction(
      `${scheme}${typeName}`,
      target.head(declared, functions, x, from, to),
      statements(target.body(scheme, children, unfolded))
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
   * Returns the alias at those type parameters: `ExprCofree<Ann, B>`. The alias is declared by the first scheme that
   * needs it.
   */
  const aliases = new Set<string>()
  const alias = (of: 'Cofree' | 'Free', carrier: string): string => {
    const name = `${typeName}${of}`
    if (aliases.has(name)) return generic(name, [...params, carrier])
    aliases.add(name)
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
  const fixpoint = (cls: 'Recursive' | 'Corecursive', covariant: string): void => {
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

  // The Mendler-style schemes, which recursion-schemes names with an `m`. They are written for every base functor: a
  // scheme calls its algebra with the node itself, so it needs neither `map` nor an instance. An algebra of a fold
  // takes the function that folds a child (`recur`) and returns the function of a layer. It cannot look at a child,
  // whose type `Y` it does not know. A coalgebra of an unfold takes the function that unfolds a seed (`recur`) and
  // returns the function of a seed. A scheme calls its algebra or coalgebra once, and the function that comes back
  // for every node, as `mcata psi = c where c = psi c . unFix` does in recursion-schemes.
  const folded = (result: string): Parameter => ['recur', passed('child', Y, result)]
  fold('mcata', Y, [mendlerAlg([folded(B)], B)])
  fold('mpara', Y, [mendlerAlg([folded(B), ['original', passed('child', Y, self)]], B)])
  fold('mhisto', Y, [mendlerAlg([folded(B), ['project', passed('child', Y, hiddenLayer)]], B)])
  const main = mendlerAlg([folded(B), ['helper', passed('child', Y, H)]], B, 'main')
  fold('mzygo', Y, [mendlerAlg([folded(H)], H, 'helper'), main], [H, B])
  const unfolded: Parameter = ['recur', passed('seed', S, Y)]
  const munfold = (scheme: Scheme, ...first: ReadonlyArray<Parameter>): void =>
    declare(scheme, [S], [mendlerCoalg([...first, unfolded], S)], ['seed', S, self], Y)
  munfold('mana')
  munfold('mapo', ['done', passed('value', self, Y)])
  munfold('mfutu', ['embed', passed('layer', hiddenLayer, Y)])

  // Every other scheme maps a layer with the `map` of the base functor.
  if (covariant == null) return
  if (wants.recursive) {
    fixpoint('Recursive', covariant)
    fold('cata', B)
    fold('para', target.pair(B))
    const both = target.both(H, B)
    fold('zygo', both, [alg(H, H, 'helper'), alg(both, B, 'main')], [H, B])
    fold('histo', alias('Cofree', B))
  }
  if (wants.corecursive) {
    fixpoint('Corecursive', covariant)
    unfold('ana', S)
    unfold('apo', target.step(S))
    unfold('futu', alias('Free', S))
  }
  // `hylo` never builds a value of the type, so it needs neither instance of the type.
  const refold = (scheme: Scheme, functions: ReadonlyArray<Parameter>, children: Doc = S, unfolded?: Doc): void =>
    declare(scheme, [S, B2], functions, ['seed', S, B2], children, unfolded)
  refold('hylo', [alg(B2, B2), coalg(S, S)])
  refold('elgot', [alg(B2, B2), target.elgotCoalg(S, B2)])
  refold('coelgot', [target.coelgotAlg(S, B2), coalg(S, S)])
  const [cofree, free] = [alias('Cofree', B2), alias('Free', S)]
  refold('chrono', [alg(cofree, B2), coalg(free, S)], cofree, free)
}
