effect-derive
=============

This project provides a command-line tool for deriving types and type class
instances that can be used with [Effect][effect]. Specifically, it can derive

| Effect type class            | Haskell equivalent           |
|:---------------------------- |:---------------------------- |
| [Covariant][e_covariant]     | [Functor][h_functor]         |
| [Foldable][e_foldable]       | [Foldable][h_foldable]       |
| [Traversable][e_traversable] | [Traversable][h_traversable] |

It can also derive base functors for recursive data types, along with their
Recursive and Corecursive type class instances, in the style of
[recursion-schemes][recursion_schemes]. This unlocks the ability to fold and
unfold instances of the recursive data type using functions like `cata`, `para`,
`histo`, and `ana`.

Usage
-----

### Derive Covariant, Foldable & Traversable

Assume we have the following definition of a List:

```ts
// example/List.ts

export type List<A>
  = { type: 'Nil' }
  | { type: 'Cons', head: A, tail: List<A> }
```

Then we can generate its Covariant, Foldable, and Traversable instances as
follows:

```sh
npx @markandrus/effect-derive \
  Covariant Foldable Traversable \
  --for-type List \
  --in-file example/List.ts \
  --out-file example/List.derived.ts
```

#### Registering additional type class instances

Assume we have the following definition of a RoseTree:

```ts
// example/RoseTree.ts

export type RoseTree<A> = {
  rootLabel: A
  subForest: ReadonlyArray<RoseTree<A>>
}
```

The tool doesn't know anything about ReadonlyArray, so we must tell it where to
find its Covariant, Foldable, and Traversable instances:

```sh
npx @markandrus/effect-derive \
  Covariant Foldable Traversable \
  --for-type RoseTree \
  --in-file example/RoseTree.ts \
  --out-file example/RoseTree.derived.ts \
  --covariant '@effect/typeclass/data/Array#Covariant#ReadonlyArray<_>' \
  --foldable '@effect/typeclass/data/Array#Foldable#ReadonlyArray<_>' \
  --traversable '@effect/typeclass/data/Array#Traversable#ReadonlyArray<_>'
```

You can register as many additional type class instances as needed.

### Derive BaseFunctor, Recursive & Corecursive

Many recursive data types can be expressed as the fixed point of some base
functor. For example, we can derive the base functor for List by replacing each
of its recursive positions with a type variable:

```ts
export type ListF<A, X>
  = { type: 'Nil' }
  | { type: 'Cons', head: A, tail: X }
```

We can derive this base functor, as well as its Recursive and Corecursive
instances, as follows:

```sh
npx @markandrus/effect-derive \
  BaseFunctor Recursive Corecursive \
  --for-type List \
  --in-file example/List.ts \
  --out-file example/ListF.derived.ts
```

Note that Covariant is derived automatically with BaseFunctor, but you can also
derive Foldable and Traversable, if you like. You can also register additional
type class instances, as needed.

Tips and tricks
---------------

### Derive left- and right-biased instances

Assume we have an Either data type:

```ts
export type Either<L, R>
  = { type: 'Left', value: L }
  | { type: 'Right', value: R }
```

This data type admits two Covariant instances: one left-biased and one
right-biased. By default, we'll take the final type parameter to be the "hole",
and this generates a right-biased Covariant instance; however, we can override
the hole using `--hole-index 0` to generate a left-biased instance:

```sh
npx @markandrus/effect-derive \
  Covariant \
  --for-type Either \
  --hole-index 0 \
  --in-file example/Either.ts \
  --out-file example/LeftBiasedEither.derived.ts
```

### Decompose type declarations

Assume we have a data type for an annotated abstract syntax tree (AST):

```ts
export type Expr<A>
  = { type: 'Number', ann: A, val: number }
  | { type: 'Plus',   ann: A, lhs: Expr<A>, rhs: Expr<A> }
  | { type: 'Times',  ann: A, lhs: Expr<A>, rhs: Expr<A> }
```

As the AST grows, it can be useful to model each case as its own type:

```ts
export type Expr<A>
  = NumberExpr<A>
  | PlusExpr<A>
  | TimesExpr<A>

export type NumberExpr = { type: 'Number', ann: A, val: number }
export type PlusExpr   = { type: 'Plus',   ann: A, lhs: Expr<A>, rhs: Expr<A> }
export type TimesExpr  = { type: 'Times',  ann: A, lhs: Expr<A>, rhs: Expr<A> }
```

We can still derive instances for Expr, so long as each type declaration it
depends on appears within the same file and is exported.

### Override the discriminator

In order to handle unions, we need a discriminator to switch on. Most of the
time we can determine this automatically; however, rarely, you may want to
override this. For example, in the following type, there are two possible
discriminators:

```ts
export type Foo<A>
  = { type: 'Bar', id: 1, value: A }
  | { type: 'Baz', id: 2, value: A }
```

Both `type` and `id` are valid discriminators. You can choose between them with

```sh
--discriminator type
--discriminator id
```

### Register an existing TypeLambda

Most of the commands will derive TypeLambda instances as necessary; however, if
you already have a TypeLambda you want to reuse, you can register it:

```sh
--type-lambda './example/List.derived#ListTypeLambda#List'
```

Limitations
-----------

- Currently, only relatively simple types are supported. We should expand
  support to tuples and other sorts of types, including function types.
- Effect's higher-kinded type (HKT) encoding restricts the arity of types this
  tool can derive instances for to just 2 or 3 type parameters.
- The tool does not check all the [requirements for legal instances][reqs] that
  it should; however, these could be added.

Developing
----------

Install, generate, and build everything as follows:

```
pnpm install
pnpm run "/^generate:.*/"
pnpm build
pnpm test
```

Related work
------------

This project is a loose port of [GHC's `DeriveFunctor`][ghc] and
Edward Kmett's recursion-schemes to TypeScript. It reuses type classes from
Effect and depends on its [HKT encoding][hkt].

[effect]: https://github.com/Effect-TS/effect/
[e_covariant]: https://effect-ts.github.io/effect/typeclass/Covariant.ts.html
[e_foldable]: https://effect-ts.github.io/effect/typeclass/Foldable.ts.html
[e_traversable]: https://effect-ts.github.io/effect/typeclass/Traversable.ts.html
[h_functor]: https://hackage.haskell.org/package/base/docs/Data-Functor.html
[h_foldable]: https://hackage.haskell.org/package/base/docs/Data-Foldable.html
[h_traversable]: https://hackage.haskell.org/package/base/docs/Data-Traversable.html
[recursion_schemes]: https://hackage.haskell.org/package/recursion-schemes
[reqs]: https://gitlab.haskell.org/ghc/ghc/-/wikis/commentary/compiler/derive-functor#requirements-for-legal-instances
[ghc]: https://gitlab.haskell.org/ghc/ghc/-/wikis/commentary/compiler/derive-functor
[hkt]: https://dev.to/effect/encoding-of-hkts-in-typescript-5c3
