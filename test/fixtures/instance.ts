// `// @instance`: instances that are supplied for the types the generator cannot see inside. They are in boxes.ts.

import type * as O from 'effect/Option'

/** Option, through the instance that the runtime has for it. */
// @instance Covariant, Foldable, Traversable Option from "@markandrus/effect-derive-runtime/instances/Option#OptionInstance"
// @derive Foldable
// @derive BaseFunctor
export type NonEmptyList<A> = { head: A; tail: O.Option<NonEmptyList<A>> }

export class Sink<A> {
  readonly put: (a: A) => void

  constructor(put: (a: A) => void) {
    this.put = put
  }
}

/** A type is consumed where an instance says so. */
// @derive Contravariant
// @instance Contravariant Sink from "./boxes.ts#Sinks.Contravariant"
export type Sinks<A> = { sink: Sink<A>; sinks: Sink<A>[] }

export class Cell<A> {
  value: A

  constructor(value: A) {
    this.value = value
  }
}

/** A type is both produced and consumed where an instance says so. */
// @derive Invariant
// @instance Invariant Cell from "./boxes.ts#CellInvariant"
export type Cells<A> = { cell: Cell<A> }

export type Pair<X, Y> = { x: X; y: Y }

/** An instance for each type parameter of a type: `over` says which one a directive is about. */
// @derive Bicovariant
// @instance Covariant Pair over X from "./boxes.ts#First"
// @instance Covariant Pair from "./boxes.ts#Second"
export type Pairs<A, B> = { pair: Pair<A, B[]> }
