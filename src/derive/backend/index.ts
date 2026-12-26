import { DeriveError } from '../analyze.ts'
import type { Backend } from './Backend.ts'
import { recursive } from './recursive.ts'
import { trampoline } from './trampoline.ts'

export type { Backend, Class, Context, Derived, Resolved, SchemeMember } from './Backend.ts'

/** The backends that come with the package, by the name the `--recursion` option gives them. */
export const backends = { recursive, trampoline } satisfies Record<string, Backend>

export type Recursion = keyof typeof backends

/** The backend for the `recursion` option: one of the names in {@link backends}, or a backend of your own. */
export function backendFor(recursion: string | Backend = 'recursive'): Backend {
  if (typeof recursion !== 'string') return recursion
  if (Object.hasOwn(backends, recursion)) return backends[recursion as Recursion]
  throw new DeriveError(`Unknown recursion mode "${recursion}"; expected one of ${Object.keys(backends).join(', ')}`)
}
