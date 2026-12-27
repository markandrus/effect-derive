// @derive Covariant, Foldable, Traversable
export type Index<A> = { byId: Map<string, A>; groups: ReadonlyMap<number, ReadonlyArray<A>> }

/** A Set can be folded, and not mapped or traversed. */
// @derive Foldable
export type Seen<A> = { all: Set<A>; pinned: ReadonlySet<A> | null }

/** A Promise can be mapped, and not folded or traversed. */
// @derive Covariant
export type Pending<A> = { id: string; result: Promise<A> }
