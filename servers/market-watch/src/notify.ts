// Where alerts go. Secrets (webhook URLs) are read from env vars named in the config, never written in it.

import { execFile } from 'node:child_process'
import type { Fetch } from './exchanges.ts'

export type Target = { kind: 'desktop' } | { kind: 'stdout' } | { kind: 'ntfy'; url: string } | { kind: 'webhook'; env: string }

export function parseTarget(text: string): Target {
  const t = text.trim()
  if (t === 'desktop' || t === 'stdout') return { kind: t }
  if (t.startsWith('ntfy:')) {
    const topic = t.slice(5)
    if (/^https?:\/\//.test(topic)) return { kind: 'ntfy', url: topic }
    if (!/^[\w-]{1,64}$/.test(topic)) throw new Error(`"${t}": an ntfy topic is letters, digits, - and _ (or a full https:// URL for your own server)`)
    return { kind: 'ntfy', url: `https://ntfy.sh/${topic}` }
  }
  if (t.startsWith('webhook:')) {
    const env = t.slice(8)
    if (!/^[A-Z_][A-Z0-9_]*$/.test(env)) throw new Error(`"${t}": name the env var that holds the URL, for example webhook:MARKET_WATCH_WEBHOOK`)
    return { kind: 'webhook', env }
  }
  throw new Error(`"${t}" is not a notify target: desktop, stdout, ntfy:<topic> or webhook:<ENV_VAR>`)
}

export interface NotifyDeps {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>
  run: (cmd: string, args: string[], env?: Record<string, string>) => Promise<void>
  env: Record<string, string | undefined>
  platform: NodeJS.Platform
  log: (line: string) => void
}

export const runCommand = (cmd: string, args: string[], env?: Record<string, string>): Promise<void> =>
  new Promise((resolve, reject) => execFile(cmd, args, { timeout: 15_000, env: env ? { ...process.env, ...env } : undefined }, (err) => (err ? reject(err) : resolve())))

function desktop(title: string, body: string, d: NotifyDeps): Promise<void> {
  if (d.platform === 'linux') return d.run('notify-send', ['--app-name=market-watch', title, body])
  if (d.platform === 'darwin') {
    const q = (s: string): string => JSON.stringify(s) // AppleScript string literal: same escaping as JSON for quotes and backslashes
    return d.run('osascript', ['-e', `display notification ${q(body)} with title ${q(title)}`])
  }
  if (d.platform === 'win32') {
    const ps = `[reflection.assembly]::loadwithpartialname('System.Windows.Forms') | Out-Null; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.ShowBalloonTip(10000, $env:MW_TITLE, $env:MW_BODY, 'Info'); Start-Sleep -Seconds 6; $n.Dispose()`
    // the text goes in through env vars, so nothing in it is ever parsed as PowerShell
    return d.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { MW_TITLE: title, MW_BODY: body })
  }
  return Promise.reject(new Error(`no desktop notifications on ${d.platform}`))
}

/** Sends to every target; returns the ones that failed with why. One failing never stops the others. */
export async function send(targets: Target[], title: string, body: string, d: NotifyDeps): Promise<string[]> {
  const failed: string[] = []
  for (const t of targets) {
    try {
      if (t.kind === 'stdout') d.log(`${title}\n${body}`)
      else if (t.kind === 'desktop') await desktop(title, body, d)
      else if (t.kind === 'ntfy') {
        const res = await d.fetch(t.url, { method: 'POST', headers: { Title: title, Tags: 'chart_with_upwards_trend' }, body, signal: AbortSignal.timeout(15_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
      } else {
        const url = d.env[t.env]
        if (!url) throw new Error(`${t.env} is not set`)
        const text = `**${title}**\n${body}`
        // `content` is what Discord reads, `text` what Slack reads
        const res = await d.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text, text }), signal: AbortSignal.timeout(15_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
      }
    } catch (e) {
      failed.push(`${t.kind === 'webhook' ? `webhook:${t.env}` : t.kind}: ${(e as Error).message}`)
    }
  }
  return failed
}
