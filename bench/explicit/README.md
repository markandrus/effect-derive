# Explicit-stack prototype

Hand-written code in the style an explicit-stack code generator would emit: what is pending is kept as tagged
records ("frames") in an array, and one loop switches on the tag. There are no continuations, no `any`, and no
casts. It is here to answer whether such a generator is worth building; nothing in `src` uses it.

```sh
node bench/explicit/check.ts                      # agreement with the generated code, deep inputs (about 5 s)
node bench/explicit/run.ts                        # every group, 3 fresh processes each (several minutes)
node bench/explicit/run.ts --filter=expr --runs=1 # groups whose id contains the text; --list prints the ids
npx tsc -p bench/explicit/tsconfig.json           # the directory type-checks on its own
```

## Files

| File | Type | What it shows |
| --- | --- | --- |
| `List.ts` | `example/List.ts` | The recipe: a frame type, a call loop, a resume loop. `reduce` needs no frame. |
| `Expr.ts` | `example/Expr.ts` | Several recursive fields and an array of children. |
| `PingPong.ts` | `example/Ping.ts`, `Pong.ts` | Two types in two files share one loop; needs `!` declarations. |
| `Chain.ts` | `example/Wrapped.ts` | Recursion through Slot, Record and Option, each written out inside Chain's loop. |
| `LazyList.ts` | `example/Stream.ts` | Function fields: `map` is the recursive code unchanged. |
| `schemes.ts` | any base functor | `cata`, `ana`, `cataM` from Covariant, Foldable and Traversable alone. |
| `check.ts`, `run.ts`, `data.ts` | | The checks, the timing harness, and input builders. |
| `results.txt` | | Output of one full `run.ts` at commit 1fede36 (Apple M2, Node 23.6, other processes running). |

## Method

As `bench/run.ts`: every group is one operation on one input and runs in a process of its own; the variants are
checked to agree, warmed up, calibrated to about 8 ms a sample, and sampled round-robin with a forced GC before each
sample. Each group is run in three fresh processes, and the table gives the lowest and highest ratio of the three.
The explicit-stack functions are wrapped with the same `make` as the generated ones, so all pay for `dual`.
On inputs too deep for the generated code, `run.ts` times the explicit-stack code alone.
Differences under 10% are noise on this machine.

## Summary of `results.txt`

`results.txt` and the (t) columns below were measured at commit 1fede36, against the output of a trampoline backend
that the generator had then. That backend has been removed, with its generated code (`example/trampoline/`), so
`run.ts` now reproduces only the (r) comparison.

Time relative to the generated recursive code (r) and the generated trampoline code (t):

| | not deep (10 to 1,000 deep, and a balanced tree of 100,000) | deep (100,000 and up; recursion overflows) |
| --- | --- | --- |
| `map` | 0.8x to 1.4x r, 0.2x to 0.45x t | 0.10x to 0.44x t |
| `reduce` | 0.25x to 1.0x r, 0.1x to 0.3x t | 0.17x to 0.45x t |
| `traverse` (Identity) | 0.3x to 1.4x r, 0.35x to 1.0x t | 0.37x to 0.7x t |
| `cata` (`schemes.ts`) | 2x to 3.2x r, 0.8x to 1.2x t | 0.9x t |

So the frames buy what the hand-written (b) variants of `bench/impl.ts` promised: the cost of plain recursion,
without its limit. The generic `cata` does not get faster than the trampolined one; what it gains is that it needs
nothing generated beyond the base functor's ordinary instances.
