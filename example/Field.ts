/**
 * A form field. Each of the three positions that mention A is one the deriver only accepts with `@allow-unlawful`,
 * because A shares it with other values that cannot be told from an A at runtime: `map` leaves an undefined value,
 * an absent initial value and a draft that is a string as they are, also when that undefined or that string is an A.
 */
// @derive Covariant, Foldable, Traversable
// @allow-unlawful
export type Field<A> = {
  label: string
  /** Not filled in yet when undefined. */
  value: A | undefined
  initial?: A
  /** What is being typed: the text, or what it parses to. */
  draft: A | string
}
