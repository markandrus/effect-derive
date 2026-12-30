effect-derive
=============

Derive type class instances for your TypeScript data types, in the style of
Haskell's `deriving (Functor, Foldable, Traversable)`. You annotate a type;
the tool writes ordinary, readable TypeScript next to it.

The type classes are the ones you may know from Haskell, Scala or
[Effect][effect]. Below, `Foo` stands for your type.

| Type class | Functions | Haskell type class | Haskell functions |
|:---------- |:--------- |:------------------ |:----------------- |
| <ul><li>[Covariant](#covariant)</li><li>Functor</li></ul> | `mapFoo` | [Functor][h_functor] | `fmap` |
| [Foldable](#foldable) | <ul><li>`reduceFoo`</li><li>`reduceRightLazyFoo`</li></ul> | [Foldable][h_foldable] | <ul><li>`foldl'`</li><li>`foldr`</li></ul> |
| [Traversable](#traversable) | `traverseFoo` | [Traversable][h_traversable] | `traverse` |
| [Contravariant](#contravariant) | `contramapFoo` | [Contravariant][h_contravariant] | `contramap` |
| [Invariant](#invariant) | `imapFoo` | [Invariant][h_invariant] | `invmap` |
| <ul><li>[Bicovariant](#bicovariant)</li><li>Bifunctor</li></ul> | `bimapFoo` | [Bifunctor][h_bifunctor] | `bimap` |
| [Profunctor](#profunctor) | `dimapFoo` | [Profunctor][h_profunctor] | `dimap` |
| [BaseFunctor](#basefunctor) | <ul><li>the type `FooF`</li><li>`mapFooF`</li><li>`hyloFoo`</li></ul> | [`makeBaseFunctor`][recursion_schemes] | <ul><li>`fmap`</li><li>`hylo`</li></ul> |
| <ul><li>[Recursive](#recursive-and-corecursive)</li><li>[Corecursive](#recursive-and-corecursive)</li></ul> | <ul><li>`cataFoo`, `paraFoo`, `zygoFoo`, `histoFoo`</li><li>`anaFoo`, `apoFoo`, `futuFoo`</li></ul> | <ul><li>[Recursive][recursion_schemes]</li><li>[Corecursive][recursion_schemes]</li></ul> | <ul><li>`cata`, `para`, `zygo`, `histo`</li><li>`ana`, `apo`, `futu`</li></ul> |

Each class also gives you an instance in Effect's
[encoding of higher-kinded types][hkt], for code written against the type
classes. It works with Effect 3 and Effect 4, and without Effect.

Usage
-----

```sh
npm install @markandrus/effect-derive-runtime
npm install --save-dev @markandrus/effect-derive
```

Annotate a type with `// @derive`:

```ts
// src/These.ts
export type This<A> = { type: 'This'; a: A }
export type That<B> = { type: 'That'; b: B }
export type Both<A, B> = { type: 'Both'; a: A; b: B }

// @derive Functor, Foldable, Traversable
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

Run the tool over your sources:

```sh
npx effect-derive 'src/**/*.ts'
```

It writes `src/These.derived.ts` beside `src/These.ts`:

```ts
export function mapThese<A, B, B1>(self: These<A, B>, f: (a: B) => B1): These<A, B1> {
  switch (self.type) {
    case "This":
      return self
    case "That":
      return mapThat<B, B1>(self, f)
    case "Both":
      return mapBoth<A, B, B1>(self, f)
  }
}

// reduceThese, reduceRightLazyThese, traverseThese, TheseTypeLambda ...

export const TheseInstances = {
  Covariant: /*#__PURE__*/ makeCovariantAt<TheseTypeLambda>(mapThese<"Out1", "Target", "TargetB">),
  // Foldable, Traversable
}
```

```ts
import { mapThese, reduceThese, TheseInstances } from './These.derived.ts'

mapThese(these, n => n + 1)
reduceThese(these, 0, (sum, n) => sum + n)
TheseInstances.Covariant.map(these, n => n + 1) // or .map(n => n + 1)(these)
```

The plain functions take the value first. The methods of an instance are the
same functions made [`dual`][dual], as in Effect.

The output is plain code that the TypeScript compiler checks like any other.
Commit it, and run the tool with `--check` in CI to catch a stale file
(see [Generated files](#generated-files)).

### Packages

- `@markandrus/effect-derive` is the tool, a development dependency. It
  needs Node.js 22.
- `@markandrus/effect-derive-runtime` is what generated code imports: the
  type classes, instances for arrays, records, Map, Set, Promise and Task, and
  the recursion schemes. It has no dependencies and ships both ES modules and
  CommonJS. Keep the two packages at the same version.

Effect is an optional peer dependency (`>=3.0.0 <5`). The runtime declares
`TypeLambda` and `Kind` itself, structurally the same as `effect/HKT`, so a
TypeLambda or an instance of one library is one of the other. Only
`instances/Option` and `instances/Effect` import `effect`.

### Examples

- [example/These.ts](example/These.ts): Functor, Foldable, Traversable and Bifunctor.
- [example/Codec.ts](example/Codec.ts): Contravariant, Invariant and Profunctor.
- [example/Rule.ts](example/Rule.ts): a type that is Contravariant through a type from another file.
- [example/Peano.ts](example/Peano.ts): the smallest recursive type, with its base functor.
- [example/Expr.ts](example/Expr.ts): an annotated expression tree, mapped and folded.
- [example/Syntax.ts](example/Syntax.ts): expressions and statements as a family of mutually recursive types.

The generated file is next to each. [test/fixtures](test/fixtures) has one
small type for every shape of type the tool understands.

Type classes
------------

A class is derived over one type parameter of the type: the last one, as in
Haskell, unless [`over`](#derive) names another. Below it is called `A`.

Every class but BaseFunctor, Recursive and Corecursive also exports
`FooTypeLambda` and a member of `FooInstances`.

### Covariant

A type that can be mapped. `// @derive Functor` means the same.

#### `mapFoo`

```ts
function mapFoo<A, B>(self: Foo<A>, f: (a: A) => B): Foo<B>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Covariant`][e_typeclass] | `map` |
| Haskell | [`Functor`][h_functor] | `fmap` |

Laws:

- Identity: `map(x, a => a)` equals `x`.
- Composition: `map(map(x, f), g)` equals `map(x, a => g(f(a)))`.

`A` may occur wherever values are given out: in properties, and in the
results of functions. Where it is taken in, as a function parameter, derive
[Contravariant](#contravariant) or [Invariant](#invariant); the error says
which.

### Foldable

A type whose `A`s can be combined into one value.

#### `reduceFoo`

```ts
function reduceFoo<A, B>(self: Foo<A>, b: B, f: (b: B, a: A) => B): B
```

A strict fold from the left. It visits every `A`.

#### `reduceRightLazyFoo`

```ts
function reduceRightLazyFoo<A, B>(self: Foo<A>, b: () => B, f: (rest: () => B, a: A) => B): B
```

A lazy fold from the right. `f` gets the current `A` and a function that
folds the rest; nothing of the rest is visited unless `f` calls it. So a
fold can stop early, and can run on an infinite structure.

```ts
const firstNegative = reduceRightLazyFoo(foo, () => undefined, (rest, n) => (n < 0 ? n : rest()))
```

| Library | Class | `reduce` | `reduceRightLazy` |
|:------- |:----- |:-------- |:----------------- |
| Effect | [`Foldable`][e_typeclass] | `reduce` | none |
| Haskell | [`Foldable`][h_foldable] | `foldl'` | `foldr` |
| Cats | `Foldable` | `foldLeft` | `foldRight` |

`typeclass/Foldable` of the runtime has functions for any Foldable instance:
`toArray`, `combineMap` (Haskell's `foldMap`), and the lazy `find`, `some`,
`every`, `head` and `toIterable`.

Both folds visit the same `A`s in the same order, which is the order
`traverse` visits them in.

### Traversable

A type whose `A`s can each be given to a function with an effect, with the
results collected in the same shape.

#### `traverseFoo`

```ts
function traverseFoo<F extends TypeLambda>(F: Applicative<F>):
  <A, B, R, O, E>(self: Foo<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, Foo<B>>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Traversable`][e_typeclass] | `traverse` |
| Haskell | [`Traversable`][h_traversable] | `traverse` |

Laws: identity, naturality and composition, as in Haskell. `map` is
`traverse` with `IdentityApplicative`.

An Applicative is an object with `map`, `of` and `product`; one from
`@effect/typeclass` fits. The runtime has these:

| Module | Applicative | Runs `f` | Stops |
|:------ |:----------- |:-------- |:----- |
| `instances/Promise` | `PromiseApplicative` | on every `A` at once, without a limit | never; the first rejection rejects the result |
| `instances/Task` | `TaskApplicative` | one at a time, in order | at the first rejection |
| `instances/Effect` | `EffectApplicative` | one at a time, in order | at the first failure |
| `instances/Option` | `OptionApplicative` | in order | never; the result is `none` if any is |
| `instances/Identity` | `IdentityApplicative` | in order | never |

```ts
import { PromiseApplicative } from '@markandrus/effect-derive-runtime/instances/Promise'
import { TaskApplicative } from '@markandrus/effect-derive-runtime/instances/Task'

const users: Promise<Foo<User>> = traverseFoo(PromiseApplicative)(ids, fetchUser)
// A Task is a Promise that has not started: () => Promise<A>.
const inOrder: Promise<Foo<User>> = traverseFoo(TaskApplicative)(ids, id => () => fetchUser(id))()
```

For anything else, such as a limit on concurrency, pass an Applicative of
your own.

### Contravariant

A type that takes `A`s in, such as a predicate.

#### `contramapFoo`

```ts
function contramapFoo<A, B>(self: Foo<A>, f: (b: B) => A): Foo<B>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Contravariant`][e_typeclass] | `contramap` |
| Haskell | [`Contravariant`][h_contravariant] | `contramap` |

Laws: identity, and composition in reverse:
`contramap(contramap(x, f), g)` equals `contramap(x, b => f(g(b)))`.

### Invariant

A type that both takes `A`s in and gives them out, such as a codec.

#### `imapFoo`

```ts
function imapFoo<A, B>(self: Foo<A>, to: (a: A) => B, from: (b: B) => A): Foo<B>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Invariant`][e_typeclass] | `imap` |
| Haskell | [`Invariant`][h_invariant] | `invmap` |

Laws: identity, and composition of each of the two functions.

### Bicovariant

A type that can be mapped over two type parameters in one pass: the last
two, unless `over A, B` names others. `// @derive Bifunctor` means the same.

#### `bimapFoo`

```ts
function bimapFoo<A, B, C, D>(self: Foo<A, B>, f: (a: A) => C, g: (b: B) => D): Foo<C, D>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Bicovariant`][e_typeclass] | `bimap` |
| Haskell | [`Bifunctor`][h_bifunctor] | `bimap` |

Laws: identity and composition, in each parameter.

The instance is kept with those over the second parameter:
`FooInstances.Bicovariant`.

### Profunctor

A type that takes its first parameter in and gives its second out, as a
function does.

#### `dimapFoo`

```ts
function dimapFoo<A, B, C, D>(self: Foo<A, B>, f: (c: C) => A, g: (b: B) => D): Foo<C, D>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | none | |
| Haskell | [`Profunctor`][h_profunctor] | `dimap` |

Laws: identity; `f` composes as in `contramap` and `g` as in `map`.

Effect has no Profunctor, so the class is the runtime's own. Its TypeLambda
has the first parameter as its `In`, where the one for Covariant has it as
its `Out1`, so it is declared separately: `FooProfunctorTypeLambda`.

### TypeLambda

Every class declares the type-level name that its instances are indexed by.
`// @derive TypeLambda` declares it alone.

```ts
export interface TheseTypeLambda extends TypeLambda {
  readonly type: These<this["Out1"], this["Target"]>
}
```

The parameter a class is derived over is the `Target`; the ones before it
are the `Out1` and the `Out2`. A type with more parameters than that keeps
its first ones as parameters of the TypeLambda, and its instances are then
functions of them: `FooInstances.Covariant<K>()`.

To write an instance by hand, use `make` of the class's module in the
runtime, which takes the data-first function:
`make<FooTypeLambda>((self, f) => ...)`.

Recursion schemes
-----------------

These follow Edward Kmett's [recursion-schemes][recursion_schemes].

```ts
// example/Expr.ts

// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

### BaseFunctor

Declares the base functor of a recursive type: the same type with a new type
parameter where it referred to itself.

```ts
export type ExprF<Ann, X> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: X }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<X> }
  | { type: 'Let'; ann: Ann; name: string; value: X; body: X }
```

`ExprF` is Covariant over `X`: you get `mapExprF`, `ExprFTypeLambda` and
`ExprFInstances`. It is also Foldable and Traversable when its shape
allows: not when `X` ends up in the parameter or the result of a function
that takes arguments, which cannot be folded. Ask for one by name and it is
an error when the shape does not allow it:

```ts
// @derive BaseFunctor, Recursive, Corecursive
// @derive Traversable for ExprF
```

Bifunctor is asked for in the same way. It is over one of the type's own
parameters, the last unless `over` names another, and over `X`:

```ts
// @derive Bifunctor for ExprF over Ann
```

```ts
function bimapExprF<Ann, X, C, D>(self: ExprF<Ann, X>, f: (a: Ann) => C, g: (b: X) => D): ExprF<C, D>
function mapExprFOverAnn<Ann, X, B>(self: ExprF<Ann, X>, f: (a: Ann) => B): ExprF<B, X>
```

A type may recur through other types (`Term` holds `Stmt`s that hold
`Term`s). The base functor goes through the type aliases and interfaces on
the way, and comes with a copy of each, `TermF_Stmt<X>`. They must all have
the same type parameters. It does not look inside a class. So a reference
that is not a child, such as a pointer to the parent, stays as it is when a
class holds it. When you want to fold more than one of the types, declare a
[family](#families) instead.

### Recursive and Corecursive

#### `cataFoo`

```ts
function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B
```

Folds bottom-up. The algebra `alg` handles one layer, in which each child
has already been replaced by its result.[^carrier]

```ts
const size = (expr: Expr<unknown>): number =>
  cataExpr(expr, layer => reduceExprF(layer, 1, (total, child) => total + child))
```

#### `paraFoo`

```ts
function paraExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, [Expr<Ann>, B]>) => B): B
```

Folds like `cataExpr`. Each child of the layer is a pair: the original
child, and its result.

#### `zygoFoo`

```ts
function zygoExpr<Ann, H, B>(
  self: Expr<Ann>,
  helper: (layer: ExprF<Ann, H>) => H,
  main: (layer: ExprF<Ann, readonly [H, B]>) => B
): B
```

Runs two folds in one walk and returns the result of `main`. Each child of
its layer is a pair: the result of `helper`, and its own.

#### `histoFoo`

```ts
function histoExpr<Ann, B>(
  self: Expr<Ann>,
  alg: (layer: ExprF<Ann, Cofree<ExprFTypeLambda, never, never, Ann, B>>) => B
): B
```

Folds like `cataExpr`. Each child of the layer is a `Cofree`: its result,
and the layer that result was made from, and so on down.

#### `anaFoo`

```ts
function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann>
```

Unfolds from a seed. The coalgebra `coalg` makes one layer, with a seed
where each child goes.

#### `apoFoo`

```ts
function apoExpr<Ann, S>(
  seed: S,
  coalg: (seed: S) => ExprF<Ann, { seed: S } | { done: Expr<Ann> }>
): Expr<Ann>
```

Unfolds like `anaExpr`. Where each child goes, the layer has `{ seed }` to
go on from, or `{ done }` with a finished child.

#### `futuFoo`

```ts
function futuExpr<Ann, S>(
  seed: S,
  coalg: (seed: S) => ExprF<Ann, Free<ExprFTypeLambda, never, never, Ann, S>>
): Expr<Ann>
```

Unfolds like `anaExpr`. Where each child goes, the layer has a `Free`: a
seed as `Pure`, or a further layer as `Free`, so one step can make several.

#### `hyloFoo`

```ts
function hyloExpr<Ann, S, B>(seed: S, alg: (layer: ExprF<Ann, B>) => B, coalg: (seed: S) => ExprF<Ann, S>): B
```

Unfolds from a seed and folds the result, a layer at a time: no `Expr` is
built in between. It needs BaseFunctor alone.

#### The schemes

Each of these is the scheme of the same name, written out for one type.
The runtime has them all as functions of the instances,
`ExprInstances.Recursive<Ann>()` and `ExprInstances.Corecursive<Ann>()`.
`zip` and `hoist` belong to no one type, so they are there only:

```ts
import { zip } from '@markandrus/effect-derive-runtime/typeclass/Recursive'

const sizeAlg = (layer: ExprF<unknown, number>): number => reduceExprF(layer, 1, (total, child) => total + child)
const depthAlg = (layer: ExprF<unknown, number>): number => 1 + reduceExprF(layer, 0, Math.max)

// two algebras, in one walk
const [size, depth] = cataExpr(expr, zip(ExprInstances.Recursive<unknown>())(sizeAlg, depthAlg))
```

| Function | Module | What it does | recursion-schemes |
|:-------- |:------ |:------------ |:----------------- |
| `cata` | `typeclass/Recursive` | Folds bottom-up. | `cata` |
| `para` | `typeclass/Recursive` | A fold that also sees each original child: `[child, result]`. | `para` |
| `zygo` | `typeclass/Recursive` | A fold that also sees the result of a helper fold: `[helper, result]`. | `zygo` |
| `histo` | `typeclass/Recursive` | A fold that also sees every earlier result, as a `Cofree`. | `histo` |
| `zip` | `typeclass/Recursive` | Makes one algebra of two; its result is the pair of theirs. | none |
| `hoist` | `typeclass/Recursive` | Rebuilds a value as one of another type, a layer at a time. | `hoist` |
| `hylo` | `typeclass/Recursive` | An unfold then a fold, without the structure in between. | `hylo` |
| `ana` | `typeclass/Corecursive` | Unfolds from a seed. | `ana` |
| `apo` | `typeclass/Corecursive` | An unfold that may stop with a finished child: `{ seed }` or `{ done }`. | `apo` |
| `futu` | `typeclass/Corecursive` | An unfold that may make several layers at once, as a `Free`. | `futu` |

`hylo` takes the base functor's Covariant alone:
`hylo(ExprFInstances.Covariant)(alg, coalg)`. `Cofree` and `Free` are in
`data/Cofree` and `data/Free`.

A fold after a `map` is one fold, with no tree in between: map the layer
with `bimapExprF` (`// @derive Bifunctor for ExprF`) before the algebra
sees it.

```ts
// cataExpr(mapExpr(expr, f), alg), in one walk
cataExpr(expr, (layer: ExprF<A, B>) => alg(bimapExprF(layer, f, child => child)))
```

#### Folds with effects

There is no `cataM`. Fold to an effect instead: the algebra then gets its
children as effects that have not run, and decides when to run them.[^cataA]
To run them in order before the algebra, as `cataM` would, traverse the
layer:

```ts
import * as Effect from 'effect/Effect'
import { EffectApplicative } from '@markandrus/effect-derive-runtime/instances/Effect'

const evaluate = <Ann>(expr: Expr<Ann>): Effect.Effect<number, UnboundVariable> =>
  cataExpr(expr, (layer: ExprF<Ann, Effect.Effect<number, UnboundVariable>>) =>
    Effect.flatMap(traverseExprF(EffectApplicative)(layer, child => child), step)
  )

declare function step(layer: ExprF<unknown, number>): Effect.Effect<number, UnboundVariable>
```

### Families

A family folds several mutually recursive types at once, each to a result
type of its own. Declare a record that names the types, with `// @family`
above it:

```ts
// example/Syntax.ts
export type Expr =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: Expr; right: Expr }
  | { type: 'Block'; body: Stmt[]; result: Expr }

export type Stmt =
  | { type: 'Let'; name: string; value: Expr }
  | { type: 'Print'; expr: Expr }
  | { type: 'While'; cond: Expr; body: Stmt[] }

// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Syntax = { Expr: Expr; Stmt: Stmt }
```

Each property of `Syntax` is a sort. The sorts need no directive of their
own. Each gets a base functor over one record parameter `R`, which has the
result type for each sort:

```ts
export type SyntaxSorts = { Expr: unknown; Stmt: unknown }

export type SyntaxExprF<R extends SyntaxSorts> =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: R["Expr"]; right: R["Expr"] }
  | { type: 'Block'; body: R["Stmt"][]; result: R["Expr"] }

export type SyntaxStmtF<R extends SyntaxSorts> = /* ... */
```

#### The schemes, for a family

`cataSyntax` takes an algebra for each sort and returns a fold for each.
Say what each sort folds to, and the rest is inferred:

```ts
type Printed = { Expr: string; Stmt: ReadonlyArray<string> }

const print = cataSyntax<Printed>({
  Expr: layer => {
    switch (layer.type) {
      case 'Lit':
        return String(layer.value)
      case 'Var':
        return layer.name
      case 'Add':
        return `${layer.left} + ${layer.right}`
      case 'Block':
        return `{ ${[...layer.body.flat(), layer.result].join('; ')} }`
    }
  },
  Stmt: layer => /* ... */
})

print.Expr(expr) // a string
print.Stmt(stmt) // lines
```

`anaSyntax` is the same for unfolds, with a coalgebra for each sort.
`paraSyntax` and `apoSyntax` are `paraFoo` and `apoFoo` in the same way: a
child of the sort `Expr` is `[Expr, R["Expr"]]`, or `{ seed }` or `{ done }`
of that sort. So are `zygoSyntax`, `histoSyntax`, `futuSyntax` and
`hyloSyntax`, with `CofreeFamily` and `FreeFamily` for `Cofree` and `Free`.

Each base functor has `mapSyntaxExprF`, `reduceSyntaxExprF` and so on, which
take a function for each sort. The two records of result types are not
inferred; write them: `mapSyntaxExprF<R, R2>(layer, { Expr: f, Stmt: g })`.

`typeclass/RecursiveFamily` and `typeclass/CorecursiveFamily` have every
scheme of the table above for a family, as functions of
`SyntaxInstances.Recursive` and `SyntaxInstances.Corecursive`.

A family may have type parameters; every sort is then written at exactly
those (`Expr<Ann>`, `Stmt<Ann>`).

What can be derived
-------------------

`A` is the type parameter that a class is derived over. A type alias or an
interface can be derived when each place `A` occurs is one of these, in any
combination:

| `A` occurs in | Example | Covariant | Foldable | Traversable |
|:------------- |:------- |:---------:|:--------:|:-----------:|
| a property, at any depth | `{ a: A; deep: { deeper: A } }` | ✓ | ✓ | ✓ |
| a tuple | `[A, A]`, `readonly [string, ...A[]]` | ✓ | ✓ | ✓ |
| an array | `A[]`, `ReadonlyArray<A>` | ✓ | ✓ | ✓ |
| a record | `Record<string, A>`, `{ [key: string]: A }` | ✓ | ✓ | ✓ |
| the values of a Map | `Map<string, A>`, `ReadonlyMap<K, A>` | ✓ | ✓ | ✓ |
| a Set | `Set<A>`, `ReadonlySet<A>` | | ✓ | |
| a Promise | `Promise<A>` | ✓ | | |
| a member of a tagged union | `{ kind: 'one'; value: A } \| { kind: 'none' }` | ✓ | ✓ | ✓ |
| a member of an untagged union | `{ data: A; error?: never } \| { error: string; data?: never }` | ✓ | ✓ | ✓ |
| an intersection of object types | `Meta & { value: A }` | ✓ | ✓ | ✓ |
| another generic type of yours | `Tree<NonEmptyList<A>>` | ✓ | ✓ | ✓ |
| a nullable or optional property of the above | `Tree<A> \| null`, `values?: A[]` | ✓ | ✓ | ✓ |
| the result of a function without parameters | `() => Stream<A>` | ✓ | ✓ | ✓ |
| the result of any other function | `(key: string) => A` | ✓ | | |
| any other type | `Option<A>`, a class | with [`@instance`](#instance) | | |

A function parameter is where Contravariant, Invariant and Profunctor
apply.

The type may be recursive, mutually recursive, or recursive at a different
type argument (`Perfect<[A, A]>`). An interface may `extend` interfaces of
yours. Other type parameters may have constraints and defaults.

Anything else is an error that names the type and its location. The tool
never skips what it does not understand, and writes nothing when there is
an error:

```
effect-derive: Field "test": A occurs in a contravariant position (a function parameter, or a type that consumes it), so Predicate has no Covariant instance over it; derive Contravariant instead
    at src/Predicate.ts:2:40
```

### Unions

A union of object types needs a way to tell its members apart at runtime.
The tool looks for, in order:

1. a tag: a property with a different literal type in every member. It
   prefers `_tag`, `type`, `kind`, `tag`, `case` and `__typename`;
   [`@discriminator`](#discriminator) picks another. Strings, numbers,
   booleans, `null`, `undefined` and enum members can be tags.
2. a property that has a value in one member and is absent or `never` in
   the others (`{ data: A; error?: never } | { error: string; data?: never }`).
3. what the members are at runtime: `string | A[] | { value: A }`.

`A` itself next to something it cannot be told from, as in `A | null` or
`value?: A`, is an error unless you [allow it](#allow-unlawful).

Directives
----------

A directive is a `//` comment on the lines directly above an exported type
alias or interface, with no blank line in between. One that is misplaced or
misspelt is an error.

```ebnf
directive     = "//" "@" ( derive | instance | discriminator | "allow-unlawful" | "family" ) ;
derive        = "derive" classes [ "for" name ] [ "over" names ] [ "as" name ] ;
instance      = "instance" classes name [ "over" name ] "from" quote module "#" export quote ;
discriminator = "discriminator" property ;
classes       = class { "," class } ;
names         = name { "," name } ;
export        = name { "." name } ;
quote         = '"' | "'" ;
```

A `class` is one of the classes above, a `name` is an identifier, a
`property` has no spaces, and a `module` has no quotes and no `#`.

### `@derive`

`over` names the type parameter, when it is not the last. The first
derivation takes the type's name; another one for the same type needs `as`:

```ts
// @derive Functor, Foldable, Traversable
// @derive Functor, Foldable, Traversable over A as TheseLeft
// @derive Bifunctor
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

This exports `mapThese` and `TheseInstances` over `B`, `mapTheseLeft` and
`TheseLeftInstances` over `A`, and `bimapThese`.

`for` names the base functor of the type, and asks a class of it instead:
Functor, Foldable, Traversable or Bifunctor. See
[BaseFunctor](#basefunctor). It takes no `as`, and is not for a
[family](#families).

```ts
// @derive BaseFunctor, Recursive
// @derive Bifunctor for ExprF over Ann
export type Expr<Ann> = /* ... */
```

#### Several type parameters at once

Functor, Foldable and Traversable can be over several type parameters in
one pass. The functions take an object with a function for each:

```ts
// @derive Functor, Foldable, Traversable over A, B as TheseBoth
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

```ts
mapTheseBoth(these, { A: a => a.length, B: b => b + 1 })
```

You get the functions and no instances: a type class has one type
parameter.[^several]

#### Record parameters

A type parameter that is constrained to an object type is a record
parameter. A derivation over it is over its properties, each written
`P['Name']`, and its functions take a function for each. This is how a tree
that changes from one compiler pass to the next can be typed
([Trees that Grow][trees_that_grow]):

```ts
// @derive Functor, Foldable, Traversable
export type Term<P extends { Name: unknown; Type: unknown }> =
  | { type: 'Var'; name: P['Name']; is: P['Type'] }
  | { type: 'App'; fn: Term<P>; arg: Term<P>; is: P['Type'] }
```

```ts
const resolved: Term<Resolved> = mapTerm(parsed, { Name: resolve, Type: t => t })
```

A record parameter may be passed on whole to another of your types
(`Term<P>`), and not used in any other way.

### `@instance`

Registers an existing instance for a type that the tool cannot derive: a
class, or a type from a package. The classes are Covariant, Contravariant,
Invariant, Foldable and Traversable.

```ts
// @derive Functor, Foldable, Traversable
// @instance Functor, Foldable, Traversable Option from "@markandrus/effect-derive-runtime/instances/Option#OptionInstance"
export type Entry<A> = { key: string; value: Option<A> }
```

The export is an object with the methods of every class named; a dotted
path into an exported object works (`"./Box.ts#Box.instance"`). A relative
module is resolved from the annotated file. The directive applies to every
derivation in its file. One that nothing uses is an error.

### `@discriminator`

Chooses the tag of a union, when several properties would do.

### `@allow-unlawful`

```ts
// @derive Functor
// @allow-unlawful
export type Field<A> = { value: A | undefined; draft: A | string }
```

Accepts `A` where it shares a position with values it cannot be told from at
runtime: `A | null`, `A | undefined`, `value?: A`, `A | string`. The derived
functions leave those values alone and apply `f` to anything else. That
breaks the composition law when `A` is, or `f` returns, such a value:

```ts
mapField(mapField(field, () => undefined), () => 1).value // undefined
mapField(field, () => 1).value                             // 1
```

The directive covers the type it is above; above an interface, the
properties declared there, wherever they are inherited. `--allow-unlawful`
covers every type of a run.

### `@family`

Says that the record below is a [family](#families) of types. It goes with
`// @derive BaseFunctor`, and Recursive and Corecursive when wanted.

Command line
------------

```
Usage: effect-derive [options] <file.ts>...

Options:
  --allow-unlawful           Treat every type as if it had a "// @allow-unlawful" directive
  --check                    Do not write; exit with status 1 if any output is missing, stale or left over
  --header <line>            A line to put under the first line of every output; may be repeated
  --import-extension <ext>   Extension for imports of your sources: .ts, .js or none
  --out <pattern>            Where to write, with {dir} and {name} for the source file's directory and name
                             (default "{dir}/{name}.derived.ts")
  --tsconfig <path>          The tsconfig.json whose compiler options resolve imports
  --help                     Print this
  --version                  Print the version
```

A file argument may be a glob pattern in quotes, which the tool expands
itself. Files it wrote earlier are never read as sources, so a pattern may
match them.

Give the tool the same files every time. When a type refers to a type in
another file given in the same run, the output imports what that file
derives; otherwise it derives a private helper.

Without `--import-extension`, the output imports your sources with the
extension that the source file's own relative imports use; failing that,
the one your `tsconfig.json` asks for.

The same is available as functions of the package: `deriveFiles(paths,
options)` returns the `path` and `contents` of every output. It throws a
`DeriveErrors`, whose `errors` each have a `reason`, `file`, `line` and
`column`.

Generated files
---------------

- **Commit them, and run `effect-derive --check` in CI.** It writes nothing,
  and fails when an output is missing, stale, or left over from a type that
  no longer has a directive.
- **Keep formatters and linters away from them.** `--check` compares byte
  for byte. Ignore `*.derived.ts` in the tool's configuration, or have the
  comments that switch it off written into every file:
  `--header '/* eslint-disable */'`.
- The tool does not overwrite a file that it did not write. A run without
  `--check` removes an output whose source no longer has a directive.
- Calls between generated functions write their type arguments out
  (`mapThese<A, B>`), and instances are built from functions at fixed
  marker types (`mapThese<"Out1", "Target", "TargetB">`). The compiler then
  checks a generated file without inferring anything, which keeps large
  groups of types quick to check.

Limitations
-----------

- **Generated code recurses on the call stack.** A structure that is deep
  enough overflows it with a RangeError: on Node.js 23 with the default
  stack, somewhere between 1,250 and 9,000 levels, depending on the function
  and the type. Width does not count. `node --stack-size` raises the limit.
  There is no stack-safe mode.
- An object is rebuilt with a spread, so the result is a plain object: an
  instance of a class loses its prototype.
- `map(x, a => a)` is equal to `x`, not identical to it.
- `reduce` and `traverse` call a function without parameters to reach the
  `A`s behind it. That is what makes lazy structures work
  (`{ head: A; tail: () => Stream<A> }`), and it means a thunk with side
  effects runs.
- `map` over a `Promise<A>` is lawful only for functions that do not return
  a promise, because `then` flattens one.
- Mapped types, conditional types and the utility types built from them
  (`Partial`, `Pick`) are not understood where they mention `A`.
- `A` in two type arguments of a type that is not yours (`Map<A, A>`) is
  rejected.
- There is no Applicative or Monad to derive.
- On TypeScript 5.9 and 6.0, the `cata` and `ana` of a large family (around
  150 types) fail with TS2321, "Excessive stack depth comparing types".
  TypeScript 7 compiles them.

Developing
----------

```
pnpm install
pnpm generate    # regenerate example/ and test/fixtures/
pnpm typecheck
pnpm test
pnpm check       # lint and format
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is organised.

Related work
------------

The analysis follows [GHC's `DeriveFunctor`][ghc]: classify each field by
how the type parameter occurs in it, then generate each function as a fold
over that classification.

[^carrier]: The type of those results, `B`, is called the carrier of the
    algebra.
[^cataA]: recursion-schemes calls this style `cataA`, and leaves `cataM`
    out for the same reason: a fixed order of effects is not always the one
    you need.
[^several]: Haskell has no deriving for this either. The nearest is
    `deriveBifunctor` of the [bifunctors][h_bifunctors_th] package, for two
    parameters.

[effect]: https://github.com/Effect-TS/effect/
[hkt]: https://dev.to/effect/encoding-of-hkts-in-typescript-5c3
[dual]: https://effect.website/docs/code-style/dual/
[e_typeclass]: https://github.com/Effect-TS/effect/tree/main/packages/typeclass
[h_functor]: https://hackage.haskell.org/package/base/docs/Data-Functor.html
[h_foldable]: https://hackage.haskell.org/package/base/docs/Data-Foldable.html
[h_traversable]: https://hackage.haskell.org/package/base/docs/Data-Traversable.html
[h_contravariant]: https://hackage.haskell.org/package/base/docs/Data-Functor-Contravariant.html
[h_invariant]: https://hackage.haskell.org/package/invariant/docs/Data-Functor-Invariant.html
[h_bifunctor]: https://hackage.haskell.org/package/base/docs/Data-Bifunctor.html
[h_bifunctors_th]: https://hackage.haskell.org/package/bifunctors/docs/Data-Bifunctor-TH.html
[h_profunctor]: https://hackage.haskell.org/package/profunctors/docs/Data-Profunctor.html
[recursion_schemes]: https://hackage.haskell.org/package/recursion-schemes
[trees_that_grow]: https://www.microsoft.com/en-us/research/publication/trees-that-grow/
[ghc]: https://gitlab.haskell.org/ghc/ghc/-/wikis/commentary/compiler/derive-functor
