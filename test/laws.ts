import * as assert from 'node:assert'

import type { Kind, TypeLambda } from 'effect/HKT'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'

import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionApplicative } from '@markandrus/effect-derive-runtime/instances/Option'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import { type Corecursive, ana } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { Foldable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import { type Recursive, cata, hylo } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import type { Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'

/** The constant applicative over the list monoid: it only collects. */
interface CollectTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Out1']>
}

const CollectApplicative: Applicative<CollectTypeLambda> = {
  ...makeCovariant<CollectTypeLambda>(self => self),
  of: () => [],
  product: (self, that) => [...self, ...that]
}

/** Lists, with every combination of two as their product. */
interface ListTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Target']>
}

const ListApplicative: Applicative<ListTypeLambda> = {
  ...makeCovariant<ListTypeLambda>((self, f) => self.map(a => f(a))),
  of: a => [a],
  product: (self, that) => self.flatMap(a => that.map((b): [typeof a, typeof b] => [a, b]))
}

/** One applicative inside another, here Option in Option: what the composition law is about. */
interface OptionOptionTypeLambda extends TypeLambda {
  readonly type: Option.Option<Option.Option<this['Target']>>
}

const { map: mapOption, product: productOption } = OptionApplicative

const OptionOptionApplicative: Applicative<OptionOptionTypeLambda> = {
  ...makeCovariant<OptionOptionTypeLambda>((self, f) => mapOption(self, inner => mapOption(inner, f))),
  of: a => Option.some(Option.some(a)),
  product: (self, that) => mapOption(productOption(self, that), ([a, b]) => productOption(a, b))
}

/** An applicative transformation: it keeps `of` and `product`. */
const toList = <A>(option: Option.Option<A>): ReadonlyArray<A> => (Option.isSome(option) ? [option.value] : [])

export interface Instances<F extends TypeLambda> {
  Covariant: Covariant<F>
  Foldable?: Foldable<F>
  Traversable?: Traversable<F>
}

/** What to compare of two structures, for those that hold functions: the functions must be called first. */
type View<F extends TypeLambda, R, O, E> = <A>(structure: Kind<F, R, O, E, A>) => unknown

/**
 * Check the functor laws on a sample, the traversable laws (identity, naturality, composition), and that the three
 * derived instances agree with each other: `map` is `traverse` in the identity applicative, and `reduce` visits what
 * `traverse` visits, in the same order.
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

  if (Traversable != null) {
    assert.deepStrictEqual(
      view(Traversable.traverse(IdentityApplicative)(sample, f)),
      view(Covariant.map(sample, f)),
      'map is traverse in Identity'
    )

    // Effects that fail now and then, so that both outcomes are seen.
    const fo = (n: number): Option.Option<T> => (n % 5 === 0 ? Option.none() : Option.some(f(n)))
    const go = (t: T): Option.Option<number> => (g(t) % 3 === 0 ? Option.none() : Option.some(g(t)))
    const traverseOption = Traversable.traverse(OptionApplicative)
    assert.deepStrictEqual(
      toList(traverseOption(sample, fo)).map(view),
      Traversable.traverse(ListApplicative)(sample, (n: number) => toList(fo(n))).map(view),
      'naturality'
    )
    assert.deepStrictEqual(
      mapOption(
        Traversable.traverse(OptionOptionApplicative)(sample, (n: number) => mapOption(fo(n), go)),
        inner => mapOption(inner, view)
      ),
      mapOption(traverseOption(sample, fo), structure => mapOption(traverseOption(structure, go), view)),
      'composition of traversals'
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

/**
 * Folding with `embed` and unfolding with `project` both give the structure back, and a fold of an unfold is `hylo`,
 * which never builds the structure.
 */
export function checkRecursionLaws<T, F extends TypeLambda, R, O, E, S, A>(
  Recursive: Recursive<T, F, R, O, E>,
  Corecursive: Corecursive<T, F, R, O, E>,
  sample: T,
  seed: S,
  coalg: (s: S) => Kind<F, R, O, E, S>,
  alg: (fa: Kind<F, R, O, E, A>) => A
): void {
  assert.deepStrictEqual(cata(Recursive)(Corecursive.embed)(sample), sample, 'cata(embed) is the identity')
  assert.deepStrictEqual(ana(Corecursive)(Recursive.project)(sample), sample, 'ana(project) is the identity')
  assert.deepStrictEqual(
    cata(Recursive)(alg)(ana(Corecursive)(coalg)(seed)),
    hylo(Recursive.F)(alg, coalg)(seed),
    'cata after ana is hylo'
  )
}
