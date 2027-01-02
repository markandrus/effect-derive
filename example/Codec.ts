/**
 * A predicate takes an `A` in, so it is Contravariant: `contramapPredicate(isLong, (user: User) => user.name)`
 * turns a predicate on strings into a predicate on users.
 */
// @derive Contravariant
export type Predicate<A> = { test: (a: A) => boolean }

/**
 * A codec gives out an `A` when it decodes and takes one in when it encodes, so it is Invariant: `imapCodec` needs
 * a function in each direction.
 */
// @derive Invariant
export type Codec<A> = { decode: (text: string) => A; encode: (value: A) => string }

/**
 * A handler takes an `Input` in and gives an `Output` out, like a function, so it is a Profunctor: `dimapHandler`
 * adapts both ends at once.
 */
// @derive Profunctor
export type Handler<Input, Output> = { name: string; run: (input: Input) => Output }
