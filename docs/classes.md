Classes
=======

What each `// @derive` class generates, how to call it, and the laws it
obeys. For the type shapes a derivation accepts, see [types.md](types.md);
for BaseFunctor, Recursive and Corecursive, see
[recursion-schemes.md](recursion-schemes.md). The README defines the
[terms](../README.md#terms) used here.

| `@derive`                      | Function              | Haskell equivalent                       |
|:------------------------------ |:--------------------- |:---------------------------------------- |
| Covariant, or Functor          | `map`                 | [Functor][h_functor]                     |
| Contravariant                  | `contramap`           | [Contravariant][h_contravariant]         |
| Invariant                      | `imap`                | [Invariant][h_invariant]                 |
| Bicovariant, or Bifunctor      | `bimap`               | [Bifunctor][h_bifunctor]                 |
| Profunctor                     | `dimap`               | [Profunctor][h_profunctor]               |
| Foldable                       | `reduce`, `reduceRightLazy` | [Foldable][h_foldable]: `foldl'`, `foldr` |
| Traversable                    | `traverse`            | [Traversable][h_traversable]             |
| BaseFunctor                    | the type `ListF`, `mapListF`; with Functor, or for a family with type parameters, `bimapListF` and `mapListFOverA` | [`makeBaseFunctor`][recursion_schemes]; `Bifunctor (ListF)` |
| Recursive, Corecursive         | `cataList`, `anaList` | [recursion-schemes][recursion_schemes]: `cata`, `ana` |

What a generated file exports
-----------------------------

A generated file exports, for a type List:

- `mapList`, `reduceList`, `reduceRightLazyList` and `traverseList`, whichever
  you derived. They take the value first. `traverseList` takes an Applicative and
  returns the function: `traverseList(OptionApplicative)(xs, f)`.
- ListInstances, an object with a member for each class. Its methods are the
  same functions, and can also be called without the value, to get a
  function that waits for it: `ListInstances.Covariant.map(f)(xs)`.
- ListTypeLambda, the type-level name of List that instances are indexed by.

An instance is made by `makeAt` of the runtime from the function at literal
types that stand for any type, `makeCovariantAt<ListTypeLambda>(mapList<"A", "B">)`:
`"R"`, `"O"`, `"E"` and `"A"` for the `In`, `Out2`, `Out1` and `Target` of the
[TypeLambda](#typelambda), and `"B"` for what `f` returns. The compiler
checks such a line without inferring anything, which in a large group of
types that refer to one another is most of the time it takes. For an
instance that you write yourself, use `make` of the same module, which
takes the function as it is.

The output is ordinary code that the TypeScript compiler checks. An object is
rebuilt with a spread, `{ ...self, head: f(self.head) }`, which keeps the
fields a derivation is not about without listing them.

@derive
-------

```ts
// @derive Functor, Foldable, Traversable
// @derive Covariant over E as EitherLeft
// @derive Bifunctor over E, A
// @derive BaseFunctor, Recursive, Corecursive
```

The syntax is `// @derive <Class>, ... [over <Param>, ...] [as <Name>]`.
The classes are Covariant, which may be written Functor, Contravariant,
Invariant, Foldable, Traversable and TypeLambda (the TypeLambda alone; the
others declare it too); Bicovariant, which may be written Bifunctor, and
Profunctor, over two parameters; and BaseFunctor, Recursive and Corecursive,
which are described in [recursion-schemes.md](recursion-schemes.md).

A class is derived over a type parameter: the last one, as in Haskell,
unless `over` names another. The first derivation for a type takes the
type's name: List gives `mapList`, ListInstances and ListTypeLambda. One
over another type parameter of the same type must be named with `as`:

```ts
// @derive Functor, Foldable, Traversable
// @derive Functor, Foldable, Traversable over A as TheseLeft
export type These<A, B> = This<A> | That<B> | Both<A, B>
```

This exports `mapThese` and TheseInstances, over `B`, and `mapTheseLeft` and
TheseLeftInstances, over `A`. A class over two parameters is kept with the
instances over the second: `// @derive Bifunctor` adds `bimapThese` and
`TheseInstances.Bicovariant`.

`over` with several parameters and Covariant, Foldable or Traversable
derives over all of them at once; see
[Several type parameters at once](#several-type-parameters-at-once).

Where a directive may be written, and what happens to one that is misplaced
or misspelt, is in the [README](../README.md#directives).

Covariant
---------

`map` applies a function to every value of the type parameter's type and
keeps everything else. Covariant is Effect's name for the class; `// @derive
Functor` means the same.

```ts
export function mapList<A, B>(self: List<A>, f: (a: A) => B): List<B> {
  switch (self.type) {
    case "Nil":
      return self
    case "Cons":
      return { ...self, head: f(self.head), tail: mapList<A, B>(self.tail, f) }
  }
}
```

A call from one generated function to another names its type arguments, here
`mapList<A, B>`. TypeScript would infer them, but slowly in a large family
of types that refer to one another: it checks one of 150 types in a fifth of
a second with them, and in most of a minute without. The `map` of an array
names its one for the same reason, `self.args.map<Expr<B>>(...)`: the type
of the elements after mapping.

The laws: `map(x, a => a)` is equal to `x`, and `map(map(x, f), g)` is equal
to `map(x, a => g(f(a)))`. A derived `map` obeys them, with two exceptions
that are spelt out where they arise: a type derived with
[`@allow-unlawful`](types.md#allow-unlawful), and a
[Promise](#async-functions) mapped with a function that returns a promise.

A type can be Covariant when the type parameter occurs only in covariant
positions, where values are produced: in fields, and in the results of
functions. See
[Contravariant and Invariant](#contravariant-and-invariant) for the rest.

Foldable
--------

Foldable has two folds. `reduce` is the strict one from the left: it visits
every element. `reduceRightLazy` is the lazy one from the right: Haskell's
`foldr` and Cats' `foldRight`, with the accumulator first, as in `reduce` and
in JavaScript's `reduceRight`. The function gets a function `rest` that folds
what follows, and an element, and nothing that follows is looked at unless it
calls `rest`.

```ts
export function reduceRightLazyList<A, B>(self: List<A>, b: () => B, f: (b: () => B, a: A) => B): B {
  switch (self.type) {
    case "Nil":
      return b()
    case "Cons":
      return f(() => reduceRightLazyList<A, B>(self.tail, b, f), self.head)
  }
}
```

So a fold can stop early, and can work on a structure that has no end. An
`f` that calls `rest` before it returns recurses on the call stack, once for
each element, as in Haskell; use `reduce` to fold everything.
`typeclass/Foldable` has functions built on `reduceRightLazy` that do not:
`toIterable`, for a `for` loop that may `break`, and `find`, `some`, `every`
and `head`. They go from one element to the next without growing the stack,
so they work on a long List, where `reduceList` overflows, and on an infinite
Stream. It also has `toArray` and `combineMap`, which use `reduce`.
`combineMap` is Haskell's `foldMap` under the name it has in
`@effect/typeclass`: `combineMap(F)(M)(self, f)` maps every element into the
monoid `M`, an object with `empty` and `combine`, and combines the results.

```ts
import { find, toIterable } from '@markandrus/effect-derive-runtime/typeclass/Foldable'

const firstNegative = reduceRightLazyList(xs, () => undefined, (rest, n) => (n < 0 ? n : rest()))
find(ListInstances.Foldable)(xs, n => n < 0) // the same
for (const n of toIterable(StreamInstances.Foldable)(naturals)) if (n > 10) break
```

`reduce` and `reduceRightLazy` visit the same elements in the same order,
which is the order `traverse` visits them in.
[Lazy structures](recursion-schemes.md#lazy-structures) has the Stream type
used above.

Traversable
-----------

`traverse` runs a function that has an effect at every element and collects
the results in the same shape. What "an effect" means is up to the
Applicative you pass. The runtime has these:

| Module              | Applicative, and Monad        | A traversal with it                                 |
|:------------------- |:----------------------------- |:--------------------------------------------------- |
| `instances/Promise` | PromiseApplicative            | starts every call at once and awaits them all       |
| `instances/Promise` | TaskApplicative               | runs one call at a time, when asked                 |
| `instances/Effect`  | EffectApplicative             | builds one Effect that runs them in order           |
| `instances/Option`  | OptionApplicative             | is `none` if any call is                            |
| `instances/Identity`| IdentityApplicative           | is `map`                                            |

Each module has a Monad next to the Applicative (PromiseMonad, TaskMonad,
EffectMonad, OptionMonad, IdentityMonad), for
[folds and unfolds with effects](recursion-schemes.md#folds-and-unfolds-with-effects).

The laws are those of Haskell's Traversable: identity, naturality and
composition. The derived instances also agree with each other: `map` is
`traverse` with IdentityApplicative, and `reduce` visits what `traverse`
visits, in the same order.

### Async functions

```ts
import { PromiseApplicative, TaskApplicative } from '@markandrus/effect-derive-runtime/instances/Promise'
import { traverseTree } from './Tree.derived.ts'

declare const ids: Tree<string>
declare function fetchUser(id: string): Promise<User>

const users: Promise<Tree<User>> = traverseTree(PromiseApplicative)(ids, fetchUser)
```

`fetchUser` is called on every element before any of the promises is
awaited, so the requests run concurrently, as many as the tree has elements,
and the first rejection rejects the whole. To run them one after the other,
traverse with functions that have not been called yet, and call the result:

```ts
const inOrder: Promise<Tree<User>> = traverseTree(TaskApplicative)(ids, id => () => fetchUser(id))()
```

`map` over a Promise is lawful only when the function does not itself return
a promise, or any other object with a `then` method: `then` flattens one, so
the result, whose type says `Promise<Promise<B>>`, would be a `Promise<B>`
at runtime.

### Effect

For a limit on concurrency, retries or cancellation, use Effect:

```ts
import * as Effect from 'effect/Effect'
import { EffectApplicative } from '@markandrus/effect-derive-runtime/instances/Effect'

declare function getUser(id: string): Effect.Effect<User, NotFound, Database>

const users: Effect.Effect<Tree<User>, NotFound, Database> = traverseTree(EffectApplicative)(ids, getUser)
```

The effects run in order and the first failure stops the rest.

### An Applicative of your own

An Applicative of your own is an object with `map`, `of` and `product`; any
from `@effect/typeclass` fits, with its type argument written:
`traverseTree<OptionTypeLambda>(OptionInstances.Applicative)`. The
[README](../README.md#esm-and-commonjs) says why.

Contravariant and Invariant
---------------------------

A type that holds a function with parameters cannot be folded or traversed,
and which of the other classes it allows depends on the positions of `A`:

| `A` is                            | Class         | Function                                  |
|:--------------------------------- |:------------- |:----------------------------------------- |
| only in results                   | Covariant     | `map(self, f: (a: A) => B)`               |
| only in parameters                | Contravariant | `contramap(self, f: (b: B) => A)`         |
| in both                           | Invariant     | `imap(self, to: (a: A) => B, from: (b: B) => A)` |

A function `A => B` cannot turn a test on `A` into a test on `B`; that takes
a function the other way, which is what `contramap` is given. A type that
both produces and consumes `A` needs one each way.

```ts
// @derive Contravariant
export type Predicate<A> = { test: (a: A) => boolean }

// @derive Invariant
export type Codec<A> = { decode: (text: string) => A; encode: (value: A) => string }
```

```ts
export function contramapPredicate<A, B>(self: Predicate<A>, f: (b: B) => A): Predicate<B> {
  return { ...self, test: (a: B) => self.test(f(a)) }
}

export function imapCodec<A, B>(self: Codec<A>, to: (a: A) => B, from: (b: B) => A): Codec<B> {
  return { ...self, decode: (text: string) => to(self.decode(text)), encode: (value: B) => self.encode(from(value)) }
}
```

A parameter of a parameter is a result again, so a type that takes a
callback, `{ subscribe: (listener: (value: A) => void) => void }`, is
Covariant, as it is for GHC. A field of another type goes through that type's
`map`, `contramap` or `imap`, whichever it has: a `Predicate<A>` in a field
makes a type Contravariant, and one in a parameter makes it Covariant.
[Functions](types.md#functions) has what the tool requires of a function's
parameters, and [example/Functions.ts](../example/Functions.ts) has one of
each.

The laws are identity and composition, as for `map`. For `contramap` the
composition is in the opposite order: `contramap(contramap(x, f), g)` is
equal to `contramap(x, c => f(g(c)))`. For `imap`, `to` and `from` need not
undo each other for the laws to hold.

Bicovariant and Profunctor
--------------------------

Bicovariant maps two parameters at once, and Profunctor is for a type that
takes one in and gives the other out. Both are over the last two type
parameters, unless `over A, B` names two others.

```ts
// @derive Profunctor
export type Handler<Input, Output> = { name: string; run: (input: Input) => Output }

// Generated:
export function dimapHandler<Input, Output, C, D>(
  self: Handler<Input, Output>,
  f: (c: C) => Input,
  g: (b: Output) => D
): Handler<C, D> {
  return { ...self, run: (input: C) => g(self.run(f(input))) }
}
```

`dimap` and `bimap` go through the value once, and apply each function where
its parameter is. A field of another of your types with both parameters goes
through that type's own `bimap` or `dimap`, which the file has as a helper,
and one with a single parameter through its `map` or `contramap`. The laws
are identity and composition in each parameter: the first function of `dimap`
composes as in `contramap`, the second as in `map`.

Several type parameters at once
-------------------------------

`map`, `reduce` and `traverse` can be over several type parameters in one
pass. Name them with `over`, and the functions take an object with a
function for each, under the parameter's name:

```ts
// @derive Functor, Foldable, Traversable over Col, Fn as ScalarBoth
export type Scalar<Col, Fn> =
  | { type: 'Col'; ref: Col }
  | { type: 'Call'; fn: Fn; args: ReadonlyArray<Scalar<Col, Fn>> }
```

```ts
export function mapScalarBoth<Col, Fn, Col1, Fn1>(
  self: Scalar<Col, Fn>,
  f: { Col: (a: Col) => Col1; Fn: (a: Fn) => Fn1 }
): Scalar<Col1, Fn1> {
  switch (self.type) {
    case "Col":
      return { ...self, ref: f.Col(self.ref) }
    case "Call":
      return {
        ...self,
        fn: f.Fn(self.fn),
        args: self.args.map<Scalar<Col1, Fn1>>(x1 => mapScalarBoth<Col, Fn, Col1, Fn1>(x1, f))
      }
  }
}

export function reduceScalarBoth<Col, Fn, B>(
  self: Scalar<Col, Fn>,
  b: B,
  f: { Col?: (b: B, a: Col) => B; Fn?: (b: B, a: Fn) => B }
): B { /* ... */ }

export function traverseScalarBoth<F extends TypeLambda>(F: Applicative<F>) {
  return function go<Col, Fn, Col1, Fn1, R, O, E>(
    self: Scalar<Col, Fn>,
    f: { Col: (a: Col) => Kind<F, R, O, E, Col1>; Fn: (a: Fn) => Kind<F, R, O, E, Fn1> }
  ): Kind<F, R, O, E, Scalar<Col1, Fn1>> { /* ... */ }
}
```

The functions are the ones over a single type parameter with `f` made an
object:

- `map` and `traverse` need a function for every type parameter, because the
  type of the result follows from what they return. Write `x => x`, or
  `F.of` in a traversal, for one to leave alone.
- `reduce` and `reduceRightLazy` take a function for any of them, and pass
  over the values they have none for: the type of a fold's result is the
  accumulator's, and does not depend on which functions are given. The
  accumulator comes first, as always.
- The values are visited in the order of the fields, whichever parameter
  each belongs to, so `reduce` and `traverse` agree with each other and with
  the functions over a single type parameter, and `reduceRightLazy` visits
  them in the opposite order.
- There is no instance or TypeLambda: no class in the encoding is over more
  than two parameters. `bimap` is the instance for two. Derive over one type
  parameter as well, under another name, for the instances.
- Every one of the type parameters has to be in covariant positions only.
- A call from one generated function to another names its type arguments,
  as in `mapScalarBoth<Col, Fn, Col1, Fn1>(x1, f)` above;
  [Covariant](#covariant) says why.

A field of another of your types with several of the type parameters goes
through that type's own function over them, which the file has as a helper,
or imports from the output of the file that derives it. A type that is not
yours, such as `Map<Col, Fn>`, is mapped through its instances one argument
after the other, and cannot be folded or traversed here, because that would
visit all of one argument's values before the other's.

The same functions are derived for a record parameter, with
a function for each of its properties: the usual choice when a syntax
tree has many things that change; see
[Record parameters](types.md#record-parameters).
[example/Several.ts](../example/Several.ts) and
[example/Phase.ts](../example/Phase.ts) have one of each.

TypeLambda
----------

An instance is indexed by a TypeLambda, the type-level name of a type in
Effect's [encoding of higher-kinded types][hkt]. Every class declares one,
and `// @derive TypeLambda` declares it alone. `TypeLambda` and `Kind` are
imported from the runtime's `HKT`, which declares them as `effect/HKT` does:
one that is declared with either is one of the other.

```ts
export interface ListTypeLambda extends TypeLambda {
  readonly type: List<this["Target"]>
}

export interface TheseTypeLambda extends TypeLambda {
  readonly type: These<this["Out1"], this["Target"]>
}

export interface HandlerProfunctorTypeLambda extends TypeLambda {
  readonly type: Handler<this["In"], this["Target"]>
}
```

A TypeLambda has four type parameters, `In`, `Out2`, `Out1` and `Target`.
The type parameter that the class is derived over is the TypeLambda's
`Target`, and the others are its `Out1` and `Out2`. Profunctor declares a
TypeLambda of its own, HandlerProfunctorTypeLambda, because its first
parameter has to be the `In`, where the one for Covariant has it as the
`Out1`. Bicovariant uses the one that Covariant has, when the two have the
parameters in the same places.

### More type parameters than a TypeLambda has

Of the TypeLambda's four type parameters the derived classes use three, and
a Profunctor all four. A type with more type parameters than that keeps the
first ones as they are: they are the type's remaining type parameters, which
the TypeLambda carries as type parameters of its own, as Effect does for the
key of a record (`ReadonlyRecordTypeLambda<K>`). Its instances are then
functions of them:

```ts
// @derive Functor, Foldable, Traversable
export type Query<Tbl extends string, Col, Fn, Lit, Ann> = /* ... */
```

```ts
export interface QueryTypeLambda<Tbl extends string, Col> extends TypeLambda {
  readonly type: Query<Tbl, Col, this["Out2"], this["Out1"], this["Target"]>
}

export const QueryInstances = {
  Covariant: <Tbl extends string, Col>() => makeCovariantAt<QueryTypeLambda<Tbl, Col>>(
    mapQuery<Tbl, Col, "O", "E", "A", "B">
  ),
  // ...
}
```

```ts
QueryInstances.Covariant<'users', string>().map(query, f)
mapQuery(query, f) // the plain functions are as they are for any type
```

A type that fits is declared as before, with instances that are values. The
type parameter that is derived over is the `Target` wherever it stands among
the parameters, the last of the others are the `Out1` and the `Out2`, and
the first of them are the ones that the TypeLambda carries. A base functor has one parameter more than its type,
for the children, so its TypeLambda takes parameters of its own from three
on: `QueryFTypeLambda<Tbl, Col, Fn>`, and `QueryInstances.Recursive` is a
function of all five. A constraint is carried over, and cannot refer from a
type parameter that the TypeLambda carries to one that is its `Out2`, `Out1`
or `Target`. Another file's output
calls the plain functions of such a type, not its instances.
[example/Query.ts](../example/Query.ts) has five parameters.

@instance
---------

For a type the tool cannot see inside, such as a class or a type from a
package, point it at an instance you have written:

```ts
// @derive Functor, Foldable
// @instance Functor Box from "./Box.ts#BoxCovariant"
// @instance Foldable Box from "./Box.ts#BoxFoldable"
export type Crate<A> = { boxes: ReadonlyArray<Box<A>>; spare: Box<A> | null }
```

A directive for a type that nothing derived in the file refers to is an error.
The syntax is `// @instance <Class> <Type> [over <Param>] from "<module>#<export>"`,
one class per line. A relative module is resolved from the annotated file.
The class is one of Covariant, Contravariant, Invariant, Foldable and
Traversable. The export may be a dotted path into an exported object, such as
`"./List.derived.ts#ListInstances.Covariant"`, and must have the class's
methods; `make` in `typeclass/Foldable` gives a Foldable its
`reduceRightLazy` when it is given `reduce` alone. An `@instance` directive applies to
every derivation in its file, and takes precedence over everything else the
tool would use for that type. [example/Box.ts](../example/Box.ts) has such
instances written out.

When a type has no instance that the tool knows of, the error has the
`@instance` line to add:

```
effect-derive: No Covariant instance is known for WeakSet. Supply one with:
    // @instance Covariant WeakSet from "<module>#<export>"
    at src/Weak.ts:2:30
```

Laws
----

The laws above are tested, on the examples and on generated values, by
[test/laws.ts](../test/laws.ts) and
[test/example/laws.test.ts](../test/example/laws.test.ts). The first also
has the laws of Recursive and Corecursive: a fold with `embed` and an
unfold with `project` both give the structure back, and a fold of an unfold
is `hylo`.

Applicative and Monad
---------------------

The runtime has the classes Applicative (`typeclass/Applicative`) and Monad
(`typeclass/Monad`: an Applicative with `flatMap`), because `traverse` and
the schemes with effects take them, and instances of both for Promise, Task,
Effect, Option and Identity. There is no Applicative or Monad to derive; see
[ideas.md](ideas.md#deriving-applicative-and-monad) for why, and for the
cases where one could be.

[h_functor]: https://hackage.haskell.org/package/base/docs/Data-Functor.html
[h_foldable]: https://hackage.haskell.org/package/base/docs/Data-Foldable.html
[h_traversable]: https://hackage.haskell.org/package/base/docs/Data-Traversable.html
[h_contravariant]: https://hackage.haskell.org/package/base/docs/Data-Functor-Contravariant.html
[h_invariant]: https://hackage.haskell.org/package/invariant/docs/Data-Functor-Invariant.html
[h_bifunctor]: https://hackage.haskell.org/package/base/docs/Data-Bifunctor.html
[h_profunctor]: https://hackage.haskell.org/package/profunctors/docs/Data-Profunctor.html
[recursion_schemes]: https://hackage.haskell.org/package/recursion-schemes
[hkt]: https://dev.to/effect/encoding-of-hkts-in-typescript-5c3
