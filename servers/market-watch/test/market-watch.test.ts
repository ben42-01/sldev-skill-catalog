import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decide, due, type ExchangeResult } from '../src/check.ts'
import { parseConfig, parseDuration, parseWatch } from '../src/config.ts'
import { type Candle, candlesUrl, type Fetch, fetchCandles } from '../src/exchanges.ts'
import { parsePair } from '../src/pairs.ts'
import { parseTarget, send } from '../src/notify.ts'
import { DEFAULTS, needed, read } from '../src/signals.ts'

const H = 3_600_000
const T0 = Date.UTC(2026, 10, 1)

/** Candles that swing around `base` with a slowly shrinking amplitude, unless told otherwise. */
function series(n: number, f: (i: number) => Partial<Candle> = () => ({})): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const amp = 2 * (1 - i / (n * 1.2))
    const close = 100 + amp * Math.sin(i / 2)
    return { time: T0 + i * H, open: close, high: close + 0.5, low: close - 0.5, close, volume: 100, ...f(i) }
  })
}

const N = needed(DEFAULTS)

describe('pairs', () => {
  it('reads the usual ways of writing a pair', () => {
    assert.deepEqual(parsePair('btc/usdt'), { base: 'BTC', quote: 'USDT' })
    assert.deepEqual(parsePair('SOL-USD'), { base: 'SOL', quote: 'USD' })
    assert.throws(() => parsePair('BTCUSDT'), /BASE\/QUOTE/)
  })

  it('builds each exchange URL from the configured pair', () => {
    const p = parsePair('PEPE/USDT')
    assert.match(candlesUrl('binance', p, '4h', 50), /symbol=PEPEUSDT&interval=4h&limit=50/)
    assert.match(candlesUrl('bybit', p, '4h', 50), /symbol=PEPEUSDT&interval=240/)
    assert.match(candlesUrl('kraken', parsePair('BTC/USD'), '1d', 50), /pair=XBTUSD&interval=1440/)
  })
})

describe('signals', () => {
  it('needs enough candles', () => {
    assert.equal(read(series(N - 1)), null)
    assert.ok(read(series(N)))
  })

  it('sees nothing in a quiet market', () => {
    const steady = series(N + 10, (i) => ({ close: 100 + 2 * Math.sin(i / 2), high: 103, low: 97 }))
    assert.deepEqual(read(steady)?.signals, [])
  })

  it('sees a breakout up on volume', () => {
    const c = series(N + 10)
    c[c.length - 1] = { ...c[c.length - 1], close: 110, high: 111, volume: 300 }
    const r = read(c)
    assert.deepEqual(r?.signals, ['breakout-up'])
    assert.equal(r?.volumeRatio, 3)
  })

  it('ignores a breakout without volume', () => {
    const c = series(N + 10)
    c[c.length - 1] = { ...c[c.length - 1], close: 110, high: 111, volume: 120 }
    assert.deepEqual(read(c)?.signals, [])
  })

  it('sees a breakout down', () => {
    const c = series(N + 10)
    c[c.length - 1] = { ...c[c.length - 1], close: 90, low: 89, volume: 250 }
    assert.deepEqual(read(c)?.signals, ['breakout-down'])
  })

  it('sees coiling: tightest range in the window with volume rising', () => {
    const n = N + 10
    const c = series(n, (i) => ({ volume: i >= n - 3 ? 160 : 100 }))
    const r = read(c)
    assert.ok((r?.bandwidthRank ?? 1) <= 0.1)
    assert.deepEqual(r?.signals, ['coiling'])
  })

  it("doesn't call a tight range coiling while volume is flat", () => {
    assert.deepEqual(read(series(N + 10))?.signals, [])
  })
})

describe('exchanges', () => {
  const fake = (body: unknown, status = 200): Fetch => async () => ({ ok: status < 400, status, json: async () => body })
  const pair = parsePair('BTC/USDT')
  const now = T0 + 3 * H + 1 // candles at T0, T0+H closed; T0+2H closed; T0+3H still open

  it('reads Binance klines, oldest first, without the open candle', async () => {
    const k = (t: number, c: number): unknown[] => [t, '1', '2', '0.5', String(c), '10', t + H - 1, '0', 1, '0', '0', '0']
    const got = await fetchCandles('binance', pair, '1h', 10, { fetch: fake([k(T0, 1), k(T0 + H, 2), k(T0 + 2 * H, 3), k(T0 + 3 * H, 4)]), now: () => now })
    assert.deepEqual(got.map((c) => c.close), [1, 2, 3])
  })

  it('reads Bybit (newest first) and its errors', async () => {
    const list = [[String(T0 + 2 * H), '1', '2', '0.5', '3', '10', '0'], [String(T0 + H), '1', '2', '0.5', '2', '10', '0'], [String(T0), '1', '2', '0.5', '1', '10', '0']]
    const got = await fetchCandles('bybit', pair, '1h', 10, { fetch: fake({ retCode: 0, retMsg: 'OK', result: { list } }), now: () => now })
    assert.deepEqual(got.map((c) => c.close), [1, 2, 3])
    await assert.rejects(fetchCandles('bybit', pair, '1h', 10, { fetch: fake({ retCode: 10001, retMsg: 'Not supported symbols' }), now: () => now }), /Not supported symbols/)
  })

  it('reads Kraken (seconds, volume in column 6)', async () => {
    const k = (t: number, c: number): unknown[] => [t / 1000, '1', '2', '0.5', String(c), '1.5', '42', 7]
    const got = await fetchCandles('kraken', pair, '1h', 10, { fetch: fake({ error: [], result: { XBTUSDT: [k(T0, 1), k(T0 + H, 2)], last: 0 } }), now: () => now })
    assert.deepEqual(got.map((c) => [c.time, c.close, c.volume]), [[T0, 1, 42], [T0 + H, 2, 42]])
  })

  it('says a region block is a region block', async () => {
    await assert.rejects(fetchCandles('binance', pair, '1h', 10, { fetch: fake({ code: 0, msg: 'restricted location' }, 451), now: () => now }), /blocks some regions/)
  })
})

describe('alerts', () => {
  const w = parseWatch({ pair: 'ETH/USDT', exchanges: ['binance', 'bybit', 'kraken'], confirm: 2 })
  const reading = (signals: ('breakout-up' | 'coiling')[]) => ({ at: T0, price: 3100, rangeHigh: 3050, rangeLow: 2900, volumeRatio: 2.5, recentVolumeRatio: 1.4, bandwidth: 0.02, bandwidthRank: 0.05, signals })

  it('alerts only when enough exchanges agree', () => {
    const one: ExchangeResult[] = [{ exchange: 'binance', reading: reading(['breakout-up']) }, { exchange: 'bybit', reading: reading([]) }, { exchange: 'kraken', reading: null, error: 'x' }]
    assert.deepEqual(decide(w, one), [])
    const two: ExchangeResult[] = [{ exchange: 'binance', reading: reading(['breakout-up']) }, { exchange: 'bybit', reading: reading(['breakout-up']) }]
    const [a] = decide(w, two)
    assert.equal(a.title, 'ETH/USDT 1h: breakout up')
    assert.match(a.body, /above the 20-candle high of 3,050, on 2\.5× average volume\. On binance, bybit\./)
  })

  it('only alerts the kinds asked for', () => {
    const only = parseWatch({ pair: 'ETH/USDT', alerts: ['breakout'] })
    assert.deepEqual(decide(only, [{ exchange: 'binance', reading: reading(['coiling']) }]), [])
  })

  it('never repeats a candle, and waits out the cooldown', () => {
    const [a] = decide(w, [{ exchange: 'binance', reading: reading(['breakout-up']) }, { exchange: 'bybit', reading: reading(['breakout-up']) }])
    const first = due([a], { fired: {} }, 4 * H, T0)
    assert.equal(first.fire.length, 1)
    assert.equal(due([a], first.state, 4 * H, T0 + 10 * H).fire.length, 0, 'same candle')
    const later = { ...a, at: T0 + H }
    assert.equal(due([later], first.state, 4 * H, T0 + 2 * H).fire.length, 0, 'in cooldown')
    assert.equal(due([later], first.state, 4 * H, T0 + 5 * H).fire.length, 1)
  })
})

describe('config', () => {
  it('reads a watch list with defaults', () => {
    const c = parseConfig('watch:\n  - pair: sol/usdt\n    exchanges: [bybit]\n    timeframe: 15m\nnotify: [desktop, ntfy:my-topic]\ncooldown: 2h\n')
    assert.equal(c.watch[0].pair.base, 'SOL')
    assert.deepEqual(c.watch[0].alerts, ['coiling', 'breakout'])
    assert.equal(c.cooldownMs, 2 * H)
  })

  it('says where a config is wrong', () => {
    assert.throws(() => parseConfig('watch:\n  - pair: BTC/USDT\n    exchanges: [ftx]\n'), /watch\[0\]: "ftx" is not a supported exchange/)
    assert.throws(() => parseConfig('watch:\n  - pair: BTC/USDT\n    confirm: 2\n'), /confirm must be between 1 and the number of exchanges \(1\)/)
    assert.throws(() => parseConfig('notify: [email]\n'), /not a notify target/)
    assert.throws(() => parseDuration('soon'), /not a duration/)
  })
})

describe('notify', () => {
  it('keeps webhook URLs out of the config', () => {
    assert.deepEqual(parseTarget('webhook:MY_HOOK'), { kind: 'webhook', env: 'MY_HOOK' })
    assert.throws(() => parseTarget('webhook:https://discord.com/api/webhooks/x'), /name the env var/)
    assert.deepEqual(parseTarget('ntfy:alerts-123'), { kind: 'ntfy', url: 'https://ntfy.sh/alerts-123' })
  })

  it('sends to every target and reports the ones that fail', async () => {
    const posts: string[] = []
    const ran: string[] = []
    const failed = await send([parseTarget('ntfy:t'), parseTarget('webhook:HOOK'), parseTarget('webhook:MISSING'), parseTarget('desktop')], 'Title', 'Body', {
      fetch: async (url, init) => (posts.push(`${url} ${init.body}`), { ok: true, status: 200 }),
      run: async (cmd, args) => void ran.push(`${cmd} ${args.join(' ')}`),
      env: { HOOK: 'https://hooks.example/x' },
      platform: 'linux',
      log: () => undefined
    })
    assert.deepEqual(failed, ['webhook:MISSING: MISSING is not set'])
    assert.equal(posts[0], 'https://ntfy.sh/t Body')
    assert.match(posts[1], /^https:\/\/hooks\.example\/x .*"content":"\*\*Title\*\*\\nBody"/)
    assert.deepEqual(ran, ['notify-send --app-name=market-watch Title Body'])
  })
})
