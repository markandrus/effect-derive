/**
 * Writes the recursion schemes of a family of types as plain functions, and its Recursive and Corecursive instances.
 * A scheme of a family takes a record with one function for each sort, and returns a record with one function for
 * each sort:
 *
 *     export function cataSyntax<R extends SyntaxSorts>(algs: {
 *       Expr: (layer: SyntaxExprF<R>) => R["Expr"]
 *       Stmt: (layer: SyntaxStmtF<R>) => R["Stmt"]
 *     }): {
 *       Expr: (self: Expr) => R["Expr"]
 *       Stmt: (self: Stmt) => R["Stmt"]
 *     } {
 *       const fold = {
 *         Expr: (self: Expr): R["Expr"] => algs.Expr(mapSyntaxExprF<Syntax, R>(self, children)),
 *         Stmt: (self: Stmt): R["Stmt"] => algs.Stmt(mapSyntaxStmtF<Syntax, R>(self, children))
 *       }
 *       const children = fold as { [K in keyof R & keyof SyntaxSorts]: (a: Syntax[K]) => R[K] }
 *       return fold
 *     }
 *
 * The schemes are the same ones that `schemes.ts` writes for a single type. `// @derive Recursive` asks for the folds
 * (`cata`, `para`, `zygo`, `histo`), and `// @derive Corecursive` for the unfolds (`ana`, `apo`, `futu`). Both need
 * `// @derive Covariant for SyntaxF`, and `hylo` is written with it.
 *
 * `schemes.ts` writes each scheme of a single type as a call of the scheme of the runtime. This module writes the body
 * of each scheme in full instead, because the compiler rejects that call for `cata`, `zygo` and `hylo` of a family.
 * The runtime gives an algebra a layer at the record `{ Expr: R["Expr"]; Stmt: R["Stmt"] }`, and the generated
 * function declares the layer at `R`. When the base functor of a sort is an alias of an object type, such as
 * `QueriesQueryF<P, R>` in `test/fixtures/family.ts`, the compiler compares the two layers by their type arguments,
 * and that record is not assignable to the type parameter `R`.
 */

import { block, call, commas, type Doc, group, indent, join, line, list } from '../Doc.ts'
import type { Emitter, Lambda } from '../Emitter.ts'
import type { Declared } from '../lower.ts'
import { fresh } from '../Printer.ts'
import type { Wants } from './baseFunctor.ts'
import { filled, generic } from './common.ts'
import type { Sort } from './family.ts'
import { fixpointInstance } from './schemes.ts'

/** The family that the schemes are written for, as `family.ts` has declared it. */
export interface Family {
  /** The record that declares the family: `Syntax`. */
  declared: Declared
  /** The sorts of the family, in the order of the properties of the record. */
  sorts: ReadonlyArray<Sort>
  /** The name of the record of base functors: `SyntaxF`. */
  name: string
  /** The name of the constraint of the record of carriers: `SyntaxSorts`. */
  record: string
  /** The name of the type parameter that is the record of carriers: `R`. */
  R: string
  /** The TypeLambda of the record of base functors. */
  lambda: Lambda
  /** The `map` of each sort's base functor, in the order of `sorts`: `mapSyntaxExprF`. */
  maps: ReadonlyArray<string>
  /** The type parameters of the family and then `R`, as a signature declares them: `R extends SyntaxSorts`. */
  typeParams: string
  /** The name of the base functor of the sort under `key`: `SyntaxExprF`. */
  functorOf: (key: string) => string
}

/** Writes the schemes of a family, and the instances that `wants` asks for. */
export function familySchemes(emitter: Emitter, family: Family, wants: Wants): void {
  const pieces = piecesOf(emitter, family)
  if (wants.recursive) folds(emitter, family, pieces)
  if (wants.corecursive) unfolds(emitter, family, pieces)
  refold(family, pieces)
}

type Pieces = ReturnType<typeof piecesOf>

/** The names and the pieces of text that the schemes of one family share. */
function piecesOf(emitter: Emitter, family: Family) {
  const { declared, sorts, name, record, R, lambda, maps, typeParams, functorOf } = family
  const typeName = declared.name
  const params = declared.params.map(p => p.name)
  const at = (type: string): string => generic(type, params)
  /** The record that declares the family, at its type parameters: `Syntax`. */
  const self = at(typeName)
  /**
   * Writes one entry for each sort: the name of the sort, a colon, and what `write` returns. The caller puts each entry
   * on a line of its own.
   */
  const each = (write: (sort: Sort, i: number) => Doc): Array<Doc> =>
    sorts.map((sort, i) => [`${sort.key}: `, write(sort, i)])
  const F = `${name}Instances.Covariant${lambda.apply}`
  const identity = list(
    '{',
    sorts.map(sort => `${sort.key}: t => t`),
    '}',
    line
  )
  /** The carrier of a sort: `R["Expr"]`. */
  const carrier = (sort: Sort): string => `${R}[${JSON.stringify(sort.key)}]`
  /** The base functor of a sort at a record of carriers: `SyntaxExprF<R>`. */
  const functor = (sort: Sort, carriers = R): string => `${functorOf(sort.key)}<${[...params, carriers].join(', ')}>`
  /**
   * The base functor of a sort at a record of carriers that is a type of the runtime, such as `Zipped<...>`, and is
   * therefore a `Doc` and not a plain name.
   */
  const functorAt = (sort: Sort, carriers: Doc): Doc => [
    `${functorOf(sort.key)}<`,
    join(', ', [...params, carriers]),
    '>'
  ]
  /** The type of a sort at the type parameters of the family: `Expr`. */
  const type = (sort: Sort): string => at(sort.declared.name)
  const K = fresh('K', [...params, R])
  /**
   * Declares `cata`, `para`, `ana` or `apo` of the family as the function `fn`. These four have the same outline, which
   * `cataSyntax` at the top of this file shows:
   *
   * - The function takes one record, named `arg` (`algs`). `takes` writes the type of its function for each sort.
   * - The body declares a record named `local` (`fold`), with one function for each sort. Each function has a parameter
   *   named `x` (`self`) of the type that `from` writes, and returns the type that `result` writes. `value` writes its
   *   body.
   * - `more` are further statements of the body. The function returns `local`.
   */
  const scheme = (
    fn: string,
    [arg, local, x]: [string, string, string],
    [takes, from, result]: Array<(sort: Sort) => string>,
    value: (sort: Sort, i: number) => Doc,
    more: ReadonlyArray<Doc> = []
  ): void => {
    const returns = each(sort => `(${x}: ${from(sort)}) => ${result(sort)}`)
    const made = each((sort, i) => [`(${x}: ${from(sort)}): ${result(sort)} => `, value(sort, i)])
    emitter.declareFunction(
      fn,
      [`<${typeParams}>(${arg}: `, block('{', each(takes)), '): ', block('{', returns), ' {'],
      [block(`const ${local} = {`, commas(made)), ...more, `return ${local}`]
    )
  }
  /**
   * Writes a record with one function for each sort, after the opening text `head`. Each function has a parameter named
   * `x` of the type that `from` writes, returns the type that `result` writes, and has the body that `value` writes.
   */
  const functions = (
    head: Doc,
    x: string,
    [from, result]: Array<(sort: Sort) => Doc>,
    value: (sort: Sort, i: number) => Doc
  ): Doc => block(head, commas(each((sort, i) => [`(${x}: `, from(sort), '): ', result(sort), ' => ', value(sort, i)])))
  /**
   * Declares one of the schemes that do not have the outline of `scheme` above (`zygo`, `histo`, `futu` and `hylo`), as
   * the function `fn`. The function declares the type parameters `declared`, and takes one record of functions for each
   * entry of `args`. It returns a record with one function for each sort, from the type that `from` writes to the type
   * that `result` writes. `lines` are the statements of its body.
   */
  const declare = (
    fn: string,
    declared: ReadonlyArray<string>,
    args: ReadonlyArray<[name: string, takes: (sort: Sort) => Doc]>,
    [x, from, result]: [string, (sort: Sort) => string, (sort: Sort) => string],
    lines: ReadonlyArray<Doc>
  ): void => {
    const taken = args.map(([arg, takes]) => [`${arg}: `, block('{', each(takes))])
    const returns = each(sort => `(${x}: ${from(sort)}) => ${result(sort)}`)
    emitter.declareFunction(
      fn,
      [`<${declared.join(', ')}>(`, join(', ', taken), '): ', block('{', returns), ' {'],
      lines
    )
  }
  const own = emitter.declared(declared.params)
  /**
   * Writes the `map` of the base functor of the sort at index `i`, with its type arguments. `mapSyntaxExprF<R, R2>`
   * maps from the carriers `R` to the carriers `R2`.
   */
  const map = (i: number, from: Doc, to: Doc): Doc => [`${maps[i]}<`, join(', ', [...params, from, to]), '>']
  /**
   * Writes the type that the `map` of a base functor takes for its record of functions, when the output carriers `to`
   * are a type parameter: `{ [K in keyof R2 & keyof SyntaxSorts]: (a: R[K]) => R2[K] }`.
   */
  const over = (from: Doc, to: string): Doc => [
    `{ [${K} in keyof ${to} & keyof ${record}]: (a: `,
    from,
    `[${K}]) => ${to}[${K}] }`
  ]
  /**
   * The comment that is written into the generated code above a cast of a record of functions to the type from `over`.
   */
  const widened = [
    '// This is the record above, cast to the type that the `map` of a base functor takes. The cast is needed because that',
    '// type is mapped over the keys of a type parameter, and TypeScript cannot check a record against such a type.'
  ]
  /**
   * Declares an alias for the runtime's `CofreeFamily` or `FreeFamily` at the functor of the family. The alias takes
   * the type parameters of the family and then the record of carriers:
   *
   *     export type SyntaxCofree<R extends SyntaxSorts> =
   *       CofreeFamily<SyntaxFTypeLambda, never, never, never, keyof SyntaxSorts, R>
   *
   * Returns the alias at those type parameters: `SyntaxCofree<R>`.
   */
  const alias = (of: 'Cofree' | 'Free'): string => {
    const name = `${typeName}${of}`
    emitter.out.declare(name, 'type')
    emitter.out.chunks.push([
      `export type ${name}<${typeParams}> =`,
      group(
        indent([
          line,
          emitter.runtimeType(`data/${of}`, `${of}Family`),
          list('<', [lambda.ref, ...filled(params), `keyof ${record}`, R], '>')
        ])
      )
    ])
    return generic(name, [...params, R])
  }
  return {
    typeName,
    params,
    self,
    alias,
    each,
    F,
    identity,
    carrier,
    functor,
    functorAt,
    type,
    K,
    scheme,
    functions,
    declare,
    own,
    map,
    over,
    widened
  }
}

/** Writes the Recursive instance, and `cataFoo`, `paraFoo`, `zygoFoo` and `histoFoo`. */
function folds(emitter: Emitter, family: Family, pieces: Pieces): void {
  const { declared, record, R, lambda, maps } = family
  const {
    typeName,
    params,
    self,
    alias,
    each,
    F,
    identity,
    carrier,
    functor,
    functorAt,
    type,
    K,
    scheme,
    functions,
    declare,
    own,
    map,
    over,
    widened
  } = pieces
  fixpointInstance(emitter, 'Recursive', declared, lambda, F, identity, 'Family')
  scheme(
    `cata${typeName}`,
    ['algs', 'fold', 'self'],
    [sort => `(layer: ${functor(sort)}) => ${carrier(sort)}`, type, carrier],
    (sort, i) =>
      call(`algs.${sort.key}`, [call(`${maps[i]}<${[...params, self, R].join(', ')}>`, ['self', 'children'])]),
    [
      '// This is the record above, cast to the type that the `map` of a base functor takes. The cast is needed because that',
      '// type is mapped over the keys of a type parameter, and TypeScript cannot check a record against such a type.',
      `const children = fold as { [${K} in keyof ${R} & keyof ${record}]: (a: ${self}[${K}]) => ${R}[${K}] }`
    ]
  )
  // `para` pairs each child with its result. The record of the pairs is written out with the names of the sorts as its
  // keys (`keyof SyntaxSorts`), and is not a type parameter. So the `map` of a base functor takes the record of
  // functions as it is, without a cast.
  const pairs = `{ [${K} in keyof ${record}]: [${self}[${K}], ${R}[${K}]] }`
  const pair = (sort: Sort): string => `[${type(sort)}, ${carrier(sort)}]`
  scheme(
    `para${typeName}`,
    ['algs', 'fold', 'self'],
    [sort => `(layer: ${functor(sort, pairs)}) => ${carrier(sort)}`, type, carrier],
    (sort, i) =>
      call(`algs.${sort.key}`, [call(`${maps[i]}<${[...params, self, pairs].join(', ')}>`, ['self', 'children'])]),
    [
      block(
        'const children = {',
        commas(each(sort => `(child: ${type(sort)}): ${pair(sort)} => [child, fold.${sort.key}(child)]`))
      )
    ]
  )
  // `zygo` runs two folds in one pass. It is a `cata` to the pair of the helper's result and the main result, for each
  // sort. The helper algebras are given only the helper results of the children, and the main algebras are given the
  // pairs.
  const H = fresh('H', [...params, R])
  const zipped = [emitter.runtimeType('typeclass/RecursiveFamily', 'Zipped'), `<keyof ${record}, ${H}, ${R}>`]
  const both = (sort: Sort): string => `readonly [${H}[${JSON.stringify(sort.key)}], ${carrier(sort)}]`
  declare(
    `zygo${typeName}`,
    [...own, `${H} extends ${record}`, `${R} extends ${record}`],
    [
      ['helper', sort => `(layer: ${functor(sort, H)}) => ${H}[${JSON.stringify(sort.key)}]`],
      ['main', sort => ['(layer: ', functorAt(sort, zipped), `) => ${carrier(sort)}`]]
    ],
    ['self', type, carrier],
    [
      functions('const first = {', 'pair', [both, sort => `${H}[${JSON.stringify(sort.key)}]`], () => 'pair[0]'),
      ...widened,
      ['const firsts = first as ', over(zipped, H)],
      [
        functions(
          [`const fold = cata${typeName}<`, join(', ', [...params, zipped]), '>({'],
          'layer',
          [sort => functorAt(sort, zipped), both],
          (sort, i) =>
            list(
              '[',
              [call(`helper.${sort.key}`, [call(map(i, zipped, H), ['layer', 'firsts'])]), `main.${sort.key}(layer)`],
              ']'
            )
        ),
        ')'
      ],
      functions('return {', 'self', [type, carrier], sort => `fold.${sort.key}(self)[1]`)
    ]
  )
  // `histo` gives the algebras the results of all the levels below. The fold returns each result (`head`) together with
  // the layer that it was made from (`tail`), in a `CofreeFamily`. An algebra is given a layer of those.
  const cofree = alias('Cofree')
  declare(
    `histo${typeName}`,
    [...own, `${R} extends ${record}`],
    [['algs', sort => `(layer: ${functor(sort, cofree)}) => ${carrier(sort)}`]],
    ['self', type, carrier],
    [
      functions('const fold = {', 'self', [type, sort => `${cofree}[${JSON.stringify(sort.key)}]`], (sort, i) =>
        block('{', [
          ['const tail = ', call(map(i, self, cofree), ['self', 'fold'])],
          `return { head: algs.${sort.key}(tail), tail }`
        ])
      ),
      functions('return {', 'self', [type, carrier], sort => `fold.${sort.key}(self).head`)
    ]
  )
}

/** Writes the Corecursive instance, and `anaFoo`, `apoFoo` and `futuFoo`. */
function unfolds(emitter: Emitter, family: Family, pieces: Pieces): void {
  const { declared, record, R, lambda, maps } = family
  const {
    typeName,
    params,
    self,
    alias,
    each,
    F,
    identity,
    carrier,
    functor,
    type,
    K,
    scheme,
    functions,
    declare,
    own,
    map
  } = pieces
  fixpointInstance(emitter, 'Corecursive', declared, lambda, F, identity, 'Family')
  scheme(
    `ana${typeName}`,
    ['coalgs', 'unfold', 'seed'],
    [sort => `(seed: ${carrier(sort)}) => ${functor(sort)}`, carrier, type],
    (sort, i) => call(`${maps[i]}<${[...params, R, self].join(', ')}>`, [`coalgs.${sort.key}(seed)`, 'unfold'])
  )
  // `apo` is `ana` where each child of a layer is either a seed of its sort to go on from (`{ seed }`) or a finished
  // value of that sort (`{ done }`).
  const steps = `{ [${K} in keyof ${record}]: { seed: ${R}[${K}] } | { done: ${self}[${K}] } }`
  const step = (sort: Sort): string => `{ seed: ${carrier(sort)} } | { done: ${type(sort)} }`
  scheme(
    `apo${typeName}`,
    ['coalgs', 'unfold', 'seed'],
    [sort => `(seed: ${carrier(sort)}) => ${functor(sort, steps)}`, carrier, type],
    (sort, i) => call(`${maps[i]}<${[...params, steps, self].join(', ')}>`, [`coalgs.${sort.key}(seed)`, 'next']),
    [
      block(
        'const next = {',
        commas(
          each(
            sort =>
              `(step: ${step(sort)}): ${type(sort)} => ("seed" in step ? unfold.${sort.key}(step.seed) : step.done)`
          )
        )
      )
    ]
  )
  // `futu` is `ana` where each child of a layer is either a seed of its sort or a further layer, whose children are
  // again one or the other (a `FreeFamily`). One call of a coalgebra can therefore make several layers.
  const free = alias('Free')
  declare(
    `futu${typeName}`,
    [...own, `${R} extends ${record}`],
    [['coalgs', sort => `(seed: ${carrier(sort)}) => ${functor(sort, free)}`]],
    ['seed', carrier, type],
    [
      functions('const unfold = {', 'free', [sort => `${free}[${JSON.stringify(sort.key)}]`, type], (sort, i) =>
        call(map(i, free, self), [`free.type === "Pure" ? coalgs.${sort.key}(free.value) : free.layer`, 'unfold'])
      ),
      functions('return {', 'seed', [carrier, type], sort => `unfold.${sort.key}({ type: "Pure", value: seed })`)
    ]
  )
}

/** Writes `hyloFoo`. */
function refold(family: Family, pieces: Pieces): void {
  const { record, R } = family
  const { typeName, params, carrier, functor, functions, declare, own, map, over, widened } = pieces
  // `hylo` unfolds and folds every sort one layer at a time. It never builds a value of a sort, so the `map` of each
  // base functor is all it needs.
  const R2 = fresh(`${R}2`, [...params, R])
  const result = (sort: Sort): string => `${R2}[${JSON.stringify(sort.key)}]`
  declare(
    `hylo${typeName}`,
    [...own, `${R} extends ${record}`, `${R2} extends ${record}`],
    [
      ['algs', sort => `(layer: ${functor(sort, R2)}) => ${result(sort)}`],
      ['coalgs', sort => `(seed: ${carrier(sort)}) => ${functor(sort)}`]
    ],
    ['seed', carrier, result],
    [
      functions('const refold = {', 'seed', [carrier, result], (sort, i) =>
        call(`algs.${sort.key}`, [call(map(i, R, R2), [`coalgs.${sort.key}(seed)`, 'children'])])
      ),
      ...widened,
      ['const children = refold as ', over(R, R2)],
      'return refold'
    ]
  )
}
