// npm run check: lints every entry. Exits 1 with the problems listed.
import { join } from 'node:path'
import { printProblems, readCatalog } from './catalog.ts'

const root = join(import.meta.dirname, '..')
const { catalog, problems } = readCatalog(root)
if (problems.length) {
  printProblems(problems)
  process.exit(1)
}
console.log(`${catalog.entries.length} entr${catalog.entries.length === 1 ? 'y' : 'ies'}, all fine.`)
