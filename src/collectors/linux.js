import { add } from './record.js'

export const bytes = 'tcp'
export const commands = [
  { file: 'ss', args: ['-H', '-n', '-a', '-t', '-i', '-p'] },
  { file: 'ss', args: ['-H', '-n', '-a', '-u', '-p'] },
]

export function parse([tcp = '', udp = '']) {
  const out = { connections: [], listening: 0, skipped: 0 }
  for (const [proto, text] of [['tcp', tcp], ['udp', udp]]) {
    // Without -O, ss puts the -i details on an indented second line: join it back onto its row.
    const rows = []
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      if (/^\s/.test(line) && rows.length) rows[rows.length - 1] += ` ${line.trim()}`
      else rows.push(line)
    }
    for (const row of rows) {
      const m = /^(\S+)\s+\d+\s+\d+\s+(\S+)\s+(\S+)(.*)$/.exec(row)
      if (!m) {
        out.skipped++
        continue
      }
      const [, state, local, remote, details] = m
      const user = /users:\(\("([^"]*)",pid=(\d+)/.exec(details) // several owners: the first
      // ss leaves a counter out while it is zero; UDP has no counters at all.
      const count = key => (proto === 'tcp' ? Number(new RegExp(`\\b${key}:(\\d+)`).exec(details)?.[1] ?? 0) : null)
      add(out, {
        proto, local, remote, state,
        pid: user ? Number(user[2]) : null,
        process: user ? user[1] : null,
        bytesIn: count('bytes_received'),
        bytesOut: count('bytes_acked'),
      })
    }
  }
  return out
}
