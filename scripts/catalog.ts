// Finds, parses and validates every catalog entry, and turns them into catalog.json.
// Shared by scripts/check.ts, scripts/build.ts and the tests. No side effects beyond reading files.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parse } from 'yaml'

export const KINDS = ['skill', 'workflow', 'pack', 'mcp'] as const
export type Kind = (typeof KINDS)[number]

export const MAX_SKILL_LINES = 300

/** Commands a skill may only tell an agent to run with a stated reason in entry.yml `allow:`. */
export const RISKY = ['git push', 'rm -rf', 'sudo', 'curl', 'wget'] as const
/** Of those, the ones that mean the skill uses the network. */
const NETWORK_WORDS = ['curl', 'wget']

export interface CatalogEntry {
  id: string
  kind: Kind
  title: string
  summary: string
  category: string
  tags: string[]
  agents: string[]
  needs: string[]
  network: boolean
  writes: string[]
  author: string
  license: string
  version: string
  /** folder (skill, workflow) or file (pack, mcp), relative to the repo, with forward slashes */
  path: string
  /** first 16 hex chars of a sha256 over the entry's files: changes whenever any of them does */
  hash: string
  /** workflow: skill ids in order; pack: its skill ids */
  skills?: string[]
  /** pack: its mcp ids */
  mcp?: string[]
  /** mcp: how to start it */
  server?: { transport: string; command?: string; args?: string[]; url?: string; env: string[]; homepage: string; ours: boolean }
}

export interface Catalog {
  version: 1
  entries: CatalogEntry[]
}

export interface Problem {
  path: string
  message: string
}

interface Found {
  kind: Kind
  /** the id the location implies (folder or file name) */
  id: string
  /** the yml file holding the entry */
  file: string
  /** what the hash covers */
  hashRoot: string
}

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/
const SEMVER = /^\d+\.\d+\.\d+$/

const posix = (p: string): string => p.split(sep).join('/')

function dirs(path: string): string[] {
  if (!existsSync(path)) return []
  return readdirSync(path, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort()
}

function ymls(path: string): string[] {
  if (!existsSync(path)) return []
  return readdirSync(path)
    .filter((f) => f.endsWith('.yml'))
    .sort()
}

function locate(root: string): Found[] {
  const found: Found[] = []
  for (const kind of ['skill', 'workflow'] as const) {
    const base = join(root, `${kind}s`)
    for (const d of dirs(base)) found.push({ kind, id: d, file: join(base, d, 'entry.yml'), hashRoot: join(base, d) })
  }
  for (const [kind, folder] of [['pack', 'packs'], ['mcp', 'mcp']] as const) {
    const base = join(root, folder)
    for (const f of ymls(base)) found.push({ kind, id: f.slice(0, -4), file: join(base, f), hashRoot: join(base, f) })
  }
  return found
}

function files(path: string): string[] {
  if (statSync(path).isFile()) return [path]
  return readdirSync(path, { withFileTypes: true })
    .filter((d) => !d.name.startsWith('.'))
    .flatMap((d) => (d.isDirectory() ? files(join(path, d.name)) : [join(path, d.name)]))
}

export function hashOf(path: string): string {
  const h = createHash('sha256')
  const root = statSync(path).isFile() ? join(path, '..') : path
  for (const f of files(path).sort()) {
    h.update(posix(relative(root, f)))
    h.update('\0')
    h.update(readFileSync(f))
    h.update('\0')
  }
  return h.digest('hex').slice(0, 16)
}

/** The YAML front matter of a Markdown file, or null when it has none. */
export function frontMatter(text: string): Record<string, unknown> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)
  if (!m) return null
  const v = parse(m[1]) as unknown
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

/** Reads every entry under root. Entries with problems are left out of `entries` and reported. */
export function readCatalog(root: string): { catalog: Catalog; problems: Problem[] } {
  const problems: Problem[] = []
  const entries: CatalogEntry[] = []

  for (const f of locate(root)) {
    const at = posix(relative(root, f.file))
    const bad = (message: string): void => void problems.push({ path: at, message })
    const before = problems.length

    if (!existsSync(f.file)) {
      bad('missing entry.yml')
      continue
    }
    let raw: Record<string, unknown>
    try {
      const v = parse(readFileSync(f.file, 'utf8')) as unknown
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not a mapping')
      raw = v as Record<string, unknown>
    } catch (e) {
      bad(`not valid YAML: ${(e as Error).message}`)
      continue
    }

    if (!ID.test(f.id)) bad(`"${f.id}" is not a kebab-case id`)
    if (raw.id !== f.id) bad(`id is ${JSON.stringify(raw.id)}, but its ${f.kind === 'pack' || f.kind === 'mcp' ? 'file' : 'folder'} is "${f.id}"`)
    if (!KINDS.includes(raw.kind as Kind)) bad(`unknown kind ${JSON.stringify(raw.kind)} (one of ${KINDS.join(', ')})`)
    else if (raw.kind !== f.kind) bad(`kind is "${String(raw.kind)}", but it sits where ${f.kind} entries go`)

    for (const k of ['title', 'summary', 'category', 'author', 'license', 'version']) {
      if (typeof raw[k] !== 'string' || !(raw[k] as string).trim()) bad(`missing ${k}`)
    }
    if (typeof raw.version === 'string' && !SEMVER.test(raw.version)) bad(`version "${raw.version}" is not x.y.z`)
    if (raw.tags !== undefined && !isStrings(raw.tags)) bad('tags must be a list of words')

    const trust = f.kind === 'skill' || f.kind === 'workflow'
    if (trust) {
      for (const k of ['agents', 'needs', 'writes']) if (!isStrings(raw[k])) bad(`missing ${k} (a list, [] for none)`)
    }
    if (f.kind !== 'pack' && typeof raw.network !== 'boolean') bad('missing network (true or false)')

    const allow = (raw.allow ?? {}) as Record<string, unknown>
    if (typeof allow !== 'object' || Array.isArray(allow)) bad('allow must map a command to the reason it is needed')

    if (f.kind === 'skill') {
      const md = join(f.hashRoot, 'SKILL.md')
      if (!existsSync(md)) bad('missing SKILL.md')
      else {
        const text = readFileSync(md, 'utf8')
        const lines = text.split('\n').length
        if (lines > MAX_SKILL_LINES) bad(`SKILL.md has ${lines} lines (at most ${MAX_SKILL_LINES}; move reference material to side files)`)
        let fm: Record<string, unknown> | null = null
        try {
          fm = frontMatter(text)
        } catch (e) {
          bad(`SKILL.md front matter is not valid YAML: ${(e as Error).message}`)
        }
        if (!fm) bad('SKILL.md has no front matter (--- name, description ---)')
        else {
          if (fm.name !== f.id) bad(`SKILL.md name is ${JSON.stringify(fm.name)}, but the folder is "${f.id}"`)
          if (typeof fm.description !== 'string' || !fm.description.trim()) bad('SKILL.md has no description')
        }
        for (const word of RISKY) {
          if (!text.includes(word)) continue
          if (typeof allow[word] !== 'string' || !(allow[word] as string).trim()) bad(`SKILL.md mentions "${word}": say why under allow: in entry.yml`)
          if (NETWORK_WORDS.includes(word) && raw.network === false) bad(`SKILL.md uses "${word}", so network must be true`)
        }
      }
    }

    if (f.kind === 'workflow' && (!isStrings(raw.skills) || raw.skills.length === 0)) bad('a workflow lists its skills in order (skills: [...])')
    if (f.kind === 'pack') {
      if (!isStrings(raw.skills)) bad('a pack lists its skills (skills: [...], [] for none)')
      if (!isStrings(raw.mcp)) bad('a pack lists its mcp servers (mcp: [...], [] for none)')
    }

    let server: CatalogEntry['server']
    if (f.kind === 'mcp') {
      const transport = raw.transport
      if (transport !== 'stdio' && transport !== 'http') bad('transport must be stdio or http')
      if (transport === 'stdio' && typeof raw.command !== 'string') bad('a stdio server needs command')
      if (transport === 'http' && typeof raw.url !== 'string') bad('an http server needs url')
      if (raw.args !== undefined && !isStrings(raw.args)) bad('args must be a list of strings')
      if (raw.env !== undefined && !isStrings(raw.env)) bad('env lists variable names only, never values')
      if (typeof raw.homepage !== 'string') bad('missing homepage')
      if (typeof raw.ours !== 'boolean') bad('missing ours (true when this repo publishes it)')
      server = {
        transport: String(transport),
        ...(typeof raw.command === 'string' ? { command: raw.command } : {}),
        ...(isStrings(raw.args) ? { args: raw.args } : {}),
        ...(typeof raw.url === 'string' ? { url: raw.url } : {}),
        env: isStrings(raw.env) ? raw.env : [],
        homepage: String(raw.homepage),
        ours: raw.ours === true
      }
    }

    if (problems.length > before) continue
    entries.push({
      id: f.id,
      kind: f.kind,
      title: raw.title as string,
      summary: raw.summary as string,
      category: raw.category as string,
      tags: (raw.tags as string[] | undefined) ?? [],
      agents: isStrings(raw.agents) ? raw.agents : ['any'],
      needs: isStrings(raw.needs) ? raw.needs : [],
      network: raw.network === true,
      writes: isStrings(raw.writes) ? raw.writes : [],
      author: raw.author as string,
      license: raw.license as string,
      version: raw.version as string,
      path: posix(relative(root, f.hashRoot)),
      hash: hashOf(f.hashRoot),
      ...(isStrings(raw.skills) ? { skills: raw.skills } : {}),
      ...(isStrings(raw.mcp) ? { mcp: raw.mcp } : {}),
      ...(server ? { server } : {})
    })
  }

  // references between entries
  const ids = (kind: Kind): Set<string> => new Set(entries.filter((e) => e.kind === kind).map((e) => e.id))
  const skills = ids('skill')
  const servers = ids('mcp')
  for (const e of entries) {
    const at = e.kind === 'workflow' ? `${e.path}/entry.yml` : e.path
    for (const s of e.skills ?? []) if (!skills.has(s)) problems.push({ path: at, message: `refers to skill "${s}", which doesn't exist` })
    for (const m of e.mcp ?? []) if (!servers.has(m)) problems.push({ path: at, message: `refers to mcp server "${m}", which doesn't exist` })
  }

  // a pack's trust line is the sum of its parts', never typed by hand
  const byId = new Map(entries.map((e) => [`${e.kind}:${e.id}`, e]))
  for (const p of entries.filter((e) => e.kind === 'pack')) {
    const parts = [...(p.skills ?? []).map((s) => byId.get(`skill:${s}`)), ...(p.mcp ?? []).map((m) => byId.get(`mcp:${m}`))].filter((e) => !!e)
    const union = (pick: (e: CatalogEntry) => string[]): string[] => [...new Set(parts.flatMap(pick))].sort()
    // works on the agents every one of its skills works on
    const limited = parts.filter((e) => e.kind === 'skill' && !e.agents.includes('any')).map((e) => e.agents)
    p.agents = limited.length ? limited.reduce((a, b) => a.filter((x) => b.includes(x))).sort() : ['any']
    p.needs = union((e) => e.needs)
    p.writes = union((e) => e.writes)
    p.network = parts.some((e) => e.network)
  }

  entries.sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)))
  return { catalog: { version: 1, entries }, problems }
}

export function catalogJson(catalog: Catalog): string {
  return `${JSON.stringify(catalog, null, 2)}\n`
}

export function printProblems(problems: Problem[]): void {
  for (const p of problems) console.error(`${p.path}: ${p.message}`)
  console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}.`)
}
