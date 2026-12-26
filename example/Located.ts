/** Where something was in the source text. */
export type Span = { from: number; to: number }

/** A syntax tree in which every node says where it came from: an intersection of object types. */
// @derive Covariant, Foldable, Traversable
export type Located<A> = Span & { value: A; children: ReadonlyArray<Located<A>> }
