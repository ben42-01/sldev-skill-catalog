#!/usr/bin/env node
// market-watch: check (one pass, for schedulers), scan (print the numbers), init (write a config), mcp (stdio server).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { type Alert, decide, defaultStatePath, describe, due, loadState, saveState, scan } from './check.ts'
import { type Config, defaultConfigPath, EXAMPLE, parseConfig, parseDuration, parseWatch, type Watch } from './config.ts'
import type { Fetch } from './exchanges.ts'
import { parseTarget, runCommand, send } from './notify.ts'
import { VERSION } from './version.ts'

const HELP = `market-watch ${VERSION}: watch trading pairs for volume breakouts and tightening ranges.
Public market data from Binance, Bybit and Kraken. No API keys, no trading. Not financial advice.

  market-watch check              run the watch list once; alert on what's new (for cron and schedulers)
  market-watch scan --pair P      print the numbers for one pair now, no alerts
  market-watch init               write an example config to edit
  market-watch mcp                run as an MCP server (stdio)

Options for check and scan:
  --pair BTC/USDT                 a pair instead of the config's watch list
  --exchange binance,bybit        default: binance          (binance, bybit, kraken)
  --timeframe 1h                  default: 1h               (1m 5m 15m 30m 1h 4h 1d)
  --alerts coiling,breakout       default: both
  --volume-x 2                    breakout volume vs its 20-candle average
  --confirm 2                     exchanges that must agree
  --notify desktop,ntfy:topic     instead of the config's   (desktop, stdout, ntfy:<topic>, webhook:<ENV_VAR>)
  --cooldown 4h                   instead of the config's
  --config <file>                 default: ${defaultConfigPath()}
  --dry-run                       print what would alert; send nothing, remember nothing
`

function load(path: string, required: boolean): Config | null {
  if (!existsSync(path)) {
    if (required) throw new Error(`No config at ${path}. Run \`market-watch init\`, or pass --pair.`)
    return null
  }
  return parseConfig(readFileSync(path, 'utf8'))
}

async function main(argv: string[]): Promise<number> {
  const { values: o, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pair: { type: 'string' },
      exchange: { type: 'string' },
      timeframe: { type: 'string' },
      alerts: { type: 'string' },
      'volume-x': { type: 'string' },
      confirm: { type: 'string' },
      notify: { type: 'string' },
      cooldown: { type: 'string' },
      config: { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' }
    }
  })
  const cmd = positionals[0] ?? 'help'
  if (o.version) return void console.log(VERSION), 0
  if (o.help || cmd === 'help') return void console.log(HELP), 0

  if (cmd === 'mcp') {
    const { startMcp } = await import('./mcp.ts')
    await startMcp()
    return -1 // keep running
  }

  const configPath = o.config ?? defaultConfigPath()
  if (cmd === 'init') {
    if (existsSync(configPath)) throw new Error(`${configPath} already exists; edit it, or pass --config <new file>.`)
    mkdirSync(dirname(configPath), { recursive: true })
    writeFileSync(configPath, EXAMPLE)
    console.log(`Wrote ${configPath}. Set the pairs you want, then run: market-watch check --dry-run`)
    return 0
  }
  if (cmd !== 'check' && cmd !== 'scan') throw new Error(`Unknown command "${cmd}". Run market-watch --help.`)

  const split = (s?: string): string[] | undefined => s?.split(',').map((x) => x.trim()).filter(Boolean)
  const config = load(configPath, !o.pair)
  const watches: Watch[] = o.pair
    ? [parseWatch({ pair: o.pair, exchanges: split(o.exchange), timeframe: o.timeframe, alerts: split(o.alerts), volume_x: o['volume-x'] ? Number(o['volume-x']) : undefined, confirm: o.confirm ? Number(o.confirm) : undefined }, '--pair')]
    : (config?.watch ?? [])
  if (!watches.length) throw new Error(`The watch list in ${configPath} is empty.`)

  const deps = { fetch: fetch as unknown as Fetch, now: () => Date.now() }
  let failedAll = true
  const found: Alert[] = []
  for (const w of watches) {
    const results = await scan(w, deps)
    if (results.some((r) => r.reading)) failedAll = false
    for (const r of results) if (r.error) console.error(`market-watch: ${r.error}`)
    if (cmd === 'scan' || o['dry-run']) console.log(describe(w, results))
    found.push(...decide(w, results))
  }

  if (cmd === 'scan' || o['dry-run']) {
    for (const a of found) console.log(`\nWOULD ALERT ${a.title}\n${a.body}`)
    if (!found.length) console.log('\nNothing would alert.')
    return failedAll ? 2 : 0
  }

  const targets = (split(o.notify) ?? config?.notify ?? []).map(parseTarget)
  if (!targets.length) targets.push({ kind: 'stdout' })
  const cooldownMs = o.cooldown ? parseDuration(o.cooldown) : (config?.cooldownMs ?? parseDuration('4h'))
  const statePath = defaultStatePath()
  const { fire, state } = due(found, loadState(statePath), cooldownMs, Date.now())
  for (const a of fire) {
    const failed = await send(targets, a.title, a.body, { fetch: fetch as never, run: runCommand, env: process.env, platform: process.platform, log: (l) => console.log(l) })
    for (const f of failed) console.error(`market-watch: couldn't notify ${f}`)
  }
  saveState(statePath, state)
  return failedAll ? 2 : 0
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code
  },
  (e: Error) => {
    console.error(`market-watch: ${e.message}`)
    process.exitCode = 1
  }
)
