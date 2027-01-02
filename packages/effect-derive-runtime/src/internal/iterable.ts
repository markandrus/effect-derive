/**
 * The traversal of any `Iterable`. The Traversable instances for arrays and Maps are built from it, and so is
 * `productAll` of an Applicative.
 *
 * The package does not export this module.
 *
 * @internal
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Applicative } from '../typeclass/Applicative.ts'

/**
 * A linked list that grows at its end and shares everything before the end. `traverseIterable` collects its results
 * in one.
 */
type Snoc<B> = readonly [Snoc<B>, B] | null

function fromSnoc<B>(snoc: Snoc<B>): Array<B> {
  const bs: Array<B> = []
  for (let cur = snoc; cur !== null; cur = cur[0]) bs.push(cur[1])
  return bs.reverse()
}

/**
 * Calls `f` on each element of an iterable, in order, and collects the results in an array inside the applicative.
 *
 * @internal
 */
export const traverseIterable =
  <F extends TypeLambda>(F: Pick<Applicative<F>, 'map' | 'of' | 'product'>) =>
  <A, R, O, E, B>(self: Iterable<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Array<B>> => {
    // An applicative may run its continuation more than once (a list applicative does, for example), so the results
    // cannot be pushed onto one shared array. Each run extends its own immutable list instead.
    let acc: Kind<F, R, O, E, Snoc<B>> = F.of<Snoc<B>>(null)
    // `product` returns the pair `[list so far, b]`, which already is a `Snoc<B>`. Its type also has `R & R`,
    // `O | O` and `E | E`. `Kind` of a generic `F` is invariant in each parameter, so the compiler does not simplify
    // those to `R`, `O` and `E` by itself, and the cast does.
    for (const a of self) acc = F.product(acc, f(a)) as Kind<F, R, O, E, Snoc<B>>
    return F.map(acc, fromSnoc)
  }
