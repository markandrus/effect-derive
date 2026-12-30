// Loads the built runtime the way a consumer would: once as an ES module and once as CommonJS, through the `exports`
// of its package.json. Run it with `pnpm smoke`, which builds both packages first.
import * as assert from 'node:assert'
import { createRequire } from 'node:module'

const runtime = '@markandrus/effect-derive-runtime'
const require = createRequire(import.meta.url)

assert.match(import.meta.resolve(`${runtime}/typeclass/Covariant`), /\/lib\/esm\/typeclass\/Covariant\.js$/)
const { make } = await import(`${runtime}/typeclass/Covariant`)
const Identity = make((self, f) => f(self))
assert.strictEqual(
  Identity.map(1, n => n + 1),
  2
)

// `require.resolve` returns a file path, which has backslashes on Windows.
assert.match(require.resolve(`${runtime}/instances/Array`), /[\\/]lib[\\/]cjs[\\/]instances[\\/]Array\.js$/)
const { ArrayCovariant } = require(`${runtime}/instances/Array`)
assert.deepStrictEqual(ArrayCovariant.map(n => n + 1)([1, 2]), [2, 3])

// Modules that are not part of the public API cannot be imported.
assert.throws(() => require.resolve(`${runtime}/internal/family`), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
assert.throws(() => require.resolve(`${runtime}/dual`), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })

console.log('smoke: the built runtime loads as an ES module and as CommonJS')
