import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { catalogJson, hashOf, MAX_SKILL_LINES, readCatalog } from '../scripts/catalog.ts'

let root: string

const write = (path: string, text: string): void => {
  const full = join(root, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, text)
}

const entry = (id: string, extra = ''): string =>
  `id: ${id}\nkind: skill\ntitle: T\nsummary: S\ncategory: quality\nagents: [any]\nneeds: []\nnetwork: false\nwrites: []\nauthor: sldev\nlicense: Apache-2.0\nversion: 1.0.0\n${extra}`

const skillMd = (name: string, body = 'Do the thing.\n'): string => `---\nname: ${name}\ndescription: "Use when testing."\n---\n\n${body}`

const skill = (id: string, opts: { entry?: string; md?: string } = {}): void => {
  write(`skills/${id}/entry.yml`, opts.entry ?? entry(id))
  write(`skills/${id}/SKILL.md`, opts.md ?? skillMd(id))
}

const messages = (): string[] => readCatalog(root).problems.map((p) => p.message)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'catalog-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('readCatalog', () => {
  it('is empty for an empty repo', () => {
    assert.deepEqual(readCatalog(root), { catalog: { version: 1, entries: [] }, problems: [] })
  })

  it('reads a valid skill with its path and hash', () => {
    skill('prove-it')
    const { catalog, problems } = readCatalog(root)
    assert.deepEqual(problems, [])
    assert.equal(catalog.entries.length, 1)
    const e = catalog.entries[0]
    assert.equal(e.id, 'prove-it')
    assert.equal(e.path, 'skills/prove-it')
    assert.match(e.hash, /^[0-9a-f]{16}$/)
  })

  it('rejects an id that differs from its folder', () => {
    skill('prove-it', { entry: entry('prove') })
    assert.ok(messages().some((m) => m.includes('its folder is "prove-it"')))
  })

  it('rejects a SKILL.md name that differs from its folder', () => {
    skill('prove-it', { md: skillMd('proveit') })
    assert.ok(messages().some((m) => m.includes('SKILL.md name')))
  })

  it('rejects a missing required field', () => {
    skill('prove-it', { entry: entry('prove-it').replace('summary: S\n', '') })
    assert.ok(messages().includes('missing summary'))
  })

  it('rejects a missing trust field', () => {
    skill('prove-it', { entry: entry('prove-it').replace('writes: []\n', '') })
    assert.ok(messages().some((m) => m.startsWith('missing writes')))
  })

  it('rejects an unknown kind', () => {
    skill('prove-it', { entry: entry('prove-it').replace('kind: skill', 'kind: plugin') })
    assert.ok(messages().some((m) => m.startsWith('unknown kind')))
  })

  it('rejects a SKILL.md over the line limit', () => {
    skill('prove-it', { md: skillMd('prove-it', 'line\n'.repeat(MAX_SKILL_LINES)) })
    assert.ok(messages().some((m) => m.includes(`at most ${MAX_SKILL_LINES}`)))
  })

  it('rejects a skill without SKILL.md or front matter', () => {
    write('skills/a/entry.yml', entry('a'))
    skill('b', { md: 'no front matter\n' })
    const m = messages()
    assert.ok(m.includes('missing SKILL.md'))
    assert.ok(m.some((x) => x.startsWith('SKILL.md has no front matter')))
  })

  it('asks for a reason when a skill mentions a risky command', () => {
    skill('ship', { md: skillMd('ship', 'Then run git push.\n') })
    assert.ok(messages().some((m) => m.includes('"git push"')))
    skill('ship', { md: skillMd('ship', 'Then run git push.\n'), entry: entry('ship', 'allow:\n  git push: pushing is the job, after asking\n') })
    assert.deepEqual(messages(), [])
  })

  it('needs network: true for a skill that uses curl', () => {
    skill('fetch', { md: skillMd('fetch', 'curl the page\n'), entry: entry('fetch', 'allow:\n  curl: reads the docs page\n') })
    assert.ok(messages().some((m) => m.includes('network must be true')))
  })

  it('rejects references to entries that do not exist', () => {
    skill('prove-it')
    write('workflows/bug-to-pr/entry.yml', entry('bug-to-pr', 'skills: [prove-it, nope]\n').replace('kind: skill', 'kind: workflow'))
    write('packs/ship.yml', 'id: ship\nkind: pack\ntitle: T\nsummary: S\ncategory: c\nauthor: a\nlicense: Apache-2.0\nversion: 1.0.0\nskills: [prove-it]\nmcp: [github]\n')
    const m = messages()
    assert.ok(m.includes('refers to skill "nope", which doesn\'t exist'))
    assert.ok(m.includes('refers to mcp server "github", which doesn\'t exist'))
  })

  it('rejects env values on an mcp entry', () => {
    write('mcp/github.yml', 'id: github\nkind: mcp\ntitle: T\nsummary: S\ncategory: c\nauthor: a\nlicense: MIT\nversion: 1.0.0\nnetwork: true\ntransport: stdio\ncommand: gh-mcp\nenv: { GITHUB_TOKEN: abc }\nhomepage: https://example.com\nours: false\n')
    assert.ok(messages().some((m) => m.startsWith('env lists variable names only')))
  })

  it('derives a pack trust line from its parts', () => {
    skill('a', { entry: entry('a').replace('agents: [any]', 'agents: [claude, codex]').replace('writes: []', 'writes: [src]') })
    skill('b', { entry: entry('b').replace('agents: [any]', 'agents: [codex, gemini]').replace('needs: []', 'needs: [gh]') })
    write('mcp/web.yml', 'id: web\nkind: mcp\ntitle: T\nsummary: S\ncategory: c\nauthor: a\nlicense: MIT\nversion: 1.0.0\nnetwork: true\ntransport: http\nurl: https://example.com/mcp\nhomepage: https://example.com\nours: false\n')
    write('packs/both.yml', 'id: both\nkind: pack\ntitle: T\nsummary: S\ncategory: c\nauthor: a\nlicense: Apache-2.0\nversion: 1.0.0\nskills: [a, b]\nmcp: [web]\n')
    const { catalog, problems } = readCatalog(root)
    assert.deepEqual(problems, [])
    const p = catalog.entries.find((e) => e.kind === 'pack')
    assert.deepEqual([p?.agents, p?.needs, p?.writes, p?.network], [['codex'], ['gh'], ['src'], true])
  })

  it('sorts by kind, then id, and builds the same bytes twice', () => {
    skill('zeta')
    skill('alpha')
    write('workflows/flow/entry.yml', entry('flow', 'skills: [alpha]\n').replace('kind: skill', 'kind: workflow'))
    const first = catalogJson(readCatalog(root).catalog)
    assert.deepEqual(JSON.parse(first).entries.map((e: { id: string }) => e.id), ['alpha', 'zeta', 'flow'])
    assert.equal(catalogJson(readCatalog(root).catalog), first)
  })

  it('changes the hash when any file of the entry changes', () => {
    skill('prove-it')
    const before = hashOf(join(root, 'skills/prove-it'))
    write('skills/prove-it/templates/note.md', 'x')
    assert.notEqual(hashOf(join(root, 'skills/prove-it')), before)
  })
})
