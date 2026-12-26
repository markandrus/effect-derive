import { registerHooks } from 'node:module'

// Loaded with `node --import`, by `pnpm test:effect3`: every import of `effect` gets Effect 3, which is installed
// under the name `effect-3`. `node --test` hands the flag on to the process it starts for each test file.
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(/^effect(\/|$)/.test(specifier) ? `effect-3${specifier.slice('effect'.length)}` : specifier, context)
})
