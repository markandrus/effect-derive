/**
 * The Applicative type class: a type that can be mapped, whose values can be created from a plain value (`of`) and
 * combined in pairs (`product`). `traverse` takes an Applicative to combine the effects of the function it is given.
 *
 * The runtime has instances in `instances/Promise`, `instances/Task` and `instances/Identity`. An Applicative for one of
 * Effect's types is written from Effect's own functions: `{ map: Effect.map, of: Effect.succeed, product: Effect.zip }`.
 */
import type { Kind, TypeClass, TypeLambda } from '../HKT.ts'
import { traverseIterable } from '../internal/iterable.ts'
import { type Covariant, imap } from './Covariant.ts'
import type { Invariant } from './Invariant.ts'

/**
 * The three methods that a traversal needs: `map`, `of` and `product`.
 *
 * `Applicative` from `@effect/typeclass` has these three with the same types, and three more. An instance of Effect's
 * interface can therefore be used wherever this interface is expected. {@link complete} goes the other way.
 */
export interface Applicative<F extends TypeLambda> extends TypeClass<F> {
  /** Applies `f` to the value inside `self`. It has the type of `map` in {@link Covariant}. */
  readonly map: Covariant<F>['map']
  /** Wraps a plain value, without any effect. */
  readonly of: <A, R = unknown, O = never, E = never>(a: A) => Kind<F, R, O, E, A>
  /**
   * Combines two values into one that holds the pair of their results. This is where an instance decides how two
   * effects are combined, for example one after the other or both at once.
   */
  readonly product: <R1, O1, E1, A, R2, O2, E2, B>(
    self: Kind<F, R1, O1, E1, A>,
    that: Kind<F, R2, O2, E2, B>
  ) => Kind<F, R1 & R2, O1 | O2, E1 | E2, [A, B]>
}

/**
 * An {@link Applicative} with the other methods that `Applicative` from `@effect/typeclass` has: `imap`,
 * `productMany` and `productAll`. It has the same members as Effect's interface, so a function of
 * `@effect/typeclass` accepts it.
 *
 * @internal
 */
export interface CompleteApplicative<F extends TypeLambda> extends Applicative<F>, Invariant<F> {
  /** Combines `self` with every value of `collection`, in order, into one value that holds all the results. */
  readonly productMany: <R, O, E, A>(
    self: Kind<F, R, O, E, A>,
    collection: Iterable<Kind<F, R, O, E, A>>
  ) => Kind<F, R, O, E, [A, ...Array<A>]>
  /** Combines every value of `collection`, in order, into one value that holds all the results. */
  readonly productAll: <R, O, E, A>(collection: Iterable<Kind<F, R, O, E, A>>) => Kind<F, R, O, E, Array<A>>
}

/**
 * Returns `F` with the methods that `Applicative` from `@effect/typeclass` has and {@link Applicative} does not:
 * `imap`, `productMany` and `productAll`. A method that `F` already has is kept. A missing method is written with
 * `map`, `of` and `product`.
 *
 * A generated `traverse` calls it before it passes its applicative to the `traverse` of an instance from an
 * `@instance` directive. That instance may be one from `@effect/typeclass`, whose traversals call these methods:
 *
 *     const traverseChunkF = Traversable.traverse<F>(completeApplicative(F))
 *
 * @internal
 */
export const complete = <F extends TypeLambda>(
  F: Applicative<F> & Partial<CompleteApplicative<F>>
): CompleteApplicative<F> => {
  const productAll =
    F.productAll ??
    (<R, O, E, A>(collection: Iterable<Kind<F, R, O, E, A>>) =>
      traverseIterable(F)(collection, (fa: Kind<F, R, O, E, A>) => fa))
  return {
    ...F,
    imap: F.imap ?? imap<F>(F.map),
    productMany:
      F.productMany ??
      (<R, O, E, A>(self: Kind<F, R, O, E, A>, collection: Iterable<Kind<F, R, O, E, A>>) =>
        // `product` returns `Kind<F, R & R, O | O, E | E, _>`. `Kind` of a generic `F` is invariant in each parameter,
        // so the compiler does not simplify that type to `Kind<F, R, O, E, _>`, and the cast does.
        F.map(F.product(self, productAll(collection)), ([a, as]): [A, ...Array<A>] => [a, ...as]) as Kind<
          F,
          R,
          O,
          E,
          [A, ...Array<A>]
        >),
    productAll
  }
}
