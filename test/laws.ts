import * as assert from 'node:assert'

import type { Kind, TypeLambda } from 'effect/HKT'
import * as fc from 'fast-check'

import { IdentityApplicative, type IdentityTypeLambda } from '../src/instances/Identity.ts'
import { done, run } from '../src/runtime/Trampoline.ts'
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

/** What to compare of two structures, for those that hold functions: the functions must be called first. */
type View<F extends TypeLambda, R, O, E> = <A>(structure: Kind<F, R, O, E, A>) => unknown

/**
 * Check the functor laws on a sample, and that the three derived instances agree with each other: `map` is
 * `traverse` in the identity applicative, and `reduce` visits what `traverse` visits, in the same order. Where an
 * instance has `mapKK` or `traverseKK`, as the base functors of trampoline mode do, that has to agree with its `map`
 * or `traverse`.
 */
export function checkLaws<F extends TypeLambda, R, O, E, T = string>(
  { Covariant, Foldable, Traversable }: Instances<F>,
  sample: Kind<F, R, O, E, number>,
  view: View<F, R, O, E> = structure => structure,
  // The default only fits the default T; give both functions for another.
  f: (n: number) => T = n => `<${n}>` as T,
  g: (t: T) => number = t => String(t).length
): void {
  assert.deepStrictEqual(view(Covariant.map(sample, a => a)), view(sample), 'identity')
  assert.deepStrictEqual(
    view(Covariant.map(Covariant.map(sample, f), g)),
    view(Covariant.map(sample, a => g(f(a)))),
    'composition'
  )
  assert.deepStrictEqual(view(Covariant.map(f)(sample)), view(Covariant.map(sample, f)), 'data-last map')

  if (Covariant.mapKK != null) {
    assert.deepStrictEqual(
      view(run(Covariant.mapKK(sample, (a, k) => k(f(a)), done<Kind<F, R, O, E, T>>))),
      view(Covariant.map(sample, f)),
      'mapKK agrees with map'
    )
  }

  if (Traversable?.traverseKK != null) {
    assert.deepStrictEqual(
      view(
        run(
          Traversable.traverseKK<IdentityTypeLambda, R, O, E, number, unknown, never, never, T, Kind<F, R, O, E, T>>(
            IdentityApplicative,
            sample,
            (a, k) => k(f(a)),
            done
          )
        )
      ),
      view(Traversable.traverse(IdentityApplicative)(sample, f)),
      'traverseKK agrees with traverse'
    )
    const collect = (a: number): ReadonlyArray<number> => [a]
    assert.deepStrictEqual(
      run(
        Traversable.traverseKK<CollectTypeLambda, R, O, E, number, unknown, never, number, T, ReadonlyArray<number>>(
          CollectApplicative,
          sample,
          (a, k) => k(collect(a)),
          done
        )
      ),
      Traversable.traverse(CollectApplicative)(sample, collect),
      'traverseKK visits what traverse visits'
    )
  }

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

/**
 * {@link checkLaws} as a property: on generated structures, with generated functions. fast-check's functions are
 * pure and total, and remember what they returned for each argument. The first maps to strings, or to `middle`.
 */
export function checkLawsOn<F extends TypeLambda, R, O, E, T = string>(
  instances: Instances<F>,
  arbitrary: fc.Arbitrary<Kind<F, R, O, E, number>>,
  view?: View<F, R, O, E>,
  middle: fc.Arbitrary<T> = fc.string() as fc.Arbitrary<unknown> as fc.Arbitrary<T>
): Promise<void> {
  return fc.assert(
    fc.property(arbitrary, fc.func(middle), fc.func(fc.integer()), (sample, f, g) =>
      checkLaws(instances, sample, view, f, g)
    )
  )
}
