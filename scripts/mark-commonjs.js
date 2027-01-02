// Writes a package.json that marks a directory of build output as CommonJS. The runtime package is
// `"type": "module"`, so Node.js would otherwise load the `.js` files of its CommonJS build as ES modules.
//
// Usage: node scripts/mark-commonjs.js <directory>
import * as fs from 'node:fs'
import * as path from 'node:path'

const [directory, ...rest] = process.argv.slice(2)
if (directory === undefined || rest.length > 0) {
  console.error('Usage: node scripts/mark-commonjs.js <directory>')
  process.exit(1)
}
fs.writeFileSync(path.join(directory, 'package.json'), '{ "type": "commonjs" }\n')
