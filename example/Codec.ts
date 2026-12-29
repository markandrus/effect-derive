/** A test consumes its argument, so it is adapted with a function into what it accepts: `contramap`. */
// @derive Contravariant
export type Predicate<A> = { test: (a: A) => boolean }

/** A type that consumes what another one does consumes it too: Rule is derived through Predicate. */
// @derive Contravariant
export type Rule<A> = { name: string; when: Predicate<A>; unless: ReadonlyArray<Predicate<A>> }

/** `decode` produces an A and `encode` consumes one, so changing A takes a function each way: `imap`. */
// @derive Invariant
export type Codec<A> = { decode: (text: string) => A; encode: (value: A) => string }

/** Consumes an Input and produces an Output, as a function does: `dimap` adapts both ends. */
// @derive Profunctor
export type Handler<Input, Output> = { name: string; run: (input: Input) => Output }
