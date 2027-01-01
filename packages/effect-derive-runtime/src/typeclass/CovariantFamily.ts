/**
 * The Covariant type class for a family of mutually recursive types.
 *
 * A family is a record type that names several types that refer to each other, such as
 * `{ Expr: Expr; Stmt: Stmt }`. Each property of the record is called a sort. Every sort has a base functor, and
 * the base functors share one type parameter: a record that says which type each sort's children have.
 *
 * This module exports the types that describe those records and base functors (`Carriers`, `Layer`, `Functions`), the
 * class `CovariantFamily`, `make` to write an instance by hand, and `forEachSort` and `bySort` to build a record with
 * a property for each sort. Generated code uses `makeAt` and `Placeholders`.
 *
 * The class has the same members as `Covariant` has for a single type, each as a record with a property for each
 * sort: `map`, and the optional `hylo`. It has one more optional member, `zipWith`.
 *
 * The name of a sort is a string. `make` does not accept a family that names a sort with a symbol.
 */
import type { Kind, TypeLambda } from '../HKT.ts'
import type { LayerAt } from '../internal/family.ts'

/**
 * A record with one type for each of the sorts `S`. A fold uses one to say what each sort folds to, for example
 * `{ Expr: string; Stmt: ReadonlyArray<string> }`.
 */
export type Carriers<S extends PropertyKey> = { readonly [K in S]: unknown }

/**
 * One layer of the sort `K`: the base functor of that sort, with the type `A[J]` in every place where it refers to
 * the sort `J`.
 *
 * `F` is the functor of the family. It is a TypeLambda whose target is the record of carriers `A`. It gives a record
 * with the base functor of every sort, and `Layer` reads the property for `K` from it:
 *
 *     Layer<SyntaxFTypeLambda, never, never, never, { Expr: number; Stmt: string }, 'Expr'>
 *     // SyntaxF<{ Expr: number; Stmt: string }>['Expr']
 */
export type Layer<F extends TypeLambda, R, O, E, A, K> = Kind<F, R, O, E, A>[K & keyof Kind<F, R, O, E, A>]

/** A record with a function for each of the sorts `S`. The function for the sort `K` goes from `A[K]` to `B[K]`. */
export type Functions<S extends PropertyKey, A extends Carriers<S>, B extends Carriers<S>> = {
  readonly [K in S]: (a: A[K]) => B[K]
}

/**
 * Builds a record with a property for each of the sorts `S`, from three records that have a property for each sort.
 * The property for the sort `K` is the result of `f`, which is called with the values that `a`, `b` and `c` have for
 * `K`, and with the name of the sort:
 *
 *     zipWith(a, b, c, f)
 *     // { Expr: f(a.Expr, b.Expr, c.Expr, 'Expr'), Stmt: f(a.Stmt, b.Stmt, c.Stmt, 'Stmt') }
 *
 * `f` can take fewer parameters than four. A caller that has one record passes it three times.
 */
export type ZipWith<S extends PropertyKey> = <
  A extends Carriers<S>,
  B extends Carriers<S>,
  C extends Carriers<S>,
  Out extends Carriers<S>
>(
  a: A,
  b: B,
  c: C,
  f: <K extends S>(a: A[K], b: B[K], c: C[K], sort: K) => Out[K]
) => Out

/**
 * Unfolds a structure from a seed and folds it in the same pass, for every sort. The structure in between is never
 * built. `hylo(algs, coalgs)` returns the record `go`, which has a function for each sort. For the sort `K` it is
 *
 *     seed => algs[K](F.map[K](coalgs[K](seed), go))
 *
 * `coalgs[K]` makes one layer from a seed, the functions of `go` handle the children of that layer, each with the
 * function of its own sort, and `algs[K]` turns the layer of results into a result. `cata(algs)` is
 * `hylo(algs, project)`, and `ana(coalgs)` is `hylo(embed, coalgs)`.
 *
 * With a third argument, the children are handled by the functions of `children(go)` and not by `go` itself:
 *
 *     seed => algs[K](F.map[K](coalgs[K](seed), child))
 *     // where child = children(go)
 *
 * `children` is called once, before `hylo` returns. `para` and `apo` are written with it: the `children` of `para`
 * returns functions that pair each child with its result, and the `children` of `apo` returns functions that stop
 * at a child that is already finished.
 *
 * This is the `Hylo` of `typeclass/Covariant`, with a record in the place of each function.
 */
export interface Hylo<F extends TypeLambda, S extends PropertyKey> {
  <A extends Carriers<S>, B extends Carriers<S>, R, O, E>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, B, K>) => B[K] },
    coalgs: { readonly [K in S]: (seed: A[K]) => Layer<F, R, O, E, A, K> }
  ): Functions<S, A, B>
  <A extends Carriers<S>, B extends Carriers<S>, R, O, E, X extends Carriers<S>, Y extends Carriers<S>>(
    algs: { readonly [K in S]: (layer: Layer<F, R, O, E, Y, K>) => B[K] },
    coalgs: { readonly [K in S]: (seed: A[K]) => Layer<F, R, O, E, X, K> },
    children: (go: Functions<S, A, B>) => Functions<S, X, Y>
  ): Functions<S, A, B>
}

/**
 * The Covariant class for the functor of a family with the sorts `S`. It has a `map` for the base functor of each
 * sort. A layer of one sort can have children of any sort, so each `map` takes a function for every sort.
 */
export interface CovariantFamily<F extends TypeLambda, S extends PropertyKey> {
  readonly map: {
    readonly [K in S]: <R, O, E, A extends Carriers<S>, B extends Carriers<S>>(
      self: Layer<F, R, O, E, A, K>,
      f: Functions<S, A, B>
    ) => Layer<F, R, O, E, B, K>
  }
  /**
   * An optional, faster `hylo` for this functor. See {@link Hylo} for what it computes.
   *
   * Every recursion scheme of a family is written with `hylo`. When an instance has no `hylo`, the schemes use the
   * generic definition, which calls `map`. An instance never needs the member: it only makes the schemes faster. It
   * is the counterpart of a class method with a default in Haskell, such as `cata` in the class `Recursive` of
   * recursion-schemes.
   *
   * The generic definition makes the function of every sort from one piece of code, and a JavaScript engine does
   * not compile a copy of it for each sort. Its call of `map` can therefore reach the `map` of every sort, and the
   * engine does not inline it. A generated instance has a `hylo` of its own, which writes a function for each sort
   * that calls the generated `map` function of that sort by name:
   *
   *     (algs, coalgs, children) => {
   *       const go = {
   *         Expr: seed => algs.Expr(mapSyntaxExprF(coalgs.Expr(seed), child)),
   *         Stmt: seed => algs.Stmt(mapSyntaxStmtF(coalgs.Stmt(seed), child))
   *       }
   *       const child = children === undefined ? go : children(go)
   *       return go
   *     }
   *
   * Law:
   *
   * - `hylo(algs, coalgs, children)` returns the same functions as the generic definition in {@link Hylo}.
   */
  readonly hylo?: Hylo<F, S>
  /**
   * An optional, faster way to build a record with a property for each sort of the family. See {@link ZipWith}.
   *
   * The recursion schemes build records of functions with `zipWith`, once for each fold or unfold: the children of
   * `para`, and the combined algebras of `zygo`, for example. When an instance has no `zipWith`, the schemes
   * enumerate the sorts of `map`. A generated instance has one that names every sort in an object literal. For a
   * family of eight sorts on Node.js 23, the literal takes about a third of the time.
   *
   * `Covariant` has no such member, because a single type has one function where a family has a record of them, and
   * there is no record to build.
   *
   * Law:
   *
   * - `zipWith(a, b, c, f)` has the property `f(a[K], b[K], c[K], K)` for each sort `K`, and no other property.
   */
  readonly zipWith?: ZipWith<S>
}

/**
 * Builds a {@link CovariantFamily} from the `map` of each sort's base functor. Use this to write an instance by
 * hand. The compiler infers the types of `self` and `f` from the TypeLambda:
 *
 *     const RoseFCovariant = make<RoseFTypeLambda, keyof RoseSorts>({
 *       Tree: (self, f) => ({ label: self.label, children: f.Forest(self.children) }),
 *       Forest: (self, f) =>
 *         self.type === 'Nil' ? self : { type: 'Cons', head: f.Tree(self.head), tail: f.Forest(self.tail) }
 *     })
 *
 * A `map` that is declared apart from the call takes `f` as a {@link Functions}:
 *
 *     const mapTreeF = <A extends RoseSorts, B extends RoseSorts>(
 *       self: TreeF<A>,
 *       f: Functions<keyof RoseSorts, A, B>
 *     ): TreeF<B> => ({ label: self.label, children: f.Forest(self.children) })
 *
 * The instance is the record `{ map }`, and `make` is there for the types of `self` and `f`. The schemes enumerate
 * the sorts of such an instance as the enumerable string keys of `map`. The name of a sort must therefore be a
 * string, and `S` does not accept a symbol.
 */
export const make = <F extends TypeLambda, S extends string>(
  map: CovariantFamily<F, S>['map']
): CovariantFamily<F, S> => ({ map })

/**
 * Builds a record with one property for each sort, by calling `at` with the name of each sort.
 *
 * `sorts` can be any record that has the family's sorts as its keys, such as the `map` of the family's Covariant
 * instance. Only its enumerable string keys are read, so a key that is a symbol gets no property.
 *
 * `Out` is the type of the record that is built. The compiler does not infer it from `at`, so write it out, or give
 * the result a type.
 *
 * Use `forEachSort` in code that is generic in the family, as the schemes of this package are. The compiler accepts
 * the result of `at` as an `Out[K]` only when the sorts `S` are a type parameter. For a family whose sorts you know,
 * use {@link bySort}.
 */
export const forEachSort = <S extends PropertyKey, Out extends Carriers<S>>(
  sorts: Carriers<S>,
  at: <K extends S>(sort: K) => Out[K]
): Out => {
  const out: Partial<Out> = {}
  for (const sort in sorts) out[sort] = at(sort)
  // The name of every sort is a string, so the loop has set every property, and `out` is a complete `Out`.
  return out as Out
}

/**
 * Builds a record with a function for each sort from one function that takes the name of the sort and the argument.
 * The function for the sort `K` goes from `A[K]` to `B[K]`.
 *
 * Use it to write one generic function where a scheme takes a function for each sort. A layer of the sort `K` is
 * `SyntaxF<R>[K]`, so the algebras of a fold are a record of functions from `SyntaxF<R>` to `R`:
 *
 *     type Sizes = { Expr: number; Stmt: number }
 *     const add = (n: number, m: number) => n + m
 *     const size = cataSyntax<Sizes>(
 *       bySort(SyntaxFInstances.Covariant.map)<SyntaxF<Sizes>, Sizes>((sort, layer) =>
 *         SyntaxFInstances.Foldable.reduce[sort]<Sizes, number>(layer, 1, { Expr: add, Stmt: add })
 *       )
 *     )
 *
 * `sorts` can be any record that has the family's sorts as its keys. Only its enumerable string keys are read. The
 * compiler does not infer `A` and `B`, so write them out.
 */
export const bySort =
  <S extends PropertyKey>(sorts: Carriers<S>) =>
  <A extends Carriers<S>, B extends Carriers<S>>(f: <K extends S>(sort: K, a: A[K]) => B[K]): Functions<S, A, B> =>
    forEachSort<S, Functions<S, A, B>>(
      sorts,
      <K extends S>(sort: K) =>
        (a: A[K]): B[K] =>
          f(sort, a)
    )

/**
 * A record of carriers that are placeholder types. The placeholder for the sort `K` is the tuple type
 * `readonly [M, K]`, and it stands for any type:
 *
 *     Placeholders<'Target', 'Expr' | 'Stmt'>
 *     // { Expr: readonly ['Target', 'Expr']; Stmt: readonly ['Target', 'Stmt'] }
 *
 * Generated code uses it as the type argument of the functions that it passes to {@link makeAt}.
 *
 * @internal
 */
export type Placeholders<M, S extends PropertyKey> = { readonly [K in S]: readonly [M, K] }

/**
 * Builds a {@link CovariantFamily} for generated code, from the `map` of each sort with placeholder types as its type
 * arguments. See `makeAt` in `Covariant.ts` for what a placeholder type is and why generated code uses one.
 *
 * The placeholder types are records made with {@link Placeholders}. `Placeholders<'Target', S>` stands for the children
 * that a layer has before `map`, and `Placeholders<'NewTarget', S>` for the children that it has afterwards.
 *
 * `zipWith` is the {@link ZipWith} of the instance, written with an object literal that names every sort:
 *
 *     (a, b, c, f) => ({ Expr: f(a.Expr, b.Expr, c.Expr, 'Expr'), Stmt: f(a.Stmt, b.Stmt, c.Stmt, 'Stmt') })
 *
 * `hylo` is the {@link Hylo} of the instance, written with the generated `map` function of each sort. The type
 * arguments of those functions are left out here:
 *
 *     (algs, coalgs, children) => {
 *       const go: Functions<S, Placeholders<'Target', S>, Placeholders<'NewTarget', S>> = {
 *         Expr: seed => algs.Expr(mapSyntaxExprF(coalgs.Expr(seed), child)),
 *         Stmt: seed => algs.Stmt(mapSyntaxStmtF(coalgs.Stmt(seed), child))
 *       }
 *       const child = children === undefined ? go : children(go)
 *       return go
 *     }
 *
 * In its type, `Placeholders<'Target', S>` also stands for the types of the seeds, and `Placeholders<'NewTarget', S>`
 * for the types of the results.
 *
 * @internal
 */
export const makeAt = <F extends TypeLambda, S extends string>(
  map: {
    readonly [K in S]: (
      self: LayerAt<F, S, 'Target', K>,
      f: Functions<S, Placeholders<'Target', S>, Placeholders<'NewTarget', S>>
    ) => LayerAt<F, S, 'NewTarget', K>
  },
  hylo: (
    algs: { readonly [K in S]: (layer: LayerAt<F, S, 'NewTarget', K>) => Placeholders<'NewTarget', S>[K] },
    coalgs: { readonly [K in S]: (seed: Placeholders<'Target', S>[K]) => LayerAt<F, S, 'Target', K> },
    children?: (
      go: Functions<S, Placeholders<'Target', S>, Placeholders<'NewTarget', S>>
    ) => Functions<S, Placeholders<'Target', S>, Placeholders<'NewTarget', S>>
  ) => Functions<S, Placeholders<'Target', S>, Placeholders<'NewTarget', S>>,
  zipWith: (
    a: Carriers<S>,
    b: Carriers<S>,
    c: Carriers<S>,
    f: (a: unknown, b: unknown, c: unknown, sort: S) => unknown
  ) => Carriers<S>
): CovariantFamily<F, S> => ({
  // See the comment on the cast in `makeAt` of `Covariant.ts`.
  map: map as CovariantFamily<F, S>['map'],
  // See the comment on the cast of `hylo` in `makeAt` of `Covariant.ts`. The two casts are needed because a record
  // of functions over placeholder types and a record of functions over type parameters do not overlap.
  hylo: hylo as unknown as Hylo<F, S>,
  // The generated `zipWith` gives `f` the three values of one sort and the name of that sort, and puts the result
  // in the property of that sort. Its parameter type above cannot say so: an object literal is never assignable to
  // the type parameter `Out`, so a function with the type `ZipWith<S>` cannot be written with a literal.
  zipWith: zipWith as ZipWith<S>
})
