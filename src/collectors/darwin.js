import { add } from './record.js'

export const bytes = 'all'
export const commands = [{ file: 'nettop', args: ['-L', '1', '-n', '-x', '-J', 'bytes_in,bytes_out,state'] }]

const count = text => (/^\d+$/.test(text) ? Number(text) : null)

// nettop prints a row per process ("name.pid") followed by a row per socket of that process.
export function parse([text = '']) {
  const out = { connections: [], listening: 0, skipped: 0 }
  let pid = null
  let process = null
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const cells = line.split(',')
    if (cells.length < 5) {
      out.skipped++
      continue
    }
    // A process name may contain commas, so count from the right:
    // state, bytes_in, bytes_out and the empty cell after the last comma.
    const [state, bytesIn, bytesOut] = cells.slice(-4)
    const first = cells.slice(0, -4).join(',')
    if (!first) continue // header row
    // "quic" rows are QUIC flows, which travel over UDP.
    const socket = /^(tcp|udp|quic)[46] (\S+)<->(\S+)$/.exec(first)
    const owner = first.includes('<->') ? null : /^(.*)\.(\d+)$/.exec(first)
    if (socket) {
      add(out, { proto: socket[1] === 'tcp' ? 'tcp' : 'udp', local: socket[2], remote: socket[3], state, pid, process, bytesIn: count(bytesIn), bytesOut: count(bytesOut) })
    } else if (owner) {
      process = owner[1]
      pid = Number(owner[2])
    } else {
      out.skipped++
      pid = process = null // do not pin the sockets that follow on the previous process
    }
  }
  return out
}
