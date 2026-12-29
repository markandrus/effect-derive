import * as assert from 'node:assert'
import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'
import { OptionApplicative } from '@markandrus/effect-derive-runtime/instances/Option'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { Bicovariant } from '@markandrus/effect-derive-runtime/typeclass/Bicovariant'
import type { Contravariant } from '@markandrus/effect-derive-runtime/typeclass/Contravariant'
import { ana, type Corecursive } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { ana as anaFamily, type CorecursiveFamily } from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { Carriers, Layer } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import { type Foldable, toIterable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import type { Invariant } from '@markandrus/effect-derive-runtime/typeclass/Invariant'
import type { Profunctor } from '@markandrus/effect-derive-runtime/typeclass/Profunctor'
import { cata, hoist, hylo, type Recursive } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import {
  cata as cataFamily,
  hylo as hyloFamily,
  type RecursiveFamily
} from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import type { Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'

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
 * Check the functor laws on a sample, the traversable laws (identity, naturality, composition), and that the
 * derived instances agree with each other: `map` is `traverse` in the identity applicative, `reduce` visits what
 * `traverse` visits, in the same order, and `reduceRightLazy` what `reduce` does.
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

  if (Foldable != null) {
    const visited = Foldable.reduce(sample, [] as Array<number>, (as, a) => [...as, a])
    // Through `toIterable`, which calls `rest` from a loop: an `f` that calls it itself recurses once for each element.
    assert.deepStrictEqual([...toIterable(Foldable)(sample)], visited, 'reduceRightLazy visits what reduce visits')
    const first = Foldable.reduceRightLazy(
      (): Array<number> => [],
      (_rest, a: number) => [a]
    )(sample)
    assert.deepStrictEqual(first, visited.slice(0, 1), 'data-last reduceRightLazy')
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

/**
 * What ties the `bimap` of a base functor `F` to the `map` of its type `T` and to the schemes, for a type with one
 * type parameter. On every layer of `sample`: the laws of Bicovariant; `bimap` is the base functor's `map` after
 * `bimap` over the type's parameter alone, and with the identity there it is that `map`. On the whole: a fold after a `map` is one fold
 * whose algebra maps the layer first; `hoist` with the identity is the identity; and `hoist` with `bimap` is `map`.
 */
export function checkBaseFunctorLaws<T extends TypeLambda, F extends TypeLambda, B, C>(
  type: {
    Covariant: Covariant<T>
    Recursive: <A>() => Recursive<Kind<T, never, never, never, A>, F, never, never, A>
    Corecursive: <A>() => Corecursive<Kind<T, never, never, never, A>, F, never, never, A>
  },
  base: { Covariant: Covariant<F>; Bicovariant: Bicovariant<F> },
  sample: Kind<T, never, never, never, number>,
  f: (n: number) => B,
  alg: (layer: Kind<F, never, never, B, C>) => C,
  g: (c: C) => string = c => JSON.stringify(c)
): void {
  const { bimap } = base.Bicovariant
  const first = <A>(layer: Kind<F, never, never, number, A>): Kind<F, never, never, B, A> =>
    bimap<never, never, number, A, B, A>(layer, f, a => a)
  const mapped = type.Covariant.map(sample, f)
  const fold = cata(type.Recursive<B>())(alg)

  const fused = cata(type.Recursive<number>())<C>(layer => {
    assert.deepStrictEqual(bimap(layer, f, g), base.Covariant.map(first(layer), g), 'bimap is map after first')
    assert.deepStrictEqual(
      bimap(layer, (n: number) => n, g),
      base.Covariant.map(layer, g),
      'bimap with the identity is map'
    )
    return alg(first(layer))
  })
  assert.deepStrictEqual(fused(sample), fold(mapped), 'a fold after a map is one fold')

  // Identity and composition, on layers whose children are numbers.
  cata(type.Recursive<number>())<number>(layer => {
    checkBicovariantLaws(base.Bicovariant, layer)
    return 1
  })(sample)

  const same = hoist(type.Recursive<number>(), type.Corecursive<number>())(layer => layer)
  assert.deepStrictEqual(same(sample), sample, 'hoist with the identity is the identity')
  const hoisted = hoist(type.Recursive<number>(), type.Corecursive<B>())(first)
  assert.deepStrictEqual(hoisted(sample), mapped, 'hoist with bimap is map')
}

/**
 * The same three for a family, at each of its sorts: `samples` has structures of every sort, and `seeds` has seeds
 * for every sort's unfold.
 */
export function checkFamilyLaws<
  T extends Carriers<keyof T>,
  F extends TypeLambda,
  R,
  O,
  E,
  S extends Carriers<keyof T>,
  A extends Carriers<keyof T>
>(
  Recursive: RecursiveFamily<T, F, R, O, E>,
  Corecursive: CorecursiveFamily<T, F, R, O, E>,
  samples: { readonly [K in keyof T]: ReadonlyArray<T[K]> },
  seeds: { readonly [K in keyof T]: ReadonlyArray<S[K]> },
  coalgs: { readonly [K in keyof T]: (s: S[K]) => Layer<F, R, O, E, keyof T, S, K> },
  algs: { readonly [K in keyof T]: (layer: Layer<F, R, O, E, keyof T, A, K>) => A[K] }
): void {
  const rebuild = cataFamily(Recursive)<T>(Corecursive.embed)
  const copy = anaFamily(Corecursive)<T>(Recursive.project)
  const fold = cataFamily(Recursive)<A>(algs)
  const unfold = anaFamily(Corecursive)<S>(coalgs)
  const refold = hyloFamily<F, keyof T, R, O, E>(Recursive.F)<S, A>(algs, coalgs)
  // Object.keys gives strings; these are the sorts.
  for (const sort of Object.keys(samples) as Array<keyof T & string>) {
    for (const sample of samples[sort]) {
      assert.deepStrictEqual(rebuild[sort](sample), sample, `${sort}: cata(embed) is the identity`)
      assert.deepStrictEqual(copy[sort](sample), sample, `${sort}: ana(project) is the identity`)
    }
    for (const seed of seeds[sort]) {
      assert.deepStrictEqual(fold[sort](unfold[sort](seed)), refold[sort](seed), `${sort}: cata after ana is hylo`)
    }
  }
}

/**
 * What to compare of two structures that consume their parameter: what they do with a value of it. A structure that
 * only produces it is given the value too, and need not look at it.
 */
type Probe<F extends TypeLambda, In, O, E> = <A>(structure: Kind<F, In, O, E, A>, a: A) => unknown

/** Identity, and composition, which for `contramap` is in the opposite order to that of `map`. */
export function checkContravariantLaws<F extends TypeLambda, R, O, E>(
  { contramap }: Contravariant<F>,
  sample: Kind<F, R, O, E, number>,
  probe: Probe<F, R, O, E>,
  n: number,
  f: (s: string) => number = s => s.length,
  g: (n: number) => string = n => '#'.repeat(Math.abs(n) % 7)
): void {
  assert.deepStrictEqual(
    probe(
      contramap(sample, a => a),
      n
    ),
    probe(sample, n),
    'identity'
  )
  assert.deepStrictEqual(
    probe(contramap(contramap(sample, f), g), n),
    probe(
      contramap(sample, (m: number) => f(g(m))),
      n
    ),
    'composition'
  )
  assert.deepStrictEqual(probe(contramap(f)(sample), 'abc'), probe(contramap(sample, f), 'abc'), 'data-last contramap')
}

/** Identity and composition. `to` and `from` need not undo each other for these to hold. */
export function checkInvariantLaws<F extends TypeLambda, R, O, E>(
  { imap }: Invariant<F>,
  sample: Kind<F, R, O, E, number>,
  probe: Probe<F, R, O, E>,
  n: number,
  [to, from]: [(n: number) => string, (s: string) => number] = [n => `<${n}>`, s => s.length],
  [to2, from2]: [(s: string) => number, (n: number) => string] = [s => s.length * 2, n => '#'.repeat(Math.abs(n) % 7)]
): void {
  assert.deepStrictEqual(
    probe(
      imap(
        sample,
        a => a,
        a => a
      ),
      n
    ),
    probe(sample, n),
    'identity'
  )
  assert.deepStrictEqual(
    probe(imap(imap(sample, to, from), to2, from2), n),
    probe(
      imap(
        sample,
        a => to2(to(a)),
        (m: number) => from(from2(m))
      ),
      n
    ),
    'composition'
  )
  assert.deepStrictEqual(probe(imap(to, from)(sample), 'abc'), probe(imap(sample, to, from), 'abc'), 'data-last imap')
}

export function checkBicovariantLaws<F extends TypeLambda, R, O>(
  { bimap }: Bicovariant<F>,
  sample: Kind<F, R, O, number, number>,
  [f, g]: [(n: number) => string, (n: number) => boolean] = [n => `<${n}>`, n => n % 2 === 0],
  [f2, g2]: [(s: string) => number, (b: boolean) => string] = [s => s.length, b => (b ? 'even' : 'odd')]
): void {
  assert.deepStrictEqual(
    bimap(
      sample,
      a => a,
      b => b
    ),
    sample,
    'identity'
  )
  assert.deepStrictEqual(
    bimap(bimap(sample, f, g), f2, g2),
    bimap(
      sample,
      a => f2(f(a)),
      b => g2(g(b))
    ),
    'composition'
  )
  assert.deepStrictEqual(bimap(f, g)(sample), bimap(sample, f, g), 'data-last bimap')
}

/** Identity and composition: `f` composes as in `contramap`, `g` as in `map`. `probe` is given an input. */
export function checkProfunctorLaws<F extends TypeLambda, O, E>(
  { dimap }: Profunctor<F>,
  sample: Kind<F, number, O, E, number>,
  probe: <A, B>(structure: Kind<F, A, O, E, B>, a: A) => unknown,
  n: number,
  [f, g]: [(s: string) => number, (n: number) => string] = [s => s.length, n => `<${n}>`],
  [f2, g2]: [(n: number) => string, (s: string) => number] = [n => '#'.repeat(Math.abs(n) % 7), s => s.length * 2]
): void {
  assert.deepStrictEqual(
    probe(
      dimap(
        sample,
        (a: number) => a,
        b => b
      ),
      n
    ),
    probe(sample, n),
    'identity'
  )
  assert.deepStrictEqual(
    probe(dimap(dimap(sample, f, g), f2, g2), n),
    probe(
      dimap(
        sample,
        (m: number) => f(f2(m)),
        b => g2(g(b))
      ),
      n
    ),
    'composition'
  )
  assert.deepStrictEqual(probe(dimap(f, g)(sample), 'abc'), probe(dimap(sample, f, g), 'abc'), 'data-last dimap')
}

interface ArbitraryTypeLambda extends TypeLambda {
  readonly type: fc.Arbitrary<this['Target']>
}

const ArbitraryApplicative: Applicative<ArbitraryTypeLambda> = {
  ...makeCovariant<ArbitraryTypeLambda>((self, f) => self.map(f)),
  of: a => fc.constant(a),
  product: (self, that) => fc.tuple(self, that)
}

/**
 * A generator of a recursive type from a seed: the coalgebra generates one layer whose children are seeds, and each
 * of those is unfolded in turn. This is a monadic `ana`, with `chain` of fast-check's `Arbitrary` as its bind.
 */
export const anaArbitrary =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>, F: Traversable<F>) =>
  <A>(coalg: (a: A) => fc.Arbitrary<Kind<F, R, O, E, A>>): ((a: A) => fc.Arbitrary<T>) => {
    const traverse = F.traverse(ArbitraryApplicative)
    return function go(a: A): fc.Arbitrary<T> {
      return coalg(a).chain(layer => traverse(layer, go).map(T.embed))
    }
  }
