import { classify } from '../scope.js'
import { serviceName } from '../services.js'

// The three OS tools spell TCP states differently (CloseWait, CLOSE-WAIT, CLOSE_WAIT).
const states = {
  __proto__: null,
  established: 'established', estab: 'established',
  synsent: 'syn-sent', synreceived: 'syn-received', synrecv: 'syn-received',
  finwait1: 'fin-wait-1', finwait2: 'fin-wait-2', closewait: 'close-wait',
  closing: 'closing', lastack: 'last-ack', timewait: 'time-wait',
  closed: 'closed', unconn: 'closed',
}

function tcpState(raw) {
  if (!raw) return null
  const lower = raw.toLowerCase()
  return states[lower.replace(/[-_]/g, '')] ?? lower
}

// macOS writes IPv6 as addr.port, Linux and Windows as [addr]:port,
// so the port is whatever follows the last ':' or '.'.
function endpoint(text) {
  const m = /^(.*)[:.]([^:.]+)$/.exec(text)
  if (!m || !/^(\*|\d{1,5})$/.test(m[2])) return null
  const port = m[2] === '*' ? 0 : Number(m[2])
  if (port > 65535) return null
  if (m[1] === '*') return { addr: '*', port }
  const address = classify(m[1].replace(/[[\]]/g, ''))
  return address && { ...address, port }
}

// Files one socket row into `out`: a connection, a listening socket, or a skipped line.
export function add(out, { proto, local, remote, state = null, pid = null, process = null, bytesIn = null, bytesOut = null }) {
  const l = endpoint(local)
  const r = endpoint(remote)
  if (!l || !r) return void out.skipped++
  if (r.port === 0 || r.addr === '*') return void out.listening++ // no remote end
  const localAddr = l.addr === '*' ? (r.family === 4 ? '0.0.0.0' : '::') : l.addr
  out.connections.push({
    id: `${proto}|${localAddr}:${l.port}|${r.addr}:${r.port}|${pid}`,
    proto,
    family: r.family,
    localAddr,
    localPort: l.port,
    remoteAddr: r.addr,
    remotePort: r.port,
    state: proto === 'tcp' ? tcpState(state) : null,
    pid,
    process,
    bytesIn,
    bytesOut,
    scope: r.scope,
    service: serviceName(proto, r.port),
  })
}
