import { add } from './record.js'

export const bytes = 'none'
export const commands = [
  { file: 'netstat', args: ['-ano'] },
  { file: 'tasklist', args: ['/fo', 'csv', '/nh'], optional: true },
]

export function parse([netstat = '', tasklist = '']) {
  const names = new Map()
  for (const line of tasklist.split('\n')) {
    const m = /^"(.*?)","(\d+)"/.exec(line)
    if (m) names.set(Number(m[2]), m[1])
  }

  const out = { connections: [], listening: 0, skipped: 0 }
  let inRows = false
  for (const line of netstat.split('\n')) {
    // TCP rows: proto, local, remote, state, pid. UDP rows have no state.
    const cells = line.trim().split(/\s+/)
    const proto = cells[0].toLowerCase()
    const isRow = ((proto === 'tcp' && cells.length >= 5) || (proto === 'udp' && cells.length === 4)) && /^\d+$/.test(cells.at(-1))
    if (!isRow) {
      // Headings are translated, so whatever comes before the first row is heading, not a bad line.
      if (inRows && line.trim()) out.skipped++
      continue
    }
    inRows = true
    const pid = Number(cells.at(-1))
    add(out, { proto, local: cells[1], remote: cells[2], state: cells.slice(3, -1).join(' '), pid, process: names.get(pid) ?? null })
  }
  return out
}
