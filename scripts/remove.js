// Removes files and directories, like `rm -rf`, on any operating system. A path that does not exist is not an error.
//
// Usage: node scripts/remove.js <path>...
import * as fs from 'node:fs'

for (const target of process.argv.slice(2)) fs.rmSync(target, { recursive: true, force: true })
