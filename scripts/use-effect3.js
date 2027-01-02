// Makes every import of `effect` resolve to Effect 3, which is installed under the name `effect-3`.
//
// `pnpm test:effect3` loads this file with `node --import`. `node --test` passes the flag on to the process that it
// starts for each test file.
import { registerHooks } from 'node:module'

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(/^effect(\/|$)/.test(specifier) ? `effect-3${specifier.slice('effect'.length)}` : specifier, context)
})
