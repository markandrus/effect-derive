import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { CorecursiveFamily } from '@markandrus/effect-derive-runtime/typeclass/CorecursiveFamily'
import { make as makeCovariantFamily } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import type { RecursiveFamily } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import { make as makeTraversableFamily } from '@markandrus/effect-derive-runtime/typeclass/TraversableFamily'
import type { List, ListF } from './samples.ts'

// Hand-written families and their instances, independent of the code generator.

/** A tree with any number of children, which are a list of trees: two sorts that refer to each other. */
export type Tree = { label: number; children: Forest }
export type Forest = { type: 'Nil' } | { type: 'Cons'; head: Tree; tail: Forest }

export type Rose = { Tree: Tree; Forest: Forest }

export type RoseSorts = { Tree: unknown; Forest: unknown }

export type TreeF<R extends RoseSorts> = { label: number; children: R['Forest'] }
export type ForestF<R extends RoseSorts> = { type: 'Nil' } | { type: 'Cons'; head: R['Tree']; tail: R['Forest'] }

export interface RoseF<R extends RoseSorts> {
  Tree: TreeF<R>
  Forest: ForestF<R>
}

export interface RoseFTypeLambda extends TypeLambda {
  readonly type: RoseF<this['Target'] & RoseSorts>
}

type Functions<A extends RoseSorts, B extends RoseSorts> = { [K in keyof B & keyof RoseSorts]: (a: A[K]) => B[K] }

export const RoseFCovariant = makeCovariantFamily<RoseFTypeLambda, keyof RoseSorts>({
  Tree: <A extends RoseSorts, B extends RoseSorts>(self: TreeF<A>, f: Functions<A, B>): TreeF<B> => ({
    label: self.label,
    children: f.Forest(self.children)
  }),
  Forest: <A extends RoseSorts, B extends RoseSorts>(self: ForestF<A>, f: Functions<A, B>): ForestF<B> =>
    self.type === 'Nil' ? self : { type: 'Cons', head: f.Tree(self.head), tail: f.Forest(self.tail) }
})

type Effects<F extends TypeLambda, R, O, E, A extends RoseSorts, B extends RoseSorts> = {
  [K in keyof B & keyof RoseSorts]: (a: A[K]) => Kind<F, R, O, E, B[K]>
}

export const RoseFTraversable = makeTraversableFamily<RoseFTypeLambda, keyof RoseSorts>({
  Tree:
    <F extends TypeLambda>(F: Applicative<F>) =>
    <A extends RoseSorts, B extends RoseSorts, R, O, E>(
      self: TreeF<A>,
      f: Effects<F, R, O, E, A, B>
    ): Kind<F, R, O, E, TreeF<B>> =>
      F.map(f.Forest(self.children), (children): TreeF<B> => ({ label: self.label, children })),
  Forest:
    <F extends TypeLambda>(F: Applicative<F>) =>
    <A extends RoseSorts, B extends RoseSorts, R, O, E>(
      self: ForestF<A>,
      f: Effects<F, R, O, E, A, B>
    ): Kind<F, R, O, E, ForestF<B>> =>
      self.type === 'Nil'
        ? F.of<ForestF<B>, R, O, E>(self)
        : F.map(
            F.product(f.Tree(self.head), f.Forest(self.tail)),
            ([head, tail]): ForestF<B> => ({
              type: 'Cons',
              head,
              tail
            })
          )
})

export const RoseRecursive: RecursiveFamily<Rose, RoseFTypeLambda> = {
  F: RoseFCovariant,
  project: { Tree: t => t, Forest: t => t }
}

export const RoseCorecursive: CorecursiveFamily<Rose, RoseFTypeLambda> = {
  F: RoseFCovariant,
  embed: { Tree: t => t, Forest: t => t }
}

export const tree = (label: number, ...children: ReadonlyArray<Tree>): Tree => ({ label, children: forest(children) })

export const forest = (trees: ReadonlyArray<Tree>): Forest =>
  trees.reduceRight<Forest>((tail, head) => ({ type: 'Cons', head, tail }), { type: 'Nil' })

/** The list of samples.ts as a family with one sort, to compare its schemes with those of the one type. */
export type Lists = { List: List<number> }

export type ListsSorts = { List: unknown }

export interface ListsF<R extends ListsSorts> {
  List: ListF<number, R['List']>
}

export interface ListsFTypeLambda extends TypeLambda {
  readonly type: ListsF<this['Target'] & ListsSorts>
}

export const ListsFCovariant = makeCovariantFamily<ListsFTypeLambda, 'List'>({
  List: <A extends ListsSorts, B extends ListsSorts>(
    self: ListF<number, A['List']>,
    f: { List: (a: A['List']) => B['List'] }
  ): ListF<number, B['List']> =>
    self.type === 'Nil' ? self : { type: 'Cons', head: self.head, tail: f.List(self.tail) }
})

export const ListsFTraversable = makeTraversableFamily<ListsFTypeLambda, 'List'>({
  List:
    <F extends TypeLambda>(F: Applicative<F>) =>
    <A extends ListsSorts, B extends ListsSorts, R, O, E>(
      self: ListF<number, A['List']>,
      f: { List: (a: A['List']) => Kind<F, R, O, E, B['List']> }
    ): Kind<F, R, O, E, ListF<number, B['List']>> =>
      self.type === 'Nil'
        ? F.of<ListF<number, B['List']>, R, O, E>(self)
        : F.map(f.List(self.tail), (tail): ListF<number, B['List']> => ({ type: 'Cons', head: self.head, tail }))
})

export const ListsRecursive: RecursiveFamily<Lists, ListsFTypeLambda> = {
  F: ListsFCovariant,
  project: { List: t => t }
}

export const ListsCorecursive: CorecursiveFamily<Lists, ListsFTypeLambda> = {
  F: ListsFCovariant,
  embed: { List: t => t }
}
