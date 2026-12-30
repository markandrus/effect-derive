/**
 * The Applicative type class: a type that can be mapped, whose values can be created from a plain value (`of`) and
 * combined in pairs (`product`). `traverse` takes an Applicative to combine the effects of the function it is given.
 *
 * The runtime has instances in `instances/Promise`, `instances/Task` and `instances/Identity`. Use `make` to write an
 * instance by hand. An Applicative for one of Effect's types is written from Effect's own functions:
 *
 *     const EffectApplicative = make<Effect.EffectTypeLambda>({
 *       map: Effect.map,
 *       of: Effect.succeed,
 *       product: Effect.zip
 *     })
 */
import { dual } from '../dual.ts'
import type { Kind, TypeLambda } from '../HKT.ts'
import { traverseIterable } from '../internal/iterable.ts'
import { type Covariant, imap } from './Covariant.ts'

/**
 * A type class for types whose values can be mapped, created from a plain value, and combined.
 *
 * `map`, `of` and `product` define an instance. `imap`, `productMany` and `productAll` can be written with those
 * three, and {@link make} does that.
 *
 * Laws: `product` is associative, and `of` is its identity, up to the nesting of the pairs. `map` follows the
 * Covariant laws.
 *
 * This is the same interface as `Applicative` from `@effect/typeclass`.
 */
export interface Applicative<F extends TypeLambda> extends Covariant<F> {
  /** Wraps a plain value, without any effect. */
  readonly of: <A>(a: A) => Kind<F, unknown, never, never, A>
  /**
   * Combines two values into one that holds the pair of their results. This is where an instance decides how two
   * effects are combined, for example one after the other or both at once.
   */
  readonly product: <R1, O1, E1, A, R2, O2, E2, B>(
    self: Kind<F, R1, O1, E1, A>,
    that: Kind<F, R2, O2, E2, B>
  ) => Kind<F, R1 & R2, O1 | O2, E1 | E2, [A, B]>
  /** Combines `self` with every value of `collection`, in order, into one value that holds all the results. */
  readonly productMany: <R, O, E, A>(
    self: Kind<F, R, O, E, A>,
    collection: Iterable<Kind<F, R, O, E, A>>
  ) => Kind<F, R, O, E, [A, ...Array<A>]>
  /** Combines every value of `collection`, in order, into one value that holds all the results. */
  readonly productAll: <R, O, E, A>(collection: Iterable<Kind<F, R, O, E, A>>) => Kind<F, R, O, E, Array<A>>
}

/**
 * The methods that {@link make} takes. `map`, `of` and `product` are required. `map` takes the structure first. A
 * `map` that can also be called with the function first, such as `Effect.map`, is accepted too.
 */
export interface Methods<F extends TypeLambda> extends Pick<Applicative<F>, 'of' | 'product'> {
  readonly map: <R, O, E, A, B>(self: Kind<F, R, O, E, A>, f: (a: A) => B) => Kind<F, R, O, E, B>
  /** Optional. Without it, `imap(self, to, from)` is `map(self, to)`. */
  readonly imap?: Applicative<F>['imap']
  /** Optional. Without it, `productMany` is written with `map`, `of` and `product`. */
  readonly productMany?: Applicative<F>['productMany']
  /** Optional. Without it, `productAll` is written with `map`, `of` and `product`. */
  readonly productAll?: Applicative<F>['productAll']
}

/**
 * Builds an {@link Applicative} from `map`, `of` and `product`. Use this to write an instance by hand:
 *
 *     const OptionApplicative = make<Option.OptionTypeLambda>({
 *       map: Option.map,
 *       of: Option.some,
 *       product: Option.product
 *     })
 *
 * The `map` of the instance can be called with the structure first or with the function first. `make` writes `imap`,
 * `productMany` and `productAll` with the three methods it is given. Pass any of them to use your own, for example a
 * `productAll` that runs a whole collection at once.
 */
export const make = <F extends TypeLambda>(methods: Methods<F>): Applicative<F> => {
  const { map, of, product } = methods
  const F: Pick<Applicative<F>, 'map' | 'of' | 'product'> = { map: dual(2, map), of, product }
  const productAll =
    methods.productAll ??
    (<R, O, E, A>(collection: Iterable<Kind<F, R, O, E, A>>) =>
      traverseIterable(F)(collection, (fa: Kind<F, R, O, E, A>) => fa))
  return {
    ...F,
    imap: methods.imap ?? imap<F>(map),
    productMany:
      methods.productMany ??
      (<R, O, E, A>(self: Kind<F, R, O, E, A>, collection: Iterable<Kind<F, R, O, E, A>>) =>
        // `product` returns `Kind<F, R & R, O | O, E | E, _>`. `Kind` of a generic `F` is invariant in each parameter,
        // so the compiler does not simplify that type to `Kind<F, R, O, E, _>`, and the cast does.
        map(product(self, productAll(collection)), ([a, as]): [A, ...Array<A>] => [a, ...as]) as Kind<
          F,
          R,
          O,
          E,
          [A, ...Array<A>]
        >),
    productAll
  }
}
