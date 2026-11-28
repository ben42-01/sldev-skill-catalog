// The MCP face: an agent asks about any pair it names, or about the user's watch list. It never notifies
// and never touches the cooldown state: that is the scheduled check's job.

import { existsSync, readFileSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { decide, describe, scan } from './check.ts'
import { defaultConfigPath, parseConfig, parseWatch } from './config.ts'
import { EXCHANGES, type Fetch } from './exchanges.ts'
import { TIMEFRAMES } from './pairs.ts'
import { VERSION } from './version.ts'

const text = (t: string): { content: { type: 'text'; text: string }[] } => ({ content: [{ type: 'text', text: t }] })
const failure = (t: string): { content: { type: 'text'; text: string }[]; isError: true } => ({ ...text(t), isError: true })

export async function startMcp(): Promise<void> {
  const deps = { fetch: fetch as unknown as Fetch, now: () => Date.now() }
  const server = new McpServer({ name: 'market-watch', version: VERSION })

  server.registerTool(
    'scan_pair',
    {
      title: 'Scan a trading pair',
      description:
        'Reads the latest closed candles of a pair on Binance, Bybit and/or Kraken (public market data) and says whether it is breaking out on volume, or coiling (range at its tightest with volume rising, so a breakout may be close). Returns the numbers behind it. Not financial advice.',
      inputSchema: {
        pair: z.string().describe('BASE/QUOTE, for example BTC/USDT or SOL/USD'),
        exchanges: z.array(z.enum(EXCHANGES)).optional().describe('default: binance'),
        timeframe: z.enum(TIMEFRAMES).optional().describe('default: 1h'),
        volume_x: z.number().min(1).optional().describe('breakout candle volume vs its 20-candle average, at least (default 2)')
      }
    },
    async (a) => {
      try {
        const w = parseWatch({ pair: a.pair, exchanges: a.exchanges, timeframe: a.timeframe, volume_x: a.volume_x }, 'scan_pair')
        const results = await scan(w, deps)
        // no reading at all is not "nothing happening": say what failed
        if (!results.some((r) => r.reading)) return failure(`Couldn't read ${a.pair} anywhere:\n${results.map((r) => `  ${r.error}`).join('\n')}`)
        const alerts = decide(w, results)
        const head = alerts.length ? alerts.map((al) => `${al.title}. ${al.body}`).join('\n') : 'No breakout or coiling right now.'
        return text(`${head}\n\n${describe(w, results)}`)
      } catch (e) {
        return failure((e as Error).message)
      }
    }
  )

  server.registerTool(
    'check_watchlist',
    {
      title: 'Check the watch list',
      description: "Runs the user's market-watch config (every pair in it) once and reports what would alert. Sends no notifications.",
      inputSchema: {}
    },
    async () => {
      const path = defaultConfigPath()
      if (!existsSync(path)) return failure(`No config at ${path}. Run \`market-watch init\` to create one.`)
      try {
        const config = parseConfig(readFileSync(path, 'utf8'))
        const parts: string[] = []
        for (const w of config.watch) {
          const results = await scan(w, deps)
          const alerts = decide(w, results)
          parts.push(`${alerts.map((al) => `ALERT ${al.title}. ${al.body}\n`).join('')}${describe(w, results)}`)
        }
        return text(parts.join('\n\n') || 'The watch list is empty.')
      } catch (e) {
        return failure((e as Error).message)
      }
    }
  )

  await server.connect(new StdioServerTransport())
}
