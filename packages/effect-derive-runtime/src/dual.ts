// biome-ignore lint/suspicious/noExplicitAny: any function, as in Effect's own `dual`
type Fn = (...args: Array<any>) => any

/**
 * Give a data-first function of two or three arguments a data-last form as well: called with one argument fewer,
 * the result waits for the first. `map(self, f)` and `map(f)(self)` are then the same function.
 *
 * Adapted from the arity form of `dual` in `effect/Function`, so that the runtime does not need the `effect` package:
 * only `instances/Option` and `instances/Effect` import it. The arguments are counted, not collected in a rest
 * parameter, which measured about half the time per call.
 */
export function dual<DataLast extends Fn, DataFirst extends Fn>(arity: 2 | 3, body: DataFirst): DataLast & DataFirst
// Function declarations, not arrows: `arguments` has to be that of the call.
export function dual(arity: 2 | 3, body: Fn): Fn {
  function dual2(a: unknown, b: unknown) {
    // biome-ignore lint/complexity/noArguments: see above
    return arguments.length >= 2 ? body(a, b) : (self: unknown) => body(self, a)
  }
  function dual3(a: unknown, b: unknown, c: unknown) {
    // biome-ignore lint/complexity/noArguments: see above
    return arguments.length >= 3 ? body(a, b, c) : (self: unknown) => body(self, a, b)
  }
  return arity === 2 ? dual2 : dual3
}
