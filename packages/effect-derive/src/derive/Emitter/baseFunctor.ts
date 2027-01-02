/**
 * Writes the base functor of one recursive type: the type with each reference to itself replaced by a new type
 * parameter, the instances of that copy, and the recursion schemes of the type. For `Expr<Ann>`:
 *
 *     export type ExprF<Ann, X> =
 *       | { type: 'Lit'; ann: Ann; value: number }
 *       | { type: 'Neg'; ann: Ann; arg: X }
 *       | { type: 'Add'; ann: Ann; args: ReadonlyArray<X> }
 *
 *     export function mapExprF<Ann, X, B>(self: ExprF<Ann, X>, f: (a: X) => B): ExprF<Ann, B> { ... }
 *
 *     export const ExprFInstances = {
 *       Covariant: makeCovariantAt<ExprFTypeLambda>(mapExprF<"Out1", "Target", "NewTarget">, ...)
 *     }
 *
 * `// @derive BaseFunctor` asks for the copy, its TypeLambda and the Mendler-style schemes (`mcataExpr`, ...), which
 * need nothing but the type of the copy. Every function and instance of the copy is asked for by a directive that
 * names the copy with `for`, such as `// @derive Covariant for ExprF` (see {@link Wants}).
 *
 * `cut.ts` makes the copy, the emitter writes its functions and instances as it does for any type, and `schemes.ts`
 * writes `cataExpr` and the other schemes. `family.ts` does the same for a family of types.
 */

import type { ForPairClass } from '../directives.ts'
import type { Emitter } from '../Emitter.ts'
import { DeriveError } from '../errors.ts'
import { type Declared, typeText } from '../lower.ts'
import { Mismatch, methodOf } from '../Printer.ts'
import { generic, words } from './common.ts'
import { cut, declareCopies } from './cut.ts'
import { schemes } from './schemes.ts'

/** A class that a directive asks for, with the type parameters of the type that the directive says it is over. */
export interface Over<C extends string = string> {
  cls: C
  /** The indices of those type parameters, among the type parameters of the type. */
  over: ReadonlyArray<number>
}

/** The parts of a base functor that the directives of a type ask for. */
export interface Wants {
  /**
   * True when the type has `// @derive Recursive`. The type then gets the Recursive instance and the folds (`cataExpr`,
   * `paraExpr`, ...).
   */
  recursive: boolean
  /**
   * True when the type has `// @derive Corecursive`. The type then gets the Corecursive instance and the unfolds
   * (`anaExpr`, `apoExpr`, ...).
   */
  corecursive: boolean
  /**
   * The classes that are asked for over the children of the base functor: Covariant, Foldable or Traversable, from a
   * directive such as `// @derive Covariant, Foldable for ExprF`.
   */
  classes: ReadonlyArray<string>
  /**
   * The same classes, asked for over type parameters of the type itself and not over the children: `// @derive
   * Covariant for ExprF over Ann` gives `mapExprFOverAnn` and the instance `ExprFOverAnnInstances.Covariant`.
   */
  own: ReadonlyArray<Over>
  /**
   * The classes that are asked for over type parameters of the type itself and the children together: `// @derive
   * Bifoldable for ExprF over Ann` gives `bireduceExprF`.
   */
  pairs: ReadonlyArray<Over<ForPairClass>>
}

/** The classes over the children of a base functor, in the order in which their functions are written. */
export const childClasses = ['Covariant', 'Foldable', 'Traversable']

/**
 * Writes the base functor of `declared`, which is named `name`: the type and its TypeLambda. It then writes each class
 * that `wants` lists, and the run fails with the reason when one of them cannot be derived. The Mendler-style schemes
 * are always written. The other recursion schemes are written when Covariant is among the classes, because each of
 * them maps one layer with the `map` of `ExprF`.
 */
export function baseFunctor(emitter: Emitter, declared: Declared, name: string, wants: Wants): void {
  const typeName = declared.name
  const params = declared.params.map(p => p.name)
  const self = generic(typeName, params)
  const { copies, aliases } = cut(declared, name, [{ declared, as: name }], undefined, {
    differentParams: (member, memberParams, ownerParams) =>
      `${typeName} recurs through ${member.name}, which has different type parameters (${memberParams} rather than ${ownerParams}); such a type has no base functor`,
    elsewhere: (other, reference, root) =>
      `${typeName} refers to ${root ? 'itself' : other} at different type arguments (${reference}); such a type has no base functor`,
    origin: {
      where: () => `the base functor of ${typeName}`,
      recursion: () => self,
      owner: declared.decl,
      directive: 'the type',
      lacks: 'such a type has no base functor'
    }
  })
  const used = [typeName, ...words(typeText(declared.body), ...emitter.declared(declared.params))]
  const functor = emitter.analyzer.derivation(copies[0], [params.length])

  declareCopies(emitter, copies, aliases)
  emitter.typeLambda(functor, name)
  // The instances are written in a fixed order, whatever the order of the directives. Covariant is the first.
  const [covariant] = childClasses.flatMap(cls =>
    wants.classes.includes(cls) ? [{ cls, instance: emitter.instanceOf(cls, functor, name) }] : []
  )
  for (const { cls, over } of wants.own) {
    const d = emitter.analyzer.derivation(functor.declared, over)
    // A derivation over one type parameter gets an instance. The object that holds the instance has the name of the
    // derivation, as the function does: `ExprFOverAnnInstances.Covariant` and `mapExprFOverAnn`. No instance is over
    // several type parameters or over a record parameter, so those derivations get the function only.
    if (d.groups[0].kind === 'one') emitter.instanceOf(cls, d, d.name)
    else emitter.functionOf(cls, d)
  }
  for (const { cls, over } of wants.pairs) pairOf(emitter, cls, functor.declared, over, params.length, name)

  const instance = covariant?.cls === 'Covariant' ? covariant.instance : undefined
  schemes(emitter, { declared, name, functor, covariant: instance, used }, wants)
}

/**
 * For each class over two arguments, the class over one argument that it is in each of the two. For example, a
 * Bicovariant type is Covariant in its first argument and Covariant in its second.
 */
const single: Record<ForPairClass, string> = {
  Bicovariant: 'Covariant',
  Bifoldable: 'Foldable',
  Bitraversable: 'Traversable'
}

/**
 * Writes the function of a class over two arguments for a base functor, as Haskell's `Bifunctor`, `Bifoldable` and
 * `Bitraversable` have it. One function is over the type's own type parameters, at the indices `over`, and over the
 * children, which are the type parameter at the index `children`.
 *
 *     export function bimapExprF<Ann, X, C, D>(self: ExprF<Ann, X>, f: (a: Ann) => C, g: (b: X) => D): ExprF<C, D>
 *
 * The function is that of the derivation over those two groups. Each of its two arguments is therefore what the
 * function over that group alone takes. For one type parameter that is a function. For several type parameters, for the
 * properties of a record parameter, and for the sorts of a family, it is a record of functions. When both arguments are
 * functions, the function is the method of the class, and the instance of the class is written too.
 */
export function pairOf(
  emitter: Emitter,
  cls: ForPairClass,
  alias: Declared,
  over: ReadonlyArray<number>,
  children: number,
  prefix: string
): string {
  try {
    const d = emitter.analyzer.grouped(alias, [over, [children]])
    if (d.groups.every(group => group.kind === 'one')) emitter.pairInstance(cls, d, prefix)
    return emitter.ensureFunction(methodOf(cls), d, true)
  } catch (error) {
    if (!(error instanceof Mismatch)) throw error
    throw new DeriveError(
      `${error.reason.replace(/; derive \w+ instead$/, '')}. ${cls} for ${prefix} is ${single[cls]} over ${over.map(i => alias.params[i].name).join(', ')} and over the children`,
      error.at
    )
  }
}
