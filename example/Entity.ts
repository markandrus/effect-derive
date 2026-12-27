export interface Timestamps {
  createdAt: Date
  updatedAt: Date
}

export interface Versioned<V, A> extends Timestamps {
  version: V
  history: ReadonlyArray<A>
}

/** An interface that inherits: from a generic interface at its own type argument, which inherits in turn. */
// @derive Covariant, Foldable, Traversable
export interface Entity<A> extends Versioned<number, A> {
  id: string
  current: A
}
