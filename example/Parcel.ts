import type { Box } from './Box.ts'

/** A generic type of this file with a Box inside, which knows nothing of Parcel. */
export type Padded<X> = { layers: number; content: Box<X> }

/**
 * Recursion through a class with hand-written instances: a Parcel is inside a Box, and inside a Box inside a Padded.
 * With `--recursion trampoline` the generator warns about both, since it cannot take the recursion off the call
 * stack there: `map`, `reduce` and `traverse` of Box call the function they are handed, and that function has to
 * come back into the derived code. A structure that is deep through `inside` or `padded` overflows the call stack in
 * either mode; one that is deep through `next` does not in trampoline mode.
 */
// @derive Covariant, Foldable, Traversable
// @instance Covariant Box from "./Box.ts#BoxCovariant"
// @instance Foldable Box from "./Box.ts#BoxFoldable"
// @instance Traversable Box from "./Box.ts#BoxTraversable"
export type Parcel<A> = {
  label: A
  inside: Box<Parcel<A>> | null
  padded: Padded<Parcel<A>> | null
  next: Parcel<A> | null
}
