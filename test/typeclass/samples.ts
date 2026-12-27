import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { Corecursive } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'
import { type Covariant, make as makeCovariant } from '@markandrus/effect-derive-runtime/typeclass/Covariant'
import type { Recursive } from '@markandrus/effect-derive-runtime/typeclass/Recursive'
import { make as makeTraversable, type Traversable } from '@markandrus/effect-derive-runtime/typeclass/Traversable'

// Hand-written sample types and instances, independent of the code generator.

export type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }

export type ListF<A, X> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: X }

export interface ListFTypeLambda extends TypeLambda {
  readonly type: ListF<this['Out1'], this['Target']>
}

export const ListFCovariant: Covariant<ListFTypeLambda> = makeCovariant<ListFTypeLambda>((self, f) =>
  self.type === 'Nil' ? self : { type: 'Cons', head: self.head, tail: f(self.tail) }
)

export const ListFTraversable: Traversable<ListFTypeLambda> = makeTraversable<ListFTypeLambda>(
  <F extends TypeLambda>(F: Applicative<F>) =>
    <TE, A, R, O, E, B>(self: ListF<TE, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, ListF<TE, B>> =>
      self.type === 'Nil'
        ? F.of<ListF<TE, B>, R, O, E>(self)
        : F.map(f(self.tail), (tail): ListF<TE, B> => ({ type: 'Cons', head: self.head, tail }))
)

export const ListRecursive = <A>(): Recursive<List<A>, ListFTypeLambda, never, never, A> => ({
  F: ListFCovariant,
  project: list => list
})

export const ListCorecursive = <A>(): Corecursive<List<A>, ListFTypeLambda, never, never, A> => ({
  F: ListFCovariant,
  embed: listF => listF
})

export const fromArray = <A>(as: ReadonlyArray<A>): List<A> =>
  as.reduceRight<List<A>>((tail, head) => ({ type: 'Cons', head, tail }), { type: 'Nil' })

export type Tree<A> = { type: 'Leaf' } | { type: 'Node'; left: Tree<A>; value: A; right: Tree<A> }

export type TreeF<A, X> = { type: 'Leaf' } | { type: 'Node'; left: X; value: A; right: X }

export interface TreeFTypeLambda extends TypeLambda {
  readonly type: TreeF<this['Out1'], this['Target']>
}

export const TreeFCovariant: Covariant<TreeFTypeLambda> = makeCovariant<TreeFTypeLambda>((self, f) =>
  self.type === 'Leaf' ? self : { type: 'Node', left: f(self.left), value: self.value, right: f(self.right) }
)

export const TreeFTraversable: Traversable<TreeFTypeLambda> = makeTraversable<TreeFTypeLambda>(
  <F extends TypeLambda>(F: Applicative<F>) =>
    <TE, A, R, O, E, B>(self: TreeF<TE, A>, f: (a: A) => Kind<F, R, O, E, B>): Kind<F, R, O, E, TreeF<TE, B>> =>
      self.type === 'Leaf'
        ? F.of<TreeF<TE, B>, R, O, E>(self)
        : F.map(
            F.product(f(self.left), f(self.right)),
            ([left, right]): TreeF<TE, B> => ({ type: 'Node', left, value: self.value, right })
          )
)

export const TreeRecursive = <A>(): Recursive<Tree<A>, TreeFTypeLambda, never, never, A> => ({
  F: TreeFCovariant,
  project: tree => tree
})

export const TreeCorecursive = <A>(): Corecursive<Tree<A>, TreeFTypeLambda, never, never, A> => ({
  F: TreeFCovariant,
  embed: treeF => treeF
})
