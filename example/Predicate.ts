/** A test consumes its argument, so it is adapted with a function into what it accepts: `contramap`. */
// @derive Contravariant
export type Predicate<A> = { test: (a: A) => boolean }

/** A type that consumes what another one does consumes it too: Rule is derived through Predicate. */
// @derive Contravariant
export type Rule<A> = { name: string; when: Predicate<A>; unless: ReadonlyArray<Predicate<A>> }
