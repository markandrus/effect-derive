import type { Predicate } from './Codec.ts'

/**
 * A rule holds predicates, and a type that holds Contravariant types is Contravariant itself. The generated
 * `contramapRule` calls `contramapPredicate`, which it imports from `Codec.derived.ts`.
 */
// @derive Contravariant
export type Rule<A> = { name: string; when: Predicate<A>; unless: ReadonlyArray<Predicate<A>> }
