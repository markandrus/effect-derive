# Stack-safety benchmark

Hand-written `map`, `reduce` and `traverse` for two data types, in several control-flow styles, to put numbers on
what stack-safe generated code would cost. `impl.ts`, `data.ts` and `check.ts` import nothing from `src/` or
`example/`; the "recursive" variants
are copies of what the generator emits today (`example/List.derived.ts`, `example/Expr.derived.ts`,
`the runtime's instances/Array.ts`, including the `dual` wrapper that `make` puts around instance methods).

The generator was later given a trampoline backend, which was measured here too and then removed; the last section,
[Generated code](#generated-code), says what it cost. Everything before that section is about the hand-written
variants and is as it was written before that backend existed.

## Running

```sh
node bench/check.ts                      # correctness, about 5 s
node bench/run.ts                        # every group: 4.5 to 6 minutes
node bench/run.ts --list                 # group ids
node bench/run.ts --filter=expr-map      # only groups whose id contains the text
node bench/run.ts --samples=31           # timed samples per variant (default 21)
node bench/run.ts --no-gc                # do not force a GC before each sample
node bench/run.ts --in-process           # all groups in one process (no isolation, no forced GC)
```

Node 23 runs the `.ts` files directly. There are no dependencies beyond Node itself; the only `effect` import is
`import type` and is erased.

## Files

- `impl.ts`: the types, two applicatives (Identity and an Option), and every variant.
- `data.ts`: input builders (all iterative or of bounded depth) and a non-recursive structural equality.
- `check.ts`: asserts the variants agree, and finds where the recursive ones overflow.
- `run.ts`: the timing harness.
- `explicit/`: a later prototype of what an explicit-stack code generator would emit; see its README.

## Types

```ts
type List<A> = { type: 'Nil' } | { type: 'Cons'; head: A; tail: List<A> }

type Expr<Ann> =
  | { type: 'Lit'; ann: Ann; value: number }
  | { type: 'Var'; ann: Ann; name: string }
  | { type: 'Neg'; ann: Ann; arg: Expr<Ann> }
  | { type: 'Add'; ann: Ann; args: ReadonlyArray<Expr<Ann>> }
  | { type: 'Let'; ann: Ann; name: string; value: Expr<Ann>; body: Expr<Ann> }
```

## Variants

| Label | What it is |
| --- | --- |
| (a) recursive | Copy of today's generated code. Plain recursion on the JS stack. For `Expr`'s array field it calls the array instance: `map` is `dual(2, (self, f) => self.map(a => f(a)))`, `reduce` is a `for...of` loop, `traverse` is the snoc-list accumulation. |
| (a2) recursive, array inlined | `Expr` `map` and `reduce` only. As (a), but the array field is handled by a `for` loop written into the function instead of a call to the array instance. Not stack-safe. |
| (b) explicit stack | Iterative; frames live in a heap array; no recursion on the JS stack. For `Expr` the loop walks child arrays itself. For `List` `map` and `traverse` it walks down collecting nodes and mapped heads into two arrays, then rebuilds from the back. For `List` `reduce` the recursive call is a tail call, so the "stack" is just a `while` loop. |
| (b2) single-pass loop | `List` `map` only. Builds each output node with a placeholder tail and assigns the tail when the next node exists. It relies on the single recursive field being computed last and does not carry over to `Expr`. |
| (c) trampoline | Continuation-passing style. Every recursive call and every continuation returns a thunk; `run` bounces thunks in a `while` loop until it gets a `Done`. |

All variants allocate result nodes the same way (`{ ...self, field: value }`), so the differences are in control flow
and bookkeeping, not in how the output is built.

### Traverse with an explicit stack

An explicit-stack `traverse` is possible for a general Applicative, and (b) implements it for both types. `traverse`
only *constructs* a value of `F` out of `F.of`, `F.map`, `F.product` and the results of `f`; it never has to look
inside one. So the construction can be reordered into a loop as long as the same calls are made with the same
arguments. `check.ts` verifies that with an applicative that logs every `of` / `map` / `product` call: (b) and (c)
make the same sequence of calls as (a), and call `f` in the same order.

Two limits, which apply equally to (a), (b) and (c):

- Only the construction is stack-safe. If `F` is lazy (a reader, a state function, a parser), the value built for a
  structure of depth n is a nest of n closures, and *running* it recurses n deep inside `F`'s own `map` / `product`.
  No traversal strategy can fix that from the outside. The two applicatives measured here are strict.
- There is no short-circuiting. The interface has no way to ask an `F` value whether it has already failed, so with
  Option every variant calls `f` on every element even after a `None`.

## Method

- A *group* is one operation on one input. Each group runs in its own child process, so that the type feedback V8
  gathers in one group cannot change the machine code of another.
- Within a group every variant is first checked to return a structurally equal result, then warmed up (at least 10
  calls and at least 300 ms), then calibrated so one sample takes about 8 ms or one call, whichever is longer.
- Then 21 samples per variant are taken round-robin (a, b, c, a, b, c, ...), so slow drift affects the variants of a
  group equally. Each sample is `reps` calls; the tables show the per-sample time divided by `reps` and by the number
  of list elements or tree nodes.
- By default a full GC is forced before each sample (outside the timed region), so one variant's garbage is not
  charged to the next. Collections that happen *during* a sample are still counted. `--no-gc` turns this off.
- Results are stored in a module-level variable and inspected, so the work cannot be optimised away.
- `f` is `x => x + 1` for `map`, `(b, a) => b + a` for `reduce`, `x => x + 1` for Identity and `x => some(x + 1)`
  for Option. Elements and annotations are small integers.
- Groups marked `[900 MB stack]` run inside a worker thread created with `resourceLimits.stackSizeMb = 900`. That is
  the only way to get a recursive baseline for inputs that overflow the default stack. It is not a configuration
  anyone would ship; it is there for comparison.

## Correctness check (`node bench/check.ts`)

Output on this machine:

```
node v23.6.0, darwin arm64

1. Small and medium inputs: every variant deep-equals (a), with the same order of calls to f
   ok (336 variant-versus-(a) comparisons; node's deepStrictEqual also ran on 319 of them)

2. Large inputs: (a) throws RangeError, the stack-safe variants agree with each other
   ok List n=1,000,000
   ok deep Expr depth=200,001 nodes=400,001

3. Where (a) overflows with the default stack size (largest input that still succeeds)
   5 searches each, in order; List: number of elements, Expr: depth of the spine
   List map                             8,192, 8,791, 8,791, 8,791, 8,791
   List reduce                          8,192, 8,791, 8,791, 8,791, 8,791
   List traverse Identity               6,592, 6,592, 6,592, 6,592, 6,592
   List traverse Option                 6,592, 6,592, 6,592, 6,592, 6,592
   deep Expr map                        2,879, 4,790, 4,790, 4,790, 4,790
   deep Expr map (a2, array inlined)    5,859, 5,859, 5,859, 5,859, 5,859
   deep Expr reduce                     3,583, 6,587, 6,587, 6,587, 6,587
   deep Expr traverse Identity          3,967, 4,519, 4,519, 4,519, 4,519
   deep Expr traverse Option            4,519, 4,519, 4,519, 4,519, 4,519

all checks passed
```

Notes on section 3:

- The limit is a property of V8's stack budget (`--stack-size`, default 864 kB in this Node) divided by the frame size
  of the function, and the frame size changes when V8 moves a function from the interpreter to optimised code. The
  first search of each row runs while that is still happening, which is why it differs from the other four; the
  first value is not a clean bisection result (the limit moved during the search) and should be read as "somewhere
  below the steady-state figure".
- The figures above are for functions that sections 1 and 2 had already exercised. For a *first* call in a fresh
  process (one `node` process per probe, bisected from the shell, not part of `check.ts`) the largest surviving List
  lengths were 6,600 for `map`, 6,598 for `reduce` and 4,565 for `traverse` with Identity.
- So on this machine (a) overflows on a List somewhere between about 4,500 and 8,800 elements depending on the
  operation and on how warm the code is, and on an `Expr` spine between about 2,800 and 6,600 levels. Going through
  the array instance costs depth: `map` survives 4,790 levels with it and 5,859 with the array loop inlined.
- node's own `assert.deepStrictEqual` is itself recursive and overflowed on lists of 1,000 elements and more, so the
  check uses the iterative equality in `data.ts` everywhere and node's as a second opinion where it fits.

## Results

Machine: Apple M2 (8 cores), 16 GB, macOS 15.3.1, Node v23.6.0, on AC power. Other processes were running on the
machine during all runs (see "Noise").

Three full runs were made. The table below is the first, unedited. `median`, `min`, `q1`, `q3`, `max` are ns per
element (List, arrays) or per node (Expr). `IQR/med` is (q3 - q1) / median. `time vs first` is the median divided by
the median of the first timed row of the group: 2.00x is twice as slow, 0.50x twice as fast. `reps` is calls per
sample.

```
node v23.6.0, Apple M2, 8 cores, darwin
21 timed samples per variant after warm-up; one child process per group; GC: forced before every sample
Columns are ns per element/node. "time vs first" is median time relative to the first timed row,
so 2.00x means twice as slow as that row and 0.50x twice as fast.

List map, n=10   (ns per element, 21 samples)
  variant                median   min    q1    q3   max  IQR/med  time vs first   reps
  (a) recursive            13.0  12.8  12.9  13.1  14.9     1.2%          1.00x  27492
  (b) explicit stack       18.5  18.2  18.4  18.7  21.0     1.9%          1.42x  32000
  (b2) single-pass loop    10.6  10.5  10.6  10.7  11.4     1.5%          0.81x  47905
  (c) trampoline           41.0  40.1  40.8  41.2  43.0     1.0%          3.14x  21334

List reduce, n=10   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first   reps
  (a) recursive         4.04  4.03  4.04  4.06  4.87     0.6%          1.00x  47905
  (b) explicit stack    2.05  2.04  2.05  2.06  2.58     0.8%          0.51x  95239
  (c) trampoline        16.6  16.0  16.2  16.8  18.0     3.6%          4.10x  38462

List traverse (Identity), n=10   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first   reps
  (a) recursive         16.1  15.8  15.9  16.3  17.1     2.5%          1.00x  32000
  (b) explicit stack    24.2  24.0  24.1  24.8  26.9     2.8%          1.50x  32000
  (c) trampoline        48.2  47.3  47.8  48.6  50.4     1.6%          2.98x  17430

List traverse (Option), n=10   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first   reps
  (a) recursive         24.3  24.1  24.2  24.5  25.0     1.0%          1.00x  23953
  (b) explicit stack    32.2  31.9  32.0  32.8  33.5     2.5%          1.32x  23953
  (c) trampoline        60.2  58.7  59.9  60.7  61.5     1.3%          2.47x  16000

List map, n=1,000   (ns per element, 21 samples)
  variant                median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive            15.5  15.4  15.4  15.5  15.6     0.3%          1.00x   528
  (b) explicit stack       14.5  14.4  14.5  14.6  15.2     0.6%          0.94x   575
  (b2) single-pass loop    8.31  8.27  8.29  8.33  8.41     0.5%          0.54x   980
  (c) trampoline           35.4  34.9  35.3  35.5  35.8     0.7%          2.29x   257

List reduce, n=1,000   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         9.07  9.00  9.04  9.08  9.15     0.5%          1.00x   869
  (b) explicit stack    1.67  1.66  1.66  1.67  1.68     0.5%          0.18x  4572
  (c) trampoline        14.0  13.7  13.8  14.4  14.6     4.3%          1.54x   748

List traverse (Identity), n=1,000   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         20.4  20.3  20.3  20.4  20.6     0.6%          1.00x   407
  (b) explicit stack    19.4  19.1  19.3  19.4  19.6     0.8%          0.95x   422
  (c) trampoline        40.4  40.0  40.3  40.5  41.4     0.5%          1.98x   243

List traverse (Option), n=1,000   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         28.3  28.1  28.2  28.4  29.7     0.6%          1.00x   301
  (b) explicit stack    26.2  26.0  26.2  26.3  26.5     0.3%          0.93x   337
  (c) trampoline        52.2  52.0  52.0  52.5  54.3     0.9%          1.85x   189

List map, n=100,000   (ns per element, 21 samples)
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive          stack overflow
  (b) explicit stack               22.4  22.2  22.3  22.6  23.8     1.0%            n/a     6
  (b2) single-pass loop            9.55  9.48  9.50  9.61  9.75     1.1%            n/a     3
  (c) trampoline                    146   143   144   162   164    11.9%            n/a     1

List reduce, n=100,000   (ns per element, 21 samples)
  variant                     median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack            1.77  1.76  1.77  1.78  1.84     0.3%            n/a    48
  (c) trampoline                13.1  13.0  13.1  13.2  13.7     0.8%            n/a     7

List traverse (Identity), n=100,000   (ns per element, 21 samples)
  variant                     median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack            48.3  47.5  48.1  48.6  50.6     0.9%            n/a     2
  (c) trampoline                 178   175   177   178   186     0.7%            n/a     1

List traverse (Option), n=100,000   (ns per element, 21 samples)
  variant                     median  min   q1   q3  max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack             109  101  105  111  122     5.1%            n/a     1
  (c) trampoline                 232  227  229  233  241     2.0%            n/a     1

List map, n=1,000,000   (ns per element, 21 samples)
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive          stack overflow
  (b) explicit stack               49.8  49.5  49.6  50.0  51.0     0.8%            n/a     1
  (b2) single-pass loop            34.2  34.0  34.2  34.3  35.1     0.5%            n/a     1
  (c) trampoline                    223   221   222   226   232     1.9%            n/a     1

List reduce, n=1,000,000   (ns per element, 21 samples)
  variant                     median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack            2.20  2.13  2.19  2.23  2.25     1.6%            n/a     5
  (c) trampoline                13.6  13.5  13.6  13.7  14.1     1.1%            n/a     1

List traverse (Identity), n=1,000,000   (ns per element, 21 samples)
  variant                     median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack            62.7  62.3  62.5  63.0  63.2     0.7%            n/a     1
  (c) trampoline                 234   233   234   235   236     0.4%            n/a     1

List traverse (Option), n=1,000,000   (ns per element, 21 samples)
  variant                     median  min   q1   q3  max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack             126  117  124  128  136     3.2%            n/a     1
  (c) trampoline                 376  350  370  379  381     2.4%            n/a     1

List map, n=100,000 [900 MB stack]   (ns per element, 21 samples)
  variant                median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive            15.7  15.7  15.7  15.8  16.4     0.9%          1.00x     2
  (b) explicit stack       16.3  16.1  16.2  16.4  16.5     1.1%          1.03x     3
  (b2) single-pass loop    18.0  18.0  18.0  18.1  18.3     0.5%          1.15x    10
  (c) trampoline            151   149   150   167   168    11.0%          9.59x     1

List reduce, n=100,000 [900 MB stack]   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         12.7  12.7  12.7  12.7  12.9     0.4%          1.00x     7
  (b) explicit stack    1.71  1.70  1.70  1.71  1.73     0.4%          0.13x    47
  (c) trampoline        13.3  13.2  13.3  13.4  13.8     0.7%          1.05x     7

List traverse (Identity), n=100,000 [900 MB stack]   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         66.3  65.5  65.9  66.7  68.4     1.1%          1.00x     2
  (b) explicit stack    46.7  45.5  46.2  47.2  47.6     2.0%          0.71x     2
  (c) trampoline         185   181   184   187   192     1.3%          2.80x     1

List traverse (Option), n=100,000 [900 MB stack]   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         68.8  68.2  68.5  69.2  69.8     1.0%          1.00x     1
  (b) explicit stack     107  99.9   102   108   111     5.8%          1.55x     1
  (c) trampoline         239   234   238   240   243     1.0%          3.47x     1

List map, n=1,000,000 [900 MB stack]   (ns per element, 21 samples)
  variant                median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive             128   127   127   129   132     1.2%          1.00x     1
  (b) explicit stack       52.1  51.5  51.9  52.5  53.9     1.1%          0.41x     1
  (b2) single-pass loop    36.2  35.9  36.0  36.6  37.9     1.7%          0.28x     1
  (c) trampoline            221   219   220   225   232     2.2%          1.73x     1

List reduce, n=1,000,000 [900 MB stack]   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         11.8  11.7  11.7  11.8  12.2     0.8%          1.00x     1
  (b) explicit stack    2.33  2.27  2.32  2.35  2.38     1.0%          0.20x     5
  (c) trampoline        14.1  14.0  14.0  14.1  14.3     0.6%          1.19x     1

List traverse (Identity), n=1,000,000 [900 MB stack]   (ns per element, 21 samples)
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive          409   406   408   410   419     0.6%          1.00x     1
  (b) explicit stack    63.1  62.9  63.0  63.3  63.8     0.4%          0.15x     1
  (c) trampoline         235   234   235   236   237     0.4%          0.57x     1

List traverse (Option), n=1,000,000 [900 MB stack]   (ns per element, 21 samples)
  variant             median   min    q1    q3  max  IQR/med  time vs first  reps
  (a) recursive          471   414   469   472  524     0.7%          1.00x     1
  (b) explicit stack    92.8  88.9  92.0  95.8  107     4.1%          0.20x     1
  (c) trampoline         312   292   309   313  553     1.2%          0.66x     1

Expr map, balanced, ~1,000 nodes   (ns per node, 21 samples; 1000 nodes, depth 12 (Lit 241, Var 264, Neg 228, Add 132, Let 135))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                    21.8  21.6  21.7  21.9  23.1     1.0%          1.00x   381
  (a2) recursive, array inlined    21.0  20.8  20.9  21.1  21.3     0.6%          0.96x   397
  (b) explicit stack               26.1  25.8  26.0  26.2  26.4     0.6%          1.20x   317
  (c) trampoline                   55.9  55.2  55.6  56.2  59.3     1.1%          2.56x   168

Expr reduce, balanced, ~1,000 nodes   (ns per node, 21 samples; 1000 nodes, depth 12 (Lit 241, Var 264, Neg 228, Add 132, Let 135))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                    11.4  11.1  11.2  11.4  11.6     1.6%          1.00x   750
  (a2) recursive, array inlined    10.3  10.1  10.3  10.4  10.7     1.8%          0.91x   791
  (b) explicit stack               9.26  9.14  9.21  9.33  9.53     1.3%          0.82x   869
  (c) trampoline                   36.9  36.1  36.6  37.1  39.4     1.3%          3.25x   275

Expr traverse (Identity), balanced, ~1,000 nodes   (ns per node, 21 samples; 1000 nodes, depth 12 (Lit 241, Var 264, Neg 228, Add 132, Let 135))
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         50.7  50.1  50.3  51.0  51.4     1.4%          1.00x   231
  (b) explicit stack    46.0  45.6  45.8  46.3  46.7     0.9%          0.91x   206
  (c) trampoline        74.0  71.7  73.5  75.1  76.4     2.2%          1.46x   152

Expr traverse (Option), balanced, ~1,000 nodes   (ns per node, 21 samples; 1000 nodes, depth 12 (Lit 241, Var 264, Neg 228, Add 132, Let 135))
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         60.3  59.5  59.8  60.6  69.4     1.2%          1.00x   185
  (b) explicit stack    61.7  61.0  61.6  62.3  63.8     1.2%          1.02x   162
  (c) trampoline        90.0  86.8  88.8  91.2  92.9     2.6%          1.49x   126

Expr map, balanced, ~100,000 nodes   (ns per node, 21 samples; 100000 nodes, depth 20 (Lit 26173, Var 26274, Neg 20506, Add 14451, Let 12596))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                    48.3  47.0  47.4  48.9  53.8     3.2%          1.00x     2
  (a2) recursive, array inlined    26.3  25.6  25.9  26.4  27.7     1.9%          0.55x     2
  (b) explicit stack               49.9  48.8  49.4  50.6  51.2     2.4%          1.03x     2
  (c) trampoline                   97.6  93.1  96.9  99.9   108     3.1%          2.02x     1

Expr reduce, balanced, ~100,000 nodes   (ns per node, 21 samples; 100000 nodes, depth 20 (Lit 26173, Var 26274, Neg 20506, Add 14451, Let 12596))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                    17.3  17.0  17.2  17.4  17.6     1.4%          1.00x     5
  (a2) recursive, array inlined    16.9  16.7  16.8  17.0  17.2     0.8%          0.98x     5
  (b) explicit stack               16.7  16.5  16.7  16.7  16.8     0.4%          0.96x     6
  (c) trampoline                   42.9  42.4  42.7  43.1  43.7     0.9%          2.48x     3

Expr traverse (Identity), balanced, ~100,000 nodes   (ns per node, 21 samples; 100000 nodes, depth 20 (Lit 26173, Var 26274, Neg 20506, Add 14451, Let 12596))
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         85.7  82.1  84.3  86.9  95.9     2.9%          1.00x     2
  (b) explicit stack    87.0  85.3  86.5  87.5  89.2     1.2%          1.01x     2
  (c) trampoline         122   117   120   123   126     2.6%          1.42x     1

Expr traverse (Option), balanced, ~100,000 nodes   (ns per node, 21 samples; 100000 nodes, depth 20 (Lit 26173, Var 26274, Neg 20506, Add 14451, Let 12596))
  variant             median  min   q1   q3  max  IQR/med  time vs first  reps
  (a) recursive          109  106  107  110  116     3.1%          1.00x     1
  (b) explicit stack     122  121  122  123  126     1.4%          1.13x     1
  (c) trampoline         145  136  142  149  157     5.1%          1.34x     1

Expr map, deep and narrow, spine depth 2,000   (ns per node, 21 samples; 4001 nodes, depth 2001 (Lit 1334, Var 667, Neg 667, Add 667, Let 666))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                    23.4  23.2  23.4  23.5  23.6     0.6%          1.00x    87
  (a2) recursive, array inlined    20.2  20.1  20.1  20.2  20.3     0.5%          0.86x   102
  (b) explicit stack               22.8  22.6  22.7  22.9  23.4     1.0%          0.97x    89
  (c) trampoline                   76.4  70.7  75.2  77.4  81.0     2.9%          3.26x    51

Expr reduce, deep and narrow, spine depth 2,000   (ns per node, 21 samples; 4001 nodes, depth 2001 (Lit 1334, Var 667, Neg 667, Add 667, Let 666))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                    12.2  12.2  12.2  12.3  12.4     0.6%          1.00x   167
  (a2) recursive, array inlined    11.2  11.2  11.2  11.2  11.8     0.7%          0.92x   180
  (b) explicit stack               7.90  7.85  7.87  7.91  8.22     0.5%          0.65x   248
  (c) trampoline                   31.4  30.6  31.2  31.5  32.7     1.1%          2.57x    78

Expr traverse (Identity), deep and narrow, spine depth 2,000   (ns per node, 21 samples; 4001 nodes, depth 2001 (Lit 1334, Var 667, Neg 667, Add 667, Let 666))
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         43.6  42.9  43.4  44.1  44.9     1.6%          1.00x    59
  (b) explicit stack    42.2  41.5  42.1  42.5  43.4     1.1%          0.97x    60
  (c) trampoline        69.7  67.8  69.3  72.3  75.0     4.3%          1.60x    48

Expr traverse (Option), deep and narrow, spine depth 2,000   (ns per node, 21 samples; 4001 nodes, depth 2001 (Lit 1334, Var 667, Neg 667, Add 667, Let 666))
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive         63.0  61.8  62.7  65.3  68.7     4.1%          1.00x    46
  (b) explicit stack    58.5  57.3  58.1  59.4  60.6     2.2%          0.93x    45
  (c) trampoline         102  94.7  98.9   104   114     5.4%          1.62x    39

Expr map, deep and narrow, spine depth 200,000   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant                                median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                  stack overflow
  (a2) recursive, array inlined  stack overflow
  (b) explicit stack                       43.8  43.1  43.5  44.2  46.4     1.5%            n/a     1
  (c) trampoline                            154   150   153   156   158     1.9%            n/a     1

Expr reduce, deep and narrow, spine depth 200,000   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant                                median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                  stack overflow
  (a2) recursive, array inlined  stack overflow
  (b) explicit stack                       17.8  17.5  17.7  18.0  18.2     1.6%            n/a     2
  (c) trampoline                           81.4  80.4  81.0  81.9  83.2     1.1%            n/a     1

Expr traverse (Identity), deep and narrow, spine depth 200,000   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant                     median   min    q1    q3  max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack            96.4  95.0  95.6  97.3  123     1.7%            n/a     1
  (c) trampoline                 194   192   193   196  197     1.5%            n/a     1

Expr traverse (Option), deep and narrow, spine depth 200,000   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant                     median  min   q1   q3  max  IQR/med  time vs first  reps
  (a) recursive       stack overflow
  (b) explicit stack             129  127  128  130  163     1.2%            n/a     1
  (c) trampoline                 243  240  242  244  245     0.9%            n/a     1

Expr map, deep and narrow, spine depth 200,000 [900 MB stack]   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                     131   129   130   132   137     1.3%          1.00x     1
  (a2) recursive, array inlined    87.4  86.3  86.8  87.7  88.2     1.0%          0.67x     1
  (b) explicit stack               48.5  47.4  47.9  48.8  50.5     1.9%          0.37x     1
  (c) trampoline                    160   154   157   162   165     2.9%          1.22x     1

Expr reduce, deep and narrow, spine depth 200,000 [900 MB stack]   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant                        median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive                    98.5  96.9  98.1  98.7  99.1     0.6%          1.00x     1
  (a2) recursive, array inlined    16.8  16.7  16.7  17.0  17.8     2.1%          0.17x     2
  (b) explicit stack               17.6  17.4  17.6  17.7  18.4     0.8%          0.18x     2
  (c) trampoline                   83.9  82.7  83.3  84.2  86.8     1.1%          0.85x     1

Expr traverse (Identity), deep and narrow, spine depth 200,000 [900 MB stack]   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant             median   min    q1    q3   max  IQR/med  time vs first  reps
  (a) recursive          368   364   366   369   374     1.0%          1.00x     1
  (b) explicit stack    91.5  90.7  91.1  91.9  93.1     0.9%          0.25x     1
  (c) trampoline         175   171   173   177   179     2.2%          0.48x     1

Expr traverse (Option), deep and narrow, spine depth 200,000 [900 MB stack]   (ns per node, 21 samples; 400001 nodes, depth 200001 (Lit 133334, Var 66667, Neg 66667, Add 66667, Let 66666))
  variant             median  min   q1   q3  max  IQR/med  time vs first  reps
  (a) recursive          551  496  502  564  591    11.2%          1.00x     1
  (b) explicit stack     120  118  120  121  122     0.9%          0.22x     1
  (c) trampoline         227  221  225  227  232     1.0%          0.41x     1

Array map alone, 25,000 array(s) of 4 numbers   (ns per element, 21 samples)
  variant                              median   min    q1    q3   max  IQR/med  time vs first  reps
  instance: dual(self.map(a => f(a)))    3.03  2.99  3.00  3.06  3.10     2.1%          1.00x    33
  self.map(a => f(a))                    2.89  2.85  2.87  2.90  2.94     1.2%          0.96x    29
  for-loop, push                         4.10  4.01  4.04  4.12  4.19     1.9%          1.35x    20
  for-loop, preallocated                 2.77  2.72  2.73  2.78  2.85     1.6%          0.91x    27

Array map alone, 100 array(s) of 1,000 numbers   (ns per element, 21 samples)
  variant                              median   min    q1    q3   max  IQR/med  time vs first  reps
  instance: dual(self.map(a => f(a)))    1.15  1.12  1.14  1.16  1.25     1.5%          1.00x    68
  self.map(a => f(a))                    1.14  1.13  1.13  1.16  1.17     2.3%          0.99x    75
  for-loop, push                         2.62  2.56  2.60  2.64  2.73     1.6%          2.28x    29
  for-loop, preallocated                 1.10  1.09  1.10  1.13  1.39     3.1%          0.96x    80

Array map alone, 1 array(s) of 100,000 numbers   (ns per element, 21 samples)
  variant                              median   min    q1    q3   max  IQR/med  time vs first  reps
  instance: dual(self.map(a => f(a)))    6.64  6.57  6.62  6.66  6.94     0.6%          1.00x    12
  self.map(a => f(a))                    6.64  6.57  6.61  6.68  6.81     1.1%          1.00x    12
  for-loop, push                         3.88  3.83  3.85  3.93  3.97     2.1%          0.58x    23
  for-loop, preallocated                 1.40  1.37  1.39  1.41  1.43     1.8%          0.21x    44

```

### The same ratios across three runs

Runs 1 and 2 are the default configuration; run 3 is `--no-gc`. Each figure is median time relative to the group's
first timed row (relative to (b) where (a) overflows). Wall-clock time for the full suite was 4:29, 5:37 and 5:07.

```
group                                                        variant                          run 1   run 2   run 3   (run 3 = no forced GC)
List map, n=10                                               (a) recursive                    1.00x   1.00x   1.00x
List map, n=10                                               (b) explicit stack               1.42x   1.42x   1.43x
List map, n=10                                               (b2) single-pass loop            0.82x   0.82x   0.82x
List map, n=10                                               (c) trampoline                   3.15x   3.16x   2.95x

List reduce, n=10                                            (a) recursive                    1.00x   1.00x   1.00x
List reduce, n=10                                            (b) explicit stack               0.51x   0.51x   0.50x
List reduce, n=10                                            (c) trampoline                   4.11x   3.96x   3.71x

List traverse (Identity), n=10                               (a) recursive                    1.00x   1.00x   1.00x
List traverse (Identity), n=10                               (b) explicit stack               1.50x   1.51x   1.51x
List traverse (Identity), n=10                               (c) trampoline                   2.99x   2.91x   2.54x

List traverse (Option), n=10                                 (a) recursive                    1.00x   1.00x   1.00x
List traverse (Option), n=10                                 (b) explicit stack               1.33x   1.35x   1.34x
List traverse (Option), n=10                                 (c) trampoline                   2.48x   2.49x   2.17x

List map, n=1,000                                            (a) recursive                    1.00x   1.00x   1.00x
List map, n=1,000                                            (b) explicit stack               0.94x   0.93x   0.94x
List map, n=1,000                                            (b2) single-pass loop            0.54x   0.54x   0.54x
List map, n=1,000                                            (c) trampoline                   2.28x   2.25x   2.17x

List reduce, n=1,000                                         (a) recursive                    1.00x   1.00x   1.00x
List reduce, n=1,000                                         (b) explicit stack               0.18x   0.18x   0.17x
List reduce, n=1,000                                         (c) trampoline                   1.54x   1.52x   1.41x

List traverse (Identity), n=1,000                            (a) recursive                    1.00x   1.00x   1.00x
List traverse (Identity), n=1,000                            (b) explicit stack               0.95x   0.97x   0.96x
List traverse (Identity), n=1,000                            (c) trampoline                   1.98x   2.03x   1.76x

List traverse (Option), n=1,000                              (a) recursive                    1.00x   1.00x   1.00x
List traverse (Option), n=1,000                              (b) explicit stack               0.93x   0.94x   0.95x
List traverse (Option), n=1,000                              (c) trampoline                   1.84x   1.89x   1.71x

List map, n=100,000                                          (a) recursive                                 overflow
List map, n=100,000                                          (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List map, n=100,000                                          (b2) single-pass loop            0.43x   0.58x   0.79x
List map, n=100,000                                          (c) trampoline                   6.52x   8.87x   5.09x

List reduce, n=100,000                                       (a) recursive                                 overflow
List reduce, n=100,000                                       (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List reduce, n=100,000                                       (c) trampoline                   7.40x   7.46x   7.22x

List traverse (Identity), n=100,000                          (a) recursive                                 overflow
List traverse (Identity), n=100,000                          (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List traverse (Identity), n=100,000                          (c) trampoline                   3.69x   3.87x   3.00x

List traverse (Option), n=100,000                            (a) recursive                                 overflow
List traverse (Option), n=100,000                            (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List traverse (Option), n=100,000                            (c) trampoline                   2.13x   2.23x   2.13x

List map, n=1,000,000                                        (a) recursive                                 overflow
List map, n=1,000,000                                        (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List map, n=1,000,000                                        (b2) single-pass loop            0.69x   0.68x   0.68x
List map, n=1,000,000                                        (c) trampoline                   4.48x   4.45x   4.10x

List reduce, n=1,000,000                                     (a) recursive                                 overflow
List reduce, n=1,000,000                                     (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List reduce, n=1,000,000                                     (c) trampoline                   6.18x   5.96x   6.89x

List traverse (Identity), n=1,000,000                        (a) recursive                                 overflow
List traverse (Identity), n=1,000,000                        (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List traverse (Identity), n=1,000,000                        (c) trampoline                   3.73x   3.74x   3.56x

List traverse (Option), n=1,000,000                          (a) recursive                                 overflow
List traverse (Option), n=1,000,000                          (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
List traverse (Option), n=1,000,000                          (c) trampoline                   2.98x   2.93x   1.68x

List map, n=100,000 [900 MB stack]                           (a) recursive                    1.00x   1.00x   1.00x
List map, n=100,000 [900 MB stack]                           (b) explicit stack               1.04x   0.81x   0.66x
List map, n=100,000 [900 MB stack]                           (b2) single-pass loop            1.15x   0.68x   0.51x
List map, n=100,000 [900 MB stack]                           (c) trampoline                   9.62x   6.22x   3.31x

List reduce, n=100,000 [900 MB stack]                        (a) recursive                    1.00x   1.00x   1.00x
List reduce, n=100,000 [900 MB stack]                        (b) explicit stack               0.13x   0.13x   0.13x
List reduce, n=100,000 [900 MB stack]                        (c) trampoline                   1.05x   1.04x   0.94x

List traverse (Identity), n=100,000 [900 MB stack]           (a) recursive                    1.00x   1.00x   1.00x
List traverse (Identity), n=100,000 [900 MB stack]           (b) explicit stack               0.70x   2.21x   0.96x
List traverse (Identity), n=100,000 [900 MB stack]           (c) trampoline                   2.79x   8.91x   2.97x

List traverse (Option), n=100,000 [900 MB stack]             (a) recursive                    1.00x   1.00x   1.00x
List traverse (Option), n=100,000 [900 MB stack]             (b) explicit stack               1.56x   1.42x   0.86x
List traverse (Option), n=100,000 [900 MB stack]             (c) trampoline                   3.47x   3.55x   2.06x

List map, n=1,000,000 [900 MB stack]                         (a) recursive                    1.00x   1.00x   1.00x
List map, n=1,000,000 [900 MB stack]                         (b) explicit stack               0.41x   0.39x   0.35x
List map, n=1,000,000 [900 MB stack]                         (b2) single-pass loop            0.28x   0.27x   0.22x
List map, n=1,000,000 [900 MB stack]                         (c) trampoline                   1.73x   1.70x   1.26x

List reduce, n=1,000,000 [900 MB stack]                      (a) recursive                    1.00x   1.00x   1.00x
List reduce, n=1,000,000 [900 MB stack]                      (b) explicit stack               0.20x   0.21x   0.09x
List reduce, n=1,000,000 [900 MB stack]                      (c) trampoline                   1.19x   1.22x   0.58x

List traverse (Identity), n=1,000,000 [900 MB stack]         (a) recursive                    1.00x   1.00x   1.00x
List traverse (Identity), n=1,000,000 [900 MB stack]         (b) explicit stack               0.15x   0.16x   0.13x
List traverse (Identity), n=1,000,000 [900 MB stack]         (c) trampoline                   0.57x   0.58x   0.39x

List traverse (Option), n=1,000,000 [900 MB stack]           (a) recursive                    1.00x   1.00x   1.00x
List traverse (Option), n=1,000,000 [900 MB stack]           (b) explicit stack               0.20x   0.19x   0.20x
List traverse (Option), n=1,000,000 [900 MB stack]           (c) trampoline                   0.66x   0.68x   0.59x

Expr map, balanced, ~1,000 nodes                             (a) recursive                    1.00x   1.00x   1.00x
Expr map, balanced, ~1,000 nodes                             (a2) recursive, array inlined    0.96x   0.97x   0.97x
Expr map, balanced, ~1,000 nodes                             (b) explicit stack               1.20x   1.21x   1.19x
Expr map, balanced, ~1,000 nodes                             (c) trampoline                   2.56x   2.56x   2.20x

Expr reduce, balanced, ~1,000 nodes                          (a) recursive                    1.00x   1.00x   1.00x
Expr reduce, balanced, ~1,000 nodes                          (a2) recursive, array inlined    0.90x   0.92x   0.93x
Expr reduce, balanced, ~1,000 nodes                          (b) explicit stack               0.81x   0.79x   0.85x
Expr reduce, balanced, ~1,000 nodes                          (c) trampoline                   3.24x   3.33x   2.88x

Expr traverse (Identity), balanced, ~1,000 nodes             (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Identity), balanced, ~1,000 nodes             (b) explicit stack               0.91x   0.86x   1.15x
Expr traverse (Identity), balanced, ~1,000 nodes             (c) trampoline                   1.46x   1.38x   1.52x

Expr traverse (Option), balanced, ~1,000 nodes               (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Option), balanced, ~1,000 nodes               (b) explicit stack               1.02x   1.02x   1.15x
Expr traverse (Option), balanced, ~1,000 nodes               (c) trampoline                   1.49x   1.65x   1.47x

Expr map, balanced, ~100,000 nodes                           (a) recursive                    1.00x   1.00x   1.00x
Expr map, balanced, ~100,000 nodes                           (a2) recursive, array inlined    0.54x   0.97x   0.77x
Expr map, balanced, ~100,000 nodes                           (b) explicit stack               1.03x   1.60x   1.09x
Expr map, balanced, ~100,000 nodes                           (c) trampoline                   2.02x   3.26x   1.80x

Expr reduce, balanced, ~100,000 nodes                        (a) recursive                    1.00x   1.00x   1.00x
Expr reduce, balanced, ~100,000 nodes                        (a2) recursive, array inlined    0.98x   0.99x   0.96x
Expr reduce, balanced, ~100,000 nodes                        (b) explicit stack               0.97x   0.97x   0.89x
Expr reduce, balanced, ~100,000 nodes                        (c) trampoline                   2.48x   2.52x   2.21x

Expr traverse (Identity), balanced, ~100,000 nodes           (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Identity), balanced, ~100,000 nodes           (b) explicit stack               1.02x   0.99x   1.28x
Expr traverse (Identity), balanced, ~100,000 nodes           (c) trampoline                   1.42x   1.17x   1.37x

Expr traverse (Option), balanced, ~100,000 nodes             (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Option), balanced, ~100,000 nodes             (b) explicit stack               1.12x   1.12x   1.06x
Expr traverse (Option), balanced, ~100,000 nodes             (c) trampoline                   1.33x   1.28x   1.31x

Expr map, deep and narrow, spine depth 2,000                 (a) recursive                    1.00x   1.00x   1.00x
Expr map, deep and narrow, spine depth 2,000                 (a2) recursive, array inlined    0.86x   0.96x   0.87x
Expr map, deep and narrow, spine depth 2,000                 (b) explicit stack               0.97x   1.08x   0.96x
Expr map, deep and narrow, spine depth 2,000                 (c) trampoline                   3.26x   2.57x   1.86x

Expr reduce, deep and narrow, spine depth 2,000              (a) recursive                    1.00x   1.00x   1.00x
Expr reduce, deep and narrow, spine depth 2,000              (a2) recursive, array inlined    0.92x   0.93x   0.91x
Expr reduce, deep and narrow, spine depth 2,000              (b) explicit stack               0.65x   0.67x   0.64x
Expr reduce, deep and narrow, spine depth 2,000              (c) trampoline                   2.57x   2.76x   2.19x

Expr traverse (Identity), deep and narrow, spine depth 2,000 (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Identity), deep and narrow, spine depth 2,000 (b) explicit stack               0.97x   0.88x   0.96x
Expr traverse (Identity), deep and narrow, spine depth 2,000 (c) trampoline                   1.60x   1.48x   1.34x

Expr traverse (Option), deep and narrow, spine depth 2,000   (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Option), deep and narrow, spine depth 2,000   (b) explicit stack               0.93x   0.91x   0.92x
Expr traverse (Option), deep and narrow, spine depth 2,000   (c) trampoline                   1.62x   1.50x   1.55x

Expr map, deep and narrow, spine depth 200,000               (a) recursive                                 overflow
Expr map, deep and narrow, spine depth 200,000               (a2) recursive, array inlined                 overflow
Expr map, deep and narrow, spine depth 200,000               (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
Expr map, deep and narrow, spine depth 200,000               (c) trampoline                   3.52x   3.66x   3.81x

Expr reduce, deep and narrow, spine depth 200,000            (a) recursive                                 overflow
Expr reduce, deep and narrow, spine depth 200,000            (a2) recursive, array inlined                 overflow
Expr reduce, deep and narrow, spine depth 200,000            (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
Expr reduce, deep and narrow, spine depth 200,000            (c) trampoline                   4.57x   4.58x   4.90x

Expr traverse (Identity), deep and narrow, spine depth 200,0 (a) recursive                                 overflow
Expr traverse (Identity), deep and narrow, spine depth 200,0 (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
Expr traverse (Identity), deep and narrow, spine depth 200,0 (c) trampoline                   2.01x   2.22x   2.32x

Expr traverse (Option), deep and narrow, spine depth 200,000 (a) recursive                                 overflow
Expr traverse (Option), deep and narrow, spine depth 200,000 (b) explicit stack               1.00x   1.00x   1.00x  [relative to (b)]
Expr traverse (Option), deep and narrow, spine depth 200,000 (c) trampoline                   1.88x   2.12x   1.99x

Expr map, deep and narrow, spine depth 200,000 [900 MB stack (a) recursive                    1.00x   1.00x   1.00x
Expr map, deep and narrow, spine depth 200,000 [900 MB stack (a2) recursive, array inlined    0.67x   0.70x   0.70x
Expr map, deep and narrow, spine depth 200,000 [900 MB stack (b) explicit stack               0.37x   0.36x   0.55x
Expr map, deep and narrow, spine depth 200,000 [900 MB stack (c) trampoline                   1.22x   1.23x   1.44x

Expr reduce, deep and narrow, spine depth 200,000 [900 MB st (a) recursive                    1.00x   1.00x   1.00x
Expr reduce, deep and narrow, spine depth 200,000 [900 MB st (a2) recursive, array inlined    0.17x   0.16x   0.18x
Expr reduce, deep and narrow, spine depth 200,000 [900 MB st (b) explicit stack               0.18x   0.19x   0.19x
Expr reduce, deep and narrow, spine depth 200,000 [900 MB st (c) trampoline                   0.85x   0.87x   0.84x

Expr traverse (Identity), deep and narrow, spine depth 200,0 (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Identity), deep and narrow, spine depth 200,0 (b) explicit stack               0.25x   0.23x   0.22x
Expr traverse (Identity), deep and narrow, spine depth 200,0 (c) trampoline                   0.48x   0.47x   0.63x

Expr traverse (Option), deep and narrow, spine depth 200,000 (a) recursive                    1.00x   1.00x   1.00x
Expr traverse (Option), deep and narrow, spine depth 200,000 (b) explicit stack               0.22x   0.21x   0.21x
Expr traverse (Option), deep and narrow, spine depth 200,000 (c) trampoline                   0.41x   0.41x   0.54x

Array map alone, 25,000 array(s) of 4 numbers                instance: dual(self.map(a => f   1.00x   1.00x   1.00x
Array map alone, 25,000 array(s) of 4 numbers                self.map(a => f(a))              0.95x   0.96x   0.97x
Array map alone, 25,000 array(s) of 4 numbers                for-loop, push                   1.35x   1.35x   1.36x
Array map alone, 25,000 array(s) of 4 numbers                for-loop, preallocated           0.91x   0.92x   0.91x

Array map alone, 100 array(s) of 1,000 numbers               instance: dual(self.map(a => f   1.00x   1.00x   1.00x
Array map alone, 100 array(s) of 1,000 numbers               self.map(a => f(a))              0.99x   1.01x   1.01x
Array map alone, 100 array(s) of 1,000 numbers               for-loop, push                   2.28x   2.29x   2.27x
Array map alone, 100 array(s) of 1,000 numbers               for-loop, preallocated           0.96x   0.97x   0.97x

Array map alone, 1 array(s) of 100,000 numbers               instance: dual(self.map(a => f   1.00x   1.00x   1.00x
Array map alone, 1 array(s) of 100,000 numbers               self.map(a => f(a))              1.00x   1.01x   1.01x
Array map alone, 1 array(s) of 100,000 numbers               for-loop, push                   0.58x   0.57x   0.58x
Array map alone, 1 array(s) of 100,000 numbers               for-loop, preallocated           0.21x   0.21x   0.21x

```

## Reading the numbers

### Noise

- Within one run the samples are tight. In run 1, IQR/median is under 3% for most rows and under 6% for all but
  three (List `map` n=100,000 trampoline at 11% and 12% in its two groups, and (a) Expr `traverse` Option under the
  900 MB stack at 11%).
- Between runs the *absolute* figures are not reproducible. Run 2 was slower than run 1 on nearly every row, by 10%
  to 30% for the List groups and by 30% to 110% for several Expr groups (for example Expr `traverse` Option, 1,000
  nodes, (a): 60.3, 127 and 55.1 ns per node in the three runs). The machine was shared with other work and I could
  not separate that from thermal effects. Treat every absolute ns figure as good to a factor of about two at worst.
- The *ratios* inside a group are far more stable, because the variants of a group are sampled round-robin in the
  same process. For the groups that run on the default stack with inputs up to a few thousand elements, the three
  runs agree to within about 0.1x on almost every row for (a), (a2) and (b). Exceptions are listed below.
- Some rows are bimodal between processes while tight within a process. List `map` n=100,000, (b2): 9.55, 11.3 and
  18.4 ns in the three runs, each with an IQR near 1%; a smoke run before these gave 18.0. The within-run IQR does
  not capture this. I did not find the cause; allocation-heavy rows on large inputs are the ones affected, which
  points at heap and GC state, but that is a guess.
- Forcing a GC before each sample matters for the trampoline: its ratio to (a) is lower in the `--no-gc` run for
  most small and medium groups, typically by 5% to 15% (for example Expr `map` 1,000 nodes: 2.56x, 2.56x, 2.20x),
  though not for all (Expr `traverse` Identity, 1,000 nodes: 1.46x, 1.38x, 1.52x). It does not change the ordering
  of (a), (b) and (c) in any group where (a) runs on the default stack.

### Where (a) can run on the default stack (List up to 1,000; balanced Expr trees; Expr spine of 2,000)

- **Trampoline (c)** is slower than (a) in every one of these groups in every run: 1.8x to 3.3x for `map`, 1.4x to
  4.1x for `reduce`, 1.2x to 3.0x for `traverse`. The `traverse` ratios are lower because the applicative's own work
  is a larger share of the total.
- **Explicit stack (b)**, `reduce`: faster than (a) in every group and run. List: 0.5x at n=10, 0.17x to
  0.18x at n=1,000 (it is a `while` loop). Expr: 0.79x to 0.85x on the 1,000-node tree, 0.64x to 0.67x on the deep
  tree, 0.89x to 0.97x on the 100,000-node tree.
- **Explicit stack (b)**, `map` and `traverse`: close to (a), and the sign depends on the input.
  - List n=10: 1.3x to 1.5x slower, the same in all runs (two arrays are set up for ten elements).
  - List n=1,000: 0.93x to 0.97x, consistently a little faster, by less than the run-to-run drift in absolute time.
  - Expr balanced, 1,000 nodes: `map` 1.19x to 1.21x slower in all three runs; `traverse` between 0.86x and 1.15x,
    with the sign changing between runs.
  - Expr deep, depth 2,000: `map` 0.96x to 1.08x; `traverse` 0.88x to 0.97x.
  - Expr balanced, 100,000 nodes: `map` 1.03x, 1.60x, 1.09x; `traverse` 0.99x to 1.28x. Too unstable to call beyond
    "not faster".
- **Single-pass loop (b2)**, List `map`: 0.81x at n=10 and 0.54x at n=1,000, stable across runs.
- **Inlining the array field (a2)**: `reduce` 0.90x to 0.99x and `map` 0.86x to 0.97x in every group and run but
  one. So a gain of a few percent up to about 14%, consistent in sign. The outlier is Expr `map` on the 100,000-node
  tree: 0.55x, 0.97x, 0.77x. I would not quote the 0.55x.

### Beyond (a)'s limit (List 100,000 and 1,000,000; Expr spine 200,000)

- On the default stack (a) throws `RangeError` for all of these, so there is nothing to compare with there.
- **(c) versus (b)**: the trampoline is slower in every group and run. List `map` 5x to 9x at n=100,000 and about
  4.1x to 4.5x at n=1,000,000; List `reduce` 6x to 7.5x; List `traverse` 1.7x to 3.9x; deep Expr `map` 3.5x to
  3.8x, `reduce` 4.6x to 4.9x, `traverse` 1.9x to 2.3x.
- **Cost per element rises with size for everything that allocates.** (b) List `map` goes from about 15 ns at
  n=1,000 to 19-23 at 100,000 and 50-60 at 1,000,000; the trampoline from about 35 to 120-170 to 220-260.
  (b) List `reduce`, which allocates nothing, stays at 1.7 to 2.8 ns throughout. So at these sizes most of the time
  is memory management rather than control flow. That reading is an inference from the pattern; I did not profile.
- **With a 900 MB stack, n=1,000,000 and depth 200,000**: (a) is slower than (b) in every group and run (`map`
  0.35x to 0.41x for List, 0.36x to 0.55x for Expr; `traverse` 0.13x to 0.25x), and for `traverse` (a) is also
  slower than the trampoline (0.39x to 0.68x). For `map` the trampoline is still slower than (a) (1.2x to
  1.7x on both types). `reduce` differs by type: on the List (b) is 0.09x to 0.21x and the trampoline 0.58x to
  1.22x; on the deep Expr (a2) and (b) are both 0.16x to 0.19x, so there most of (a)'s cost is the array instance,
  and the trampoline is 0.84x to 0.87x. A plausible cause for (a)'s slowness at this depth is the garbage collector scanning a very deep stack on every collection; not verified.
- **With a 900 MB stack, n=100,000**: not usable. (a) List `map` measured 15.7, 29.9 and 39.6 ns in the three
  runs, and (a) List `traverse` Identity 66.3, 25.6 and 67.3, so the ratios swing from 0.66x to 1.04x for (b) in
  one group and from 0.70x to 2.21x in another. No conclusion should be drawn from the `map` and `traverse` groups
  at this size. `reduce` was stable there: (b) 0.13x in all three runs, trampoline 0.94x to 1.05x.

### The array field alone (d)

Arrays of small integers mapped with `x => x + 1`; absolute times drifted 10% to 30% between runs, ratios did not.

- The `dual` wrapper costs 3% to 5% at length 4 and nothing measurable at length 1,000 and above.
- A `for` loop into a preallocated array is 0.91x to 0.92x of the instance at length 4, 0.96x to 0.97x at length
  1,000, and 0.21x at length 100,000 (`Array.prototype.map` itself is slow there: 6.6 to 7.6 ns per element against
  1.1 to 1.3 at length 1,000).
- A `for` loop with `push` is *slower* than `Array.prototype.map` at lengths 4 (1.35x) and 1,000 (2.3x), and faster
  only at 100,000 (0.58x).
- These arrays hold numbers. In `Expr` the elements are objects and the callback recurses; the (a) versus (a2) rows
  are the measurement of that case.

### Not measured, or not measured reliably

- Absolute times (see Noise), and any difference under roughly 10% between two variants of a group.
- The recursive baseline at 100,000 elements under an enlarged stack.
- Cold code. Everything is timed after warm-up, in optimised code. Code that runs once, in the interpreter, may rank
  the variants differently; the overflow depths above show that frames are larger there.
- Memory. Peak heap use was not recorded. (b) keeps one frame object or two array elements per pending node; (c) keeps
  one or two closures per pending node plus a thunk per bounce; (a) keeps a native stack frame.
- Polymorphic call sites. Each process sees one `f` and one applicative, the best case for inlining in every
  variant. A program that calls the same derived function with many different callbacks would not get that.
- Lazy or asynchronous applicatives (see "Traverse with an explicit stack"), and any applicative that
  short-circuits.
- Other engines, other CPUs, other Node versions.

---

## Generated code

The generator had a trampoline backend until commit 1fede36; it has been removed, and the generator emits plain
recursive code only. Its generated code measured the same as the hand-written trampoline variant (c): between about
1.1x and 3.6x the recursive code's time for `map`, `reduce` and `traverse` on inputs both handle, and 3x to 4x for
`cata` over a List. The full tables are in that commit's `bench/README.md`
(`git show 1fede36:bench/README.md`), and the `gen-` groups that produced them in its `bench/run.ts`.
