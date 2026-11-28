// Candles from each exchange's public REST API. No keys: market data only.

import { type Pair, type Timeframe, MINUTES, pairText, timeframeMs } from './pairs.ts'

export interface Candle {
  /** open time, ms since epoch */
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export const EXCHANGES = ['binance', 'bybit', 'kraken'] as const
export type ExchangeId = (typeof EXCHANGES)[number]

export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

interface Exchange {
  url(pair: Pair, tf: Timeframe, limit: number): string
  /** candles in any order; may include the candle that is still open */
  parse(body: unknown): Candle[]
  /** the error the API put in its body, if any */
  error(body: unknown): string | null
}

const num = (v: unknown): number => Number(v)
const row = (r: unknown[]): Candle => ({ time: num(r[0]), open: num(r[1]), high: num(r[2]), low: num(r[3]), close: num(r[4]), volume: num(r[5]) })
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

// Kraken still uses its old asset codes in pair names
const KRAKEN_ASSET: Record<string, string> = { BTC: 'XBT', DOGE: 'XDG' }

const BYBIT_INTERVAL: Record<Timeframe, string> = { '1m': '1', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '4h': '240', '1d': 'D' }

const exchanges: Record<ExchangeId, Exchange> = {
  binance: {
    url: (p, tf, limit) => `https://api.binance.com/api/v3/klines?symbol=${p.base}${p.quote}&interval=${tf}&limit=${limit}`,
    parse: (body) => (Array.isArray(body) ? body.map((r) => row(r as unknown[])) : []),
    error: (body) => (Array.isArray(body) ? null : String(obj(body).msg ?? 'unexpected response'))
  },
  bybit: {
    url: (p, tf, limit) => `https://api.bybit.com/v5/market/kline?category=spot&symbol=${p.base}${p.quote}&interval=${BYBIT_INTERVAL[tf]}&limit=${limit}`,
    parse: (body) => {
      const list = obj(obj(body).result).list
      return Array.isArray(list) ? list.map((r) => row(r as unknown[])) : []
    },
    error: (body) => {
      const b = obj(body)
      if (b.retCode !== 0) return String(b.retMsg ?? 'unexpected response')
      const list = obj(b.result).list
      return Array.isArray(list) && list.length === 0 ? 'no candles (is the pair listed on Bybit spot?)' : null
    }
  },
  kraken: {
    url: (p, tf) => `https://api.kraken.com/0/public/OHLC?pair=${KRAKEN_ASSET[p.base] ?? p.base}${KRAKEN_ASSET[p.quote] ?? p.quote}&interval=${MINUTES[tf]}`,
    parse: (body) => {
      const result = obj(obj(body).result)
      const key = Object.keys(result).find((k) => k !== 'last')
      const list = key ? result[key] : null
      // [time (s), open, high, low, close, vwap, volume, count]
      return Array.isArray(list) ? list.map((r) => { const a = r as unknown[]; return { ...row(a), time: num(a[0]) * 1000, volume: num(a[6]) } }) : []
    },
    error: (body) => {
      const e = obj(body).error
      return Array.isArray(e) && e.length ? e.join(', ') : null
    }
  }
}

export function parseExchange(text: string): ExchangeId {
  const t = text.trim().toLowerCase()
  if (!(EXCHANGES as readonly string[]).includes(t)) throw new Error(`"${text}" is not a supported exchange: one of ${EXCHANGES.join(', ')}`)
  return t as ExchangeId
}

export const candlesUrl = (ex: ExchangeId, pair: Pair, tf: Timeframe, limit: number): string => exchanges[ex].url(pair, tf, limit)

/**
 * The last `limit` CLOSED candles, oldest first. The candle still forming is dropped: it can spike and fall
 * back before it closes, and alerting on it gives false breakouts.
 */
export async function fetchCandles(ex: ExchangeId, pair: Pair, tf: Timeframe, limit: number, deps: { fetch: Fetch; now: () => number }): Promise<Candle[]> {
  const res = await deps.fetch(candlesUrl(ex, pair, tf, limit + 1), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    // some blocks answer with HTML
  }
  if (res.status === 451 || res.status === 403) throw new Error(`${ex} refused the request (HTTP ${res.status}): it blocks some regions, the US among them`)
  const apiError = body === null ? 'not a JSON response' : exchanges[ex].error(body)
  if (!res.ok || apiError) throw new Error(`${ex} ${pairText(pair)}: ${apiError ?? `HTTP ${res.status}`}`)
  const step = timeframeMs(tf)
  const now = deps.now()
  return exchanges[ex]
    .parse(body)
    .filter((c) => Number.isFinite(c.close) && c.time + step <= now)
    .sort((a, b) => a.time - b.time)
    .slice(-limit)
}
