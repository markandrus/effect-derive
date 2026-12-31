// This file checks the types of what a family generates for code that is generic in the sort: the records of functions
// by sort, the type `QueriesLayer`, and the identity records.
//
// The file is never run. It passes when it compiles, with `pnpm typecheck`. No declaration in it has a cast.

import { bySort } from '@markandrus/effect-derive-runtime/typeclass/CovariantFamily'
import { hylo } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'
import {
  cataQueries,
  hyloQueries,
  identityQueriesF,
  identityQueriesFOverP,
  type QueriesColF,
  type QueriesF,
  QueriesFInstances,
  type QueriesFTypeLambda,
  type QueriesLayer,
  type QueriesSorts
} from './fixtures/family.derived.ts'
import type { Phase, Queries } from './fixtures/family.ts'

type Sort = keyof QueriesSorts

/**
 * Maps one layer of any sort. The layer is a whole tree: `Queries<P>[K]` is a layer of the sort `K` whose children
 * are trees. `bimap[sort]` is called with a `sort` whose type is the type parameter `K`.
 */
export function mapLayer<P extends Phase, P1 extends Phase, K extends Sort>(
  sort: K,
  tree: Queries<P>[K],
  properties: { [J in keyof Phase]: (a: P[J]) => P1[J] },
  children: { [J in Sort]: (a: Queries<P>[J]) => Queries<P1>[J] }
): Queries<P1>[K] {
  return QueriesFInstances.Bicovariant.bimap[sort]<P, Queries<P>, P1, Queries<P1>>(tree, properties, children)
}

/** The same for each of the other records. */
export function foldLayer<P extends Phase, K extends Sort>(sort: K, layer: QueriesLayer<P, Counts, K>): number {
  const add = (n: number, m: number): number => n + m
  const sum = { Col: add, Query: add, Limit: add }
  const children = QueriesFInstances.Foldable.reduce[sort]<P, Counts, number>(layer, 0, sum)
  const both = QueriesFInstances.Bifoldable.bireduce[sort]<P, Counts, number>(layer, 0, { Column: n => n + 1 }, sum)
  return children + both
}

/** `QueriesLayer` at the name of a sort is the base functor of that sort, in both directions. */
export const toLayer = <P extends Phase, R extends QueriesSorts>(layer: QueriesColF<P, R>): QueriesLayer<P, R, 'Col'> =>
  layer
export const fromLayer = <P extends Phase, R extends QueriesSorts>(
  layer: QueriesLayer<P, R, 'Col'>
): QueriesColF<P, R> => layer

type Counts = { Col: number; Query: number; Limit: number }

/** The algebras of a fold are built from one function of the sort and the layer. */
export const countColumns = <P extends Phase>(): { [K in Sort]: (tree: Queries<P>[K]) => number } =>
  cataQueries<P, Counts>(bySort(QueriesFInstances.Covariant.map)<QueriesF<P, Counts>, Counts>(foldLayer))

/** The identity records are what `bimap` takes, for any `P` and any carriers. */
export const unchanged = <P extends Phase, R extends QueriesSorts>(
  layer: QueriesLayer<P, R, 'Query'>
): QueriesLayer<P, R, 'Query'> =>
  QueriesFInstances.Bicovariant.bimap.Query<P, R, P, R>(layer, identityQueriesFOverP<P>(), identityQueriesF<R>())

/** A function for one key is spread over the identity record. */
export const renamed = <P extends Phase>(
  layer: QueriesLayer<P, Queries<P>, 'Query'>,
  rename: (column: P['Column']) => P['Column']
): Queries<P>['Query'] =>
  QueriesFInstances.Bicovariant.bimap.Query<P, Queries<P>, P, Queries<P>>(
    layer,
    { ...identityQueriesFOverP<P>(), Column: rename },
    identityQueriesF<Queries<P>>()
  )

/**
 * `hylo` for a family with a type parameter. The generated function takes the type parameter first. The runtime's
 * function takes it as the `E` of the functor.
 */
export const refold = <P extends Phase>(
  algs: { [K in Sort]: (layer: QueriesLayer<P, Counts, K>) => number },
  coalgs: { [K in Sort]: (seed: string) => QueriesLayer<P, Seeds, K> }
): Array<{ [K in Sort]: (seed: string) => number }> => [
  hyloQueries<P, Seeds, Counts>(algs, coalgs),
  hylo<QueriesFTypeLambda, Sort, never, never, P>(QueriesFInstances.Covariant)<Seeds, Counts>(algs, coalgs)
]

type Seeds = { Col: string; Query: string; Limit: string }
