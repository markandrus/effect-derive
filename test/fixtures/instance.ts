// Types that use `// @instance` to supply an instance for a type that the generator cannot look inside, such as a
// class. The hand-written instances are in boxes.ts.

import type * as O from 'effect/Option'

/**
 * Effect's `Option` is built in, and an `@instance` directive comes before a built-in type. The generated code
 * therefore calls the hand-written instance in boxes.ts: `OptionInstance.map(self.tail, ...)`.
 */
// @instance Covariant, Foldable, Traversable Option from "./boxes.ts#OptionInstance"
// @derive Foldable
// @derive BaseFunctor
// @derive Covariant, Foldable, Traversable for NonEmptyListF
export type NonEmptyList<A> = { head: A; tail: O.Option<NonEmptyList<A>> }

export class Sink<A> {
  readonly put: (a: A) => void

  constructor(put: (a: A) => void) {
    this.put = put
  }
}

/**
 * `Sink` is a class, so the generator cannot see how it uses `A`. The Contravariant instance says that `Sink`
 * consumes `A`.
 */
// @derive Contravariant
// @instance Contravariant Sink from "./boxes.ts#Sinks.Contravariant"
export type Sinks<A> = { sink: Sink<A>; sinks: Sink<A>[] }

export class Cell<A> {
  value: A

  constructor(value: A) {
    this.value = value
  }
}

/** `Cell` is a class. The Invariant instance says that `Cell` both produces and consumes `A`. */
// @derive Invariant
// @instance Invariant Cell from "./boxes.ts#CellInvariant"
export type Cells<A> = { cell: Cell<A> }

export type Pair<X, Y> = { x: X; y: Y }

/**
 * `Pair` has an instance for each of its two type parameters. `over X` says that the first `@instance` directive is
 * about `X`. The second one has no `over`, so it is about the last type parameter, `Y`.
 */
// @derive Bicovariant
// @instance Covariant Pair over X from "./boxes.ts#First"
// @instance Covariant Pair from "./boxes.ts#Second"
export type Pairs<A, B> = { pair: Pair<A, B[]> }
