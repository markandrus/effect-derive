/**
 * Folds and traversals over any `Iterable`. The instances for arrays, Maps and Sets are built from these.
 *
 * The package does not export this module.
 *
 * @internal
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { Applicative } from '../typeclass/Applicative.ts'

/** One step of an iterator, with a link to the step after it once that step has been taken. */
type Step<A> = { readonly result: IteratorResult<A, unknown>; next?: Step<A> }

/**
 * A lazy right fold over an iterable. It takes one element from the iterator each time `f` calls `rest` at an
 * element for the first time, so a fold that stops early leaves the remaining elements untouched.
 *
 * An iterator can only move forward, and `f` may call `rest` more than once or keep it for later. Each step
 * therefore remembers the step after it: the iterator advances at most once per element, and calling `rest` again
 * folds the remaining elements again from the remembered steps. Results are not cached.
 *
 * The iterator's `return` method is never called, because the fold cannot know that `f` will not call `rest` later.
 *
 * @internal
 */
export const reduceRightLazyIterable = <A, B>(self: Iterable<A>, b: () => B, f: (rest: () => B, a: A) => B): B => {
  const iterator = self[Symbol.iterator]()
  const take = (): Step<A> => ({ result: iterator.next() })
  const from = (step: Step<A>): B => {
    if (step.result.done) return b()
    return f(() => {
      step.next ??= take()
      return from(step.next)
    }, step.result.value)
  }
  return from(take())
}

/**
 * A lazy right fold over an array. `f` receives a function that folds the elements after the current one, and the
 * current element. Those elements are only visited if `f` calls that function.
 *
 *     // The first negative number. Nothing after it is visited.
 *     reduceRightLazyArray(numbers, () => undefined, (rest, n) => (n < 0 ? n : rest()))
 *
 * `instances/Array` exports this function for generated code.
 *
 * @internal
 */
export const reduceRightLazyArray = <A, B>(self: ReadonlyArray<A>, b: () => B, f: (b: () => B, a: A) => B): B => {
  // This reads by index instead of using `reduceRightLazyIterable`, which measured about three times slower on
  // arrays.
  // The cast is safe because `i` is in range. With `noUncheckedIndexedAccess`, the type of `self[i]` includes
  // `undefined`.
  const from = (i: number): B => (i < self.length ? f(() => from(i + 1), self[i] as A) : b())
  return from(0)
}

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
