import * as assert from 'node:assert'

import type { Kind, TypeLambda } from 'effect/HKT'

import { IdentityApplicative } from '../src/instances/Identity.ts'
import type { Applicative } from '../src/typeclass/Applicative.ts'
import { type Covariant, make as makeCovariant } from '../src/typeclass/Covariant.ts'
import type { Foldable } from '../src/typeclass/Foldable.ts'
import type { Traversable } from '../src/typeclass/Traversable.ts'

/** The constant applicative over the list monoid: it only collects. */
interface CollectTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Out1']>
}

const CollectApplicative: Applicative<CollectTypeLambda> = {
  ...makeCovariant<CollectTypeLambda>(self => self),
  of: () => [],
  product: (self, that) => [...self, ...that]
}

export interface Instances<F extends TypeLambda> {
  Covariant: Covariant<F>
  Foldable?: Foldable<F>
  Traversable?: Traversable<F>
}

const f = (n: number): string => `<${n}>`
const g = (s: string): number => s.length

/**
 * Check the functor laws on a sample, and that the three derived instances agree with each other: `map` is
 * `traverse` in the identity applicative, and `reduce` visits what `traverse` visits, in the same order.
 */
export function checkLaws<F extends TypeLambda, R, O, E>(
  { Covariant, Foldable, Traversable }: Instances<F>,
  sample: Kind<F, R, O, E, number>,
  /** What to compare of two structures, for those that hold functions: the functions must be called first. */
  view: <A>(structure: Kind<F, R, O, E, A>) => unknown = structure => structure
): void {
  assert.deepStrictEqual(view(Covariant.map(sample, a => a)), view(sample), 'identity')
  assert.deepStrictEqual(
    view(Covariant.map(Covariant.map(sample, f), g)),
    view(Covariant.map(sample, a => g(f(a)))),
    'composition'
  )
  assert.deepStrictEqual(view(Covariant.map(f)(sample)), view(Covariant.map(sample, f)), 'data-last map')

  if (Traversable != null) {
    assert.deepStrictEqual(
      view(Traversable.traverse(IdentityApplicative)(sample, f)),
      view(Covariant.map(sample, f)),
      'map is traverse in Identity'
    )
  }

  if (Foldable != null && Traversable != null) {
    const visited: ReadonlyArray<number> = Traversable.traverse(CollectApplicative)(sample, (a: number) => [a])
    assert.deepStrictEqual(
      Foldable.reduce(sample, [] as Array<number>, (as, a) => [...as, a]),
      visited,
      'reduce visits what traverse visits'
    )
  }
}
