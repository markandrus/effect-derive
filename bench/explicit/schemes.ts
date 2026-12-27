// The recursion schemes on an explicit stack, for any base functor: nothing generated for the purpose and no
// continuation-passing code, only the base functor's ordinary Covariant, Foldable and Traversable.
//
// One layer of a base functor is a shape with some children in it. `reduce` lists the children in order, and `map`
// with a function that hands out results one by one, in the same order, puts results where the children were. So a
// frame is a layer, its children, and the results so far; every frame of a run has the same type, and the loop is
// written once, here, fully typed.
//
// What this asks of the base functor, beyond the laws:
//   - `map` calls its function once for each child, in the order in which `reduce` visits them, and before it
//     returns. The derived instances do, except for a child behind a function field (`tail: () => X`), which `map`
//     visits only when the mapped function is called. Such a base functor needs the plain recursive scheme, and a
//     generator knows which ones they are.
//   - `traverse` (for `cataM`) calls its function in that same order.

import type { Kind, TypeLambda } from 'effect/HKT'

import type { Corecursive } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import type { Foldable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'
import type { Monad } from '@markandrus/effect-derive-runtime/typeclass/Monad'
import type { Recursive } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import type { Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'

function push<X>(xs: Array<X>, x: X): Array<X> {
  xs.push(x)
  return xs
}

/** Hands out the elements of `from` one at a time, in order. */
function dealer<X>(from: ReadonlyArray<X>): () => X {
  let i = 0
  return () => from[i++]
}

export const cata =
  <T, F extends TypeLambda, R, O, E>(T: Recursive<T, F, R, O, E>, F: Foldable<F>) =>
  <A>(alg: (fa: Kind<F, R, O, E, A>) => A): ((t: T) => A) => {
    type Frame = { layer: Kind<F, R, O, E, T>; children: Array<T>; results: Array<A> }
    return root => {
      const stack: Array<Frame> = []
      let t = root
      let ret: A
      for (;;) {
        for (;;) {
          const layer = T.project(t)
          const children = F.reduce(layer, new Array<T>(), push)
          if (children.length === 0) {
            ret = alg(T.F.map(layer, dealer(new Array<A>())))
            break
          }
          stack.push({ layer, children, results: [] })
          t = children[0]
        }
        for (;;) {
          const frame = stack.pop()
          if (frame === undefined) return ret
          frame.results.push(ret)
          if (frame.results.length < frame.children.length) {
            stack.push(frame)
            t = frame.children[frame.results.length]
            break
          }
          ret = alg(T.F.map(frame.layer, dealer(frame.results)))
        }
      }
    }
  }

export const ana =
  <T, F extends TypeLambda, R, O, E>(T: Corecursive<T, F, R, O, E>, F: Foldable<F>) =>
  <A>(coalg: (a: A) => Kind<F, R, O, E, A>): ((a: A) => T) => {
    type Frame = { layer: Kind<F, R, O, E, A>; seeds: Array<A>; results: Array<T> }
    return root => {
      const stack: Array<Frame> = []
      let a = root
      let ret: T
      for (;;) {
        for (;;) {
          const layer = coalg(a)
          const seeds = F.reduce(layer, new Array<A>(), push)
          if (seeds.length === 0) {
            ret = T.embed(T.F.map(layer, dealer(new Array<T>())))
            break
          }
          stack.push({ layer, seeds, results: [] })
          a = seeds[0]
        }
        for (;;) {
          const frame = stack.pop()
          if (frame === undefined) return ret
          frame.results.push(ret)
          if (frame.results.length < frame.seeds.length) {
            stack.push(frame)
            a = frame.seeds[frame.results.length]
            break
          }
          ret = T.embed(T.F.map(frame.layer, dealer(frame.results)))
        }
      }
    }
  }

/**
 * The value in `M` is put together without recursion. Running it is up to `M`, as with every other way of writing
 * `cataM`. The Traversable that is passed in is the one that is used.
 */
export const cataM =
  <T, F extends TypeLambda, R, O, E, M extends TypeLambda>(
    T: Recursive<T, F, R, O, E>,
    F: Traversable<F> & Foldable<F>,
    M: Monad<M>
  ) =>
  <A, MR, MO, ME>(alg: (fa: Kind<F, R, O, E, A>) => Kind<M, MR, MO, ME, A>): ((t: T) => Kind<M, MR, MO, ME, A>) => {
    type MA = Kind<M, MR, MO, ME, A>
    type Frame = { layer: Kind<F, R, O, E, T>; children: Array<T>; results: Array<MA> }
    const traverse = F.traverse(M)
    return root => {
      const stack: Array<Frame> = []
      let t = root
      let ret: MA
      for (;;) {
        for (;;) {
          const layer = T.project(t)
          const children = F.reduce(layer, new Array<T>(), push)
          if (children.length === 0) {
            ret = M.flatMap(traverse(layer, dealer(new Array<MA>())), alg)
            break
          }
          stack.push({ layer, children, results: [] })
          t = children[0]
        }
        for (;;) {
          const frame = stack.pop()
          if (frame === undefined) return ret
          frame.results.push(ret)
          if (frame.results.length < frame.children.length) {
            stack.push(frame)
            t = frame.children[frame.results.length]
            break
          }
          ret = M.flatMap(traverse(frame.layer, dealer(frame.results)), alg)
        }
      }
    }
  }
