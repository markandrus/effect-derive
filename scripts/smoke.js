// Builds both packages, then loads the runtime from the build as a consumer would: once as an ES module and once as
// CommonJS, through the `exports` of its package.json.
import * as assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

execFileSync('pnpm', ['build'], { stdio: 'inherit' })

const runtime = '@markandrus/effect-derive-runtime'
const require = createRequire(import.meta.url)

assert.match(import.meta.resolve(`${runtime}/typeclass/Covariant`), /\/lib\/esm\/typeclass\/Covariant\.js$/)
const { make } = await import(`${runtime}/typeclass/Covariant`)
const Identity = make((self, f) => f(self))
assert.strictEqual(
  Identity.map(1, n => n + 1),
  2
)

assert.match(require.resolve(`${runtime}/instances/Array`), /\/lib\/cjs\/instances\/Array\.js$/)
const { ArrayCovariant } = require(`${runtime}/instances/Array`)
assert.deepStrictEqual(ArrayCovariant.map(n => n + 1)([1, 2]), [2, 3])

// Modules that are not part of the public interface cannot be imported.
assert.throws(() => require.resolve(`${runtime}/internal/family`), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
assert.throws(() => require.resolve(`${runtime}/dual`), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })

console.log('smoke: the built runtime loads as an ES module and as CommonJS')
