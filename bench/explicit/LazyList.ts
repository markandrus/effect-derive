// example/Stream.ts: recursion through a function field, `tail: () => LazyList<A>` (and the same for Stream).
//
// `map` does not recurse when it is called: it returns a node whose `tail` is a new function, and that function
// maps one more node when somebody calls it. There is nothing to put on a stack, and the explicit-stack output is
// the recursive backend's output unchanged. The closure is the value being built, not a continuation. (A list
// mapped k times is k wrappers deep when a tail is called, in every backend.)
//
// `reduce` and `traverse` call every tail, so they are loops like List's, with `self.tail()` for `self.tail`.

import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { LazyList, Stream } from '../../example/Stream.ts'

type Cons<A> = Extract<LazyList<A>, { type: 'Cons' }>

export function mapStream<A, B>(self: Stream<A>, f: (a: A) => B): Stream<B> {
  return { ...self, head: f(self.head), tail: () => mapStream(self.tail(), f) }
}

export function mapLazyList<A, B>(self: LazyList<A>, f: (a: A) => B): LazyList<B> {
  switch (self.type) {
    case 'Nil':
      return self
    case 'Cons':
      return { ...self, head: f(self.head), tail: () => mapLazyList(self.tail(), f) }
  }
}

export function reduceLazyList<A, B>(root: LazyList<A>, b: B, f: (b: B, a: A) => B): B {
  let self = root
  for (;;) {
    switch (self.type) {
      case 'Nil':
        return b
      case 'Cons':
        b = f(b, self.head)
        self = self.tail()
        continue
    }
  }
}

type TraverseLazyListFrame<F extends TypeLambda, A, B, R, O, E> = {
  at: 'Cons.tail'
  self: Cons<A>
  head: Kind<F, R, O, E, B>
}

export function traverseLazyList<F extends TypeLambda>(F: Applicative<F>) {
  return function go<A, B, R, O, E>(
    root: LazyList<A>,
    f: (a: A) => Kind<F, R, O, E, B>
  ): Kind<F, R, O, E, LazyList<B>> {
    const stack: Array<TraverseLazyListFrame<F, A, B, R, O, E>> = []
    let self = root
    let ret: Kind<F, R, O, E, LazyList<B>>
    call: for (;;) {
      switch (self.type) {
        case 'Nil':
          ret = F.of<LazyList<B>, R, O, E>(self)
          break call
        case 'Cons':
          stack.push({ at: 'Cons.tail', self, head: f(self.head) })
          self = self.tail()
          continue
      }
    }
    for (;;) {
      const frame = stack.pop()
      if (frame === undefined) return ret
      const { self } = frame
      ret = F.map(
        F.product(
          frame.head,
          F.map(
            ret,
            (v3): (() => LazyList<B>) =>
              () =>
                v3
          )
        ),
        ([v1, v4]): LazyList<B> => ({ ...self, head: v1, tail: v4 })
      )
    }
  }
}
