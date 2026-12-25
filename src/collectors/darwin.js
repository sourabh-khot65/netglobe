import { add } from './record.js'

export const bytes = 'all'
export const commands = [
  { file: 'nettop', args: ['-L', '1', '-n', '-x', '-J', 'bytes_in,bytes_out,state'] },
  // nettop cuts names to 15 characters. `comm` only, never `args`: arguments can hold secrets.
  { file: 'ps', args: ['-axo', 'pid=,comm='], optional: true },
]

const count = text => (/^\d+$/.test(text) ? Number(text) : null)
const VERSION = /^[\d.]+$/

// The name a person knows a program by, from the path of its executable.
export function appName(path) {
  const bundle = /([^/]+)\.app(?:\/|$)/.exec(path) // the first match is the outermost bundle
  if (bundle) return bundle[1]
  const parts = path.split('/')
  const file = parts.at(-1)
  if (!VERSION.test(file)) return file
  // .../claude/versions/2.1.355: the file is named after its version, the folder says what it is.
  return parts.findLast(part => part && !VERSION.test(part) && !/^(versions|bin|current)$/i.test(part)) ?? file
}

// macOS `comm` is argv[0], which a program can overwrite with a title of its own: "ruby" turns into
// "jekyll serve --livereload", ssh into the path of its control socket. Believe it only when its
// file name is the one nettop has (cut to 15 characters or not), or is a single word.
function fullName(short, path) {
  const file = path.split('/').at(-1)
  const same = file === short || (short.length >= 15 && file.startsWith(short))
  return same || !/\s/.test(file) ? appName(path) : null
}

// nettop prints a row per process ("name.pid") followed by a row per socket of that process.
export function parse([text = '', ps = '']) {
  const paths = new Map()
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s+(.+)$/.exec(line)
    if (m) paths.set(Number(m[1]), m[2])
  }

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
      pid = Number(owner[2])
      process = (paths.has(pid) && fullName(owner[1], paths.get(pid))) || owner[1]
    } else {
      out.skipped++
      pid = process = null // do not pin the sockets that follow on the previous process
    }
  }
  return out
}
