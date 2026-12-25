#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createCollector } from '../src/collector.js'
import { createGeo } from '../src/geo.js'
import { createHome } from '../src/home.js'
import { createNames } from '../src/names.js'
import { createServer } from '../src/server.js'

const usage = `netglobe: every open connection on this machine, its far end drawn live on a globe.

Usage: netglobe [options]

  --port <n>   port for the dashboard (default 4730; the next free one if it is taken)
  --no-open    do not open the browser
  --names      show reverse DNS names (sends each remote address to your DNS resolver)
  --help       show this help
  --version    show the version
`

function fail(text) {
  console.error(`netglobe: ${text}\n\n${usage}`)
  process.exit(2)
}

let flags
try {
  flags = parseArgs({
    options: {
      port: { type: 'string', default: '4730' },
      'no-open': { type: 'boolean' },
      names: { type: 'boolean' },
      help: { type: 'boolean' },
      version: { type: 'boolean' },
    },
  }).values
} catch (err) {
  fail(err.message)
}
if (flags.help) {
  console.log(usage)
  process.exit(0)
}
if (flags.version) {
  console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  process.exit(0)
}
const firstPort = Number(flags.port)
if (!Number.isInteger(firstPort) || firstPort < 1 || firstPort > 65535) fail(`--port must be a number from 1 to 65535, got "${flags.port}"`)

const geo = createGeo()
const home = createHome({ geo })
const names = flags.names ? createNames() : null
const collector = createCollector()
const pages = new Set()

// Adds what the collector does not know: place, owner, name and our own position.
function complete(sample) {
  return {
    ts: sample.ts,
    platform: sample.platform,
    status: { ...sample.status, ...geo.status(), names: Boolean(names) },
    home: home.get(),
    listening: sample.listening,
    connections: sample.connections.map(c => {
      const located = c.scope === 'public' // nothing else has a place, and nothing else is sent to DNS
      const owner = located ? geo.org(c.remoteAddr) : null
      return {
        ...c,
        hostname: located && names ? names.lookup(c.remoteAddr) : null,
        geo: located ? geo.lookup(c.remoteAddr) : null,
        org: owner?.org ?? null,
        asn: owner?.asn ?? null,
      }
    }),
  }
}

const server = createServer({
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  getSnapshot: () => complete(collector.snapshot()),
  subscribe(send) {
    pages.add(send)
    return () => pages.delete(send)
  },
})

// The port asked for, or the next free one after it.
async function listen(port) {
  for (let tries = 20; ; port++, tries--) {
    try {
      await new Promise((done, reject) => server.once('error', reject).listen(port, done))
      return server.address().port
    } catch (err) {
      if (err.code !== 'EADDRINUSE' || tries === 1 || port === 65535) throw err
    }
  }
}

let port
try {
  port = await listen(firstPort)
} catch (err) {
  console.error(`netglobe: could not start the local server: ${err.message}`)
  process.exit(1)
}
const url = `http://127.0.0.1:${port}`

collector.on('snapshot', sample => {
  const snapshot = complete(sample)
  for (const send of pages) send(snapshot)
})
collector.start()
geo.ensure()

console.log(`netglobe is running at ${url}`)
console.log('Press Ctrl+C to stop.')
const { status } = collector.snapshot()
if (status.collector === 'unsupported') console.error(status.message)

if (!flags['no-open']) {
  const [file, args] =
    process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]]
  execFile(file, args, () => {}) // if it fails, the URL printed above is enough
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    collector.stop()
    server.closeAllConnections()
    server.close(() => process.exit(0))
  })
}
