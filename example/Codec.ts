/** `decode` produces an A and `encode` consumes one, so changing A takes a function each way: `imap`. */
// @derive Invariant
export type Codec<A> = { decode: (text: string) => A; encode: (value: A) => string }
