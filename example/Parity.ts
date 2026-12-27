import type { Even, Odd } from './EvenOdd.ts'

/**
 * Even and Odd of EvenOdd.ts as a family. The base functor of Even there has the Odd inside each Even as part of the
 * layer, and one result type. Here each is a sort with its own layer: the tail of an Even is the result for an Odd.
 */
// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Parity<A> = { Even: Even<A>; Odd: Odd<A> }
