// example/Wrapped.ts: Chain recurs through Slot (a generic type of the same file), Record and Option.
//
// With data frames there is no way to call Slot's, Record's or Option's own `map` and have it suspend: it would have
// to be handed a function, and the recursion would be on the call stack inside it. So the walk of each wrapper is
// written out here, inside Chain's loop, specialised to "the element is a Chain". For Option and Record that means
// the generator knows what those instances do; for Slot it means inlining Slot's shape at every type that recurs
// through it. (The trampoline backend, removed after commit 1fede36, called one shared continuation-passing `map`
// for each of Slot, Option and Record instead.)
//
// This is also the general form of the loop. A node of Chain has three places where it may or may not suspend, and
// what follows each is reached both from the call side (nothing to wait for: an Empty slot, an empty record, a None)
// and from the resume side. So the code after each field is a local function (`named`, `other`), and whether the
// machine is entering a value or resuming a frame is a variable (`entering`) rather than a position in the code.
// `ret` is then assigned in more places than TypeScript can follow, hence `!`.

import * as O from 'effect/Option'

import type { Chain, Slot } from '../../example/Wrapped.ts'

type Full<X> = Extract<Slot<X>, { type: 'Full' }>

type MapChainFrame<A, B> =
  | { at: 'next.item'; self: Chain<A>; value: B; next: Full<Chain<A>> }
  | {
      at: 'named.item'
      self: Chain<A>
      value: B
      next: Slot<Chain<B>>
      keys: Array<string>
      i: number
      named: Array<[string, Chain<B>]>
    }
  | { at: 'other.value'; self: Chain<A>; value: B; next: Slot<Chain<B>>; named: Record<string, Chain<B>> }

export function mapChain<A, B>(root: Chain<A>, f: (a: A) => B): Chain<B> {
  const stack: Array<MapChainFrame<A, B>> = []
  let self = root
  let entering = true
  let ret!: Chain<B>

  const call = (child: Chain<A>): void => {
    self = child
    entering = true
  }
  const named = (self: Chain<A>, value: B, next: Slot<Chain<B>>): void => {
    const keys = Object.keys(self.named)
    if (keys.length === 0) {
      other(self, value, next, {})
      return
    }
    stack.push({ at: 'named.item', self, value, next, keys, i: 0, named: [] })
    call(self.named[keys[0]])
  }
  const other = (self: Chain<A>, value: B, next: Slot<Chain<B>>, named: Record<string, Chain<B>>): void => {
    if (O.isNone(self.other)) {
      ret = { ...self, value, next, named, other: O.none() }
      return
    }
    stack.push({ at: 'other.value', self, value, next, named })
    call(self.other.value)
  }

  for (;;) {
    if (entering) {
      entering = false
      const value = f(self.value)
      if (self.next.type === 'Full') {
        stack.push({ at: 'next.item', self, value, next: self.next })
        call(self.next.item)
      } else {
        named(self, value, self.next)
      }
      continue
    }
    const frame = stack.pop()
    if (frame === undefined) return ret
    switch (frame.at) {
      case 'next.item':
        named(frame.self, frame.value, { ...frame.next, item: ret })
        continue
      case 'named.item':
        frame.named.push([frame.keys[frame.i], ret])
        if (++frame.i < frame.keys.length) {
          stack.push(frame)
          call(frame.self.named[frame.keys[frame.i]])
        } else {
          other(frame.self, frame.value, frame.next, Object.fromEntries(frame.named))
        }
        continue
      case 'other.value':
        ret = { ...frame.self, value: frame.value, next: frame.next, named: frame.named, other: O.some(ret) }
        continue
    }
  }
}

// `other` is the last field, so the call into it is a tail call.
type ReduceChainFrame<A> =
  | { at: 'next.item'; self: Chain<A> }
  | { at: 'named.item'; self: Chain<A>; keys: Array<string>; i: number }

export function reduceChain<A, B>(root: Chain<A>, b: B, f: (b: B, a: A) => B): B {
  const stack: Array<ReduceChainFrame<A>> = []
  let self = root
  let entering = true

  const call = (child: Chain<A>): void => {
    self = child
    entering = true
  }
  const named = (self: Chain<A>): void => {
    const keys = Object.keys(self.named)
    if (keys.length === 0) {
      other(self)
      return
    }
    stack.push({ at: 'named.item', self, keys, i: 0 })
    call(self.named[keys[0]])
  }
  const other = (self: Chain<A>): void => {
    if (O.isSome(self.other)) call(self.other.value)
  }

  for (;;) {
    if (entering) {
      entering = false
      b = f(b, self.value)
      if (self.next.type === 'Full') {
        stack.push({ at: 'next.item', self })
        call(self.next.item)
      } else {
        named(self)
      }
      continue
    }
    const frame = stack.pop()
    if (frame === undefined) return b
    switch (frame.at) {
      case 'next.item':
        named(frame.self)
        continue
      case 'named.item':
        if (++frame.i < frame.keys.length) {
          stack.push(frame)
          call(frame.self.named[frame.keys[frame.i]])
        } else {
          other(frame.self)
        }
        continue
    }
  }
}
