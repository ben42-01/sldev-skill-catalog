// The watch list: which pairs, where, on what timeframe, and where alerts go. Every pair is the user's choice.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { type ExchangeId, parseExchange } from './exchanges.ts'
import { type Pair, type Timeframe, parsePair, parseTimeframe } from './pairs.ts'
import { DEFAULTS, type Settings } from './signals.ts'
import { parseTarget } from './notify.ts'

export type AlertKind = 'coiling' | 'breakout'
export const ALERT_KINDS: AlertKind[] = ['coiling', 'breakout']

export interface Watch {
  pair: Pair
  exchanges: ExchangeId[]
  timeframe: Timeframe
  alerts: AlertKind[]
  /** exchanges that must show the same signal before it alerts */
  confirm: number
  settings: Settings
}

export interface Config {
  watch: Watch[]
  notify: string[]
  cooldownMs: number
}

export const EXAMPLE = `# market-watch: what to watch and where alerts go.
watch:
  - pair: BTC/USDT
    exchanges: [binance, bybit, kraken]
    timeframe: 1h          # 1m 5m 15m 30m 1h 4h 1d
    alerts: [coiling, breakout]
    volume_x: 2.0          # breakout candle's volume vs its 20-candle average
    confirm: 2             # exchanges that must agree
  - pair: ETH/USDT
    exchanges: [binance]
    timeframe: 4h

notify:
  - desktop
  # - ntfy:pick-a-long-random-topic      # push to your phone with the ntfy app
  # - webhook:MARKET_WATCH_WEBHOOK       # POSTs to the URL in this env var (Discord, Slack...)
cooldown: 4h               # don't repeat the same alert for a pair sooner than this
`

export function defaultConfigPath(env = process.env): string {
  if (env.MARKET_WATCH_CONFIG) return env.MARKET_WATCH_CONFIG
  const base = env.XDG_CONFIG_HOME || (process.platform === 'win32' ? env.APPDATA : undefined) || join(homedir(), '.config')
  return join(base as string, 'market-watch', 'config.yml')
}

export function parseDuration(text: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(m|h|d)$/.exec(String(text).trim())
  if (!m) throw new Error(`"${text}" is not a duration: write 30m, 4h or 1d`)
  return Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm' | 'h' | 'd']
}

const list = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)])

export interface WatchInput {
  pair: string
  exchanges?: string[] | string
  timeframe?: string
  alerts?: string[] | string
  volume_x?: number
  confirm?: number
}

export function parseWatch(raw: WatchInput, where = 'watch'): Watch {
  try {
    if (!raw || typeof raw.pair !== 'string') throw new Error('needs a pair, for example BTC/USDT')
    const exchanges = list(raw.exchanges ?? 'binance').map(parseExchange)
    if (!exchanges.length) throw new Error('needs at least one exchange')
    const alerts = list(raw.alerts ?? ALERT_KINDS).map((a) => {
      if (!(ALERT_KINDS as string[]).includes(a)) throw new Error(`"${a}" is not an alert: one of ${ALERT_KINDS.join(', ')}`)
      return a as AlertKind
    })
    const confirm = raw.confirm ?? 1
    if (!Number.isInteger(confirm) || confirm < 1 || confirm > exchanges.length) throw new Error(`confirm must be between 1 and the number of exchanges (${exchanges.length})`)
    const volumeX = raw.volume_x ?? DEFAULTS.volumeX
    if (typeof volumeX !== 'number' || volumeX < 1) throw new Error('volume_x must be a number of at least 1')
    return { pair: parsePair(raw.pair), exchanges: [...new Set(exchanges)], timeframe: parseTimeframe(raw.timeframe ?? '1h'), alerts: [...new Set(alerts)], confirm, settings: { ...DEFAULTS, volumeX } }
  } catch (e) {
    throw new Error(`${where}: ${(e as Error).message}`)
  }
}

export function parseConfig(text: string): Config {
  const raw = (parse(text) ?? {}) as Record<string, unknown>
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the config must be a mapping with watch:, notify: and cooldown:')
  const watches = raw.watch ?? []
  if (!Array.isArray(watches)) throw new Error('watch: must be a list of pairs')
  const notify = list(raw.notify)
  for (const t of notify) parseTarget(t)
  return {
    watch: watches.map((w, i) => parseWatch(w as WatchInput, `watch[${i}]`)),
    notify,
    cooldownMs: parseDuration(String(raw.cooldown ?? '4h'))
  }
}
