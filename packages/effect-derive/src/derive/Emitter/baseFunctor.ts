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
 *       Covariant: makeCovariantAt<ExprFTypeLambda>(mapExprF<"Out1", "Target", "NewTarget">),
 *       ...
 *     }
 *
 * `cut.ts` makes the copy, the emitter writes its functions and instances as it does for any type, and `schemes.ts`
 * writes `cataExpr` and the other schemes. `family.ts` does the same for a family of types.
 */

import type { Emitter } from '../Emitter.ts'
import { DeriveError } from '../errors.ts'
import { type Declared, typeText } from '../lower.ts'
import { Mismatch, methodsOf } from '../Printer.ts'
import { generic, words } from './common.ts'
import { cut, declareCopies } from './cut.ts'
import { schemes } from './schemes.ts'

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
   * The classes that a directive asks of the base functor by naming it with `for`, as in `// @derive Foldable for
   * ExprF`. Each of them is derived, and the run fails with the reason when one cannot be.
   */
  asked: ReadonlyArray<string>
  /**
   * Set when such a directive asks for Bicovariant: the indices of the type's own type parameters that `bimap` is over,
   * next to the children.
   */
  bimapped: ReadonlyArray<number> | undefined
}

/**
 * Writes the base functor of `declared`, which is named `name`. Covariant is always derived for it. Foldable and
 * Traversable are derived when its shape allows them, or when a directive asks for them by name.
 */
export function baseFunctor(emitter: Emitter, declared: Declared, name: string, wants: Wants): void {
  const typeName = declared.name
  const params = declared.params.map(p => p.name)
  const self = generic(typeName, params)
  const { copies } = cut(declared, name, [{ declared, as: name }], undefined, {
    through: (member, theirs, ours) =>
      `${typeName} recurs through ${member.name}, which has different type parameters (${theirs} rather than ${ours}); such a family has no base functor`,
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

  declareCopies(emitter, copies)
  const covariant = emitter.instanceOf('Covariant', functor, name)
  for (const cls of ['Foldable', 'Traversable']) {
    // A class that a directive asks for by name is written, or the run fails with the reason. Otherwise the class is
    // written only when the shape of the base functor allows it.
    if (wants.asked.includes(cls) || methodsOf(cls).every(method => emitter.writable(method, functor))) {
      emitter.instanceOf(cls, functor, name)
    }
  }
  if (wants.bimapped != null) bimapOf(emitter, functor.declared, wants.bimapped, params.length, name)

  schemes(emitter, { declared, name, functor, covariant, used }, wants)
}

/**
 * Writes `bimap` for a base functor, as Haskell's `Bifunctor` has it. One function maps the type's own type parameters,
 * at the indices `over`, and the children, which are the type parameter at the index `children`.
 *
 *     export function bimapExprF<Ann, X, C, D>(self: ExprF<Ann, X>, f: (a: Ann) => C, g: (b: X) => D): ExprF<C, D>
 *
 * `bimap` is the function of the derivation over those two groups. Each of its two arguments is therefore what the
 * `map` over that group alone takes. For one type parameter that is a function. For several type parameters, for the
 * properties of a record parameter, and for the sorts of a family, it is a record of functions. When both arguments are
 * functions, `bimap` is the method of Bicovariant, and the Bicovariant instance is written too.
 *
 * The `map` over the first group alone is exported with it: `mapExprFOverAnn`. It maps the type's own type parameters
 * in one layer, and leaves the children as they are. Its name follows the rule for every derivation that is not over
 * the last type parameter (see `Analyzer.nameOf`).
 */
export function bimapOf(
  emitter: Emitter,
  alias: Declared,
  over: ReadonlyArray<number>,
  children: number,
  prefix: string
): void {
  try {
    emitter.ensureFunction('map', emitter.analyzer.derivation(alias, over), true)
    const d = emitter.analyzer.grouped(alias, [over, [children]])
    if (d.groups.every(group => group.kind === 'one')) emitter.pairInstance('Bicovariant', d, prefix)
    else emitter.ensureFunction('bimap', d, true)
  } catch (error) {
    if (!(error instanceof Mismatch)) throw error
    throw new DeriveError(
      `${error.reason.replace(/; derive \w+ instead$/, '')}. Bicovariant for ${prefix} is Covariant over ${over.map(i => alias.params[i].name).join(', ')} and over the children`,
      error.at
    )
  }
}

/**
 * Whether {@link bimapOf} can be written for a base functor. Any error counts as "no", including a type that no
 * instance is known for: the caller writes these functions without being asked, so it leaves them out instead of
 * failing.
 */
export function bimappable(emitter: Emitter, alias: Declared, over: ReadonlyArray<number>, children: number): boolean {
  return (
    emitter.writable('map', emitter.analyzer.derivation(alias, over), true) &&
    emitter.writable('bimap', emitter.analyzer.grouped(alias, [over, [children]]), true)
  )
}
