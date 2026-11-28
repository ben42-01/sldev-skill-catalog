// One pass over a watch: read every exchange, decide what alerts, and drop what already fired.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Watch } from './config.ts'
import { type ExchangeId, type Fetch, fetchCandles } from './exchanges.ts'
import { pairText, timeframeMs } from './pairs.ts'
import { needed, type Reading, read, type SignalKind } from './signals.ts'

export interface ExchangeResult {
  exchange: ExchangeId
  reading: Reading | null
  error?: string
}

export interface Alert {
  /** pair, timeframe and kind: what the cooldown is kept per */
  key: string
  kind: SignalKind
  pair: string
  timeframe: string
  /** close time of the candle that fired, ms */
  at: number
  exchanges: ExchangeId[]
  title: string
  body: string
}

export async function scan(w: Watch, deps: { fetch: Fetch; now: () => number }): Promise<ExchangeResult[]> {
  const limit = needed(w.settings) + 5
  return Promise.all(
    w.exchanges.map(async (exchange): Promise<ExchangeResult> => {
      try {
        const candles = await fetchCandles(exchange, w.pair, w.timeframe, limit, deps)
        const reading = read(candles, w.settings, timeframeMs(w.timeframe))
        return reading ? { exchange, reading } : { exchange, reading: null, error: `only ${candles.length} closed candles, ${needed(w.settings)} needed` }
      } catch (e) {
        return { exchange, reading: null, error: (e as Error).message }
      }
    })
  )
}

const fmt = (n: number): string => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 }).format(n)
const x = (n: number): string => `${n.toFixed(1)}×`
const pct = (n: number): string => `${Math.max(1, Math.round(n * 100))}%`

const KIND_TEXT: Record<SignalKind, string> = { 'breakout-up': 'breakout up', 'breakout-down': 'breakout down', coiling: 'coiling, may break out' }

function explain(kind: SignalKind, r: Reading, w: Watch): string {
  const n = w.settings.lookback
  if (kind === 'breakout-up') return `Closed at ${fmt(r.price)}, above the ${n}-candle high of ${fmt(r.rangeHigh)}, on ${x(r.volumeRatio)} average volume.`
  if (kind === 'breakout-down') return `Closed at ${fmt(r.price)}, below the ${n}-candle low of ${fmt(r.rangeLow)}, on ${x(r.volumeRatio)} average volume.`
  return `Range ${fmt(r.rangeLow)} to ${fmt(r.rangeHigh)} is in the tightest ${pct(r.bandwidthRank)} of the last ${w.settings.squeezeWindow} candles, and volume is rising (${x(r.recentVolumeRatio)} over the last 3). Price ${fmt(r.price)}.`
}

/** The signals at least `confirm` exchanges agree on, as alerts. */
export function decide(w: Watch, results: ExchangeResult[]): Alert[] {
  const alerts: Alert[] = []
  const kinds: SignalKind[] = [...(w.alerts.includes('breakout') ? (['breakout-up', 'breakout-down'] as const) : []), ...(w.alerts.includes('coiling') ? (['coiling'] as const) : [])]
  for (const kind of kinds) {
    const on = results.filter((r) => r.reading?.signals.includes(kind))
    if (on.length < w.confirm) continue
    const first = on[0].reading as Reading
    const pair = pairText(w.pair)
    alerts.push({
      key: `${pair}|${w.timeframe}|${kind}`,
      kind,
      pair,
      timeframe: w.timeframe,
      at: Math.max(...on.map((r) => (r.reading as Reading).at)),
      exchanges: on.map((r) => r.exchange),
      title: `${pair} ${w.timeframe}: ${KIND_TEXT[kind]}`,
      body: `${explain(kind, first, w)} On ${on.map((r) => r.exchange).join(', ')}.`
    })
  }
  return alerts
}

export interface State {
  fired: Record<string, { at: number; firedAt: number }>
}

/** Alerts not sent yet: never the same candle twice, and nothing for the same key within the cooldown. */
export function due(alerts: Alert[], state: State, cooldownMs: number, now: number): { fire: Alert[]; state: State } {
  const fired = { ...state.fired }
  const fire = alerts.filter((a) => {
    const last = fired[a.key]
    if (last && (last.at === a.at || now - last.firedAt < cooldownMs)) return false
    fired[a.key] = { at: a.at, firedAt: now }
    return true
  })
  return { fire, state: { fired } }
}

/** A line per exchange with the numbers behind the signals, for people and agents. */
export function describe(w: Watch, results: ExchangeResult[]): string {
  const lines = [`${pairText(w.pair)} ${w.timeframe}`]
  for (const r of results) {
    if (!r.reading) {
      lines.push(`  ${r.exchange}: ${r.error}`)
      continue
    }
    const g = r.reading
    const sig = g.signals.length ? g.signals.map((s) => KIND_TEXT[s]).join(', ') : 'nothing'
    lines.push(
      `  ${r.exchange}: ${sig}. Price ${fmt(g.price)}, range ${fmt(g.rangeLow)} to ${fmt(g.rangeHigh)}, volume ${x(g.volumeRatio)} (last 3: ${x(g.recentVolumeRatio)}), bandwidth ${(g.bandwidth * 100).toFixed(2)}% (tighter than ${pct(1 - g.bandwidthRank)} of the last ${w.settings.squeezeWindow}), candle closed ${new Date(g.at).toISOString().slice(0, 16).replace('T', ' ')} UTC`
    )
  }
  return lines.join('\n')
}

export function defaultStatePath(env = process.env): string {
  const base = env.XDG_STATE_HOME || (process.platform === 'win32' ? env.LOCALAPPDATA : undefined) || join(homedir(), '.local', 'state')
  return join(base as string, 'market-watch', 'state.json')
}

export function loadState(path: string): State {
  if (!existsSync(path)) return { fired: {} }
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as State
    return v && typeof v.fired === 'object' ? v : { fired: {} }
  } catch {
    return { fired: {} }
  }
}

export function saveState(path: string, state: State): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2))
  renameSync(tmp, path)
}
