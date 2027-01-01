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
 * writes `cataSyntax` and the other schemes, each as a call of the scheme of the runtime.
 */

import { Node } from 'ts-morph'
import { key } from '../Code.ts'
import { block, braces, commas, type Doc, group, hard, indent, line, list } from '../Doc.ts'
import { familyTag, readDirectives } from '../directives.ts'
import type { Emitter } from '../Emitter.ts'
import { DeriveError } from '../errors.ts'
import { Declared, reachable } from '../lower.ts'
import { fresh, methodOf } from '../Printer.ts'
import type { Derivation } from '../Shape.ts'
import type { Type } from '../Type.ts'
import { childClasses, pairOf, type Wants } from './baseFunctor.ts'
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
    const sortParams = sort.params.map(p => p.name)
    if (sortParams.join() !== params.join()) {
      throw wrong(
        `Its sort ${key} is ${sort.name}, which has different type parameters from the family (<${sortParams.join(', ')}> rather than <${params.join(', ')}>)`,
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
 * Writes the base functors of the family that `declared` lists and the TypeLambda of the family. It then writes the
 * functions and the instances of each class that `wants` lists, and the schemes when Covariant is among them.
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
      differentParams: (member, memberParams, ownerParams) =>
        `The family ${typeName} goes through ${member.name}, which refers to a sort and has different type parameters from the family (${memberParams} rather than ${ownerParams}); such a family has no base functors`,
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
  // The base functor of one sort, by the name of the sort: `SyntaxLayer<R, "Expr">` is `SyntaxExprF<R>`. Code that is
  // generic in the sort needs this type.
  const layer = `${typeName}Layer`
  const K = fresh('K', [...params, R])
  emitter.out.declare(layer, 'type')
  emitter.out.chunks.push([
    `export type ${layer}<${typeParams}, ${K} extends keyof ${record}> =`,
    group(indent([line, `${name}<${[...params, R].join(', ')}>[${K}]`]))
  ])
  const lambda = emitter.typeLambda(emitter.analyzer.derivation(whole, index), name)

  /**
   * Adds the functions `fns` of a class to the instances of the family, as a record with the function of every sort
   * under the name of the method. `d` is the derivation of the record of base functors that the class is over. The
   * instances are the object `<prefix>Instances`, which is `SyntaxFInstances` unless `prefix` says otherwise:
   *
   *     const SyntaxFFoldable: {
   *       readonly reduce: {
   *         readonly [Sort in keyof SyntaxSorts]: <R extends SyntaxSorts, B>(
   *           self: SyntaxLayer<R, Sort>,
   *           b: B,
   *           f: { [K in keyof SyntaxSorts]?: (b: B, a: R[K]) => B }
   *         ) => B
   *       }
   *     } = { reduce: { Expr: reduceSyntaxExprF, Stmt: reduceSyntaxStmtF } }
   *
   * The type of the record is mapped over the names of the sorts. TypeScript can therefore call
   * `SyntaxFInstances.Foldable.reduce[sort]` when `sort` is a type parameter, which it cannot do with a record of
   * functions that each have a type of their own.
   */
  const bySort = (cls: string, d: Derivation, fns: ReadonlyArray<string>, prefix = name): void => {
    const method = methodOf(cls)
    const Sort = fresh('Sort', [...params, R])
    const type = emitter.functionType(method, d, args => generic(layer, [...args, Sort]), [Sort])
    const instance = `${prefix}${cls}`
    emitter.out.declare(instance, 'value', false)
    emitter.out.chunks.push([
      block(`const ${instance}: {`, [
        block(`readonly ${method}: {`, [[`readonly [${Sort} in keyof ${record}]: `, type]])
      ]),
      ` = { ${method}: `,
      list(
        '{',
        each((_, i) => fns[i]),
        '}',
        line
      ),
      ' }'
    ])
    emitter.addInstance(`${prefix}Instances`, whole, { cls, value: instance })
  }

  /** The names of the functions that {@link identityRecord} has written. */
  const identities = new Set<string>()
  const covariant = wants.classes.includes('Covariant')
  if (covariant) {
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
    // The second argument is the `hylo` of the instance, which the runtime writes every recursion scheme with. It has
    // a function for each sort that calls the generated `map` function of that sort, so that a JavaScript engine
    // compiles the recursion of each sort for that sort alone:
    //
    //     (algs, coalgs, children) => {
    //       const go: Functions<
    //         keyof SyntaxSorts,
    //         Placeholders<"Target", keyof SyntaxSorts>,
    //         Placeholders<"NewTarget", keyof SyntaxSorts>
    //       > = {
    //         Expr: seed => algs.Expr(mapSyntaxExprF(coalgs.Expr(seed), child)),
    //         Stmt: seed => algs.Stmt(mapSyntaxStmtF(coalgs.Stmt(seed), child))
    //       }
    //       const child = children === undefined ? go : children(go)
    //       return go
    //     }
    //
    // The third argument is the `zipWith` of the instance. The schemes build their other records of functions with it,
    // for each fold. It names every sort in a literal, which is the fastest way to build such a record:
    //
    //     (a, b, c, f) => ({ Expr: f(a.Expr, b.Expr, c.Expr, "Expr"), Stmt: f(a.Stmt, b.Stmt, c.Stmt, "Stmt") })
    const Functions = emitter.runtimeType('typeclass/CovariantFamily', 'Functions')
    const hylo = block('(algs, coalgs, children) => {', [
      [
        'const go: ',
        Functions,
        list('<', [`keyof ${record}`, carriers.at, carriers.out], '>'),
        ' = ',
        block('{', commas(each(({ key }, i) => `seed => algs.${key}(${maps[i]}(coalgs.${key}(seed), child))`)))
      ],
      'const child = children === undefined ? go : children(go)',
      'return go'
    ])
    const zipWith = list(
      '{',
      each(({ key }) => `f(a.${key}, b.${key}, c.${key}, "${key}")`),
      '}',
      line
    )
    const make = [
      `makeCovariantFamilyAt<${lambda.ref}, keyof ${record}>(`,
      indent([hard, block('{', commas(members), '},'), hard, hylo, ',', hard, ['(a, b, c, f) => (', zipWith, ')']]),
      hard,
      ')'
    ]
    emitter.addInstance(`${name}Instances`, whole, emitter.instanceFrom('Covariant', lambda, make))
    identityRecord(emitter, emitter.analyzer.derivation(whole, index), identities)
  }
  for (const cls of childClasses) {
    if (cls === 'Covariant' || !wants.classes.includes(cls)) continue
    const fns = functors.map(d => emitter.ensureFunction(methodOf(cls), d, true))
    bySort(cls, emitter.analyzer.derivation(whole, index), fns)
  }
  for (const { cls, over } of wants.own) {
    const fns = functors.map(d => emitter.functionOf(cls, emitter.analyzer.derivation(d.declared, over)))
    const d = emitter.analyzer.derivation(whole, over)
    // A derivation over one type parameter gets an instance. The object that holds the instance has the name of the
    // derivation, as the functions do: `ListsFOverBInstances.Covariant.map.Item` and `mapListsItemFOverB`. No instance
    // is over several type parameters or over a record parameter.
    if (d.groups[0].kind === 'one') bySort(cls, d, fns, d.name)
    else if (cls === 'Covariant') identityRecord(emitter, d, identities)
  }
  for (const { cls, over } of wants.pairs) {
    const fns = functors.map(d => pairOf(emitter, cls, d.declared, over, params.length, name))
    bySort(cls, emitter.analyzer.grouped(whole, [over, index]), fns)
    if (cls !== 'Bicovariant') continue
    identityRecord(emitter, emitter.analyzer.derivation(whole, index), identities)
    identityRecord(emitter, emitter.analyzer.derivation(whole, over), identities)
  }

  if (!covariant) return
  if (wants.recursive || wants.corecursive) {
    emitter.importDecl(declared)
    for (const sort of sorts) emitter.importDecl(sort.declared)
  }
  familySchemes(emitter, { declared, sorts, name, record, R, lambda, functorOf }, wants)
}

/**
 * Writes a function that returns the record of identity functions for a group of `map` or `bimap` that takes a record
 * of functions. `d` is the derivation of the record of base functors over that group alone. A call spreads the record
 * under the functions that do change something:
 *
 *     export function identitySyntaxF<R extends SyntaxSorts>(): {
 *       [K in keyof R & keyof SyntaxSorts]: (a: R[K]) => R[K]
 *     }
 *
 *     mapSyntaxExprF<R, R>(layer, { ...identitySyntaxF<R>(), Expr: simplify })
 *
 * The function is named after the derivation, as `map` is: `identitySyntaxF` for the sorts, and `identitySqlFOverP`
 * for the properties of the record parameter `P`. Nothing is written for a group of one type parameter, whose argument
 * is a function and not a record. `written` has the names of the functions that exist already, and none is written
 * twice.
 */
function identityRecord(emitter: Emitter, d: Derivation, written: Set<string>): void {
  const [group] = d.groups
  const fn = `identity${d.name}`
  if (group.kind === 'one' || written.has(fn)) return
  written.add(fn)
  const typeParams = emitter.declared(group.over)
  const P = group.over[0].name
  const K = fresh(
    'K',
    group.over.map(typeParam => typeParam.name)
  )
  const head = (type: Doc): Doc => [`<${typeParams.join(', ')}>(): `, type, ' {']
  if (group.kind === 'several') {
    emitter.declareFunction(fn, head(braces(group.names.map(name => `${key(name)}: (a: ${name}) => ${name}`))), [
      [
        'return ',
        list(
          '{',
          group.names.map(name => `${key(name)}: a => a`),
          '}',
          line
        )
      ]
    ])
    return
  }
  // A record parameter has a constraint: its properties are read from it.
  const constraint = group.over[0].constraint!
  const keys = emitter.typeAsWritten(constraint)
  const type = [
    `{ [${K} in keyof ${P} & keyof `,
    constraint.kind === 'Ref' || constraint.kind === 'Object' ? keys : ['(', keys, ')'],
    `]: (a: ${P}[${K}]) => ${P}[${K}] }`
  ]
  const at = (name: string): string => `${P}[${JSON.stringify(name)}]`
  emitter.declareFunction(fn, head(type), [
    [
      'const same = ',
      list(
        '{',
        group.names.map(name => `${key(name)}: (a: ${at(name)}): ${at(name)} => a`),
        '}',
        line
      )
    ],
    '// The cast is needed because the type of the result is mapped over the keys of a type parameter, and TypeScript',
    '// cannot check a record against such a type.',
    ['return same as ', type]
  ])
}
