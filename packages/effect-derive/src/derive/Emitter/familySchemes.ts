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
 * (`cata`, `para`, `zygo`, `histo`), and `// @derive Corecursive` for the unfolds (`ana`, `apo`, `futu`). `hylo` is
 * always written.
 */

import { block, call, commas, type Doc, join, line, list } from '../Doc.ts'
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
  /** Something for each sort, under its name, one to a line. */
  const each = (write: (sort: Sort, i: number) => Doc): Array<Doc> =>
    sorts.map((sort, i) => [`${sort.key}: `, write(sort, i)])
  const F = `${name}Instances.Covariant${lambda.apply}`
  const identity = list(
    '{',
    sorts.map(sort => `${sort.key}: t => t`),
    '}',
    line
  )
  const carrier = (sort: Sort): string => `${R}[${JSON.stringify(sort.key)}]`
  const functor = (sort: Sort, carriers = R): string => `${functorOf(sort.key)}<${[...params, carriers].join(', ')}>`
  /** The same, at carriers that the runtime has a type for. */
  const functorAt = (sort: Sort, carriers: Doc): Doc => [
    `${functorOf(sort.key)}<`,
    join(', ', [...params, carriers]),
    '>'
  ]
  const type = (sort: Sort): string => at(sort.declared.name)
  const K = fresh('K', [...params, R])
  /**
   * A fold or an unfold of the family as a plain function `fn`, which is the scheme of that name for a family at
   * its instances: it takes a record `arg` with a function for each sort, of the type that `takes` gives, and
   * returns a record `local` with one from `from` to `result` for each, which is `value` of its argument `x`.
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
  /** A record with a function for each sort, from `from` to `result`, which is `value` of its argument `x`. */
  const functions = (
    head: Doc,
    x: string,
    [from, result]: Array<(sort: Sort) => Doc>,
    value: (sort: Sort, i: number) => Doc
  ): Doc => block(head, commas(each((sort, i) => [`(${x}: `, from(sort), '): ', result(sort), ' => ', value(sort, i)])))
  /**
   * One of the other schemes, declared as {@link scheme} declares one: it has the type parameters `declared`, takes
   * a record for each of `args`, and returns a record with a function from `from` to `result` for each sort.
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
  /** The map of a sort's base functor, from one record of carriers to another. */
  const map = (i: number, from: Doc, to: Doc): Doc => [`${maps[i]}<`, join(', ', [...params, from, to]), '>']
  /** A record of functions, typed as the map of a base functor takes one into a record that is a type parameter. */
  const over = (from: Doc, to: string): Doc => [
    `{ [${K} in keyof ${to} & keyof ${record}]: (a: `,
    from,
    `[${K}]) => ${to}[${K}] }`
  ]
  const widened = [
    `// The same record, typed as the map of a base functor takes it: over the keys of a type parameter, which the`,
    '// compiler does not work out.'
  ]
  return {
    typeName,
    params,
    self,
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
      `// The same record, typed as the map of a base functor takes it: over the keys of ${R}, which the compiler does not work`,
      '// out for a type parameter.',
      `const children = fold as { [${K} in keyof ${R} & keyof ${record}]: (a: ${self}[${K}]) => ${R}[${K}] }`
    ]
  )
  // A child of a sort is paired with its result. The record of the pairs has the keys of the sorts written out,
  // so the map of a base functor takes the record of functions as it is.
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
  // A fold to the pair of the helper's result and the main one's, for each sort, of which the helper sees the
  // first only.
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
  // A fold to each result together with the layer of results it was made from, which is what a step is handed.
  const cofree = [
    emitter.runtimeType('data/Cofree', 'CofreeFamily'),
    `<${lambda.ref}, ${filled(params)}, keyof ${record}, ${R}>`
  ]
  declare(
    `histo${typeName}`,
    [...own, `${R} extends ${record}`],
    [['algs', sort => ['(layer: ', functorAt(sort, cofree), `) => ${carrier(sort)}`]]],
    ['self', type, carrier],
    [
      functions('const fold = {', 'self', [type, sort => [cofree, `[${JSON.stringify(sort.key)}]`]], (sort, i) =>
        block('{', [
          ['const layer = ', call(map(i, self, cofree), ['self', 'fold'])],
          `return [algs.${sort.key}(layer), layer]`
        ])
      ),
      functions('return {', 'self', [type, carrier], sort => `fold.${sort.key}(self)[0]`)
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
    map
  } = pieces
  fixpointInstance(emitter, 'Corecursive', declared, lambda, F, identity, 'Family')
  scheme(
    `ana${typeName}`,
    ['coalgs', 'unfold', 'seed'],
    [sort => `(seed: ${carrier(sort)}) => ${functor(sort)}`, carrier, type],
    (sort, i) => call(`${maps[i]}<${[...params, R, self].join(', ')}>`, [`coalgs.${sort.key}(seed)`, 'unfold'])
  )
  // A position of a layer is a seed of its sort to go on from, or a finished substructure of it.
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
  // A position of a layer is a seed of its sort, or a further layer, whose positions are again one or the other.
  const free = [
    emitter.runtimeType('data/Free', 'FreeFamily'),
    `<${lambda.ref}, ${filled(params)}, keyof ${record}, ${R}>`
  ]
  declare(
    `futu${typeName}`,
    [...own, `${R} extends ${record}`],
    [['coalgs', sort => [`(seed: ${carrier(sort)}) => `, functorAt(sort, free)]]],
    ['seed', carrier, type],
    [
      functions('const unfold = {', 'free', [sort => [free, `[${JSON.stringify(sort.key)}]`], type], (sort, i) =>
        call(map(i, free, self), [`free.type === "Pure" ? coalgs.${sort.key}(free.a) : free.fa`, 'unfold'])
      ),
      functions('return {', 'seed', [carrier, type], sort => `unfold.${sort.key}({ type: "Pure", a: seed })`)
    ]
  )
}

/** Writes `hyloFoo`. */
function refold(family: Family, pieces: Pieces): void {
  const { record, R } = family
  const { typeName, params, carrier, functor, functions, declare, own, map, over, widened } = pieces
  // An unfold and then a fold of every sort, a layer at a time: it never has a value of a sort, so the base
  // functors are enough.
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
