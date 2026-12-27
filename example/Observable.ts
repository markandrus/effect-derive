/**
 * The listener consumes an A, and `subscribe` consumes the listener: a parameter of a parameter is produced again,
 * so this is Covariant. `subscribe` returns the function that unsubscribes.
 */
// @derive Covariant
export type Observable<A> = { subscribe: (listener: (value: A) => void) => () => void }
