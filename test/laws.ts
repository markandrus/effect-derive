import * as assert from 'node:assert'
import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import { IdentityApplicative } from '@markandrus/effect-derive-runtime/instances/Identity'
import { type Applicative, make as makeApplicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { Bicovariant } from '@markandrus/effect-derive-runtime/typeclass/Bicovariant'
import type { Bifoldable } from '@markandrus/effect-derive-runtime/typeclass/Bifoldable'
import type { Bitraversable } from '@markandrus/effect-derive-runtime/typeclass/Bitraversable'
import type { Contravariant } from '@markandrus/effect-derive-runtime/typeclass/Contravariant'
import { ana, type Corecursive } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { ana as anaFamily, type CorecursiveFamily } from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import type { Covariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { Carriers, Layer } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import type { Foldable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import type { Invariant } from '@markandrus/effect-derive-runtime/typeclass/Invariant'
import type { Profunctor } from '@markandrus/effect-derive-runtime/typeclass/Profunctor'
import { cata, hoist, hylo, type Recursive } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import {
  cata as cataFamily,
  hylo as hyloFamily,
  type RecursiveFamily
} from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import type { Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as fc from 'fast-check'

/**
 * The Applicative of Effect's `Option`, written with Effect's own functions. The `product` of two Options is a `Some`
 * only when both are. A traversal with this applicative therefore returns `None` when any call of its function does.
 */
export const OptionApplicative: Applicative<Option.OptionTypeLambda> = makeApplicative<Option.OptionTypeLambda>({
  map: Option.map,
  of: Option.some,
  product: Option.product
})

/**
 * The Applicative of Effect's `Effect`, written with Effect's own functions. `Effect.zip` runs two effects one after
 * the other, so a traversal with this applicative runs its effects in order and stops at the first failure.
 */
export const EffectApplicative: Applicative<Effect.EffectTypeLambda> = makeApplicative<Effect.EffectTypeLambda>({
  map: Effect.map,
  of: Effect.succeed,
  product: Effect.zip
})

/**
 * An applicative that only collects values in an array and computes no result. A traversal with it returns the
 * elements that the traversal visits, in order. In Haskell terms, it is the constant applicative over the list
 * monoid.
 */
interface CollectTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Out1']>
}

const CollectApplicative: Applicative<CollectTypeLambda> = makeApplicative<CollectTypeLambda>({
  map: self => self,
  of: () => [],
  product: (self, that) => [...self, ...that]
})

/**
 * The list applicative. The `product` of two lists has every pair of an element of the first list and an element of
 * the second.
 */
interface ListTypeLambda extends TypeLambda {
  readonly type: ReadonlyArray<this['Target']>
}

const ListApplicative: Applicative<ListTypeLambda> = makeApplicative<ListTypeLambda>({
  map: (self, f) => self.map(a => f(a)),
  of: a => [a],
  product: (self, that) => self.flatMap(a => that.map((b): [typeof a, typeof b] => [a, b]))
})

/**
 * The composition of two applicatives, here an Option inside an Option. The composition law of Traversable is
 * stated with a composed applicative.
 */
interface OptionOptionTypeLambda extends TypeLambda {
  readonly type: Option.Option<Option.Option<this['Target']>>
}

const { map: mapOption, product: productOption } = OptionApplicative

const OptionOptionApplicative: Applicative<OptionOptionTypeLambda> = makeApplicative<OptionOptionTypeLambda>({
  map: (self, f) => mapOption(self, inner => mapOption(inner, f)),
  of: a => Option.some(Option.some(a)),
  product: (self, that) => mapOption(productOption(self, that), ([a, b]) => productOption(a, b))
})

/**
 * Converts an Option to a list. This is an applicative transformation: it preserves `of` and `product`. The
 * naturality law of Traversable is stated with one.
 */
const toList = <A>(option: Option.Option<A>): ReadonlyArray<A> => (Option.isSome(option) ? [option.value] : [])

export interface Instances<F extends TypeLambda> {
  Covariant: Covariant<F>
  Foldable?: Foldable<F>
  Traversable?: Traversable<F>
}

/**
 * Turns a structure into a value that `deepStrictEqual` can compare. A structure that holds functions needs a view
 * that calls them, because two functions can only be compared by their results. The default view returns the
 * structure itself.
 */
type View<F extends TypeLambda, R, O, E> = <A>(structure: Kind<F, R, O, E, A>) => unknown

/**
 * Checks the laws of the instances on one sample:
 *
 * - the Covariant laws (identity and composition);
 * - the Traversable laws (identity, naturality and composition);
 * - that the instances agree with each other. `map` returns the same as `traverse` with the identity applicative.
 *   `reduce` visits the same elements as `traverse`, in the same order.
 */
export function checkLaws<F extends TypeLambda, R, O, E, T = string>(
  { Covariant, Foldable, Traversable }: Instances<F>,
  sample: Kind<F, R, O, E, number>,
  view: View<F, R, O, E> = structure => structure,
  // The default `f` returns a string, so it only fits the default `T`. Pass both `f` and `g` when `T` is another
  // type.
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

    // `fo` and `go` return `None` for some inputs, so that the laws are checked on traversals that fail as well as
    // on traversals that succeed.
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
 * Runs {@link checkLaws} as a fast-check property, on generated structures and with generated functions `f` and
 * `g`. The functions that fast-check generates are pure and total: a function returns the same result every time it
 * is called with the same argument.
 *
 * `f` returns strings by default. Pass `middle` to generate another result type for `f`.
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
 * Checks three laws of Recursive and Corecursive:
 *
 * - folding with `embed` returns the same structure;
 * - unfolding with `project` returns the same structure;
 * - `cata` after `ana` returns the same result as `hylo`, which never builds the structure.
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
 * Checks the laws that relate the `bimap` of a base functor `F` to the `map` of its type `T` and to the recursion
 * schemes. `T` is a type with one type parameter.
 *
 * On every layer of `sample`:
 *
 * - the Bicovariant laws hold;
 * - `bimap(layer, f, g)` equals the base functor's `map` with `g`, applied to `bimap(layer, f, a => a)`;
 * - `bimap(layer, n => n, g)` equals the base functor's `map` with `g`.
 *
 * On `sample` as a whole:
 *
 * - a fold after a `map` equals one fold whose algebra maps each layer first;
 * - `hoist` with the identity returns the same structure;
 * - `hoist` with `bimap` returns the same as `map`.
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

  // Checks the Bicovariant laws on every layer. The fold returns a number for each layer, so the children in a
  // layer are numbers.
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
 * Checks the three laws of {@link checkRecursionLaws} for a family, at each of its sorts. `samples` has structures
 * of each sort, and `seeds` has seeds for the unfold of each sort.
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
  // The cast is safe: the keys of `samples` are the sorts, and `Object.keys` returns them as strings.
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
 * Turns a structure that consumes its type parameter into a value that `deepStrictEqual` can compare. A probe gives
 * the structure a value `a` and returns what the structure does with it. Two structures are taken to be equal when
 * their probes return equal results.
 *
 * A structure that only produces its type parameter gets a value too, and its probe can ignore it.
 */
type Probe<F extends TypeLambda, In, O, E> = <A>(structure: Kind<F, In, O, E, A>, a: A) => unknown

/**
 * Checks the Contravariant laws: identity and composition. `contramap` composes its functions in the opposite order
 * from `map`.
 */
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

/**
 * Checks the Invariant laws: identity and composition. `to` and `from` do not have to undo each other for the laws
 * to hold.
 */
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

/** Checks the Bicovariant laws: identity and composition. */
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

/**
 * Checks that Bifoldable and Bitraversable agree with Bicovariant, as Foldable and Traversable agree with Covariant
 * in {@link checkLaws}:
 *
 * - `bimap` is `bitraverse` in the Identity applicative.
 * - A `bitraverse` in Option fails when either function fails, and is otherwise a `bimap`.
 * - `bireduce` visits the values that `bitraverse` visits, in the same order.
 */
export function checkBitraversableLaws<F extends TypeLambda, R, O>(
  instances: { Bicovariant: Bicovariant<F>; Bifoldable: Bifoldable<F>; Bitraversable: Bitraversable<F> },
  sample: Kind<F, R, O, number, number>
): void {
  const { bimap } = instances.Bicovariant
  const { bireduce } = instances.Bifoldable
  const { bitraverse } = instances.Bitraversable
  const f = (n: number): string => `<${n}>`
  const g = (n: number): boolean => n % 2 === 0
  assert.deepStrictEqual(bitraverse(IdentityApplicative)(sample, f, g), bimap(sample, f, g), 'bimap is bitraverse')

  const fo = (n: number): Option.Option<string> => (n % 5 === 0 ? Option.none() : Option.some(f(n)))
  const go = (n: number): Option.Option<boolean> => (n % 3 === 0 ? Option.none() : Option.some(g(n)))
  const visit = (seen: ReadonlyArray<string>, n: number, tag: string): ReadonlyArray<string> => [...seen, tag + n]
  const none: ReadonlyArray<string> = []
  const visited = bireduce(sample, none, (seen, n: number) => visit(seen, n, 'f'), (seen, n: number) => visit(seen, n, 'g')) // biome-ignore format: one line
  const fails = visited.some(tagged => Number(tagged.slice(1)) % (tagged[0] === 'f' ? 5 : 3) === 0)
  assert.deepStrictEqual(
    bitraverse(OptionApplicative)(sample, fo, go),
    fails ? Option.none() : Option.some(bimap(sample, f, g)),
    'bitraverse in Option'
  )
  assert.deepStrictEqual(
    bitraverse(CollectApplicative)<R, O, number, number, never, never, string, never, never>(
      sample,
      n => [`f${n}`],
      n => [`g${n}`]
    ),
    visited,
    'bireduce visits what bitraverse visits'
  )
  assert.deepStrictEqual(bitraverse(OptionApplicative)(fo, go)(sample), bitraverse(OptionApplicative)(sample, fo, go), 'data-last bitraverse') // biome-ignore format: one line
  assert.deepStrictEqual(
    bireduce(
      0,
      (sum: number, n: number) => sum + n,
      (sum, n: number) => sum - n
    )(sample),
    bireduce(
      sample,
      0,
      (sum, n: number) => sum + n,
      (sum, n: number) => sum - n
    ),
    'data-last bireduce'
  )
}

/**
 * Checks the Profunctor laws: identity and composition. `f` composes as in `contramap`, and `g` as in `map`. `probe`
 * receives a structure and an input for it.
 */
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

const ArbitraryApplicative: Applicative<ArbitraryTypeLambda> = makeApplicative<ArbitraryTypeLambda>({
  map: (self, f) => self.map(f),
  of: a => fc.constant(a),
  product: (self, that) => fc.tuple(self, that)
})

/**
 * Builds a fast-check generator for a recursive type. `coalg` takes a seed and generates one layer whose children
 * are seeds. Each of those seeds is then unfolded in the same way.
 *
 * This is a monadic `ana`. The monad is fast-check's `Arbitrary`, and its `chain` is the bind.
 */
export const anaArbitrary =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>, F: Traversable<F>) =>
  <A>(coalg: (a: A) => fc.Arbitrary<Kind<F, R, O, E, A>>): ((a: A) => fc.Arbitrary<T>) => {
    const traverse = F.traverse(ArbitraryApplicative)
    return function go(a: A): fc.Arbitrary<T> {
      return coalg(a).chain(layer => traverse(layer, go).map(T.embed))
    }
  }
