// The tests of this directory, against the code generated with --recursion trampoline.
import { use } from './derived.ts'

use('trampoline')
await import('./laws.ts')
await import('./properties.ts')
await import('./recursion.ts')
