/**
 * The words that the printers and the rest of the generator share: the methods and their classes, variance, and what
 * stands behind a referenced type. Nothing here writes code. `Printer.ts` exports all of it again.
 */

import type { Node } from 'ts-morph'
import type { Doc } from '../Doc.ts'
import { DeriveError } from '../errors.ts'
import type { Origin } from '../lower.ts'
import type { Derivation } from '../Shape.ts'

/**
 * Every function that is generated, and the class each is a method of. Each takes an argument for every {@link Group} of its derivation: a function for
 * one type parameter, and for several, or for a record parameter, a record that has a function for each type parameter or
 * property under its name. `bimap` and `dimap` are over two groups, `f` and `g`, and the others over one, `f`.
 * `contramap`, `imap` and `dimap` are for a type parameter alone and do not exist for a record.
 */
export const classOf = {
  map: 'Covariant',
  contramap: 'Contravariant',
  imap: 'Invariant',
  reduce: 'Foldable',
  reduceRightLazy: 'Foldable',
  traverse: 'Traversable',
  bimap: 'Bicovariant',
  dimap: 'Profunctor'
} as const

export type Method = keyof typeof classOf
export type Class = (typeof classOf)[Method]

// `classOf` is an object literal, so its keys are exactly the methods.
const methods = Object.keys(classOf) as Array<Method>

/** The methods of a class, in the order that its `makeAt` takes them. */
export function methodsOf(cls: string): Array<Method> {
  return methods.filter(method => classOf[method] === cls)
}

/**
 * Where a type parameter occurs in a type, as two bits: in positions that produce it, and in positions that consume
 * it. A function parameter turns one into the other.
 */
export type Variance = number
export const produced: Variance = 1
export const consumed: Variance = 2

export function flip(v: Variance): Variance {
  return ((v & produced) << 1) | ((v & consumed) >> 1)
}

/** How a type varies in a parameter inside an argument of another type, which varies in that argument as `outer`. */
export function through(outer: Variance, inner: Variance): Variance {
  return (outer & produced ? inner : 0) | (outer & consumed ? flip(inner) : 0)
}

/** A type parameter is where the function that the class at hand has cannot convert it. */
export class Mismatch extends DeriveError {
  readonly at: Node

  constructor(reason: string, at: Node, origin: Origin | undefined) {
    super(reason, at, origin)
    this.at = at
  }
}

/** What stands behind a referenced type. */
export type Resolved =
  /**
   * An instance that an `@instance` directive supplies, or the runtime's functions for a type of the standard
   * library. `fn` imports what has a method and returns an expression for it. `array` is for a built-in array.
   */
  | { kind: 'instance'; fn: (method: Method) => Doc; array: boolean }
  /** One of the user's own types, to be derived as a private function. */
  | { kind: 'local'; d: Derivation }
  /** Nothing; `error` says how to supply an instance. */
  | { kind: 'unknown'; error: DeriveError }

export function fresh(base: string, taken: ReadonlyArray<string>): string {
  let name = base
  for (let i = 1; taken.includes(name); i++) name = `${base}${i}`
  return name
}
