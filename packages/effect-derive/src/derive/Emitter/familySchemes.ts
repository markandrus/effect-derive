/**
 * Writes the recursion schemes of a family of types, and its Recursive and Corecursive instances. A scheme of a family
 * takes a record with one function for each sort, and returns a record with one function for each sort. Its body is
 * one call of the scheme of the same name in `typeclass/RecursiveFamily` or `typeclass/CorecursiveFamily`:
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
 * The schemes are the same ones that `schemes.ts` writes for a single type, from the same rows. This module says how
 * the types of a family are written: `R` is a record of carriers, and each parameter and each result is a record with
 * one property for each sort.
 */

import { block, type Doc, join, line, list } from '../Doc.ts'
import type { Emitter, Lambda } from '../Emitter.ts'
import type { Declared } from '../lower.ts'
import { fresh } from '../Printer.ts'
import type { Wants } from './baseFunctor.ts'
import { generic } from './common.ts'
import type { Sort } from './family.ts'
import { declareSchemes } from './schemes.ts'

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
  /** The name of the base functor of the sort under `key`: `SyntaxExprF`. */
  functorOf: (key: string) => string
}

/** Writes the schemes of a family, and the instances that `wants` asks for. */
export function familySchemes(emitter: Emitter, family: Family, wants: Wants): void {
  const { declared, sorts, name, record, R, lambda, functorOf } = family
  const params = declared.params.map(p => p.name)
  /** The record that declares the family, at its type parameters: `Syntax`. */
  const self = generic(declared.name, params)
  const K = fresh('K', [...params, R])
  /**
   * Writes one entry for each sort: the name of the sort, a colon, and what `write` returns. The caller puts each entry
   * on a line of its own.
   */
  const each = (write: (sort: Sort) => Doc): Array<Doc> => sorts.map(sort => [`${sort.key}: `, write(sort)])
  /**
   * Writes the type that the record `carriers` has for a sort. For a record of carriers it is `R["Expr"]`. For the
   * family itself it is the type of the sort, `Expr`, which is how `Syntax["Expr"]` is declared.
   */
  const at = (carriers: string, sort: Sort): string =>
    carriers === self ? generic(sort.declared.name, params) : `${carriers}[${JSON.stringify(sort.key)}]`
  /** Writes the base functor of a sort at a record of carriers: `SyntaxExprF<R>`. */
  const layer = (sort: Sort, carriers: Doc): Doc => [`${functorOf(sort.key)}<`, join(', ', [...params, carriers]), '>']
  declareSchemes(
    emitter,
    {
      declared,
      family: 'Family',
      lambda,
      covariant: `${name}Instances.Covariant${lambda.apply}`,
      identities: identity =>
        list(
          '{',
          sorts.map(sort => [`${sort.key}: `, identity]),
          '}',
          line
        ),
      carriers: {
        result: R,
        seed: R,
        helper: fresh('H', [...params, R]),
        refolded: fresh(`${R}2`, [...params, R])
      },
      constraint: ` extends ${record}`,
      sorts: [`keyof ${record}`],
      pair: result => `{ [${K} in keyof ${record}]: [${self}[${K}], ${result}[${K}]] }`,
      both: (helper, result) => [
        emitter.runtimeType('typeclass/RecursiveFamily', 'Zipped'),
        `<keyof ${record}, ${helper}, ${result}>`
      ],
      step: seed => `{ [${K} in keyof ${record}]: { seed: ${seed}[${K}] } | { done: ${self}[${K}] } }`,
      alg: (child, result, as = 'algs') => [
        as,
        block(
          '{',
          each(sort => ['(layer: ', layer(sort, child), `) => ${at(result, sort)}`])
        )
      ],
      coalg: (child, seed) => [
        'coalgs',
        block(
          '{',
          each(sort => [`(seed: ${at(seed, sort)}) => `, layer(sort, child)])
        )
      ],
      applied: false,
      head: (typeParams, functions, x, from, to) => [
        `<${typeParams.join(', ')}>(`,
        join(
          ', ',
          functions.map(([as, type]) => [`${as}: `, type])
        ),
        '): ',
        block(
          '{',
          each(sort => `(${x}: ${at(from, sort)}) => ${at(to, sort)}`)
        ),
        ' {'
      ]
    },
    wants
  )
}
