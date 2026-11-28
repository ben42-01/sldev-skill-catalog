// npm run build: writes catalog.json. With --check (CI), writes nothing and fails when catalog.json is stale.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { catalogJson, printProblems, readCatalog } from './catalog.ts'

const root = join(import.meta.dirname, '..')
const out = join(root, 'catalog.json')
const { catalog, problems } = readCatalog(root)
if (problems.length) {
  printProblems(problems)
  process.exit(1)
}
const text = catalogJson(catalog)
const current = existsSync(out) ? readFileSync(out, 'utf8') : null

if (process.argv.includes('--check')) {
  if (current !== text) {
    console.error('catalog.json is out of date: run npm run build and commit it.')
    process.exit(1)
  }
  console.log('catalog.json is up to date.')
} else if (current === text) {
  console.log(`catalog.json unchanged (${catalog.entries.length} entries).`)
} else {
  writeFileSync(out, text)
  console.log(`Wrote catalog.json (${catalog.entries.length} entries).`)
}
