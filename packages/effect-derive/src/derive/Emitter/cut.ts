/**
 * Cuts the recursion of a type, which is the first step of making its base functor. The type is copied, and in the
 * copy every reference back to the type is replaced by a new type parameter. A type that the recursion goes through
 * is copied in the same way. For `Even`, which refers to itself through `Odd`:
 *
 *     export type Even<A> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: Odd<A> }
 *     export type Odd<A> = { type: 'SuccOdd'; head: A; tail: Even<A> }
 *
 * the generated file declares these two copies:
 *
 *     export type EvenF<A, X> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: EvenF_Odd<A, X> }
 *
 *     export type EvenF_Odd<A, X> = { type: 'SuccOdd'; head: A; tail: X }
 *
 * {@link cut} makes the copies and {@link declareCopies} writes them. `baseFunctor.ts` cuts one type, and `family.ts`
 * cuts every sort of a family at once.
 *
 * Finding the types to copy is a search of a graph: declarations refer to each other in cycles, so it is not a fold
 * over one `Type`. Making one copy is a fold, and it is written as an algebra for `cataType`
 * ({@link replaceReferences}).
 */

import type { Node } from 'ts-morph'
import type { Emitter } from '../Emitter.ts'
import { DeriveError } from '../errors.ts'
import { Declared, mentions, type Origin, reachable, TParam, typeDoc, typeText } from '../lower.ts'
import { fresh } from '../Printer.ts'
import { cataType } from '../Type.derived.ts'
import type { Type } from '../Type.ts'
import { words } from './common.ts'

/** A type whose recursion is cut, and the name of the copy that is made of it. */
export interface Root {
  declared: Declared
  /** The name of its copy: `EvenF`. */
  as: string
  /** In a family, the name of the sort. A reference to the root is replaced by the property `R[key]`. */
  key?: string
}

/** The wording of the errors that {@link cut} reports, which differs between one type and a family. */
export interface CutMessages {
  /**
   * The message for a recursion that goes through the type `member`, whose type parameters `memberParams` differ from
   * the type parameters `ownerParams` of the type that the base functor is for.
   */
  differentParams: (member: Declared, memberParams: string, ownerParams: string) => string
  /**
   * The message for a reference to the type `name` that is written as `reference`, with type arguments other than the
   * type parameters. `root` says whether `name` is a root.
   */
  elsewhere: (name: string, reference: string, root: boolean) => string
  /** The words that an error inside a copy uses to say where it is. */
  origin: Omit<Origin, 'param'>
}

/** Builds the type that replaces a reference, given the node of the reference and its type arguments. */
type Replacement = (node: Node, args: Array<Type>) => Type

/**
 * The types that lie between the roots: every type that a root refers to, directly or through other types, and that
 * refers back to a root. For `Even`, that is `Odd`.
 */
function typesBetween(roots: ReadonlySet<Declared>): Array<Declared> {
  const reached = new Set([...roots].flatMap(root => [...reachable(root)]))
  return [...reached].filter(member => !roots.has(member) && [...reachable(member)].some(other => roots.has(other)))
}

/**
 * The body of `member` with every reference to a type in `replace` replaced. This is an algebra for `cataType`: it
 * rebuilds each layer as it is, except for a reference to one of those types.
 *
 * A reference must have the type parameters of the owner as its type arguments, in order (`Even<A>` inside
 * `Odd<A>`). A reference with other type arguments (`Even<A[]>`) has no place in a base functor, and is an error.
 */
function replaceReferences(
  member: Declared,
  replace: ReadonlyMap<Declared, Replacement>,
  params: ReadonlyArray<string>,
  roots: ReadonlySet<Declared>,
  messages: CutMessages
): Type {
  return cataType<Type>(layer => {
    if (layer.kind !== 'Ref' || layer.target == null) return layer
    const { target, args, node } = layer
    const to = replace.get(target)
    if (to == null) return layer
    if (args.length !== params.length || args.some((arg, i) => arg.kind !== 'Param' || arg.param.name !== params[i])) {
      throw new DeriveError(messages.elsewhere(layer.name, node.getText(), roots.has(target)), node)
    }
    return to(node, args)
  })(member.body)
}

/**
 * Cuts the recursion of `roots`, and returns their copies followed by the copies of the types between them.
 *
 * Each copy has the type parameters of its source and then one more, `param`, which stands for the recursive
 * references. For a single root, `param` is `X`, and a reference to the root becomes `X`. For the roots of a family,
 * `param` is a record `R`, and a reference to the root with the key `Expr` becomes `R["Expr"]`. `record` is the
 * constraint of `R` and the names of its properties.
 *
 * A root is copied under its name `as`. A type between the roots is copied under a name made from `name`:
 * `EvenF_Odd`.
 */
export function cut(
  owner: Declared,
  name: string,
  roots: ReadonlyArray<Root>,
  record: { constraint: Type; keys: ReadonlyArray<string> } | undefined,
  messages: CutMessages
): { param: TParam; copies: Array<Declared> } {
  const params = owner.params.map(p => p.name)
  const sorts = new Set(roots.map(root => root.declared))
  const between = typesBetween(sorts)
  for (const member of between) {
    const memberParams = member.params.map(p => p.name)
    if (memberParams.join() !== params.join()) {
      throw new DeriveError(
        messages.differentParams(member, `<${memberParams.join(', ')}>`, `<${params.join(', ')}>`),
        member.decl
      )
    }
  }
  const sources = [
    ...roots.map(root => ({ member: root.declared, as: root.as })),
    ...between.map(member => ({ member, as: `${name}_${member.name}` }))
  ]
  const used = sources.flatMap(({ member }) => [member.name, ...words(typeText(member.body))])
  const X = new TParam(
    fresh(record == null ? 'X' : 'R', [...params, ...used]),
    undefined,
    record?.constraint,
    record?.keys
  )
  const origin: Origin = { ...messages.origin, param: X }

  const replace = new Map<Declared, Replacement>()
  // A reference to a root becomes the new type parameter (`X`). In a family, it becomes the property of the new type
  // parameter for that root (`R["Expr"]`).
  for (const { declared, key } of roots) {
    replace.set(declared, (node): Type => {
      const child: Type = { kind: 'Param', node, param: X }
      if (key == null) return child
      const index: Type = { kind: 'Literal', node, text: JSON.stringify(key), value: key }
      return { kind: 'Indexed', node, object: child, index }
    })
  }
  const copies = sources.map(({ member, as }) => {
    // The body is computed when it is first read. By then, every copy has its entry in `replace`.
    const copy = new Declared(as, member.decl, [...member.params, X], origin, () =>
      replaceReferences(member, replace, params, sorts, messages)
    )
    // `@allow-unlawful` on the type that the base functor is for applies to every copy. `@allow-unlawful` on a type
    // that is copied applies to its own copy.
    copy.allowUnlawful = owner.allowUnlawful || member.allowUnlawful
    // A reference to a type between the roots becomes a reference to its copy, with the new type parameter as one more
    // type argument: `Odd<A>` becomes `EvenF_Odd<A, X>`.
    if (!sorts.has(member)) {
      replace.set(member, (node, args): Type => {
        const child: Type = { kind: 'Param', node, param: X }
        return { kind: 'Ref', node, name: as, id: undefined, decl: undefined, target: copy, args: [...args, child] }
      })
    }
    return copy
  })

  // Every body is read here, so that an error in any copy is reported before anything is generated from the copies.
  for (const copy of copies) void copy.body
  return { param: X, copies }
}

/**
 * Writes the declarations of the copies that {@link cut} makes.
 *
 * A type parameter that a copy no longer mentions is declared with an underscore (`_P`), so that a project which
 * compiles with `noUnusedParameters` accepts it. The type parameter keeps its place: the functions, the TypeLambda
 * and the user's code give every base functor of a type the same type arguments.
 */
export function declareCopies(emitter: Emitter, copies: ReadonlyArray<Declared>): void {
  for (const copy of copies) {
    emitter.importNamesIn(copy.body, emitter.out, true)
    const definition = typeText(copy.body)
    const names = copy.params.map(p => p.name)
    const taken = [...names, ...words(definition)]
    const typeParams = emitter.declared(copy.params).map((declared, i) => {
      const param = [copy.params[i]]
      const used =
        mentions(copy.body, param) ||
        copy.params.some((other, j) => j !== i && other.constraint != null && mentions(other.constraint, param))
      if (used || names[i].startsWith('_')) return declared
      const renamed = fresh(`_${names[i]}`, taken)
      taken.push(renamed)
      return renamed + declared.slice(names[i].length)
    })
    emitter.out.declare(copy.name, 'type')
    emitter.out.chunks.push([`export type ${copy.name}<${typeParams.join(', ')}> = `, typeDoc(copy.body)])
  }
}
