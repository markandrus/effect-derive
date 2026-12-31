/**
 * The function `dual`, which gives a function both a data-first and a data-last form, as `dual` in Effect does.
 *
 * The package does not export this module.
 *
 * @internal
 */

// biome-ignore lint/suspicious/noExplicitAny: any function, as in Effect's own `dual`
type Fn = (...args: Array<any>) => any

/**
 * Makes a data-first function of two, three or four arguments callable in data-last form too. When the result is called
 * with one argument fewer, it returns a function that takes the first argument:
 *
 *     const map = dual(2, (self, f) => self.map(f))
 *     map([1, 2], n => n + 1)  // data-first
 *     map(n => n + 1)([1, 2])  // data-last
 *
 * This is adapted from the arity form of `dual` in `effect/Function`, so that the runtime works without the `effect`
 * package. It checks `arguments.length` and does not use a rest parameter, because a rest parameter makes a new
 * array on every call. In a loop of 20 million data-first calls on Node.js 23.6, a version with a rest parameter took
 * about 18 ns per call, and this one about 10 ns.
 *
 * @internal
 */
export function dual<DataLast extends Fn, DataFirst extends Fn>(arity: 2 | 3 | 4, body: DataFirst): DataLast & DataFirst
// These are function declarations because an arrow function has no `arguments` object of its own.
export function dual(arity: 2 | 3 | 4, body: Fn): Fn {
  function dual2(a: unknown, b: unknown) {
    // biome-ignore lint/complexity/noArguments: see above
    return arguments.length >= 2 ? body(a, b) : (self: unknown) => body(self, a)
  }
  function dual3(a: unknown, b: unknown, c: unknown) {
    // biome-ignore lint/complexity/noArguments: see above
    return arguments.length >= 3 ? body(a, b, c) : (self: unknown) => body(self, a, b)
  }
  function dual4(a: unknown, b: unknown, c: unknown, d: unknown) {
    // biome-ignore lint/complexity/noArguments: see above
    return arguments.length >= 4 ? body(a, b, c, d) : (self: unknown) => body(self, a, b, c)
  }
  return arity === 2 ? dual2 : arity === 3 ? dual3 : dual4
}
