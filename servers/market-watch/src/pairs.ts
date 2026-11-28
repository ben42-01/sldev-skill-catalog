// Pairs and timeframes as the user writes them ("BTC/USDT", "1h"), independent of any exchange.

export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const
export type Timeframe = (typeof TIMEFRAMES)[number]

export const MINUTES: Record<Timeframe, number> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240, '1d': 1440 }

export interface Pair {
  base: string
  quote: string
}

const PART = /^[A-Z0-9]{1,15}$/

/** "BTC/USDT", "btc-usdt" or "BTC_USDT". A separator is required: "BTCUSDT" can't be split reliably. */
export function parsePair(text: string): Pair {
  const parts = text.trim().toUpperCase().split(/[/\-_:]/)
  if (parts.length !== 2 || !PART.test(parts[0]) || !PART.test(parts[1])) {
    throw new Error(`"${text}" is not a pair: write it as BASE/QUOTE, for example BTC/USDT`)
  }
  return { base: parts[0], quote: parts[1] }
}

export const pairText = (p: Pair): string => `${p.base}/${p.quote}`

export function parseTimeframe(text: string): Timeframe {
  const t = text.trim().toLowerCase()
  if (!(TIMEFRAMES as readonly string[]).includes(t)) throw new Error(`"${text}" is not a timeframe: one of ${TIMEFRAMES.join(', ')}`)
  return t as Timeframe
}

export const timeframeMs = (t: Timeframe): number => MINUTES[t] * 60_000
