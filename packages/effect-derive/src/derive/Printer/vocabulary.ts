/**
 * Types and constants that the printers share with the rest of the generator: the methods and the class that each
 * belongs to, variance, and the result of resolving a referenced type. Nothing in this file writes code. `Printer.ts`
 * exports everything here again.
 */

import type { Node } from 'ts-morph'
import type { Doc } from '../Doc.ts'
import { DeriveError } from '../errors.ts'
import type { Origin } from '../lower.ts'
import type { Derivation } from '../Shape.ts'

/**
 * The methods that can be generated, and the class that each method belongs to.
 *
 * A generated function takes one argument for each group of its derivation (see `Group` in `Shape.ts`). For a group of
 * one type parameter, the argument is a function. For a group of several type parameters, or for a record parameter,
 * the argument is a record with one function for each type parameter or property, under its name:
 *
 *     mapList(self, f)                          one type parameter
 *     mapBothOverAB(self, { A: f1, B: f2 })     several type parameters
 *
 * `bimap`, `dimap`, `bireduce` and `bitraverse` are over two groups and take `f` and `g`. The other methods are over
 * one group and take `f`, except `imap`, which takes the two functions `to` and `from`. `contramap`, `imap` and `dimap`
 * are only generated for a single type parameter, never for a record.
 */
export const classOf = {
  map: 'Covariant',
  contramap: 'Contravariant',
  imap: 'Invariant',
  reduce: 'Foldable',
  traverse: 'Traversable',
  bimap: 'Bicovariant',
  dimap: 'Profunctor',
  bireduce: 'Bifoldable',
  bitraverse: 'Bitraversable'
} as const

export type Method = keyof typeof classOf
export type Class = (typeof classOf)[Method]

// The keys of `classOf` are exactly the methods, because `classOf` is an object literal.
const methods = Object.keys(classOf) as Array<Method>

/**
 * Returns the method of a class: `reduce` for Foldable. Every class has exactly one method. Throws for a name that is
 * not a class.
 */
export function methodOf(cls: string): Method {
  const method = methods.find(m => classOf[m] === cls)
  if (method == null) throw new Error(`"${cls}" is not a class that has a generated method`)
  return method
}

/**
 * For each method over one group, the method that does the same over two groups. For example, `bireduce` folds as
 * `reduce` does, and takes a function or a record of functions for each of its two groups.
 */
const overTwo = { map: 'bimap', reduce: 'bireduce', traverse: 'bitraverse' } as const

/**
 * Returns the method that is generated from a derivation over `groups` groups, for a printer that writes `method`. The
 * printers of `reduce` and `traverse` also write `bireduce` and `bitraverse`: for `reduce` and two groups, the
 * result is `bireduce`.
 */
export function overGroups<M extends keyof typeof overTwo>(method: M, groups: number): M | (typeof overTwo)[M] {
  return groups === 2 ? overTwo[method] : method
}

/**
 * How a type parameter occurs in a type, as two bits. {@link produced} is set when the type parameter occurs in a
 * position that produces a value of it, such as a field. {@link consumed} is set when it occurs in a position that
 * consumes a value of it, such as a function parameter. Both bits are set for a type parameter that occurs in both
 * kinds of position, and 0 means that it does not occur.
 */
export type Variance = number
export const produced: Variance = 1
export const consumed: Variance = 2

/**
 * The names that a generated function uses for its own parameters and for the local variables that have no number. No
 * other name that the body of the function mentions may be one of them. A parameter of a function field with one of
 * these names is renamed (see `parameter` in `map.ts`), and a value that the file imports under one of them gets
 * another local name (see `Out.addValue`).
 */
export const parameterNames: ReadonlyArray<string> = ['self', 'f', 'g', 'to', 'from', 'b', 'F', 'go', 'args']

/**
 * Returns the name that a generated file imports a value under, when a type of the user's mentions the value in a type
 * query. The name is the value's own, unless a generated function could have a parameter or a local variable of that
 * name: one of {@link parameterNames}, or a name that ends in a digit, as the numbered local variables do. Inside the
 * function, the type query would then be about the parameter. Such a value is imported with a `_` added:
 *
 *     export const self = { n: 1 }
 *     export type T<A> = { a: A; meta: typeof self }
 *
 *     import type { self as self_, T } from "./source.ts"
 *     ... (v1): { a: B; meta: typeof self_ } => ...
 */
export function queryName(name: string): string {
  return parameterNames.includes(name) || /\d$/.test(name) ? `${name}_` : name
}

/** Swaps the two bits. This is what a function parameter does to the variance of the type parameters in it. */
export function flip(v: Variance): Variance {
  return ((v & produced) << 1) | ((v & consumed) >> 1)
}

/**
 * Returns the variance of a type parameter that occurs, with the variance `inner`, inside a type argument of another
 * type, where the other type has the variance `outer` in that argument. For example, `A[]` produces `A`, and
 * `Predicate<T>` consumes `T`, so `Predicate<A[]>` consumes `A`.
 */
export function composeVariance(outer: Variance, inner: Variance): Variance {
  return (outer & produced ? inner : 0) | (outer & consumed ? flip(inner) : 0)
}

/**
 * The error for a type parameter in a position where the class being derived has no function to convert it. For
 * example, `map` only has `f: (a: A) => B`, so it cannot convert an `A` in a function parameter.
 */
export class Mismatch extends DeriveError {
  readonly at: Node

  constructor(reason: string, at: Node, origin: Origin | undefined) {
    super(reason, at, origin)
    this.at = at
  }
}

/** The result of resolving a type that a field refers to: where the functions for that type come from. */
export type Resolved =
  /**
   * The type has an instance: one that an `@instance` directive supplies, the functions of the runtime for a type of
   * the standard library, or the functions of Effect for its `Effect` type. `fn` returns an expression for a method of
   * the instance, and adds the import that the expression needs. `array` is true for a built-in array. `id` is a
   * name that no other instance has.
   *
   * `supplied` is true for an instance from an `@instance` directive. The `traverse` of such an instance may need the
   * larger applicative of `@effect/typeclass` (see `Context.callee`).
   */
  | { kind: 'instance'; id: string; fn: (method: Method) => Doc; array: boolean; supplied: boolean }
  /**
   * The type is Effect's `Option`, and no `@instance` directive is about it. The printers write the code for an
   * `Option` themselves, with the functions of `effect/Option`. `fn` returns an expression for one of those functions,
   * such as `Option.isSome`, and adds the import that the expression needs.
   */
  | { kind: 'option'; fn: OptionFn }
  /** The type is one of the user's own. Its function is generated from the derivation `d`, as a helper of the file. */
  | { kind: 'local'; d: Derivation }
  /** No instance is known for the type. `error` says why, and how to supply one. */
  | { kind: 'unknown'; error: DeriveError }

/** Writes one of the functions of `effect/Option` that generated code calls: `Option.map`. */
export type OptionFn = (name: 'map' | 'isSome' | 'some' | 'none') => Doc

/**
 * Returns `base`, or when `taken` has that name, `base` with the first number after it that gives a free name: `B`,
 * then `B1`, then `B2`.
 */
export function fresh(base: string, taken: ReadonlyArray<string>): string {
  let name = base
  for (let i = 1; taken.includes(name); i++) name = `${base}${i}`
  return name
}
