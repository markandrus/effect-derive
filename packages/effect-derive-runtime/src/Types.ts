/**
 * The type `Mutable`, as in `effect/Types`.
 */

/**
 * The type `T` with every property writable.
 *
 * A generated `map` or `traverse` uses it for an object that it has copied and not yet passed on. It assigns the new
 * values to the copy, and the copy is then a `T`:
 *
 *     const out1 = { ...(self as Omit<typeof self, "left">) } as Mutable<Node<B>>
 *     if (self.left !== undefined) out1.left = f(self.left)
 *     return out1
 */
export type Mutable<T> = { -readonly [K in keyof T]: T[K] }
