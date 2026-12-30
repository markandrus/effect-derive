/**
 * Writes the base functors of a family of mutually recursive types. A record with a `// @family` directive lists the
 * sorts of the family:
 *
 *     // @family
 *     // @derive BaseFunctor, Recursive, Corecursive
 *     export type Syntax = { Expr: Expr; Stmt: Stmt }
 *
 * Each sort gets a base functor. In it, a reference to any sort is replaced by that sort's property of a new type
 * parameter `R`, the record of carriers. The record of the base functors is the functor of the family:
 *
 *     export type SyntaxSorts = { Expr: unknown; Stmt: unknown }
 *
 *     export type SyntaxExprF<R extends SyntaxSorts> =
 *       | { type: 'Add'; left: R["Expr"]; right: R["Expr"] }
 *       | { type: 'Block'; body: R["Stmt"][]; result: R["Expr"] }
 *
 *     export interface SyntaxF<R extends SyntaxSorts> {
 *       Expr: SyntaxExprF<R>
 *       Stmt: SyntaxStmtF<R>
 *     }
 *
 * `cut.ts` makes the copies, as it does for the base functor of one type (`baseFunctor.ts`). `familySchemes.ts`
 * writes `cataSyntax` and the other schemes.
 */

import { Node } from 'ts-morph'
import { block, braces, commas, type Doc } from '../Doc.ts'
import { familyTag, readDirectives } from '../directives.ts'
import type { Emitter } from '../Emitter.ts'
import { DeriveError } from '../errors.ts'
import { Declared, reachable } from '../lower.ts'
import { methodsOf } from '../Printer.ts'
import type { Type } from '../Type.ts'
import { bimapOf, bimappable, type Wants } from './baseFunctor.ts'
import { generic } from './common.ts'
import { cut, declareCopies } from './cut.ts'
import { familySchemes } from './familySchemes.ts'

/**
 * One sort of a family: the name of a property of the record that declares the family, and the type of that property.
 */
export interface Sort {
  key: string
  declared: Declared
}

/**
 * The sorts of a family of types, or `undefined` when `declared` does not declare a family. Only a `// @family`
 * directive makes a type a family: the shape of a type never does.
 *
 * A family is a record. Each of its properties is a sort, under the name of the sort. A sort is a type alias or an
 * interface of the user's, written at the type parameters of the family. Anything else is an error.
 */
export function sortsOf(declared: Declared): Array<Sort> | undefined {
  const { decl, name: typeName, raw } = declared
  if (readDirectives(decl, familyTag).length === 0) return undefined
  const members = raw.kind === 'Object' && declared.bases.length === 0 ? raw.members : []
  const params = declared.params.map(p => p.name)
  const at = (sort: Declared): string => generic(sort.name, params)
  const wrong = (what: string, member: Node): DeriveError =>
    new DeriveError(
      `${typeName} has a "// @${familyTag}" directive, which says that it is a family of types: a record whose every property is a sort, under its name. ${what}`,
      member
    )
  if (members.length === 0) {
    throw wrong(
      'It must be an object type whose properties are written out, and not an interface that extends another',
      decl
    )
  }
  const sorts: Array<Sort> = []
  for (const member of members) {
    const { node } = member
    if (member.kind !== 'Property' || !/^[A-Za-z_$][\w$]*$/.test(member.key) || member.optional) {
      throw wrong(`"${node.getText()}" must be a required property with a plain name`, node)
    }
    const { key, type } = member
    const written = type.node.getText()
    const sort = type.kind === 'Ref' && type.target != null && !type.target.external ? type.target : undefined
    if (sort == null) {
      throw wrong(`Its property "${key}" is "${written}", which is not a type alias or an interface of yours`, node)
    }
    const theirs = sort.params.map(p => p.name)
    if (theirs.join() !== params.join()) {
      throw wrong(
        `Its sort ${key} is ${sort.name}, which has different type parameters from the family (<${theirs.join(', ')}> rather than <${params.join(', ')}>)`,
        node
      )
    }
    if (written.replace(/\s/g, '') !== at(sort).replace(/\s/g, '')) {
      throw wrong(
        `Its property "${key}" is "${written}"; a sort is written at the type parameters of the family, as ${at(sort)}`,
        node
      )
    }
    const twice = sorts.find(other => other.declared === sort)
    if (twice != null) {
      throw wrong(`Its properties "${twice.key}" and "${key}" are the same type, ${sort.name}; list it once`, node)
    }
    if (reachable(sort).has(declared)) {
      throw wrong(
        `Its sort ${key} refers to ${typeName} itself, which is the record of the sorts and not one of them`,
        node
      )
    }
    sorts.push({ key, declared: sort })
  }
  return sorts
}

/**
 * Writes the base functors of the family that `declared` lists, their functions, and the instances and schemes of
 * the family.
 *
 * The analyzer treats the new type parameter `R` as a record parameter. The functions of a base functor are
 * therefore those of a derivation over a record parameter, which take a record with a function for each sort. The
 * record of base functors has the instances that the schemes for families in the runtime take.
 */
export function family(emitter: Emitter, declared: Declared, sorts: ReadonlyArray<Sort>, wants: Wants): void {
  const { decl, name: typeName } = declared
  const name = `${typeName}F`
  const params = declared.params.map(p => p.name)
  const at = (type: string): string => generic(type, params)
  const record = `${typeName}Sorts`
  const functorOf = (key: string): string => `${typeName}${key}F`
  /**
   * Makes a reference to a type that the generated file declares itself, which therefore has no declaration in the
   * user's sources.
   */
  const made = (name: string, target: Declared | undefined, args: Array<Type>): Type => {
    return { kind: 'Ref', node: decl, name, id: undefined, decl: undefined, target, args }
  }

  const { param, copies } = cut(
    declared,
    name,
    sorts.map(sort => ({ declared: sort.declared, as: functorOf(sort.key), key: sort.key })),
    { constraint: made(record, undefined, []), keys: sorts.map(sort => sort.key) },
    {
      through: (member, theirs, ours) =>
        `The family ${typeName} goes through ${member.name}, which refers to a sort and has different type parameters from the family (${theirs} rather than ${ours}); such a family has no base functors`,
      elsewhere: (other, reference) =>
        `The family ${typeName} lists ${other} at the family's own type parameters, but ${other} is used here at other type arguments (${reference}); such a family has no base functors`,
      origin: {
        where: node => {
          const inside = [node, ...node.getAncestors()].find(
            n => Node.isTypeAliasDeclaration(n) || Node.isInterfaceDeclaration(n)
          )
          return `the family ${typeName}${inside == null || inside === decl ? '' : `, in ${inside.getName()}`}`
        },
        recursion: key => {
          const sort = sorts.find(candidate => candidate.key === key)
          return sort == null ? `a sort of ${typeName}` : at(sort.declared.name)
        },
        owner: decl,
        directive: `${typeName}, the family`,
        lacks: 'such a family has no base functors'
      }
    }
  )
  const R = param.name
  // The functor of the family is the record of its base functors (`SyntaxF`). The TypeLambda is declared for that
  // record.
  const typeArgs = [...declared.params, param].map(
    (typeParam): Type => ({ kind: 'Param', node: decl, param: typeParam })
  )
  const whole = new Declared(name, decl, [...declared.params, param], copies[0].origin, () => ({
    kind: 'Object',
    node: decl,
    members: sorts.map((sort, i) => ({
      kind: 'Property',
      node: decl,
      name: sort.key,
      key: sort.key,
      readonly: false,
      optional: false,
      type: made(functorOf(sort.key), copies[i], typeArgs),
      allowed: false
    }))
  }))
  whole.allowUnlawful = false
  whole.discriminator = undefined
  const typeParams = emitter.declared(whole.params).join(', ')
  const index = [params.length]
  const functors = sorts.map((_, i) => emitter.analyzer.derivation(copies[i], index))
  /**
   * Writes one entry for each sort: the name of the sort, a colon, and what `write` returns. The caller puts each entry
   * on a line of its own.
   */
  const each = (write: (sort: Sort, i: number) => Doc): Array<Doc> =>
    sorts.map((sort, i) => [`${sort.key}: `, write(sort, i)])

  emitter.out.declare(record, 'type')
  emitter.out.chunks.push([`export type ${record} = `, braces(sorts.map(sort => `${sort.key}: unknown`))])
  declareCopies(emitter, copies)
  emitter.out.declare(name, 'type')
  emitter.out.chunks.push(
    block(
      `export interface ${name}<${typeParams}> {`,
      each(sort => `${functorOf(sort.key)}<${[...params, R].join(', ')}>`)
    )
  )
  const lambda = emitter.typeLambda(emitter.analyzer.derivation(whole, index), name)

  const maps = functors.map(d => emitter.ensureFunction('map', d, true))
  emitter.out.addNamed(emitter.runtime('typeclass/CovariantFamily'), 'makeAt', 'makeCovariantFamilyAt')
  const Placeholders = emitter.runtimeType('typeclass/CovariantFamily', 'Placeholders')
  // At placeholder types, the record of carriers is `Placeholders<"Target", keyof SyntaxSorts>` of the runtime: a
  // record with one placeholder for each sort.
  const carriers = {
    at: [Placeholders, `<"Target", keyof ${record}>`],
    out: [Placeholders, `<"NewTarget", keyof ${record}>`]
  }
  const members = each((_, i) => emitter.atPlaceholders('map', functors[i], lambda, maps[i], carriers))
  const make = [block(`makeCovariantFamilyAt<${lambda.ref}, keyof ${record}>({`, commas(members)), ')']
  emitter.addInstance(`${name}Instances`, whole, emitter.instanceFrom('Covariant', lambda, make))
  // Each base functor gets `reduce`, `reduceRightLazy` and `toIterable`, and `traverse`, when its own shape allows
  // them.
  for (const cls of ['Foldable', 'Traversable']) {
    for (const d of functors) {
      const methods = methodsOf(cls)
      if (methods.every(method => emitter.writable(method, d)))
        for (const m of methods) emitter.ensureFunction(m, d, true)
    }
  }
  // The base functors also get `bimap` over all type parameters of the family and the children, whatever the sorts
  // derive for themselves. No directive asks for these functions. So when one of them cannot be written, because a type
  // parameter is consumed somewhere or occurs where no `map` can be derived, none of the base functors gets them, and
  // that is not an error.
  if (params.length > 0) {
    const over = params.map((_, i) => i)
    let mappable: boolean
    try {
      mappable = functors.every(d => bimappable(emitter, d.declared, over, params.length))
    } catch (error) {
      if (!(error instanceof DeriveError)) throw error
      mappable = false
    }
    if (mappable) for (const d of functors) bimapOf(emitter, d.declared, over, params.length, name)
  }

  if (wants.recursive || wants.corecursive) {
    emitter.importDecl(declared)
    for (const sort of sorts) emitter.importDecl(sort.declared)
  }
  familySchemes(emitter, { declared, sorts, name, record, R, lambda, maps, typeParams, functorOf }, wants)
}
