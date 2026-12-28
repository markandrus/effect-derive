Recursion schemes
=================

A recursion scheme separates how a recursive structure is walked from what
is done at each node. You write a function for a single layer, and a scheme
such as `cataExpr` applies it to the whole structure. This page covers the
classes BaseFunctor, Recursive and Corecursive, the schemes in the runtime,
mutually recursive types, families of types and lazy structures. For the
other classes, see [classes.md](classes.md); for the terms, the
[README](../README.md#terms).

Base functors
-------------

`// @derive BaseFunctor` declares the base functor of a recursive type: the
same type with every recursive occurrence replaced by a new type parameter.
Recursive and Corecursive add what connects the two. A type that does not
refer to itself has a base functor too, one that does not use its new
parameter, and its `cata` applies the algebra once. A base functor keeps
every type parameter of its type, in its place; one that it no longer
mentions is declared with an underscore, `TreeF<_A, X>`, so that a project
with `noUnusedParameters` compiles it.

```ts
// @derive Functor, Foldable, Traversable
// @derive BaseFunctor, Recursive, Corecursive
export type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

The second directive generates

```ts
export type ExprF<Ann, X> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: X }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<X> }
  | { type: 'Let'; ann: Ann; name: string; value: X; body: X }

export function cataExpr<Ann, B>(self: Expr<Ann>, alg: (layer: ExprF<Ann, B>) => B): B {
  return alg(mapExprF<Ann, Expr<Ann>, B>(self, child => cataExpr<Ann, B>(child, alg)))
}

export function anaExpr<Ann, S>(seed: S, coalg: (seed: S) => ExprF<Ann, S>): Expr<Ann> {
  return mapExprF<Ann, S, Expr<Ann>>(coalg(seed), next => anaExpr<Ann, S>(next, coalg))
}
```

along with `mapExprF`, ExprFTypeLambda and ExprFInstances (Covariant, and
Foldable and Traversable when the type's shape allows them), and two more
members of ExprInstances, Recursive and Corecursive. A child inside a
Promise, or inside a function that takes parameters, gives a base functor
with `map`, so `cata` and `ana` work, but without `reduce` and `traverse`,
so `cataM` and `anaM` do not. Nothing is printed about it, since nothing
that the directive asked for is missing.

Folds and unfolds
-----------------

A fold is one function, an algebra, that handles a single layer: one value
of the base functor, in which the children have already been replaced by
their results. The type of those results is the fold's carrier. `cataExpr`
is the catamorphism of Expr, which is the name for such a fold, and
`anaExpr` is the anamorphism, the unfold. `cataExpr` comes with Recursive
and `anaExpr` with Corecursive. Annotate the result of the function you
pass, and the rest is inferred:

```ts
type Env = Readonly<Record<string, number>>

const evaluate = (expr: Expr<unknown>): ((env: Env) => number) =>
  cataExpr(expr, (layer): ((env: Env) => number) => env => {
    switch (layer.type) {
      case 'Lit':
        return layer.value
      case 'Var':
        return env[layer.name]
      case 'Neg':
        return -layer.arg(env)
      case 'Add':
        return layer.args.reduce((sum, arg) => sum + arg(env), 0)
      case 'Let':
        return layer.body({ ...env, [layer.name]: layer.value(env) })
    }
  })
```

An unfold goes the other way: its function, a coalgebra, takes a seed and
returns one layer, with a seed where each child will be.

The schemes
-----------

`cataExpr` is `cata` and `anaExpr` is `ana`, written out for one type. The
other schemes are functions of the instances:

```ts
import { cata, para } from '@markandrus/effect-derive-runtime/typeclass/Recursive'

const size = cata(ExprInstances.Recursive<unknown>())<number>(layer =>
  ExprFInstances.Foldable.reduce(layer, 1, (total, child) => total + child)
)
```

`Recursive<unknown>()` says what the annotations are, which nothing else in
that expression would: write `Recursive<number>()` for an algebra that reads
them.

| Scheme   | Module                  | What it does                                                         |
|:-------- |:----------------------- |:-------------------------------------------------------------------- |
| `cata`   | `typeclass/Recursive`   | Folds bottom-up.                                                     |
| `para`   | `typeclass/Recursive`   | A fold whose steps also see the original substructure.               |
| `histo`  | `typeclass/Recursive`   | A fold whose steps also see every earlier result, as a Cofree.       |
| `zygo`   | `typeclass/Recursive`   | A fold whose steps also see the results of a helper fold.            |
| `hylo`   | `typeclass/Recursive`   | An unfold followed by a fold, without the structure in between.      |
| `hoist`  | `typeclass/Recursive`   | Rebuilds a structure as one of another type, a layer at a time.      |
| `ana`    | `typeclass/Corecursive` | Unfolds from a seed.                                                 |
| `apo`    | `typeclass/Corecursive` | An unfold that may stop early with a finished substructure.          |
| `futu`   | `typeclass/Corecursive` | An unfold whose steps may produce several layers at once, as a Free. |

`zip`, in `typeclass/Recursive`, is not a scheme: it makes one algebra of
two. See [Two folds in one walk](#two-folds-in-one-walk).

Three of them have a form with effects in a monad, named with an `M` and in
the same module: `cataM`, `hyloM` and `anaM`. See
[Folds and unfolds with effects](#folds-and-unfolds-with-effects).

[test/example/recursion.test.ts](../test/example/recursion.test.ts) has an
evaluator, a pretty-printer written with `para`, Fibonacci with `histo`, and
unfolds; [test/typeclass/schemes.test.ts](../test/typeclass/schemes.test.ts)
has each scheme on a hand-written instance. Recursive is not tied to derived
types: a `number` unrolls into Option, for instance. `hylo` needs only the
base functor's Covariant:

```ts
const factorial = hylo(ListFInstances.Covariant)(
  (layer: ListF<number, number>) => (layer.type === 'Nil' ? 1 : layer.head * layer.tail),
  (n: number): ListF<number, number> => (n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
)
```

### Free and Cofree

`data/Cofree` and `data/Free` are the types that `histo` and `futu` hand to
their steps.

Two folds in one walk
---------------------

`zip` makes one algebra of two that do not know of each other. Its result is
the pair of theirs:

```ts
import { zip, zygo } from '@markandrus/effect-derive-runtime/typeclass/Recursive'

const total = (layer: ListF<number, number>): number => (layer.type === 'Nil' ? 0 : layer.head + layer.tail)
const count = (layer: ListF<number, number>): number => (layer.type === 'Nil' ? 0 : 1 + layer.tail)

const both = zip(ListInstances.Recursive<number>())(total, count)
const [sum, length] = cataList(list, both)
```

What it returns is an ordinary algebra: for `cataList`, for `cata`, or for
another `zip`. Three are `zip(T)(zip(T)(a, b), c)`, whose result is
`[[A, B], C]`.

`zygo` is for two folds of which one needs the other. It takes a helper
algebra and a main one, which sees each child as the pair of the helper's
result and its own, and returns the main result alone:

```ts
const isEven = (layer: ListF<number, boolean>): boolean => layer.type === 'Nil' || !layer.tail

// The elements with an even number of elements after them.
const everyOther = zygo(ListInstances.Recursive<number>())(
  isEven,
  (layer: ListF<number, readonly [boolean, ReadonlyArray<number>]>): ReadonlyArray<number> => {
    if (layer.type === 'Nil') return []
    const [even, rest] = layer.tail
    return even ? [layer.head, ...rest] : rest
  }
)
```

The helper is an algebra of its own, to test and to use alone, and its type
keeps it from depending on the main one. One `cata` with a record as its
carrier does the same work: use that when the two are written together.

A [family](#families-of-types) has both in `typeclass/RecursiveFamily`, with
an algebra for each sort. The two records of carriers have to be written:

```ts
import { type Algebras, zip, zygo } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'

type Count = { Expr: number; Stmt: number }
type Names = { Expr: ReadonlyArray<string>; Stmt: ReadonlyArray<string> }

const both = cataSyntax(zip(SyntaxInstances.Recursive)<Count, Names>(size, names))
const [n, read] = both.Expr(expr)

// How many blocks read a name. layer.result is [ReadonlyArray<string>, number]: what each fold gives for the child.
const blocks = zygo(SyntaxInstances.Recursive)<Names, Count>(names, {
  Expr: layer => {
    if (layer.type === 'Add') return layer.left[1] + layer.right[1]
    if (layer.type !== 'Block') return 0
    const reads = [...layer.body, layer.result].some(([names]) => names.length > 0)
    return (reads ? 1 : 0) + layer.body.reduce((sum, [, n]) => sum + n, layer.result[1])
  },
  Stmt: layer => {
    if (layer.type === 'While') return layer.body.reduce((sum, [, n]) => sum + n, layer.cond[1])
    return layer.type === 'Let' ? layer.value[1] : layer.expr[1]
  }
})
```

`Algebras` is the type of such a record, and `Zipped<Sorts, A, B>` that of
the paired carriers. The functor's type arguments follow the family in
`Algebras`, in the order of its Recursive instance:
`Algebras<Syntax, SyntaxFTypeLambda, never, never, never, Count>`.

Each node costs a pair. A layer is also copied, once by `zygo` for the
helper and twice by `zip`, besides the copy that every fold makes.

When a carrier is a function, as in `evaluate` [above](#folds-and-unfolds),
the fold only builds the functions, and calling the one at the root goes as
deep as the tree does. No scheme changes that, with effects or without.

Changing the type parameter in the same pass
--------------------------------------------

A type that derives Functor next to BaseFunctor also gets `bimapExprF`, the
`bimap` of its base functor, as in Haskell: it maps the annotations and the
children of one layer, with what `mapExpr` takes and then what `mapExprF`
takes. A fold after a `map` is then one fold, with no tree in between:
`cata(alg)` after `map(f)` is `cata` with `alg` after `bimap` with `f` and
the identity (Haskell's `first f`).

```ts
const width = (span: Span): number => span.to - span.from
const total = (layer: ExprF<number, number>): number =>
  ExprFInstances.Foldable.reduce(layer, layer.ann, (sum, child) => sum + child)

// cataExpr(mapExpr(expr, width), total)
cataExpr(expr, (layer: ExprF<Span, number>): number => total(bimapExprF(layer, width, child => child)))

// mapExpr(expr, width), with hoist of typeclass/Recursive: a fold that only rebuilds each layer
hoist(ExprInstances.Recursive<Span>(), ExprInstances.Corecursive<number>())(layer =>
  bimapExprF(layer, width, child => child)
)(expr)
```

Where `map` takes a record, for several type parameters or for the
properties of a [record parameter](types.md#record-parameters), `bimap`
takes that record first.

The base functors of a [family](#families-of-types) that has type
parameters get `bimap` from the family itself, for every sort and whatever
the sorts derive: the record says what the type parameters are. It is over
all of them, with a function for one, a record for several or for the
properties of a record parameter, and then a function for each sort. In
[example/Sql.ts](../example/Sql.ts), with the record `resolve` that
`mapSelect` takes, a fold sees every layer resolved:

```ts
const databases = cataSql<Parsed, Databases>({
  Expr: layer => algs.Expr(bimapSqlExprF(layer, resolve, { Expr: e => e, Table: t => t, Select: s => s })),
  // and the same for Table and Select, with bimapSqlTableF and bimapSqlSelectF
})
```

With `bimap` comes the map over the first of the two alone, which changes
what one layer has of the type's own parameters and leaves its children as
they are (Haskell's `first`). It is named as any function over a type
parameter that is not the last: `mapExprFOverAnn(layer, width)`,
`mapSqlExprFOverP(layer, resolve)`. No function is needed for the children.

For a single type, `bimapExprF` is over what the `map` under the type's own
name is over, not one named with `as`. It rebuilds a layer once, whatever it
takes. Over one type parameter it is also `ExprFInstances.Bicovariant`; with
a record there is no instance, only the function.

A family whose base functors are not Covariant in its type parameters, with
one of them in a function's parameter or in another position that `map` is
not derived for, gets neither function for any sort, and no error, since no
directive asked for them. The same goes for a family with a record parameter next to
other type parameters, and for one with a type parameter that has another
constraint.

Folds and unfolds with effects
------------------------------

`cataM`, `anaM` and `hyloM` are `cata`, `ana` and `hylo` with steps that
return their result inside a monad. Each takes the base functor's
Traversable and a Monad (`typeclass/Monad`: an Applicative with `flatMap`),
and is the scheme with `map` replaced by `traverse` and `flatMap`. The
runtime has Monads for Option, Identity, Promise, Task and Effect; `make` in
`typeclass/Monad` builds one for anything else that has a `flatMap`. In
Identity each is the scheme without effects. The order of the effects is
fixed:

- `cataM` runs the effects of the children, left to right, and then the
  algebra's: post-order.
- `anaM` runs the coalgebra at a seed, and then unfolds its children left to
  right: pre-order.
- `hyloM` runs the coalgebra at a seed, then each child completely, left to
  right, and then the algebra. No structure is built in between; every
  effect of the unfold and then every effect of the fold is `cataM` after
  `anaM`, which builds it.

This is the order of `foldFixM`, `unfoldFixM` and `refoldM` in Haskell's
[data-fix][data_fix], of Scala's [Matryoshka][matryoshka] and
[droste][droste], and of [compdata][compdata].

`anaM` and `hyloM` build one
call on another for every layer, so in a monad that runs at once, such as
Identity or Option, a deep enough unfold overflows the stack, as the schemes
without effects do.

```ts
import * as Option from 'effect/Option'
import { OptionMonad } from '@markandrus/effect-derive-runtime/instances/Option'
import { anaM } from '@markandrus/effect-derive-runtime/typeclass/Corecursive'

// Counts down to zero, and fails on a negative seed.
const countdown = anaM(ListInstances.Corecursive<number>(), ListFInstances.Traversable, OptionMonad)(
  (n: number): Option.Option<ListF<number, number>> =>
    n < 0 ? Option.none() : Option.some(n === 0 ? { type: 'Nil' } : { type: 'Cons', head: n, tail: n - 1 })
)
```

The tests use `anaM` with fast-check's Arbitrary as the monad, to generate
recursive values of bounded size.

### Another order of effects

Haskell's [recursion-schemes][recursion_schemes] has none of the three, on
purpose: a fixed order is a choice, and not always the one you need. For
another order, use plain `cata` with a carrier that is itself an effect. The
algebra then receives the effects of the children before they have run, and
decides when to run them, and whether to (recursion-schemes calls this
`cataA`):

```ts
import type { Task } from '@markandrus/effect-derive-runtime/instances/Promise'

// The first element that is accepted. The head is asked before the tail has run, and the tail only runs when
// the head is refused; `cataM` would have run the whole tail first.
const find = <A>(list: List<A>, accept: (a: A) => Promise<boolean>): Task<A | undefined> =>
  cataList(list, (layer): Task<A | undefined> => async () => {
    if (layer.type === 'Nil') return undefined
    return (await accept(layer.head)) ? layer.head : layer.tail()
  })
```

Only these three schemes have a form with effects. Those of `para`, `apo`,
`histo` and `futu` are left out, because libraries disagree on them or do
not have them. There is none of `zygo` either.

Mutually recursive types
------------------------

When the recursion goes through other types, each of them gets a copy in
which it is cut as well:

```ts
// @derive BaseFunctor, Recursive, Corecursive
export type Even<A> = { type: 'Zero' } | { type: 'SuccEven'; head: A; tail: Odd<A> }

export type Odd<A> = { type: 'SuccOdd'; head: A; tail: Even<A> }
```

generates `EvenF<A, X>`, whose tail is an `EvenF_Odd<A, X>`, whose tail is
`X`. One layer of Even is then an Even together with the Odd inside it, and
the algebra sees both at once: `layer.tail.tail` is the result for the next
Even. There is one carrier, for Even; Odd gets no fold of its own from this
directive. This goes through any number of types, as far as it takes
to come back to the one with the directive. The types on the way must all
have the same type parameters and refer to one another at exactly those.

Families of types
-----------------

A family gives every one of its types a base functor and a carrier of its
own.
Declare it as a record that names its types, with `// @family` above it:

```ts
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

Each property of the record is a sort: one of the types that the family is
folded at, under the name it has there. The directive is what makes the
record a family, never its shape: without `// @family`, the same lines
derive the base functor of the record itself, as for any type. The sorts
need no directive of their own.

Each sort gets a base functor: the sort with every reference to a sort
replaced by the carrier of that sort. The carriers are the properties of one
type parameter, a record with something for each sort:

```ts
export type SyntaxSorts = { Expr: unknown; Stmt: unknown }

export type SyntaxExprF<R extends SyntaxSorts> =
  | { type: 'Lit'; value: number }
  | { type: 'Var'; name: string }
  | { type: 'Add'; left: R["Expr"]; right: R["Expr"] }
  | { type: 'Block'; body: R["Stmt"][]; result: R["Expr"] }

export type SyntaxStmtF<R extends SyntaxSorts> =
  | { type: 'Let'; name: string; value: R["Expr"] }
  | { type: 'Print'; expr: R["Expr"] }
  | { type: 'While'; cond: R["Expr"]; body: R["Stmt"][] }
```

A sort is its own base functor at the family: `Expr` and
`SyntaxExprF<Syntax>` are assignable to each other, with no wrapper and no
cast. A base functor has the functions of a type with
[a record parameter](types.md#record-parameters), which take a function for
each sort: `mapSyntaxExprF`, `reduceSyntaxExprF`,
`reduceRightLazySyntaxExprF` and `traverseSyntaxExprF`, and the same for
Stmt. Given a whole tree, `mapSyntaxExprF(expr, ...)` with `expr: Expr`,
the `map` does not infer the carriers: write the type arguments, or
annotate the value as a layer, `SyntaxExprF<Syntax>`.

### Folding a family

`cataSyntax` takes an algebra for each sort and gives a fold for each. Say
what each sort folds to, as a record of carriers, and everything else is
inferred:

```ts
/** An expression is printed on one line, and a statement on one or more. */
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
  Stmt: layer => {
    switch (layer.type) {
      case 'Let':
        return [`let ${layer.name} = ${layer.value}`]
      case 'Print':
        return [`print(${layer.expr})`]
      case 'While':
        return [`while (${layer.cond}) {`, ...layer.body.flat().map(line => `  ${line}`), '}']
    }
  }
})

print.Expr(expr) // a string
print.Stmt(stmt) // lines
```

In the algebra of Expr, `layer.body` is the lines of each statement and
`layer.left` is a string. The record cannot be left out: the algebras refer
to one another's results, and TypeScript does not work the record out from
what they return. It can also be written on the parameters, as
`(layer: SyntaxExprF<Printed>) => ...` for each algebra. Both forms are
tested on TypeScript 5.6 and 7.

`anaSyntax` is the unfold: a coalgebra for each sort, from a seed to one
layer with seeds in it, and `anaSyntax<{ Expr: number; Stmt: string }>(...)`
says what the seed of each sort is.

`cataSyntax` and `anaSyntax` give a function for each sort, where `cataExpr`
of a single type takes the value first, because a family has several types
to start from.

### The schemes of a family

The runtime has every scheme for a family, in `typeclass/RecursiveFamily`
(`cata`, `para`, `histo`, `zygo`, `hylo`, `hoist`, and `cataM`, `hyloM`) and
`typeclass/CorecursiveFamily` (`ana`, `apo`, `futu`, and `anaM`). They take
the instances that the directive generates, and the record of carriers or
of seeds:

```ts
import { para } from '@markandrus/effect-derive-runtime/typeclass/RecursiveFamily'

// The additions whose left side is a literal. layer.left is [Expr, number]: the child and its result.
const count = para(SyntaxInstances.Recursive)<{ Expr: number; Stmt: number }>({
  Expr: layer =>
    layer.type === 'Add' ? (layer.left[0].type === 'Lit' ? 1 : 0) + layer.left[1] + layer.right[1] : 0,
  Stmt: layer => (layer.type === 'Print' ? layer.expr[1] : 0)
})
```

A step of `para` sees a child of each sort paired with the child itself; one
of `zygo` sees [the results of two folds](#two-folds-in-one-walk); one of
`histo` sees the result of a child with the layer it was made from, as
`CofreeFamily` in `data/Cofree`; one of `apo` gives `{ seed }` or `{ done }`
with a finished structure of the child's sort; one of `futu` gives a
`FreeFamily` (`data/Free`). The schemes with effects take
`SyntaxFInstances.Traversable` and a Monad, and run their effects in
[the order of the schemes for one type](#folds-and-unfolds-with-effects).
`hylo` and `hyloM` take the instances of the base functors alone,
`SyntaxFInstances.Covariant` or `.Traversable`.

`SyntaxFInstances` has a `map` and a `traverse` for each sort. Called on
their own, they do not infer the two records, which are then written out:
`SyntaxFInstances.Covariant.map.Expr<never, never, never, From, To>(layer, f)`.
The generated `mapSyntaxExprF` infers them.

### Even and Odd, both ways

[example/EvenOdd.ts](../example/EvenOdd.ts) has the base functor of Even
alone, and [example/Parity.ts](../example/Parity.ts) declares the two as a
family:

```ts
// @family
// @derive BaseFunctor, Recursive, Corecursive
export type Parity<A> = { Even: Even<A>; Odd: Odd<A> }
```

```ts
// One layer is an Even and the Odd inside it; one carrier.
const sum = cataEven<number, number>(even, layer =>
  layer.type === 'Zero' ? 0 : layer.head + layer.tail.head + layer.tail.tail
)

// Each has a base functor and a carrier of its own.
const sums = cataParity<number, { Even: number; Odd: { even: number; odd: number } }>({
  Even: layer => (layer.type === 'Zero' ? 0 : layer.head + layer.tail.even),
  Odd: layer => ({ even: layer.tail, odd: layer.head })
})
```

Use the base functor of one type when the fold is about that type and the
others are only on the way: there is one function to write, and the
instances are the ordinary Recursive and Corecursive. Use a family when the
types fold to different things, when a pass has to start from any of them,
or when a pass handles one sort itself and leaves the others to the `map`
of their base functors.

### The rules

- Every property of the record is a sort, and is written as a type alias or
  an interface of yours at the type parameters of the family:
  `{ Expr: Expr<P>; Stmt: Stmt<P> }` in `Syntax<P>`. The sorts have the type
  parameters of the family, and refer to one another at exactly those. The
  base functors keep them, before the record: `SqlExprF<P, R>` in
  [example/Sql.ts](../example/Sql.ts), where `P` is a
  [record parameter](types.md#record-parameters).
- A type of yours that is not a sort and leads to one is part of the base
  functors that it is in, as it is for a single type: it is copied with `R`
  in it, as `SyntaxF_Body<R>`, and the copy is private to the generated
  file. To handle its layers yourself, with a carrier of its own, make it a
  sort: add it to the record of the family. The type itself needs no
  directive.
- A sort that no sort refers to is allowed. Its base functor does not
  mention it, and nothing calls its algebra but its own fold.
- A sort that stands directly in a union next to another sort or an object
  type, as in `type Table = Named | Select` or
  `arguments: (DataType | Expr)[]`, is an error: in a fold it is its
  carrier, `R["Select"]`, which can be any type, so nothing tells the
  members apart. Wrap it in a member with a tag of its own,
  `{ type: 'Sub'; select: Select }`; the message shows the members wrapped.
  The functions of the sorts themselves, such as `mapTable`, take such a
  union when the trees have a tag.
- With type parameters, every base functor also has `bimap` and the `map`
  over the family's type parameters:
  [above](#changing-the-type-parameter-in-the-same-pass).
- An unlawful position, such as a child that may be absent, is the same
  error as elsewhere, and `// @allow-unlawful` goes above the family, or
  above the type that the position is written in.
- Each base functor has `reduce`, `reduceRightLazy` and `traverse` when it
  can. One that holds a child inside a function that takes parameters, or
  inside a Promise, can be mapped but not folded or traversed, exactly as
  that of a single type with such a field: it has `map` alone, and the
  others have everything. `SyntaxFInstances.Traversable` needs the
  `traverse` of every one, so such a family has `cata` and `ana` but no
  scheme with effects.
- The instances are of `CovariantFamily` and `TraversableFamily`. There is
  no class for the `reduce` of a base functor.
- An error is in terms of the family and the sort as you wrote them:
  `In the family Syntax, in Stmt, field "else": ...`.

Lazy structures
---------------

A recursive position behind a function without parameters makes a structure
lazy, and possibly infinite:

```ts
// @derive Functor, Foldable
// @derive BaseFunctor, Recursive, Corecursive
export type Stream<A> = { head: A; tail: () => Stream<A> }
```

`mapStream` and `anaStream` do no work until a tail is called, so they
work on an infinite stream, and walking the result does not grow the stack.
`reduceRightLazyStream` calls a tail only when its function asks for the rest.
`reduce`, `traverse` and a fold with a strict result visit everything and do
not terminate on one; a fold is lazy when its result is itself a function.
See [example/Stream.ts](../example/Stream.ts), and
[Foldable](classes.md#foldable) for `reduceRightLazy` and the functions built on
it.

What to watch for
-----------------

- **Stack depth.** The schemes recurse, so a structure that is deep enough
  overflows the call stack. [At runtime](types.md#at-runtime) has the
  numbers.
- **Optional children.** A recursive position that is optional, such as
  `else?: Expr<A>`, makes the base functor need `// @allow-unlawful`. See
  [Recursive types with an optional child](types.md#recursive-types-with-an-optional-child).
- **Type parameters.** A base functor has one type parameter more than its
  type, for the children. For a type with three or more, that is more than
  a TypeLambda has, and the instances of the base functor are functions of
  the first ones. See
  [More type parameters than a TypeLambda has](classes.md#more-type-parameters-than-a-typelambda-has).
- **Errors.** An error about a base functor is in terms of the type as you
  wrote it (`In the base functor of Expr, field "else": ...`), and points at
  the field.

[compdata]: https://hackage.haskell.org/package/compdata
[data_fix]: https://hackage.haskell.org/package/data-fix
[droste]: https://github.com/higherkindness/droste
[matryoshka]: https://github.com/precog/matryoshka
[recursion_schemes]: https://hackage.haskell.org/package/recursion-schemes
