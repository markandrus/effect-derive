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
 * Builds the functions of a recursion scheme: a function for each of the sorts `S` that takes a value apart, handles
 * the children, and puts the results together. The function for the sort `K` is
 *
 *     a => post[K](map[K](pre[K](a), children(go)))
 *
 * where `map` is the `map` of the family's functor, and `go` is the record that `refold` returns. `pre` turns a
 * value into a layer, and `post` turns a layer of results into a result. `children` is called once, with `go`. It
 * returns the functions that handle the children of a layer. A scheme whose children are handled by the scheme
 * itself, such as `cata`, passes `go => go`.
 */
export type Refold<F extends TypeLambda, S extends PropertyKey> = <
  R,
  O,
  E,
  A extends Carriers<S>,
  B extends Carriers<S>,
  X extends Carriers<S>,
  Y extends Carriers<S>
>(
  pre: { readonly [K in S]: (a: A[K]) => Layer<F, R, O, E, X, K> },
  post: { readonly [K in S]: (layer: Layer<F, R, O, E, Y, K>) => B[K] },
  children: (go: Functions<S, A, B>) => Functions<S, X, Y>
) => Functions<S, A, B>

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
   * Builds a record with a property for each sort of the family. See {@link ZipWith}.
   *
   * The recursion schemes build records of functions with it, once for each fold or unfold: the children of `para`,
   * and the combined algebras of `zygo`, for example. {@link make} supplies a `zipWith` that enumerates the sorts. A
   * generated instance has one that names every sort in an object literal. For a family of eight sorts on Node.js 23,
   * the literal takes about a third of the time.
   */
  readonly zipWith: ZipWith<S>
  /**
   * Builds the functions that a recursion scheme returns. See {@link Refold}. Every scheme of a family is written
   * with it.
   *
   * {@link make} supplies a `refold` whose functions are all made by one piece of code. A generated instance has one
   * that writes a function for each sort. A JavaScript engine then optimizes the function of each sort for the
   * `map` of that sort, which it cannot do for a function that calls the `map` of every sort.
   */
  readonly refold: Refold<F, S>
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
 * The sorts of the instance are the enumerable string keys of `map`. The name of a sort must therefore be a string,
 * and `S` does not accept a symbol.
 */
export const make = <F extends TypeLambda, S extends string>(
  map: CovariantFamily<F, S>['map']
): CovariantFamily<F, S> => {
  const zipWith: ZipWith<S> = (a, b, c, f) => forEachSort(map, sort => f(a[sort], b[sort], c[sort], sort))
  const refold: Refold<F, S> = <
    R,
    O,
    E,
    A extends Carriers<S>,
    B extends Carriers<S>,
    X extends Carriers<S>,
    Y extends Carriers<S>
  >(
    pre: { readonly [K in S]: (a: A[K]) => Layer<F, R, O, E, X, K> },
    post: { readonly [K in S]: (layer: Layer<F, R, O, E, Y, K>) => B[K] },
    children: (go: Functions<S, A, B>) => Functions<S, X, Y>
  ): Functions<S, A, B> => {
    const go: Functions<S, A, B> = zipWith(
      pre,
      map,
      post,
      <K extends S>(preK: (typeof pre)[K], mapK: (typeof map)[K], postK: (typeof post)[K]) =>
        (a: A[K]): B[K] =>
          postK(mapK<R, O, E, X, Y>(preK(a), over))
    )
    // No function of `go` runs before `refold` returns, so each of them reads `over` after it is set.
    const over = children(go)
    return go
  }
  return { map, zipWith, refold }
}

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
 * `refold` writes the functions of a {@link Refold}, one for each sort. It takes the record `map` as its first
 * parameter. Its last parameter is an object whose property `functions` has the functions that handle the children.
 * `makeAt` sets that property after `refold` returns, and before any of the functions runs:
 *
 *     (map, pre, post, children) => ({
 *       Expr: a => post.Expr(map.Expr(pre.Expr(a), children.functions)),
 *       Stmt: a => post.Stmt(map.Stmt(pre.Stmt(a), children.functions))
 *     })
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
  zipWith: (
    a: Carriers<S>,
    b: Carriers<S>,
    c: Carriers<S>,
    f: (a: unknown, b: unknown, c: unknown, sort: S) => unknown
  ) => Carriers<S>,
  refold: (
    map: UntypedFunctions<S, [self: unknown, f: unknown]>,
    pre: UntypedFunctions<S, [a: unknown]>,
    post: UntypedFunctions<S, [layer: unknown]>,
    children: { readonly functions: unknown }
  ) => UntypedFunctions<S, [a: unknown]>
): CovariantFamily<F, S> => ({
  // See the comment on the cast in `makeAt` of `Covariant.ts`.
  map: map as CovariantFamily<F, S>['map'],
  // The generated `zipWith` gives `f` the three values of one sort and the name of that sort, and puts the result
  // in the property of that sort. Its parameter type above cannot say so: an object literal is never assignable to
  // the type parameter `Out`, so a function with the type `ZipWith<S>` cannot be written with a literal.
  zipWith: zipWith as ZipWith<S>,
  // The generated `refold` composes the functions of each sort as `Refold` says. The carriers of `Refold` are type
  // parameters, and an object literal is not assignable to a record over a type parameter either. The generated
  // function is therefore written without the carriers, and the two casts give it the types of this instance.
  refold: ((
    pre: UntypedFunctions<S, [a: unknown]>,
    post: UntypedFunctions<S, [layer: unknown]>,
    children: (go: UntypedFunctions<S, [a: unknown]>) => unknown
  ) => {
    const box: { functions: unknown } = { functions: undefined }
    const go = refold(map as UntypedFunctions<S, [self: unknown, f: unknown]>, pre, post, box)
    box.functions = children(go)
    return go
  }) as Refold<F, S>
})

/** A record with a function for each of the sorts `S`, whose parameter types and result type are not known. */
type UntypedFunctions<S extends PropertyKey, Params extends ReadonlyArray<unknown>> = {
  readonly [K in S]: (...args: Params) => unknown
}
