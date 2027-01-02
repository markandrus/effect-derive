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
| [Foldable](#foldable) | `reduceFoo` | [Foldable][h_foldable] | `foldl'` |
| [Traversable](#traversable) | `traverseFoo` | [Traversable][h_traversable] | `traverse` |
| [Contravariant](#contravariant) | `contramapFoo` | [Contravariant][h_contravariant] | `contramap` |
| [Invariant](#invariant) | `imapFoo` | [Invariant][h_invariant] | `invmap` |
| <ul><li>[Bicovariant](#bicovariant)</li><li>Bifunctor</li></ul> | `bimapFoo` | [Bifunctor][h_bifunctor] | `bimap` |
| [Bifoldable](#bifoldable) | `bireduceFoo` | [Bifoldable][h_bifoldable] | `bifoldl` |
| [Bitraversable](#bitraversable) | `bitraverseFoo` | [Bitraversable][h_bitraversable] | `bitraverse` |
| [Profunctor](#profunctor) | `dimapFoo` | [Profunctor][h_profunctor] | `dimap` |
| [BaseFunctor](#basefunctor) | <ul><li>the type `FooF`</li><li>`mcataFoo`, `mparaFoo`, `mzygoFoo`, `mhistoFoo`, `manaFoo`, `mapoFoo`, `mfutuFoo`</li><li>with `Functor for FooF`: `mapFooF`, `hyloFoo`, `elgotFoo`, `coelgotFoo`, `chronoFoo`</li></ul> | [`makeBaseFunctor`][recursion_schemes] | <ul><li>`mcata`, `mpara`, `mzygo`, `mhisto`, `mana`, `mapo`, `mfutu`</li><li>`fmap`</li><li>`hylo`, `elgot`, `coelgot`, `chrono`</li></ul> |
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

// reduceThese, traverseThese, TheseTypeLambda ...

export const TheseInstances = {
  Covariant: /*#__PURE__*/ makeCovariantAt<TheseTypeLambda>(mapThese<"Out1", "Target", "NewTarget">),
  // Foldable, Traversable
}
```

Import the functions and the instances from the generated file:

```ts
import { mapThese, reduceThese, TheseInstances } from './These.derived.ts'

mapThese(these, n => n + 1)
reduceThese(these, 0, (sum, n) => sum + n)
TheseInstances.Covariant.map(these, n => n + 1)  // or .map(n => n + 1)(these)
```

The generated functions take the value first, and so do the plain functions
of the runtime, such as `mapArray`. The methods of an instance are in
[`dual`][dual] form, as in Effect: they take the value first, or the other
arguments first and the value in a second call.

The generated file is plain TypeScript, and the compiler checks it like any
other file. Commit it (see [Generated files](#generated-files)).

### Packages

- `@markandrus/effect-derive` is the tool. Install it as a development
  dependency. It needs Node.js 22 or later.
- `@markandrus/effect-derive-runtime` is the library that generated code
  imports: the type classes, the recursion schemes, and instances for arrays,
  records, Map, Set, Promise and Task. It has no dependencies, and ships ES
  modules and CommonJS. Keep the two packages at the same version. With
  [`--vendor`](#a-copy-of-the-runtime-in-your-project), the tool copies the
  runtime into your project, and you do not install this package.

The runtime does not import `effect`. Its `TypeLambda` and `Kind` have the
structure of the ones in `effect/HKT`. Covariant, Contravariant, Invariant,
Bicovariant, Foldable, Traversable and Applicative are the same interfaces as
in `@effect/typeclass`, so an instance from either library is an instance of
the other's class. `@effect/typeclass` has no Bifoldable, Bitraversable or
Profunctor, so those three are the runtime's own. When you pass an instance
from one library to a function from the other, write the type argument out,
because the compiler does not infer it:
`traverseFoo<OptionTypeLambda>(Applicative)`. A generated file imports
`effect` only when your type holds an `Option` or an `Effect`.

### Examples

- [example/These.ts](example/These.ts): Functor, Foldable, Traversable, Bifunctor, Bifoldable and Bitraversable.
- [example/Codec.ts](example/Codec.ts): Contravariant, Invariant and Profunctor.
- [example/Rule.ts](example/Rule.ts): a type that is Contravariant through a type from another file.
- [example/Peano.ts](example/Peano.ts): the smallest recursive type, with its base functor.
- [example/Expr.ts](example/Expr.ts): an annotated expression tree, mapped and folded.
- [example/Syntax.ts](example/Syntax.ts): expressions and statements as a family of mutually recursive types.

Each example has its generated file next to it. [test/fixtures](test/fixtures)
has one small type for every shape of type that the tool supports.

Type classes
------------

A class is derived over one type parameter of the type. By default that is
the last one, as in Haskell. [`over`](#derive) names another. The sections
below call this type parameter `A`.

Each class in this section also exports the [TypeLambda](#typelambda) of the
type, `FooTypeLambda`, and adds its instance to the object `FooInstances`:
`FooInstances.Covariant`, for example. A method of an instance has the name
of the generated function without the name of the type: `map`, `bireduce`.

Every generated function visits the values of a structure in the order in
which the type declares them:

- the properties of an object type, from first to last
- the elements of an array or a tuple, from first to last

For `{ left: A; label: string; right: A[] }`, that is `left` and then each
element of `right`. A function over two type parameters, such as
`bireduceFoo`, visits the values of both in that one order. It does not
visit all of one before the other.

There is one exception. Suppose a property holds another type of yours, and
three or more type arguments of that type mention the type parameters.
`mapFoo` and `bimapFoo` then convert that property once for each of those
type arguments.

### Covariant

A type that can be mapped. `// @derive Functor` means the same as
`// @derive Covariant`.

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

### Foldable

A type whose `A`s can be combined into one value.

#### `reduceFoo`

```ts
function reduceFoo<A, B>(self: Foo<A>, b: B, f: (b: B, a: A) => B): B
```

A strict fold from the left over every `A`, in the order of `traverse`. It
is the instance's only method, as in Effect.

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Foldable`][e_typeclass] | `reduce` |
| Haskell | [`Foldable`][h_foldable] | `foldl'` |

The runtime module `typeclass/Foldable` has Effect's `toArray` and
`combineMap` (Haskell's `foldMap`), for any Foldable instance.

### Traversable

A type whose `A`s can each be passed to a function that returns an effect.
The results are collected into a structure of the same shape, in that effect.

#### `traverseFoo`

```ts
function traverseFoo<F extends TypeLambda>(F: Applicative<F>):
  <A, B, R, O, E>(self: Foo<A>, f: (a: A) => Kind<F, R, O, E, B>) => Kind<F, R, O, E, Foo<B>>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Traversable`][e_typeclass] | `traverse` |
| Haskell | [`Traversable`][h_traversable] | `traverse` |

Laws: identity, naturality and composition, as in Haskell. `traverse` with
`IdentityApplicative` returns the same as `map`.

The runtime has these Applicatives:

| Module | Applicative | Runs `f` | Stops |
|:------ |:----------- |:-------- |:----- |
| `instances/Promise` | `PromiseApplicative` | on every `A` at once, without a limit | never; the first rejection rejects the result |
| `instances/Task` | `TaskApplicative` | one at a time, in order | at the first rejection |
| `instances/Identity` | `IdentityApplicative` | in order | never |

```ts
const users: Promise<Foo<User>> = traverseFoo(PromiseApplicative)(ids, fetchUser)
// A Task is a Promise that has not started: () => Promise<A>.
const inOrder: Promise<Foo<User>> = traverseFoo(TaskApplicative)(ids, id => () => fetchUser(id))()
```

For anything else, such as a limit on concurrency, build an Applicative with
`make`. It takes `map`, `of` and `product`, and writes `imap`, `productMany`
and `productAll` with them. For one of Effect's types, pass Effect's own
functions. With `Effect.zip`, the effects run in order and stop at the first
failure:

```ts
import * as Applicative from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import { Effect, Option } from 'effect'

const OptionApplicative = Applicative.make<Option.OptionTypeLambda>({
  map: Option.map, of: Option.some, product: Option.product
})
const EffectApplicative = Applicative.make<Effect.EffectTypeLambda>({
  map: Effect.map, of: Effect.succeed, product: Effect.zip
})
```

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

Laws: identity and composition. Two calls of `imap` equal one call with the
two `to` functions composed and the two `from` functions composed. As in
Effect, a Covariant or Contravariant instance also has `imap`.

### Bicovariant

A type that can be mapped over two type parameters in one pass. By default
they are the last two. `over A, B` names others. `// @derive Bifunctor` means
the same as `// @derive Bicovariant`.

#### `bimapFoo`

```ts
function bimapFoo<A, B, C, D>(self: Foo<A, B>, f: (a: A) => C, g: (b: B) => D): Foo<C, D>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | [`Bicovariant`][e_typeclass] | `bimap` |
| Haskell | [`Bifunctor`][h_bifunctor] | `bimap` |

Laws: identity and composition, in each parameter.

The instance of a class over two type parameters is a member of
`FooInstances`, the object that holds the instances over the second of the
two type parameters. `FooInstances.Bicovariant` is next to
`FooInstances.Covariant`.

### Bifoldable

A type whose values of two type parameters can be combined into one value,
in one pass. The two type parameters are chosen as for
[Bicovariant](#bicovariant).

#### `bireduceFoo`

```ts
function bireduceFoo<A, B, C>(self: Foo<A, B>, b: C, f: (b: C, a: A) => C, g: (b: C, a: B) => C): C
```

A strict fold from the left over every `A` and every `B`, in the order in
which the structure holds them. `f` receives an `A`, and `g` a `B`.

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | none | |
| Haskell | [`Bifoldable`][h_bifoldable] | `bifoldl` |

### Bitraversable

A type that can be mapped over two type parameters with functions that
return effects, in one pass.

#### `bitraverseFoo`

```ts
function bitraverseFoo<F extends TypeLambda>(F: Applicative<F>):
  <A, B, C, D, R, O, E>(
    self: Foo<A, B>,
    f: (a: A) => Kind<F, R, O, E, C>,
    g: (a: B) => Kind<F, R, O, E, D>
  ) => Kind<F, R, O, E, Foo<C, D>>
```

It combines the effects in the order of `bireduceFoo`. The applicatives are
those of [Traversable](#traversable).

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | none | |
| Haskell | [`Bitraversable`][h_bitraversable] | `bitraverse` |

Laws: identity, naturality and composition, as for Traversable. A traversal
with `IdentityApplicative` returns what `bimapFoo` returns.

### Profunctor

A type that takes values of its first type parameter in and gives values of
its second out, as a function does.

#### `dimapFoo`

```ts
function dimapFoo<A, B, C, D>(self: Foo<A, B>, f: (c: C) => A, g: (b: B) => D): Foo<C, D>
```

| Library | Class | Function |
|:------- |:----- |:-------- |
| Effect | none | |
| Haskell | [`Profunctor`][h_profunctor] | `dimap` |

Laws: identity and composition. `f` composes as in `contramap`, and `g` as
in `map`.

The instance has a TypeLambda of its own, `FooProfunctorTypeLambda`, in
which the first type parameter is the `In`. In `FooTypeLambda`, which the
other classes use, that type parameter is the `Out1`.

### TypeLambda

A TypeLambda is a name for a generic type without its type arguments. The
type of an instance refers to it: `Covariant<TheseTypeLambda>`. Every class
declares the type's TypeLambda. `// @derive TypeLambda` declares only that.

```ts
export interface TheseTypeLambda extends TypeLambda {
  readonly type: These<this["Out1"], this["Target"]>
}
```

The type parameter that a class is derived over is the `Target`. The type
parameter before it is the `Out1`, and the one before that is the `Out2`. If
the type has more type parameters than that, the first ones become type
parameters of the TypeLambda itself. The instances are then functions that
you call with those type parameters: `FooInstances.Covariant<K>()`.

To write an instance by hand, use `make` from the class's module in the
runtime. It takes the function in its value-first form:
`make<FooTypeLambda>((self, f) => ...)`.

Recursion schemes
-----------------

The names follow Edward Kmett's [recursion-schemes][recursion_schemes].

```ts
// example/Expr.ts
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
// @derive Functor, Foldable, Traversable for ExprF
// @derive Bifunctor, Bifoldable, Bitraversable for ExprF
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

### BaseFunctor

Declares the base functor of a recursive type. The base functor is the same
type, with a new type parameter wherever the type referred to itself.

```ts
export type ExprF<Ann, X> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: X }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<X> }
  | { type: 'Let'; ann: Ann; name: string; value: X; body: X }
```

`// @derive BaseFunctor` declares the type `ExprF` and its
[TypeLambda](#typelambda), `ExprFTypeLambda`. It also generates the seven
[Mendler-style schemes](#mcatafoo-and-the-other-mendler-style-schemes),
`mcataExpr` to `mfutuExpr`, which need only the type `ExprF`. Their types
mention `Expr`, so the generated file imports it, and `Expr` must be
exported. Ask for each class of the base functor by name, in a directive
with `for ExprF`:

| Directive | The class is over | Functions | Instances |
|:--------- |:----------------- |:--------- |:--------- |
| `Functor, Foldable, Traversable for ExprF` | the children, `X` | `mapExprF`, `reduceExprF`, `traverseExprF` | `ExprFInstances.Covariant`, ... |
| `Bifunctor, Bifoldable, Bitraversable for ExprF` | `Ann` and the children | `bimapExprF`, `bireduceExprF`, `bitraverseExprF` | `ExprFInstances.Bicovariant`, ... |
| `Functor, Foldable, Traversable for ExprF over Ann` | `Ann` | `mapExprFOverAnn`, `reduceExprFOverAnn`, `traverseExprFOverAnn` | `ExprFOverAnnInstances.Covariant`, ... |

```ts
function mapExprF<Ann, X, B>(self: ExprF<Ann, X>, f: (a: X) => B): ExprF<Ann, B>
function bimapExprF<Ann, X, C, D>(self: ExprF<Ann, X>, f: (a: Ann) => C, g: (b: X) => D): ExprF<C, D>
function mapExprFOverAnn<Ann, X, B>(self: ExprF<Ann, X>, f: (a: Ann) => B): ExprF<B, X>
```

The tool reports an error when the shape of the type does not allow a class.
For example, a child in the result of a function that takes arguments cannot
be folded.

Bifunctor, Bifoldable and Bitraversable are over one type parameter of the
type and over the children. When the type has several type parameters,
`over` must name one of them: `// @derive Bifunctor for PairF over A`.

The instances over `Ann` alone are in a separate object,
`ExprFOverAnnInstances`, with the TypeLambda `ExprFOverAnnTypeLambda`. Both
names have `ExprFOverAnn` in them, as the names of the functions do. `over`
can also name
[several type parameters](#several-type-parameters-at-once) or a
[record parameter](#record-parameters). The functions then take an object of
functions for them, and there is no instance.

A type can refer to itself through other types. For example, a `Term` can
hold `Stmt`s that hold `Term`s. The base functor follows the recursion
through type aliases and interfaces, and the generated file has a copy of
each type on the way: `TermF_Stmt<X>`. The functions of each copy are
exported with it, such as `mapTermF_Stmt`. All of them must have the same
type parameters.

A member of the union that has no children, such as `Lit` in
`Lit | Neg | Add`, is not copied. It gets an alias of the same form,
`ExprF_Lit<X>`, which is `Lit`. Every named member of a base functor
therefore has a name `ExprF_Member<X>`, and so has every named member of a
sort of a [family](#families): `SyntaxF_Lit<R>`. Such an alias has no
functions. A type that is a member at two different lists of type arguments
(`Box<A>` and `Box<string>`) gets no alias, because one name cannot stand
for both.

The base functor does not look inside a class. If a reference to the type is
not a child, such as a pointer to the parent, hold it in a class, and the
base functor leaves it as it is. To fold more than one of the types, declare
a [family](#families) instead.

### Recursive and Corecursive

Every scheme needs `// @derive BaseFunctor`. The schemes that you get
depend on the other directives:

| Schemes | Directives |
|:------- |:---------- |
| `mcataFoo`, `mparaFoo`, `mzygoFoo`, `mhistoFoo`, `manaFoo`, `mapoFoo`, `mfutuFoo` | `BaseFunctor` |
| `hyloFoo`, `elgotFoo`, `coelgotFoo`, `chronoFoo` | `BaseFunctor` and `Functor for FooF` |
| `cataFoo`, `paraFoo`, `zygoFoo`, `histoFoo` | `BaseFunctor`, `Functor for FooF` and `Recursive` |
| `anaFoo`, `apoFoo`, `futuFoo` | `BaseFunctor`, `Functor for FooF` and `Corecursive` |

The Mendler-style schemes call no `map` and use no instance, as in
recursion-schemes, where they have no class constraint. Every other scheme
maps one layer with `mapFooF`, and the Recursive and Corecursive instances
hold the Covariant instance of the base functor.

| Function | In recursion-schemes | What it does |
| --- | --- | --- |
| [`cataFoo`](#catafoo) | `cata` | folds bottom-up |
| [`paraFoo`](#parafoo) | `para` | folds, and gives the algebra each child beside its result |
| [`zygoFoo`](#zygofoo) | `zygo` | folds with a helper fold, whose results the algebra sees |
| [`histoFoo`](#histofoo) | `histo` | folds, and gives the algebra the results of every level below |
| [`anaFoo`](#anafoo) | `ana` | unfolds from a seed |
| [`apoFoo`](#apofoo) | `apo` | unfolds, and can return a finished child |
| [`futuFoo`](#futufoo) | `futu` | unfolds, and can make several layers in one step |
| [`hyloFoo`](#hylofoo) | `hylo` | unfolds and folds in one pass |
| [`elgotFoo`](#elgotfoo) | `elgot` | `hylo` whose coalgebra can return the result |
| [`coelgotFoo`](#coelgotfoo) | `coelgot` | `hylo` whose algebra also sees the seed |
| [`chronoFoo`](#chronofoo) | `chrono` | `futu` and then `histo`, in one pass |
| [`mcataFoo`, `mparaFoo`, `mzygoFoo`, `mhistoFoo`](#mcatafoo-and-the-other-mendler-style-schemes) | `mcata`, `mpara`, `mzygo`, `mhisto` | the folds in the style of Mendler: the algebra is given the function that folds a child |
| [`manaFoo`, `mapoFoo`, `mfutuFoo`](#mcatafoo-and-the-other-mendler-style-schemes) | `mana`, `mapo`, `mfutu` | the unfolds in the style of Mendler |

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

Folds like `cataExpr`. Each child of the layer is the pair `[child, result]`.

#### `zygoFoo`

```ts
function zygoExpr<Ann, H, B>(
  self: Expr<Ann>,
  helper: (layer: ExprF<Ann, H>) => H,
  main: (layer: ExprF<Ann, readonly [H, B]>) => B
): B
```

Runs two folds in one walk and returns the result of `main`. Each child in
the layer that `main` receives is a pair: the result of `helper` for that
child, and the result of `main`.

#### `histoFoo`

```ts
type ExprCofree<Ann, B> = Cofree<ExprFTypeLambda, never, never, Ann, B>
function histoExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, ExprCofree<Ann, B>>) => B): B
```

Folds like `cataExpr`. Each child of the layer is a `Cofree`, which is a
record `{ head, tail }`. `head` is the child's result, and `tail` is the
layer that the result was computed from. The children of that layer are
`Cofree`s too, so the algebra can look any number of layers down.

#### `anaFoo`

```ts
function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann>
```

Unfolds from a seed. The coalgebra `coalg` makes one layer, with a seed in
the place of each child.

#### `apoFoo`

```ts
function apoExpr<Ann, S>(
  seed: S,
  coalg: (seed: S) => ExprF<Ann, { seed: S } | { done: Expr<Ann> }>
): Expr<Ann>
```

Unfolds like `anaExpr`, and can stop early. In the place of each child, the
layer has `{ seed }`, to continue unfolding from, or `{ done }`, a finished
child.

#### `futuFoo`

```ts
type ExprFree<Ann, S> = Free<ExprFTypeLambda, never, never, Ann, S>
function futuExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, ExprFree<Ann, S>>): Expr<Ann>
```

Unfolds like `anaExpr`, and can make several layers in one step. In the
place of each child, the layer has a `Free`: either a seed,
`{ type: 'Pure', value }`, or another layer, `{ type: 'Free', layer }`.

#### `hyloFoo`

```ts
function hyloExpr<Ann, S, B>(seed: S, alg: (layer: ExprF<Ann, B>) => B, coalg: (seed: S) => ExprF<Ann, S>): B
```

Unfolds from a seed and folds the result in the same pass, one layer at a
time. No `Expr` is built in between.

#### `elgotFoo`

```ts
// elgot :: Functor f => (f a -> a) -> (b -> Either a (f b)) -> b -> a
function elgotExpr<Ann, S, B>(
  seed: S,
  alg: (layer: ExprF<Ann, B>) => B,
  coalg: (seed: S) => { done: B } | { layer: ExprF<Ann, S> }
): B
```

Unfolds and folds like `hyloExpr`, and can stop early. For a seed, the
coalgebra returns `{ layer }`, a layer of seeds to go on from, or `{ done }`,
the result for that seed. These stand for the `Right` and the `Left` of
Haskell's `Either`, as `{ seed }` and `{ done }` do in `apoExpr`.

#### `coelgotFoo`

```ts
// coelgot :: Functor f => ((a, f b) -> b) -> (a -> f a) -> a -> b
function coelgotExpr<Ann, S, B>(
  seed: S,
  alg: (pair: [S, ExprF<Ann, B>]) => B,
  coalg: (seed: S) => ExprF<Ann, S>
): B
```

Unfolds and folds like `hyloExpr`. The algebra receives the pair
`[seed, layer]`: the folded layer, and the seed that it was made from.

#### `chronoFoo`

```ts
// chrono :: Functor f => (f (Cofree f b) -> b) -> (a -> f (Free f a)) -> a -> b
function chronoExpr<Ann, S, B>(
  seed: S,
  alg: (layer: ExprF<Ann, ExprCofree<Ann, B>>) => B,
  coalg: (seed: S) => ExprF<Ann, ExprFree<Ann, S>>
): B
```

Unfolds like `futuExpr` and folds like `histoExpr`, in the same pass. The
coalgebra can make several layers in one step, and the algebra can look any
number of layers down. The algebra is called once for each node, and the
coalgebra once for each seed.

#### `mcataFoo` and the other Mendler-style schemes

The `m` stands for Mendler-style, as in recursion-schemes. A Mendler-style
algebra receives the layer as it is, with the children still in it, and a
function `recur` that folds a child. It takes `recur` first and returns the
function of a layer, as the type in recursion-schemes reads:

```ts
function mcataExpr<Ann, B>(self: Expr<Ann>, alg: <Y>(recur: (child: Y) => B) => (layer: ExprF<Ann, Y>) => B): B
```

```ts
// mcata :: (forall y. (y -> c) -> f y -> c) -> Fix f -> c
const size = (expr: Expr<unknown>): number =>
  mcataExpr<unknown, number>(expr, recur => layer => reduceExprF(layer, 1, (total, child) => total + recur(child)))
```

The algebra decides which children are folded, and in which order. A child
that is not passed to `recur` is not visited. The scheme does not call
`mapExprF` and does not copy a layer: `layer` is the node itself.

The scheme calls the algebra once, before it folds anything, and calls the
function that the algebra returns for every node. What the algebra makes
from `recur` is therefore made once for a fold:

```ts
import type { Child } from '@markandrus/effect-derive-runtime/Types'

const size = (expr: Expr<unknown>): number =>
  mcataExpr<unknown, number>(expr, recur => {
    const add = (total: number, child: Child<typeof recur>): number => total + recur(child)
    return layer => reduceExprF(layer, 1, add)
  })
```

`Child<typeof recur>` is the type of a child, which the algebra cannot
write in another way here, because the scheme declares it. The algebra
cannot call `recur` before it returns: the function that `recur` calls
does not exist yet, and the call throws a ReferenceError.

Write the type arguments of the scheme (`mcataExpr<unknown, number>`) when
the algebra is written at the call. When the compiler has to infer one of
them, it reports that a `Y` is not assignable to `Y`. An algebra that is
declared apart from the call, with its own `<Y>`, needs no type arguments
at the call.

The algebra must work for children of any type `Y`. It therefore cannot
look into a child or build one, and the only children that it can pass to
`recur` are the children of the layer. That is why the fold always
finishes. To fold a node that you build on the spot, call the finished fold
on it: `size(node)`, not `recur(node)`.

The other Mendler-style schemes pass one more function. The functions come
first, in the order of recursion-schemes, and the function that is returned
takes the layer or the seed:

```ts
// mpara :: (forall y. (y -> c) -> (y -> Fix f) -> f y -> c) -> Fix f -> c
function mparaExpr<Ann, B>(
  self: Expr<Ann>,
  alg: <Y>(recur: (child: Y) => B, original: (child: Y) => Expr<Ann>) => (layer: ExprF<Ann, Y>) => B
): B

// mhisto :: (forall y. (y -> c) -> (y -> f y) -> f y -> c) -> Fix f -> c
function mhistoExpr<Ann, B>(
  self: Expr<Ann>,
  alg: <Y>(recur: (child: Y) => B, project: (child: Y) => ExprF<Ann, Y>) => (layer: ExprF<Ann, Y>) => B
): B

// mzygo :: (forall y. (y -> b) -> f y -> b) -> (forall y. (y -> c) -> (y -> b) -> f y -> c) -> Fix f -> c
function mzygoExpr<Ann, H, B>(
  self: Expr<Ann>,
  helper: <Y>(recur: (child: Y) => H) => (layer: ExprF<Ann, Y>) => H,
  main: <Y>(recur: (child: Y) => B, helper: (child: Y) => H) => (layer: ExprF<Ann, Y>) => B
): B

// mana :: (forall y. (x -> y) -> x -> f y) -> x -> Fix f
function manaExpr<Ann, S>(seed: S, coalg: <Y>(recur: (seed: S) => Y) => (seed: S) => ExprF<Ann, Y>): Expr<Ann>

// mapo :: (forall y. (Fix f -> y) -> (x -> y) -> x -> f y) -> x -> Fix f
function mapoExpr<Ann, S>(
  seed: S,
  coalg: <Y>(done: (value: Expr<Ann>) => Y, recur: (seed: S) => Y) => (seed: S) => ExprF<Ann, Y>
): Expr<Ann>

// mfutu :: (forall y. (f y -> y) -> (x -> y) -> x -> f y) -> x -> Fix f
function mfutuExpr<Ann, S>(
  seed: S,
  coalg: <Y>(embed: (layer: ExprF<Ann, Y>) => Y, recur: (seed: S) => Y) => (seed: S) => ExprF<Ann, Y>
): Expr<Ann>
```

- `mparaExpr`: `original(child)` is the child as an `Expr`, so the algebra
  can look at it.
- `mhistoExpr`: `project(child)` is the layer of the child. Its children can
  be passed to `recur` and to `project` in turn, so the algebra can look any
  number of layers down.
- `mzygoExpr`: `helper(child)` is the result of the helper fold for the child.
- `manaExpr`: the coalgebra calls `recur` with a seed to make each child.
- `mapoExpr`: `done(expr)` makes a child from a finished `Expr`.
- `mfutuExpr`: `embed(layer)` makes a child from a layer, so one step can
  make several layers.

No Mendler-style fold keeps results, as in recursion-schemes. An algebra
that calls `recur` twice on a child folds that child twice. `mhistoExpr`
does not keep results either: an algebra that asks for the result of a
grandchild computes it again, where `histoExpr` keeps it. Each call of
`helper` in `mzygoExpr` folds the child from the start.

A Mendler-style scheme with an algebra that maps the layer first is the
ordinary scheme:

```ts
// the same as cataExpr(expr, alg)
mcataExpr<Ann, B>(expr, recur => layer => alg(mapExprF(layer, recur)))
```

#### The schemes

Each generated function is the recursion scheme of the same name, written
out for one type. It recurses by itself, and calls `mapExprF` by name:

```ts
export function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B {
  return alg(mapExprF<Ann, Expr<Ann>, B>(self, child => cataExpr<Ann, B>(child, alg)))
}
```

The runtime has every scheme as a generic function that takes an instance,
`ExprInstances.Recursive<Ann>()` or `ExprInstances.Corecursive<Ann>()`. Use
those for an instance that you write by hand, or in code that is generic in
the type. They return the same results as the generated functions:

- `typeclass/Recursive` has `cata`, `para`, `zygo` and `histo`.
- `typeclass/Corecursive` has `ana`, `apo` and `futu`.
- `typeclass/Recursive` also has `hylo`, `elgot`, `coelgot` and `chrono`,
  which take only the Covariant instance of the base functor:
  `hylo(ExprFInstances.Covariant)(alg, coalg)`.
- `typeclass/Recursive` has `mcata`, `mpara`, `mzygo` and `mhisto`, and
  `typeclass/Corecursive` has `mana`, `mapo` and `mfutu`. They take a
  Recursive or a Corecursive instance like the other schemes, and use only
  its `project` or its `embed`.
- `data/Cofree` and `data/Free` have the types `Cofree` and `Free`. The
  generated file exports the aliases `ExprCofree` and `ExprFree` for them.

`typeclass/Recursive` also has two functions that are not generated for a
type. `zip` combines two algebras into one that returns both results as a
pair. recursion-schemes has no function for it. `hoist` converts a value
into a value of another type, one layer at a time:

```ts
import { zip } from '@markandrus/effect-derive-runtime/typeclass/Recursive'

const sizeAlg = (layer: ExprF<unknown, number>): number => reduceExprF(layer, 1, (total, child) => total + child)
const depthAlg = (layer: ExprF<unknown, number>): number => 1 + reduceExprF(layer, 0, Math.max)

// two algebras, in one walk
const [size, depth] = cataExpr(expr, zip(ExprInstances.Recursive<unknown>())(sizeAlg, depthAlg))
```

A `map` followed by a fold can be done as one fold, without building the
mapped tree in between. Map each layer with `bimapExprF` (from
`// @derive Bifunctor for ExprF`) before the algebra receives it:

```ts
// cataExpr(mapExpr(expr, f), alg), in one walk
cataExpr(expr, (layer: ExprF<A, B>) => alg(bimapExprF(layer, f, child => child)))
```

#### Folds with effects

There is no `cataM`. Fold to an effect instead. The algebra then receives
its children as effects that have not run yet, and it decides when to run
them.[^cataA] To run the children in order before the algebra, as `cataM`
would, traverse the layer with [`EffectApplicative`](#traversable):

```ts
const evaluate = <Ann>(expr: Expr<Ann>): Effect.Effect<number, UnboundVariable> =>
  cataExpr(expr, (layer: ExprF<Ann, Effect.Effect<number, UnboundVariable>>) =>
    Effect.flatMap(traverseExprF(EffectApplicative)(layer, child => child), step)
  )

declare function step(layer: ExprF<unknown, number>): Effect.Effect<number, UnboundVariable>
```

### Families

A family lets you fold several mutually recursive types at once, each to its
own result type. Declare a record type that names the types, and put
`// @family` above it:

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
// @derive Functor, Foldable for SyntaxF
export type Syntax = { Expr: Expr; Stmt: Stmt }
```

Each property of `Syntax` is called a sort. The sorts need no directives of
their own. Each sort gets a base functor with one record parameter, `R`,
which has the result type of every sort. `SyntaxF` is the record of the base
functors, and a directive with `for SyntaxF` asks for a class of all of
them:

```ts
export type SyntaxSorts = { Expr: unknown; Stmt: unknown }

export type SyntaxExprF<R extends SyntaxSorts> =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: R["Expr"]; right: R["Expr"] }
  | { type: 'Block'; body: R["Stmt"][]; result: R["Expr"] }

export type SyntaxStmtF<R extends SyntaxSorts> = /* ... */

export interface SyntaxF<R extends SyntaxSorts> {
  Expr: SyntaxExprF<R>
  Stmt: SyntaxStmtF<R>
}
```

#### The schemes, for a family

`cataSyntax` takes an algebra for each sort and returns a fold for each
sort. Write the type that each sort folds to as the type argument. The
compiler infers the rest:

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

print.Expr(expr)  // a string
print.Stmt(stmt)  // lines
```

`anaSyntax` does the same for unfolds, with a coalgebra for each sort. The
other schemes are generated for a family in the same way, from the same
directives as for one type: `paraSyntax`, `zygoSyntax`, `histoSyntax`,
`apoSyntax`, `futuSyntax`, `hyloSyntax`, `elgotSyntax`, `coelgotSyntax` and
`chronoSyntax`. In `paraSyntax`, a child of the sort `Expr` is the pair
`[Expr, R["Expr"]]`. In `apoSyntax`, it is `{ seed }` or `{ done }` for
that sort. `histoSyntax` and `futuSyntax` use
`SyntaxCofree<R>` and `SyntaxFree<R>`, which are aliases for the runtime's
`CofreeFamily` and `FreeFamily`.

Each generated function has one function for each sort, which calls the
`map` of that sort by name:

```ts
export function anaSyntax<R extends SyntaxSorts>(coalgs: {
  Expr: (seed: R["Expr"]) => SyntaxExprF<R>
  Stmt: (seed: R["Stmt"]) => SyntaxStmtF<R>
}): {
  Expr: (seed: R["Expr"]) => Expr
  Stmt: (seed: R["Stmt"]) => Stmt
} {
  const go = {
    Expr: (seed: R["Expr"]): Expr => mapSyntaxExprF<R, Syntax>(coalgs.Expr(seed), go),
    Stmt: (seed: R["Stmt"]): Stmt => mapSyntaxStmtF<R, Syntax>(coalgs.Stmt(seed), go)
  }
  return go
}
```

The Mendler-style schemes are generated for a family too. They come with
`// @family` and `// @derive BaseFunctor`, and need no other directive.
`recur` is a record with the fold of each sort. The scheme takes one
function, which takes `recur` and returns the algebra of each sort. The
function is generic in `Y`, the record of the types of the children:

```ts
const size = mcataSyntax<{ Expr: number; Stmt: number }>(recur => ({
  Expr: layer => (layer.type === 'Add' ? 1 + recur.Expr(layer.left) + recur.Expr(layer.right) : 1),
  Stmt: layer => (layer.type === 'Print' ? 1 + recur.Expr(layer.expr) : 1)
}))
```

```ts
export function mcataSyntax<R extends SyntaxSorts>(algs: <Y extends Opaque<keyof SyntaxSorts, Y>>(
  recur: { [K in keyof SyntaxSorts]: (child: Y[K]) => R[K] }
) => {
  Expr: (layer: SyntaxExprF<Y>) => R["Expr"]
  Stmt: (layer: SyntaxStmtF<Y>) => R["Stmt"]
}): {
  Expr: (self: Expr) => R["Expr"]
  Stmt: (self: Stmt) => R["Stmt"]
} {
  const go = { Expr: (self: Expr): R["Expr"] => steps.Expr(self), Stmt: (self: Stmt): R["Stmt"] => steps.Stmt(self) }
  const steps = algs<Syntax>(go)
  return steps
}
```

The scheme calls `algs` once, so the types of the children are the same
for the whole fold, and what the function makes from `recur` is made once.
`algs` cannot call a function of `recur` before it returns: that throws a
ReferenceError.

`Opaque`, of the runtime's `typeclass/CovariantFamily`, is the constraint
that keeps the children abstract: an algebra can neither look into a child
nor pass a node that it builds to `recur`. A constraint of `SyntaxSorts`
alone would not do that, because the compiler would read the type of a
child from it, and that type is `unknown`. The runtime's Mendler-style
schemes for a family declare `Y` in the same way.

A helper that the algebras share is declared beside them, where `recur` is
in scope. `Child`, of the runtime's `Types`, names the type of a child:

```ts
import type { Child } from '@markandrus/effect-derive-runtime/Types'

type Sizes = { Expr: number; Stmt: number }

const size = mcataSyntax<Sizes>(recur => {
  const add = (sum: number, stmt: Child<typeof recur.Stmt>): number => sum + recur.Stmt(stmt)
  return {
    Expr: layer => (layer.type === 'Block' ? layer.body.reduce(add, recur.Expr(layer.result)) : 1),
    Stmt: layer => (layer.type === 'While' ? layer.body.reduce(add, recur.Expr(layer.cond)) : 1)
  }
})
```

A helper that is declared elsewhere and folds children of one sort takes
the function of that sort, and one type parameter for the child:

```ts
const add =
  <C>(recur: (child: C) => number) =>
  (sum: number, child: C): number =>
    sum + recur(child)

const size = mcataSyntax<Sizes>(recur => {
  const addStmt = add(recur.Stmt)
  return {
    Expr: layer => (layer.type === 'Block' ? layer.body.reduce(addStmt, recur.Expr(layer.result)) : 1),
    Stmt: () => 1
  }
})
```

`recur` takes only a child of the layer. An algebra that builds a node and
wants it folded calls the finished fold. Give the fold a type, and refer to
it:

```ts
type Fold = { Expr: (self: Expr) => number; Stmt: (self: Stmt) => number }

const size: Fold = mparaSyntax<Sizes>((recur, original) => ({
  Expr: layer => {
    if (layer.type !== 'Add') return 1
    const block: Expr = { type: 'Block', body: [], result: original.Expr(layer.right) }
    return recur.Expr(layer.left) + size.Expr(block)
  },
  Stmt: layer => (layer.type === 'Print' ? recur.Expr(layer.expr) : 1)
}))
```

The fold does not exist while the function that is given to the scheme
runs, so read it inside an algebra, as above, and not beside the algebras.

Algebras that are declared elsewhere take the fold as a parameter, behind a
function, because the fold does not exist yet when they are made:

```ts
const algebras =
  (self: () => Fold): Parameters<typeof mparaSyntax<Sizes>>[0] =>
  (recur, original) => ({
    Expr: layer => /* ... self().Expr(block) ... */,
    Stmt: layer => /* ... */
  })

const size: Fold = mparaSyntax<Sizes>(algebras(() => size))
```

The runtime modules `typeclass/RecursiveFamily` and
`typeclass/CorecursiveFamily` have the same schemes as generic functions.
They take `SyntaxInstances.Recursive` or `SyntaxInstances.Corecursive`, and
`hylo`, `elgot`, `coelgot` and `chrono` take `SyntaxFInstances.Covariant`.
The Mendler-style schemes take the same instances, and use only the record
`project` or `embed`.
A family instance that you write by hand is the `map` of each sort: see
`make` of `typeclass/CovariantFamily`.

#### The classes of the base functors, for a family

`for SyntaxF` asks for a class of every base functor of the family. The
classes are the ones that the [base functor](#basefunctor) of one type can
have. Each base functor gets a function of its own, such as `mapSyntaxExprF`
and `reduceSyntaxExprF`. Each function takes an object with a function for
each sort:

- `reduce` skips a sort that the object leaves out.
- `map` needs a function for every sort. `identitySyntaxF<R>()` returns the
  object with the identity function for every sort. Spread it under the
  functions that change something.

The compiler does not infer the two records of result types of
`mapSyntaxExprF`, so write them out:

```ts
mapSyntaxExprF<R, R>(layer, { ...identitySyntaxF<R>(), Expr: simplify })
```

`SyntaxFInstances` holds the same functions, under the name of each sort:
`SyntaxFInstances.Covariant.map.Expr` is `mapSyntaxExprF`, and
`SyntaxFInstances.Foldable.reduce.Stmt` is `reduceSyntaxStmtF`. Code that is
generic in the sort indexes these records with the sort. The type
`SyntaxLayer<R, K>` is the base functor of the sort `K`. Write the type
arguments of the function out, because the compiler does not infer them
through `SyntaxLayer`:

```ts
function size<K extends keyof SyntaxSorts>(sort: K, layer: SyntaxLayer<Sizes, K>): number {
  return SyntaxFInstances.Foldable.reduce[sort]<Sizes, number>(layer, 1, { Expr: add, Stmt: add })
}
```

A scheme takes a record with a function for each sort. Call a function that
is generic in the sort, such as `size`, with the name of each sort:

```ts
const sizes = cataSyntax<Sizes>({
  Expr: layer => size('Expr', layer),
  Stmt: layer => size('Stmt', layer)
})
```

#### A family with type parameters

Every sort must be written with exactly the type parameters of the family:

```ts
// @family
// @derive BaseFunctor, Recursive
// @derive Functor, Bifunctor, Bifoldable for SqlF
export type Sql<P extends Phase> = { Expr: Expr<P>; Query: Query<P> }
```

The generated schemes take the type parameters first: `cataSql<P, Sizes>(algs)`
and `hyloSql<P, Seeds, Sizes>(algs, coalgs)`. The runtime's `hylo` takes a
type parameter of the family as a type parameter of the functor, after the
two records of carriers:
`hylo(SqlFInstances.Covariant)<Seeds, Sizes, never, never, P>(algs, coalgs)`.

Bifunctor, Bifoldable and Bitraversable are over a type parameter of the
family and the children. As for one type, `over` must name the type
parameter when the family has several. `P` is a
[record parameter](#record-parameters) here, so the functions take an object
for its properties and an object for the sorts:

```ts
// the number of `P['Column']` values in one layer, and in the layers below it
bireduceSqlQueryF<P, Counts, number>(layer, 0, { Column: n => n + 1 }, { Expr: add, Query: add })
SqlFInstances.Bifoldable.bireduce[sort]<P, Counts, number>(layer, 0, { Column: n => n + 1 }, { Expr: add, Query: add })
```

`bimap` needs a function for every key of both objects.
`identitySqlFOverP<P>()` returns the identity functions for the properties
of `P`, as `identitySqlF<R>()` does for the sorts:

```ts
bimapSqlQueryF<P, Sql<P>, P, Sql<P>>(query, { ...identitySqlFOverP<P>(), Column: rename }, identitySqlF<Sql<P>>())
```

`// @derive Functor for SqlF over P` gives the functions over `P` alone,
such as `mapSqlQueryFOverP`. When `over` names a type parameter that is not
a record parameter, the family also gets instances that hold those functions
under the name of each sort. For a family `Ast<Ann>`, they are in
`AstFOverAnnInstances`: `AstFOverAnnInstances.Covariant.map.Expr`.

A layer whose children are whole trees is a tree: `SqlLayer<P, Sql<P>, K>`
and `Sql<P>[K]` are assignable to each other.

What can be derived
-------------------

`A` is the type parameter that a class is derived over. A class can be
derived for a type alias or an interface when every occurrence of `A` is in
one of the places below. The places can be nested in any combination.

| `A` occurs in | Example | Covariant | Foldable | Traversable |
|:------------- |:------- |:---------:|:--------:|:-----------:|
| a property, at any depth | `{ a: A; deep: { deeper: A } }` | ✓ | ✓ | ✓ |
| a tuple | `[A, A]`, `readonly [string, ...A[]]` | ✓ | ✓ | ✓ |
| an array | `A[]`, `ReadonlyArray<A>` | ✓ | ✓ | ✓ |
| a record | `Record<string, A>`, `{ [key: string]: A }` | ✓ | ✓ | ✓ |
| the values of a Map | `Map<string, A>`, `ReadonlyMap<K, A>` | ✓ | ✓ | ✓ |
| a Set | `Set<A>`, `ReadonlySet<A>` | | ✓ | |
| a Promise | `Promise<A>` | ✓ | | |
| Effect's Option | `Option<A>` | ✓ | ✓ | ✓ |
| what an Effect succeeds with | `Effect<A, E, R>` | ✓ | | |
| a member of a tagged union | `{ kind: 'one'; value: A } \| { kind: 'none' }` | ✓ | ✓ | ✓ |
| a member of an untagged union | `{ data: A; error?: never } \| { error: string; data?: never }` | ✓ | ✓ | ✓ |
| an intersection of object types | `Meta & { value: A }` | ✓ | ✓ | ✓ |
| another generic type of yours | `Tree<NonEmptyList<A>>` | ✓ | ✓ | ✓ |
| a nullable or optional property of the above | `Tree<A> \| null`, `values?: A[]` | ✓ | ✓ | ✓ |
| the result of a function without parameters | `() => Stream<A>` | ✓ | ✓ | ✓ |
| the result of any other function | `(key: string) => A` | ✓ | | |
| any other type | `Chunk<A>`, a class | with [`@instance`](#instance) | | |

When `A` occurs in a function parameter, the type takes `A`s in. Derive
[Contravariant](#contravariant), [Invariant](#invariant) or
[Profunctor](#profunctor) instead. The error message says which one.

`Option` and `Effect` are the types of those names that the `effect` package
declares. The generated code calls Effect's own functions for them, such as
`Option.map`. Effect's other types, such as `Chunk`, `HashMap` and `Either`
or `Result`, need an [`@instance`](#instance) directive for now.

The type can be recursive or mutually recursive, and it can refer to itself
with a different type argument (`Perfect<[A, A]>`). An interface can extend
other interfaces of yours. The other type parameters can have constraints and
defaults.

Anything else is an error, which names the type and its location. The tool
never skips a type that it does not understand, and it writes no files when
there is an error:

```
effect-derive: Property "test": A occurs in a contravariant position (a function parameter, or a type that consumes it), so Predicate has no Covariant instance over it; derive Contravariant instead
    at src/Predicate.ts:2:40
```

### Unions

The generated code has to tell the members of a union apart at runtime. The
tool looks for a way to do that, in this order:

1. A tag: a property that is a literal or a union of literals in every
   member, with no value in two members. When several properties could be
   the tag, the tool tries `_tag`, `type`, `kind`, `tag`, `case` and
   `__typename` first, in that order. [`@discriminator`](#discriminator)
   chooses another. Strings, numbers, booleans, `null`, `undefined` and enum
   members can be tags. The literals can also come from a value, as in
   `(typeof names)[number]` and `keyof typeof table`.
2. A property that has a value in one member and is absent or `never` in
   the others (`{ data: A; error?: never } | { error: string; data?: never }`).
3. The kind of value that each member is at runtime, such as a string, an
   array or an object: `string | A[] | { value: A }`.

A bare `A` in a union with a value that it cannot be told apart from, as in
`A | null` or `value?: A`, is an error unless you
[allow it](#allow-unlawful).

Directives
----------

A directive is a `//` comment on a line directly above an exported type
alias or interface, with no blank line in between. A directive that is
misplaced or misspelt is an error.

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

`over` names the type parameter to derive over, when it is not the last one.
The exports of the first derivation are named after the type. Another
derivation for the same type needs a name of its own, which `as` gives it:

```ts
// @derive Functor, Foldable, Traversable
// @derive Functor, Foldable, Traversable over A as TheseLeft
// @derive Bifunctor
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

This exports `mapThese` and `TheseInstances` over `B`, `mapTheseLeft` and
`TheseLeftInstances` over `A`, and `bimapThese`.

`for` names the base functor of the type, and derives the class for the base
functor instead of for the type: `// @derive Functor, Foldable for ExprF`.
[BaseFunctor](#basefunctor) lists the classes that `for` takes, and what
`over` means with it. For a [family](#families), `for` names the record of
its base functors, such as `SyntaxF`. A directive with `for` cannot have
`as`.

#### Several type parameters at once

Functor, Foldable and Traversable can be derived over several type
parameters at once. The generated functions take an object with a function
for each type parameter:

```ts
// @derive Functor, Foldable, Traversable over A, B as TheseBoth
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

```ts
mapTheseBoth(these, { A: a => a.length, B: b => b + 1 })
```

You get the functions but no instances, because an instance is over one type
parameter.[^several]

#### Record parameters

A type parameter that is constrained to an object type is a record
parameter. A derivation over a record parameter is over its properties,
which the type refers to as `P['Name']`. The generated functions take an
object with a function for each property. Record parameters are one way to
type a tree that changes from one compiler pass to the next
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

Besides `P['Name']`, the only use of a record parameter that the tool
accepts is passing it whole to another of your types, as in `Term<P>`.

### `@instance`

Tells the tool to use an existing instance for a type that it cannot derive
for, such as a class or a type from a package. The classes can be Covariant,
Contravariant, Invariant, Foldable and Traversable.

```ts
// @derive Functor, Foldable
// @instance Functor, Foldable Chunk from "./instances.ts#ChunkInstance"
export type Entry<A> = { key: string; values: Chunk.Chunk<A> }
```

The export must be an object with the methods of every class that the
directive names, such as `"@effect/typeclass/data/Either#Traversable"`. A
dotted path into an exported object also works: `"./Box.ts#Box.instance"`. A
relative module path is resolved from the file that has the directive. The
directive applies to every derivation in its file, and it comes before a
built-in type such as `Option`. An `@instance` directive that no derivation
uses is an error.

### `@discriminator`

Chooses the property to use as the tag of a union, when more than one
property could be the tag: `// @discriminator id`.

### `@allow-unlawful`

```ts
// @derive Functor
// @allow-unlawful
export type Field<A> = { value: A | undefined; draft: A | string }
```

Accepts `A` in a union with values that cannot be told apart from an `A` at
runtime: `A | null`, `A | undefined`, `value?: A`, `A | string`. The derived
functions leave those values alone and apply `f` to everything else. This
breaks the composition law when `A` is one of those values, or when `f`
returns one:

```ts
mapField(mapField(field, () => undefined), () => 1).value  // undefined
mapField(field, () => 1).value                              // 1
```

The directive applies to the type that it is above. Above an interface, it
applies to the properties that the interface declares, including where other
interfaces inherit them. The command-line option `--allow-unlawful` applies
to every type in a run.

### `@family`

Marks the record type below it as a [family](#families). It needs
`// @derive BaseFunctor` above the same type. The two together generate the
base functors and the Mendler-style schemes of the family.

A type can be a sort of more than one family. A second family over some of
the sorts has its own base functors and schemes, so a fold of those sorts
takes no algebra for the others. A type that such a family goes through
without listing it is not a sort: it is copied into the layer, as a base
functor of one type copies a type that its recursion goes through.

Command line
------------

```
Usage: effect-derive [options] <file.ts>...

Writes <file>.derived.ts next to every file that has a type with a "// @derive" directive. A generated file imports
the functions that the other files of the run derive, so give the same files on every run.

Options:
  --allow-unlawful           Treat every type as if it had a "// @allow-unlawful" directive
  --check                    Write nothing; exit with status 1 if a generated file is missing, stale or left over
  --header <line>            Add a line below the first line of every generated file; may be repeated
  --import-extension <ext>   The extension for imports of your sources: .ts, .js or none (default: the extension
                             of the source file's own relative imports, or else the one your tsconfig.json needs)
  --out <pattern>            The path of the generated file, with {dir} and {name} for the directory and the name
                             of the source file (default "{dir}/{name}.derived.ts")
  --tsconfig <path>          The tsconfig.json whose compiler options resolve imports (default: the nearest one)
  --vendor <dir>             Copy the modules of the runtime that the generated files import into this directory,
                             as TypeScript sources, and import them from there by relative path
  --help                     Print this
  --version                  Print the version
```

A file argument can be a glob pattern. Put the pattern in quotes, and the
tool expands it itself. The tool never reads its own generated files as
sources, so a pattern can match them.

When a type refers to a type in a file that is not part of the run, the
generated file has private copies of that type's functions.

The package also exports the tool as functions. `deriveFiles(paths, options)`
returns the `path` and `contents` of every generated file. When there are
errors, it throws a `DeriveErrors`. Each of its `errors` has a `reason`,
`file`, `line` and `column`.

### A copy of the runtime in your project

`--vendor <dir>` removes the dependency on the runtime package. Use it for a
library that should have no dependencies.

```sh
npx effect-derive --vendor src/runtime 'src/**/*.ts'
```

The tool finds the runtime modules that the generated files of the run
import, and the modules that those import. It copies their TypeScript sources
into the directory, with the layout of the runtime: `src/runtime/HKT.ts`,
`src/runtime/typeclass/Covariant.ts`. The sources come from the tool's own
package, so only the tool has to be installed. A generated file then imports
`./runtime/typeclass/Covariant.js` where it would import
`@markandrus/effect-derive-runtime/typeclass/Covariant`. Your compiler builds
the copies with the rest of your sources.

- The copies import each other with the same extension as the generated
  files import your sources (`--import-extension`). When the files of a run
  would use different extensions, the tool asks you to give the option.
- Every copy starts with a line that names the tool, its version and the
  module: `// @generated by effect-derive 0.3.0 from
  @markandrus/effect-derive-runtime/HKT. Do not edit.` The tool manages only
  the files in the directory that start with this line. It rewrites them,
  and it removes one that no generated file needs any more. It never touches
  another file in the directory. When a file without the line is at the path
  of a module to copy, the run fails and writes nothing.
- `--check` compares the copies byte for byte, as it does
  [generated files](#generated-files). Ignore the directory in your
  formatter and your linter, or use `--header`, which applies to the copies
  too. The first run after you upgrade the tool rewrites every copy, because
  the first line has the version.
- The tool also writes `LICENSE.md` into the directory. Parts of the runtime
  are adapted from Effect, and the file has Effect's copyright notice. Keep
  it with the copies, and publish it when you publish them.
- Give the option to every run, with the same directory. A run without it
  writes generated files that import the package.

Generated files
---------------

- **Commit them, and run `effect-derive --check` in CI.** `--check` writes
  nothing. It fails when a generated file is missing, out of date, or left
  over from a source that no longer has a directive.
- **Keep formatters and linters away from them.** `--check` compares byte
  for byte. Ignore `*.derived.ts` in the configuration of your formatter and
  your linter. Or use `--header` to write a comment that switches them off
  into every generated file: `--header '/* eslint-disable */'`.
- The tool does not overwrite a file that it did not write. A run without
  `--check` deletes a generated file whose source no longer has a directive.
- Generated functions call each other with their type arguments written out
  (`mapThat<B, B1>(self, f)`), and instances are built from functions whose
  type arguments are fixed placeholder types
  (`mapThese<"Out1", "Target", "NewTarget">`). The compiler can then check a
  generated file without inferring anything, which keeps large groups of
  types quick to type-check.
- `map`, the functions like it (`contramap`, `imap`, `bimap`, `dimap`) and
  `traverse` rebuild an object as one object literal. When the object has an
  optional property that is rebuilt, they copy it with one spread and assign
  the new values to the copy, which takes less time than a literal with a
  second spread for each optional property:

  ```ts
  const out1 = { ...(self as Omit<typeof self, "left" | "kids">) } as Mutable<Node<B>>
  if (self.left !== undefined) out1.left = f(self.left)
  out1.kids = self.kids.map(a => f(a))
  return out1
  ```

  The cast names the properties that the statements below it assign. An
  object inside another value is written in the same way. Its type is then
  a path from the result type, which needs no import:

  ```ts
  hidden: self.hidden.map(x1 => {
    const out2 = { ...(x1 as Omit<typeof x1, "v" | "o">) } as Mutable<Unnameable<B>["hidden"][number]>
    out2.v = f(x1.v)
    if (x1.o !== undefined) out2.o = x1.o.map(a => f(a))
    return out2
  })
  ```

Limitations
-----------

- **Generated code and the recursion schemes of the runtime recurse on the
  call stack.** A structure that is nested deeply enough overflows the
  stack, with a RangeError. The depth at which that happens depends on the
  function, on the type and on the stack size of the JavaScript engine. Only
  depth counts, not width: a linked list of 10,000 cells is 10,000 levels
  deep, and an array of 10,000 elements is one. `node --stack-size` raises
  the limit. There is no stack-safe mode.
- The generated code rebuilds an object with a spread, so the result is a
  plain object. An instance of a class loses its prototype. The result has
  the properties of the original in the same order, and it lacks an optional
  property exactly when the original lacks it.
- `map(x, a => a)` is equal to `x`, but it is not always the same object.
- `reduce` and `traverse` call a function that has no parameters, to reach
  the `A`s in its result (`{ head: A; tail: () => List<A> | null }`). Such a
  function therefore runs during a fold, with any side effects that it has.
  A fold visits every `A`, so it cannot stop early.
- `map` over a `Promise<A>` is lawful only when `f` does not return a
  promise, because `then` flattens a promise that `f` returns.
- Mapped types, conditional types and the utility types built from them
  (`Partial`, `Pick`) are not supported where they mention `A`.
- The tool rejects `A` in two type arguments of a type that is not yours, as
  in `Map<A, A>`.
- The tool does not derive Applicative or Monad.

Developing
----------

See [CONTRIBUTING.md](CONTRIBUTING.md) for the commands and the code layout.

Related work
------------

The analysis follows [GHC's `DeriveFunctor`][ghc]. It classifies each
property by how the type parameter occurs in it, and then generates each
function as a fold over that classification.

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
[h_bifoldable]: https://hackage.haskell.org/package/base/docs/Data-Bifoldable.html
[h_bitraversable]: https://hackage.haskell.org/package/base/docs/Data-Bitraversable.html
[h_profunctor]: https://hackage.haskell.org/package/profunctors/docs/Data-Profunctor.html
[recursion_schemes]: https://hackage.haskell.org/package/recursion-schemes
[trees_that_grow]: https://www.microsoft.com/en-us/research/publication/trees-that-grow/
[ghc]: https://gitlab.haskell.org/ghc/ghc/-/wikis/commentary/compiler/derive-functor
