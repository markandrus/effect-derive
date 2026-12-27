/** Consumes an Input and produces an Output, as a function does: `dimap` adapts both ends. */
// @derive Profunctor
export type Handler<Input, Output> = { name: string; run: (input: Input) => Output }
