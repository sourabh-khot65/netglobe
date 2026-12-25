import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import * as darwin from './collectors/darwin.js'
import * as linux from './collectors/linux.js'
import * as win32 from './collectors/win32.js'

const systems = { darwin, linux, win32 }

// No shell: a fixed program with fixed arguments.
function exec(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 5000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      const why = err.code === 'ENOENT' ? 'was not found on this system'
        : err.killed ? 'did not answer within 5 seconds'
        : `failed: ${String(stderr || err.message).trim().split('\n')[0]}`
      reject(new Error(`${file} ${why}`))
    })
  })
}

export function createCollector({ platform = process.platform, run = exec, intervalMs = 1000, now = Date.now } = {}) {
  const system = systems[platform]
  const events = new EventEmitter()
  const status = {
    collector: system ? 'ok' : 'unsupported',
    message: system ? null : `netglobe cannot read connections on ${platform}. It supports macOS, Linux and Windows.`,
    stale: false,
    skippedLines: 0,
    bytes: system ? system.bytes : 'none',
  }
  let connections = []
  let listening = 0
  let seen = new Map() // the last good sample by id, to work out rates
  let seenAt = 0
  let timer = null
  let busy = false
  let fails = 0
  let retryAt = 0

  const snapshot = () => ({ ts: now(), platform, status: { ...status }, listening, connections })

  async function sample() {
    // An optional command only adds detail (app names): its failure must not cost the sample.
    const outputs = await Promise.all(system.commands.map(c => (c.optional ? run(c.file, c.args).catch(() => '') : run(c.file, c.args))))
    const parsed = system.parse(outputs)
    const at = now()
    const seconds = (at - seenAt) / 1000
    // A connection seen for the first time, or a counter that went down (the socket was reused),
    // has no earlier value to compare with: 0, never its lifetime total and never negative.
    const rate = (count, before) =>
      count == null ? null : before == null || count < before || seconds <= 0 ? 0 : Math.round((count - before) / seconds)
    const current = new Map()
    for (const c of parsed.connections) {
      const old = seen.get(c.id)
      current.set(c.id, { ...c, rateIn: rate(c.bytesIn, old?.bytesIn), rateOut: rate(c.bytesOut, old?.bytesOut) })
    }
    seen = current
    seenAt = at
    connections = [...current.values()]
    listening = parsed.listening
    Object.assign(status, { collector: 'ok', message: null, stale: false, skippedLines: parsed.skipped })
  }

  async function tick() {
    // Never start a sample while one is running, and wait out the backoff after a failure.
    // The page still gets a snapshot every tick, so it can tell a slow tool from a lost server.
    if (system && !busy && now() >= retryAt) {
      busy = true
      try {
        await sample()
        fails = 0
      } catch (err) {
        retryAt = now() + Math.min(1000 * 2 ** fails++, 10000)
        Object.assign(status, { collector: 'error', message: err.message, stale: true })
      }
      busy = false
    }
    events.emit('snapshot', snapshot())
  }

  return {
    snapshot,
    on: (name, fn) => events.on(name, fn),
    start() {
      if (timer) return
      timer = setInterval(tick, intervalMs)
      tick()
    },
    stop() {
      clearInterval(timer)
      timer = null
    },
  }
}
