// Copies one file, like `cp`, on any operating system.
//
// Usage: node scripts/copy.js <from> <to>
import * as fs from 'node:fs'

const [from, to, ...rest] = process.argv.slice(2)
if (from === undefined || to === undefined || rest.length > 0) {
  console.error('Usage: node scripts/copy.js <from> <to>')
  process.exit(1)
}
fs.copyFileSync(from, to)
