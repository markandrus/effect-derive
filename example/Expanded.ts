/** @derive Covariant, Foldable, Traversable */
export type Expanded<A> = { case: 'pure'; pure: Pure<A> } | { case: 'roll'; roll: Roll<A> }

export type Pure<A> = { value: A }

export type Roll<A> = { value: Expanded<A> }
