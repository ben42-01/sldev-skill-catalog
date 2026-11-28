// What a series of closed candles says right now. Pure functions: no network, no clock.

import type { Candle } from './exchanges.ts'

export type SignalKind = 'breakout-up' | 'breakout-down' | 'coiling'

export interface Settings {
  /** candles the range and the average volume are taken over */
  lookback: number
  /** volume of the breakout candle against the average, at least */
  volumeX: number
  /** candles the current Bollinger bandwidth is ranked against */
  squeezeWindow: number
  /** coiling: bandwidth in the lowest this share of the window (0.1 = lowest 10%) */
  squeezeRank: number
  /** coiling: average volume of the last 3 candles against the average before them, at least */
  coilVolumeX: number
}

export const DEFAULTS: Settings = { lookback: 20, volumeX: 2, squeezeWindow: 120, squeezeRank: 0.1, coilVolumeX: 1.3 }

const BAND = 20 // Bollinger period
const RECENT = 3 // candles that count as "volume starting to rise"

/** Candles a full reading needs. */
export const needed = (s: Settings): number => Math.max(s.lookback + 1, s.squeezeWindow + BAND - 1, s.lookback + RECENT)

export interface Reading {
  /** close time of the last closed candle, ms */
  at: number
  price: number
  rangeHigh: number
  rangeLow: number
  /** last candle's volume against the average of the `lookback` before it */
  volumeRatio: number
  /** last 3 candles' average volume against the average before them */
  recentVolumeRatio: number
  /** 4 standard deviations over the 20-candle mean, as a share of the mean */
  bandwidth: number
  /** share of the last `squeezeWindow` bandwidths below the current one: 0 = tightest in the window */
  bandwidthRank: number
  signals: SignalKind[]
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length

function bandwidthAt(closes: number[], end: number): number {
  const w = closes.slice(end - BAND + 1, end + 1)
  const m = mean(w)
  const sd = Math.sqrt(mean(w.map((x) => (x - m) ** 2)))
  return m === 0 ? 0 : (4 * sd) / m
}

/** null when there are too few candles for a reading. */
export function read(candles: Candle[], s: Settings = DEFAULTS, step = 0): Reading | null {
  if (candles.length < needed(s)) return null
  const last = candles.at(-1) as Candle
  const before = candles.slice(-s.lookback - 1, -1)
  const rangeHigh = Math.max(...before.map((c) => c.high))
  const rangeLow = Math.min(...before.map((c) => c.low))
  const avgVolume = mean(before.map((c) => c.volume))
  const volumeRatio = avgVolume > 0 ? last.volume / avgVolume : 0

  const recent = candles.slice(-RECENT)
  const priorVolume = mean(candles.slice(-RECENT - s.lookback, -RECENT).map((c) => c.volume))
  const recentVolumeRatio = priorVolume > 0 ? mean(recent.map((c) => c.volume)) / priorVolume : 0

  const closes = candles.map((c) => c.close)
  const end = closes.length - 1
  const bandwidth = bandwidthAt(closes, end)
  const window: number[] = []
  for (let i = end - s.squeezeWindow + 1; i <= end; i++) window.push(bandwidthAt(closes, i))
  const bandwidthRank = window.filter((b) => b < bandwidth).length / window.length

  const signals: SignalKind[] = []
  if (last.close > rangeHigh && volumeRatio >= s.volumeX) signals.push('breakout-up')
  else if (last.close < rangeLow && volumeRatio >= s.volumeX) signals.push('breakout-down')
  else if (last.close <= rangeHigh && last.close >= rangeLow && bandwidthRank <= s.squeezeRank && recentVolumeRatio >= s.coilVolumeX) signals.push('coiling')

  return { at: last.time + step, price: last.close, rangeHigh, rangeLow, volumeRatio, recentVolumeRatio, bandwidth, bandwidthRank, signals }
}
