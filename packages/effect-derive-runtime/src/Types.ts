/**
 * The type `Mutable`, as in `effect/Types`, and the type `Child` for an algebra of a Mendler-style scheme.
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

/**
 * The type of a child in an algebra of a Mendler-style scheme, read from `recur`. The algebra cannot write that type
 * in another way when it is not declared apart from the call, because the scheme declares it:
 *
 *     mcataList<number, number>(list, recur => {
 *       const add = (sum: number, child: Child<typeof recur>): number => sum + recur(child)
 *       return layer => (layer.type === 'Nil' ? 0 : add(1, layer.tail))
 *     })
 *
 * For a family, `recur` is a record with a function for each sort. `Child<typeof recur.Stmt>` is the type of a child
 * of the sort `Stmt`, and `Child<typeof recur>` is the record of the types of the children of every sort.
 */
export type Child<Recur> = Recur extends (child: infer C) => unknown
  ? C
  : { readonly [K in keyof Recur]: Child<Recur[K]> }
