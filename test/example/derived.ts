import * as recursive from './modes/recursive.ts'
import * as trampoline from './modes/trampoline.ts'

/** What the generated files of one mode export. That the other mode fits this type is part of what is checked. */
export type Derived = typeof recursive

export const modes: Record<'recursive' | 'trampoline', Derived> = { recursive, trampoline }

/**
 * The generated code that the tests in this directory run against. `laws.ts`, `properties.ts` and `recursion.ts`
 * run against the recursive mode; `trampoline.ts` chooses the other and then imports those three.
 */
export let derived: Derived = recursive

export function use(mode: keyof typeof modes): void {
  derived = modes[mode]
}
