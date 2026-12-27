// What an explicit-stack backend would emit for example/List.ts. Written by hand, following one mechanical recipe:
//
//   - one frame variant for every place where the recursive code calls back into the type and still has work to do
//     afterwards; the frame holds the variables that are live there;
//   - a "call" loop that enters a value, and either finishes it (sets `ret`) or pushes a frame and enters a child;
//   - a "resume" loop that pops a frame and continues that node with `ret`, the child's result.
//
// A recursive call with nothing left to do after it (a tail call) needs no frame, which is why `reduce` has none.

import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { List } from '../../example/List.ts'

type Cons<A> = Extract<List<A>, { type: 'Cons' }>

type MapListFrame<A, B> = { at: 'Cons.tail'; self: Cons<A>; head: B }

export function mapList<A, B>(root: List<A>, f: (a: A) => B): List<B> {
  const stack: Array<MapListFrame<A, B>> = []
  let self = root
  let ret: List<B>
  call: for (;;) {
    switch (self.type) {
      case 'Nil':
        ret = self
        break call
      case 'Cons':
        stack.push({ at: 'Cons.tail', self, head: f(self.head) })
        self = self.tail
        continue
    }
  }
  for (;;) {
    const frame = stack.pop()
    if (frame === undefined) return ret
    ret = { ...frame.self, head: frame.head, tail: ret }
  }
}

export function reduceList<A, B>(root: List<A>, b: B, f: (b: B, a: A) => B): B {
  let self = root
  for (;;) {
    switch (self.type) {
      case 'Nil':
        return b
      case 'Cons':
        b = f(b, self.head)
        self = self.tail
        continue
    }
  }
}

type TraverseListFrame<F extends TypeLambda, A, B, R, O, E> = {
  at: 'Cons.tail'
  self: Cons<A>
  head: Kind<F, R, O, E, B>
}

export function traverseList<F extends TypeLambda>(F: Applicative<F>) {
  return function go<A, B, R, O, E>(root: List<A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, List<B>> {
    const stack: Array<TraverseListFrame<F, A, B, R, O, E>> = []
    let self = root
    let ret: Kind<F, R, O, E, List<B>>
    call: for (;;) {
      switch (self.type) {
        case 'Nil':
          ret = F.of<List<B>, R, O, E>(self)
          break call
        case 'Cons':
          stack.push({ at: 'Cons.tail', self, head: f(self.head) })
          self = self.tail
          continue
      }
    }
    for (;;) {
      const frame = stack.pop()
      if (frame === undefined) return ret
      const { self } = frame
      ret = F.map(F.product(frame.head, ret), ([v1, v2]): List<B> => ({ ...self, head: v1, tail: v2 }))
    }
  }
}
