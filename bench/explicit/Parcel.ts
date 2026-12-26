// example/Parcel.ts: Parcel recurs through `next` directly, and through Box, a class with hand-written instances
// that the generator cannot see into (`inside: Box<Parcel<A>>`, and `padded: Padded<Parcel<A>>` with a Box inside).
//
// `next` gets a frame. Box cannot: `BoxCovariant.map(box, g)` calls `g` and uses what it returns before it returns
// itself, so `g` has to produce a finished Parcel<B> synchronously. The only `g` there is starts a new run of the
// loop, on the call stack, inside Box's `map`. That is exactly what the trampoline backend does in the same place
// (and warns about): a structure that is deep through `inside` or `padded` overflows in every mode.

import { BoxCovariant, BoxFoldable } from '../../example/Box.ts'
import type { Box } from '../../example/Box.ts'
import type { Padded, Parcel } from '../../example/Parcel.ts'

type MapParcelFrame<A, B> = {
  at: 'next'
  self: Parcel<A>
  label: B
  inside: Box<Parcel<B>> | null
  padded: Padded<Parcel<B>> | null
}

export function mapParcel<A, B>(root: Parcel<A>, f: (a: A) => B): Parcel<B> {
  const stack: Array<MapParcelFrame<A, B>> = []
  // Not stack-safe: a new run for every Parcel inside a Box.
  const reenter = (x: Parcel<A>): Parcel<B> => mapParcel(x, f)
  let self = root
  let ret: Parcel<B>
  for (;;) {
    const label = f(self.label)
    const inside = self.inside === null ? null : BoxCovariant.map(self.inside, reenter)
    const padded =
      self.padded === null ? null : { ...self.padded, content: BoxCovariant.map(self.padded.content, reenter) }
    if (self.next === null) {
      ret = { ...self, label, inside, padded, next: null }
      break
    }
    stack.push({ at: 'next', self, label, inside, padded })
    self = self.next
  }
  for (;;) {
    const frame = stack.pop()
    if (frame === undefined) return ret
    ret = { ...frame.self, label: frame.label, inside: frame.inside, padded: frame.padded, next: ret }
  }
}

export function reduceParcel<A, B>(root: Parcel<A>, b: B, f: (b: B, a: A) => B): B {
  // Not stack-safe, as above.
  const reenter = (b1: B, x: Parcel<A>): B => reduceParcel(x, b1, f)
  let self = root
  for (;;) {
    b = f(b, self.label)
    if (self.inside !== null) b = BoxFoldable.reduce(self.inside, b, reenter)
    if (self.padded !== null) b = BoxFoldable.reduce(self.padded.content, b, reenter)
    if (self.next === null) return b
    self = self.next
  }
}
